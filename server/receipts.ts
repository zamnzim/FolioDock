import { chainId } from '../shared/locations.ts'
import { cosmosHosts } from './cosmos.ts'
import { blockbookHosts, blockbooks } from './explorers.ts'
import { cosmos, isBitcoinKey, network, positionKind, type Account, type Position } from '../shared/model.ts'
import { splPrograms } from './solana-nfts.ts'
import { scout } from './scout.ts'
import { post, request, rpc, type Keys } from './providers.ts'
import { close, fingerprint } from './trades.ts'

export type Receipt = { at: number; qty: number; tx?: string }
type Row = Record<string, any>
type Ledger = Map<Position, Receipt[]>
const valid = (v: number) => Number.isFinite(v) && v > 0
export const eligible = (p: Position) =>
  !p.manual &&
  ((!p.protocol && (positionKind(p) === 'asset' || !!p.liquidStaking)) || !!p.defiToken) &&
  p.assetClass !== 'nft' &&
  valid(p.quantity) &&
  p.rawQuantity == null
const ms = (value: unknown) =>
  typeof value === 'number' || /^\d+$/.test(String(value)) ? Number(value) * 1000 : Date.parse(String(value))
const units = (n: unknown, d: unknown) => {
  const decimals = Number(d)
  return /^\d+$/.test(String(n)) && Number.isInteger(decimals) && decimals >= 0 && decimals <= 36
    ? Number(n + 'e' + decimals * -1)
    : NaN
}
const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : '')
function add(out: Ledger, p: Position, at: number, qty: number, hash: unknown) {
  if (!valid(at) || at > Date.now() + 60000 || !valid(Math.abs(qty))) return
  if (!out.has(p)) out.set(p, [])
  out.get(p)!.push({ at, qty, tx: fingerprint(hash, true) })
}
// Work backwards from the confirmed balance, stopping at the last flat balance.
// Never extrapolate the newest receipt price over an unexplained opening balance.
export function reconcile(rows: Receipt[], held: number) {
  if (!valid(held)) return
  let left = held
  const newest = rows.slice().sort((a, b) => b.at - a.at)
  for (const [i, row] of newest.entries()) {
    if (!valid(row.at) || !valid(Math.abs(row.qty))) return
    if (close(left, row.qty)) return newest.slice(0, i + 1).reverse()
    left -= row.qty
    if (left < 0) return
  }
}
const native = (p: Position) => !p.contract || /^0x(0{40}|e{40})$/i.test(p.contract)
function evmRows(data: Row[], owner: string, positions: Position[], tokens: boolean, internal = false) {
  const out: Ledger = new Map()
  const address = lower(owner)
  for (const row of data) {
    const from = lower(row.from?.hash ?? row.from),
      to = lower(row.to?.hash ?? row.to)
    if (from !== address && to !== address) continue
    const contract = lower(row.token?.address_hash ?? row.token?.address ?? row.contractAddress)
    const p = positions.find((p) => (tokens ? !native(p) && lower(p.contract) === contract : native(p)))
    if (!p) continue
    const failed = row.isError === '1' || row.txreceipt_status === '0' || row.status === 'error'
    const amount = failed
      ? 0
      : units(
          row.total?.value ?? row.value,
          tokens ? (row.total?.decimals ?? row.tokenDecimal ?? p.tokenDecimals) : 18,
        )
    let qty = amount * (Number(to === address) - Number(from === address))
    if (!tokens && !internal && from === address) {
      const fee = Number(row.fee?.value ?? Number(row.gasUsed) * Number(row.gasPrice)) / 1e18
      if (!Number.isFinite(fee) || fee < 0) continue
      qty -= fee
    }
    add(out, p, ms(row.timestamp ?? row.timeStamp), qty, row.transaction_hash ?? row.hash)
  }
  return out
}

