import { chainId } from '../shared/locations.ts'
import { publicEvm, type Position } from '../shared/model.ts'
import { request, rpc, type Keys } from './providers.ts'
import type { EarnedHistory } from './reward-history.ts'
import { scout } from './scout.ts'
import { close } from './trades.ts'

type Contract = { chain: number; asset: string; call?: string }
const one = (10n ** 18n).toString(16).padStart(64, '0')
// Only query the verified home deployments. Bridged tokens can share a ticker
// without exposing the same exchange rate or having the same block numbers.
const contracts = new Map<string, Contract>([
  ['0xae7ab96520de3a18e5e111b5eaab095312d7fe84', { chain: 1, asset: 'stETH' }], // rebases in place
  ['0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', { chain: 1, asset: 'stETH', call: '035faf82' }], // stEthPerToken
  ['0xae78736cd615f374d3085123a210448e74fc6393', { chain: 1, asset: 'ETH', call: '8b32fa23' + one }], // getEthValue
  ['0xbe9895146f7af43049ca1c1ae358b0541ea49704', { chain: 1, asset: 'ETH', call: '3ba0b9a9' }], // exchangeRate
  ['0xcd5fe23c85820f7b72d0926fc9b05b43e359b7ee', { chain: 1, asset: 'eETH', call: '679aefce' }], // getRate
  ['0x2b2c81e08f1af8835a78bb2a90ae924ace0ea4be', { chain: 43114, asset: 'AVAX', call: '4a36d6c1' + one }], // getPooledAvaxByShares
])
export function evmRewardContract(p: Position) {
  const c = p.liquidStaking && p.contract ? contracts.get(p.contract.toLowerCase()) : undefined
  return c && chainId(p.chain) === c.chain ? c : undefined
}
type Transfer = { at: number; qty: number; block: number }
type Row = Record<string, any>
function transfers(data: Row[], owner: string, mint: string) {
  const events: Transfer[] = [],
    seen = new Set<string>()
  for (const row of data) {
    const token = row.token?.address_hash ?? row.token?.address ?? row.contractAddress
    if (token?.toLowerCase() !== mint || row.isError === '1' || row.txreceipt_status === '0') continue
    const to = String(row.to?.hash ?? row.to).toLowerCase(),
      from = String(row.from?.hash ?? row.from).toLowerCase()
    if (![from, to].includes(owner) || to === from) continue
    const hash = row.transaction_hash ?? row.hash
    const n = row.total?.value ?? row.value
    if (!hash || !/^\d+$/.test(n) || Number(row.total?.decimals ?? row.tokenDecimal) !== 18) return
    const id = [hash, row.logIndex ?? row.log_index ?? '', from, to, n].join(':')
    if (seen.has(id)) return
    seen.add(id)
    const qty = ((from === owner ? -1 : 1) * Number(n)) / 1e18
    const block = Number(row.block_number ?? row.blockNumber)
    const at = row.timeStamp ? Number(row.timeStamp) * 1000 : Date.parse(row.timestamp)
    if (!Number.isSafeInteger(block) || block <= 0 || !Number.isFinite(qty) || !(at > 0)) return
    if (qty) events.push({ at, qty, block })
  }
  if (!events.length) return
  events.sort((a, b) => a.block - b.block)
  if (events[0].qty > 0) return events
}