async function evmHistory(
  chain: number,
  address: string,
  ps: Position[],
  keys: Keys,
  out: Ledger,
  signal: AbortSignal,
) {
  const get = async (root: string, action: string, apiKey?: string) => {
    const params = new URLSearchParams({
      module: 'account',
      action,
      address,
      startblock: '0',
      endblock: '999999999',
      sort: 'desc',
      page: '1',
      offset: '500',
    })
    if (apiKey) {
      params.set('chainid', String(chain))
      params.set('apikey', apiKey)
    }
    const data = await request(root + '?' + params, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    })
    if (!Array.isArray(data.result)) return []
    return data.result as Row[]
  }
  for (const tokens of [true, false]) {
    const group = ps.filter((p) => native(p) !== tokens)
    if (!group.length) continue
    const missing = () => group.some((p) => !out.has(p))
    const apply = (rows: Ledger) => {
      for (const [p, items] of rows) if (!out.has(p) && reconcile(items, p.quantity)) out.set(p, items)
    }
    const scan = async (root: string, key?: string) => {
      const data = await get(root, tokens ? 'tokentx' : 'txlist', key)
      const rows = evmRows(data, address, group, tokens)
      apply(rows)
      if (!tokens && missing() && !signal.aborted) {
        const internal = await get(root, 'txlistinternal', key)
        for (const [p, more] of evmRows(internal, address, group, false, true))
          rows.set(p, [...more, ...(rows.get(p) ?? [])])
        apply(rows)
      }
    }
    if (keys.Etherscan && !signal.aborted)
      await scan('https://api.etherscan.io/v2/api', keys.Etherscan.key).catch(() => {})
    if (missing() && !signal.aborted) {
      const items: Row[] = []
      let params = new URLSearchParams(tokens ? { type: 'ERC-20' } : {})
      for (let page = 0; page < 4 && !signal.aborted; page++) {
        const data = await scout(
          chain,
          encodeURIComponent(address) + (tokens ? '/token-transfers' : '/transactions'),
          keys,
          (d) => d,
          params,
        ).catch(() => null)
        if (!Array.isArray(data?.items)) break
        items.push(...data.items)
        apply(evmRows(items, address, group, tokens))
        if (!data.next_page_params || !missing()) break
        params = new URLSearchParams(data.next_page_params)
        params.delete('apikey')
        if (tokens) params.set('type', 'ERC-20')
      }
    }
    if (missing() && !signal.aborted)
      await scan('https://api.routescan.io/v2/network/mainnet/evm/' + chain + '/etherscan/api').catch(
        () => {},
      )
  }
}

async function bitcoinHistory(a: Account, p: Position, used: string[], out: Ledger, signal: AbortSignal) {
  const addresses = isBitcoinKey(a.address!) ? used : [a.address!]
  if (!addresses.length || addresses.length > 30) return
  const owned = new Set(addresses)
  const seen = new Set<string>()
  const net = (list: Row[]) =>
    list.reduce((sum, x) => sum + (owned.has(x?.scriptpubkey_address) ? Number(x.value) : 0), 0)
  for (let i = 0; i < addresses.length && !signal.aborted; i += 3) {
    await Promise.all(
      addresses.slice(i, i + 3).map(async (address) => {
        let after = ''
        for (let n = 0; n < 4 && !signal.aborted; n++) {
          let rows: Row[] = []
          for (const host of ['blockstream.info', 'mempool.space']) {
            const list = await request(
              'https://' + host + '/api/address/' + encodeURIComponent(address) + '/txs/chain' + after,
              { signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) },
            ).catch(() => null)
            if (Array.isArray(list)) {
              rows = list
              break
            }
          }
          for (const r of rows) {
            if (!r.status?.confirmed || !/^[0-9a-f]{64}$/i.test(r.txid) || seen.has(r.txid)) continue
            seen.add(r.txid)
            const amount = net(r.vout) - net(r.vin.map((v: Row) => v.prevout))
            add(out, p, ms(r.status.block_time), amount / 1e8, r.txid)
          }
          if (rows.length < 25 || !/^[0-9a-f]{64}$/i.test(rows.at(-1)?.txid)) break
          after = '/' + rows.at(-1)!.txid
        }
      }),
    )
  }
}

async function solanaHistory(owner: string, ps: Position[], keys: Keys, out: Ledger, signal: AbortSignal) {
  const urls = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com']
  if (keys.Helius)
    urls.unshift('https://mainnet.helius-rpc.com/?api-key=' + encodeURIComponent(keys.Helius.key))
  async function read(method: string, args: unknown[]) {
    for (const url of urls) {
      if (signal.aborted) return
      const result = await rpc(url, method, args, AbortSignal.any([signal, AbortSignal.timeout(3800)])).catch(
        () => null,
      )
      if (result != null) return result
    }
  }
  const accounts = new Set([owner])
  for (const p of ps)
    if (p.contract && p.id !== p.contract && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.id)) accounts.add(p.id)
  if (ps.some((p) => p.id === p.contract)) {
    for (const programId of splPrograms) {
      const tokens = await read('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed' }])
      for (const t of tokens?.value ?? [])
        if (ps.some((p) => p.contract === t.account?.data?.parsed?.info?.mint)) accounts.add(t.pubkey)
    }
  }
  const addresses = [...accounts].slice(0, 16)
  const signatures = new Map<string, number>()
  for (let i = 0; i < addresses.length && !signal.aborted; i += 3) {
    await Promise.all(
      addresses.slice(i, i + 3).map(async (address) => {
        const data = await read('getSignaturesForAddress', [address, { limit: 40, commitment: 'finalized' }])
        if (Array.isArray(data))
          for (const row of data) if (row?.signature && !row.err) signatures.set(row.signature, row.slot)
      }),
    )
  }
  const queue = [...signatures].sort((a, b) => b[1] - a[1]).slice(0, 40)
  for (let i = 0; i < queue.length && !signal.aborted; i += 3) {
    const results = await Promise.all(
      queue
        .slice(i, i + 3)
        .map(([sig]) =>
          read('getTransaction', [
            sig,
            { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 },
          ]),
        ),
    )
    for (const [offset, row] of results.entries()) {
      const meta = row?.meta
      if (!meta || meta.err) continue
      const keyList =
        row.transaction?.message?.accountKeys?.map((k: Row | string) =>
          typeof k === 'string' ? k : k.pubkey,
        ) ?? []
      const idx = keyList.indexOf(owner)
      for (const p of ps) {
        let qty: number
        if (!p.contract) {
          if (idx < 0) continue
          qty = (Number(meta.postBalances?.[idx]) - Number(meta.preBalances?.[idx])) / 1e9
        } else {
          const sum = (entries: Row[]) =>
            entries
              .filter(
                (b) =>
                  b.mint === p.contract &&
                  b.owner === owner &&
                  (p.id === p.contract || p.id === keyList[b.accountIndex]),
              )
              .reduce((n, b) => n + units(b.uiTokenAmount?.amount, b.uiTokenAmount?.decimals), 0)
          qty =
            (sum(meta.postTokenBalances ?? []) - sum(meta.preTokenBalances ?? [])) * (p.stockMultiplier ?? 1)
        }
        add(out, p, ms(row.blockTime), qty, queue[i + offset][0])
      }
    }
    if (ps.every((p) => reconcile(out.get(p) ?? [], p.quantity))) break
  }
}

async function rippleHistory(address: string, p: Position, out: Ledger, signal: AbortSignal) {
  for (const host of ['s1.ripple.com:51234', 's2.ripple.com:51234', 'xrplcluster.com']) {
    if (signal.aborted) return
    const data = await rpc(
      'https://' + host + '/',
      'account_tx',
      [
        {
          account: address,
          ledger_index_min: -1,
          ledger_index_max: -1,
          limit: 150,
          binary: false,
          forward: false,
        },
      ],
      AbortSignal.any([signal, AbortSignal.timeout(4100)]),
    ).catch(() => null)
    if (!Array.isArray(data?.transactions)) continue
    for (const row of data.transactions) {
      if (!row.validated) continue
      const tx = row.tx_json ?? row.tx
      for (const item of row.meta?.AffectedNodes ?? []) {
        const node = item.ModifiedNode ?? item.CreatedNode
        const after = node?.FinalFields ?? node?.NewFields
        if (node?.LedgerEntryType !== 'AccountRoot' || after?.Account !== address) continue
        const before = item.CreatedNode ? 0 : Number(node.PreviousFields?.Balance)
        add(
          out,
          p,
          (Number(tx?.date) + 946684800) * 1000,
          (Number(after.Balance) - before) / 1e6,
          row.hash ?? tx?.hash,
        )
      }
    }
    return
  }
}