async function transferHistory(c: Contract, mint: string, owner: string, keys: Keys, signal: AbortSignal) {
  const query = async (root: string, key?: string) => {
    const params = new URLSearchParams({
      module: 'account',
      action: 'tokentx',
      address: owner,
      contractaddress: mint,
      startblock: '0',
      endblock: '999999999',
      sort: 'asc',
      page: '1',
      offset: '500',
    })
    if (key) {
      params.set('apikey', key)
      params.set('chainid', String(c.chain))
    }
    const data = await request(root + '?' + params, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5200)]),
    })
    if (Array.isArray(data?.result) && data.result.length < 500) return transfers(data.result, owner, mint)
  }
  if (keys.Etherscan) {
    const events = await query('https://api.etherscan.io/v2/api', keys.Etherscan.key).catch(() => undefined)
    if (events) return events
  }
  const rows: Row[] = []
  let params = new URLSearchParams({ type: 'ERC-20', token: mint })
  for (let page = 0; page < 8 && !signal.aborted; page++) {
    const r = await scout(c.chain, owner + '/token-transfers', keys, (d) => d, params).catch(() => null)
    if (!Array.isArray(r?.items)) break
    rows.push(...r.items)
    if (!r.next_page_params) {
      const events = transfers(rows, owner, mint)
      if (events) return events
      break
    }
    params = new URLSearchParams(r.next_page_params)
    params.delete('apikey')
    params.set('type', 'ERC-20')
    params.set('token', mint)
  }
  if (!signal.aborted)
    return query('https://api.routescan.io/v2/network/mainnet/evm/' + c.chain + '/etherscan/api')
}

export async function evmRewards(
  p: Position,
  c: Contract,
  address: string,
  keys: Keys,
  signal: AbortSignal,
  cached?: EarnedHistory,
): Promise<EarnedHistory | undefined> {
  const mint = p.contract!.toLowerCase(),
    owner = address.toLowerCase()
  if (!/^0x[a-f0-9]{40}$/.test(owner)) return
  // Prefer the existing archival providers. Read only public contract state
  // at the transfer block, never approximate a historical rate with today's.
  const hosts = publicEvm[c.chain] ?? []
  async function call(data: string, block?: number) {
    for (const host of [...hosts.slice(1), ...hosts.slice(0, 1)]) {
      if (signal.aborted) break
      const hex = await rpc(
        'https://' + host,
        'eth_call',
        [{ to: mint, data: '0x' + data }, block == null ? 'latest' : '0x' + block.toString(16)],
        AbortSignal.any([signal, AbortSignal.timeout(4400)]),
      ).catch(() => null)
      if (typeof hex === 'string' && /^0x[0-9a-f]{64}$/i.test(hex)) return Number(BigInt(hex)) / 1e18
    }
    throw Error('Historical token state unavailable.')
  }
  if (cached) {
    if (c.call) {
      const rate = await call(c.call)
      if (!(rate > 0)) return
      p.underlying = { symbol: c.asset, perShare: rate }
    }
    return cached
  }
  const rows = await transferHistory(c, mint, owner, keys, signal)
  if (!rows?.length || rows.length > 100) return
  const since = rows[0].at
  const net = rows.reduce((sum, r) => sum + r.qty, 0)
  if (c.call && !close(net, p.quantity)) return
  if (!c.call) {
    // stETH rewards change the wallet balance without emitting transfers.
    // Reject a partial transfer list if there was an opening balance.
    const balanceOf = '70a08231' + owner.slice(2).padStart(64, '0')
    const [before, now] = await Promise.all([call(balanceOf, rows[0].block - 1), call(balanceOf)])
    if (before !== 0 || !close(now, p.quantity)) return
    return { since, principal: net }
  }
  const amounts = new Map<number, number>()
  for (const row of rows) amounts.set(row.block, (amounts.get(row.block) ?? 0) + row.qty)
  const rate = await call(c.call)
  if (!(rate > 0)) return
  const entries = [...amounts]
  let principal = 0
  for (let i = 0; i < entries.length; i += 3) {
    const batch = await Promise.all(
      entries.slice(i, i + 3).map(async ([block, qty]) => {
        const then = await call(c.call!, block)
        return then > 0 ? then * qty : NaN
      }),
    )
    for (const amount of batch) principal += amount
  }
  if (!Number.isFinite(principal)) return
  p.underlying = { symbol: c.asset, perShare: rate }
  return { since, principal }
}