const timed = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(4300)])
async function utxoHistory(node: string, owner: string, p: Position, out: Ledger, signal: AbortSignal) {
  const total = (entries: Row[]) =>
    entries.reduce(
      (v, r) => v + (r.addresses?.length === 1 && r.addresses[0] === owner ? Number(r.value) : 0),
      0,
    )
  for (const host of blockbookHosts(node)) {
    if (signal.aborted) return
    const data = await request(
      'https://' + host + '/api/v2/address/' + encodeURIComponent(owner) + '?details=txs&pageSize=200',
      { signal: timed(signal) },
    ).catch(() => null)
    if (!Array.isArray(data?.transactions)) continue
    for (const row of data.transactions)
      if (row.confirmations > 0) {
        add(out, p, ms(row.blockTime), (total(row.vout) - total(row.vin)) / 1e8, row.txid)
      }
    return
  }
}

async function cosmosHistory(id: string, owner: string, p: Position, out: Ledger, signal: AbortSignal) {
  const [, denom, decimals] = cosmos[id]
  if (!/^[a-z0-9]+$/.test(owner)) return
  for (const host of cosmosHosts(id).slice(0, 2)) {
    if (signal.aborted) return
    const events = await Promise.all(
      ['coin_received.receiver', 'coin_spent.spender'].map(async (field) => {
        const params = new URLSearchParams({
          query: field + "='" + owner + "'",
          limit: '100',
          order_by: 'ORDER_BY_DESC',
        })
        return request('https://' + host + '/cosmos/tx/v1beta1/txs?' + params, {
          signal: timed(signal),
        }).catch(() => null)
      }),
    )
    if (!events.every((r) => Array.isArray(r?.tx_responses))) continue
    const seen = new Set<string>()
    for (const tx of events.flatMap((r) => r.tx_responses)) {
      if (!tx.txhash || seen.has(tx.txhash)) continue
      seen.add(tx.txhash)
      let qty = 0
      for (const event of tx.events ?? []) {
        if (!['coin_received', 'coin_spent'].includes(event.type)) continue
        const attrs = Object.fromEntries(event.attributes.map((v: Row) => [v.key, v.value]))
        if ((attrs.spender ?? attrs.receiver) !== owner) continue
        for (const item of String(attrs.amount).split(',')) {
          const match = item.match(/^(\d+)(.+)$/)
          if (match && match[2] === denom)
            qty += units(match[1], decimals) * (event.type === 'coin_received' ? 1 : -1)
        }
      }
      add(out, p, ms(tx.timestamp), qty, tx.txhash)
    }
    if (out.get(p)?.length) return
  }
}

async function nearHistory(owner: string, p: Position, keys: Keys, out: Ledger, signal: AbortSignal) {
  const url = 'https://api.nearblocks.io/v3/accounts/' + encodeURIComponent(owner) + '/txns?per_page=100'
  const api = keys.NearBlocks?.key
  for (const key of api ? [api, undefined] : [undefined]) {
    if (signal.aborted) return
    const data = await request(url, {
      signal: timed(signal),
      headers: key ? { Authorization: 'Bearer ' + key } : {},
    }).catch(() => null)
    if (!Array.isArray(data?.data)) continue
    for (const row of data.data) {
      const from = row.signer_account_id === owner
      const to = row.receiver_account_id === owner
      if (!from && !to) continue
      const transfer = row.actions?.length === 1 && row.actions[0]?.action === 'TRANSFER'
      const value = transfer && row.outcomes?.status === true ? units(row.actions_agg?.deposit, 24) : 0
      const fee = from ? units(row.outcomes_agg?.transaction_fee, 24) : 0
      add(
        out,
        p,
        Number(row.block_timestamp) / 1e6,
        value * (Number(to) - Number(from)) - fee,
        row.transaction_hash,
      )
    }
    return
  }
}

async function cardanoHistory(owner: string, p: Position, out: Ledger, signal: AbortSignal) {
  const stake = owner.startsWith('stake1')
  const read = (path: string, body: Row) =>
    post('https://api.koios.rest/api/v1/' + path, body, timed(signal)).catch(() => null)
  const rows = await read(
    stake ? 'account_txs' : 'address_txs',
    stake ? { _stake_addresses: [owner] } : { _addresses: [owner] },
  )
  if (!Array.isArray(rows)) return
  const hashes = [
    ...new Set(rows.filter((r) => /^[0-9a-f]{64}$/i.test(r.tx_hash)).map((r) => r.tx_hash)),
  ].slice(0, 80)
  const amount = (items: Row[]) =>
    items.reduce(
      (n, item) =>
        n + ((stake ? item.stake_addr : item.payment_addr?.bech32) === owner ? Number(item.value) : 0),
      0,
    )
  for (let i = 0; i < hashes.length && !signal.aborted; i += 20) {
    const data = await read('tx_info', { _tx_hashes: hashes.slice(i, i + 20), _inputs: true })
    if (!Array.isArray(data)) break
    for (const row of data) {
      if (row.valid_contract === false || !Array.isArray(row.outputs) || !Array.isArray(row.inputs)) continue
      add(
        out,
        p,
        ms(row.tx_timestamp ?? row.block_time),
        (amount(row.outputs) - amount(row.inputs)) / 1e6,
        row.tx_hash,
      )
    }
    if (reconcile(out.get(p) ?? [], p.quantity)) break
  }
}

// Only the wallet's own address is sent to the applicable public chain service.
// No exchange transaction, amount or credential is sent to an explorer.
export async function walletHistory(
  a: Account,
  ps: Position[],
  keys: Keys,
  used: string[] = [],
  signal = AbortSignal.timeout(22000),
) {
  const out: Ledger = new Map()
  if (!a.address || a.manualOnly || a.exchange) return out
  const address = a.address
  const groups = new Map<number, Position[]>()
  for (const p of ps.filter(eligible)) {
    const chain = chainId(p.chain) ?? network(a.network)?.chain
    if (chain && /^0x[0-9a-f]{40}$/i.test(address)) {
      const group = groups.get(chain) ?? []
      group.push(p)
      groups.set(chain, group)
    }
  }
  const queue = [...groups].slice(0, 16)
  for (let i = 0; i < queue.length && !signal.aborted; i += 3)
    await Promise.allSettled(
      queue
        .slice(i, i + 3)
        .map(([chain, positions]) => evmHistory(chain, address, positions, keys, out, signal)),
    )
  if (a.network === 'solana') await solanaHistory(address, ps, keys, out, signal)
  const btc = ps.find((p) => p.symbol === 'BTC' && !p.contract)
  if (a.network === 'bitcoin' && btc) await bitcoinHistory(a, btc, used, out, signal)
  const base = ps.find((p) => native(p) && p.symbol === network(a.network)?.symbol)
  if (base && !signal.aborted) {
    if (Object.hasOwn(blockbooks, a.network))
      await utxoHistory(blockbooks[a.network], address, base, out, signal)
    if (Object.hasOwn(cosmos, a.network)) await cosmosHistory(a.network, address, base, out, signal)
    if (a.network === 'cardano') await cardanoHistory(address, base, out, signal)
    if (a.network === 'near') await nearHistory(address, base, keys, out, signal)
  }
  const xrp = ps.find((p) => p.symbol === 'XRP' && !p.contract)
  if (a.network === 'ripple' && xrp) await rippleHistory(address, xrp, out, signal)
  return out
}
