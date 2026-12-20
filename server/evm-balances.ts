import { publicEvm, type Network, type Position } from '../shared/model.ts'
import { firstAvailable, post, ProviderError } from './providers.ts'
import { liquidContracts } from './liquid.ts'
import { contracts } from './tokens.ts'

type Call = { to: string; data: string }
async function readBatch(chain: number, calls: Call[]) {
  const results: (string | undefined)[] = []
  // The public Polygon endpoint accepts up to 10 calls per batch.
  const batchSize = 10
  for (let i = 0; i < calls.length; i += batchSize) {
    const batch = calls
      .slice(i, i + batchSize)
      .map((call, j) => ({ id: j + 1, jsonrpc: '2.0', method: 'eth_call', params: [call, 'latest'] }))
    const rows = await firstAvailable(
      'Contract balances',
      (publicEvm[chain] ?? []).map((host) => async () => {
        const data = await post('https://' + host, batch, AbortSignal.timeout(5000))
        if (!Array.isArray(data)) throw new ProviderError('Invalid RPC batch.')
        const values = batch
          .map((req) => data.find((row) => row?.id === req.id)?.result)
          .map((v) => (typeof v === 'string' && /^0x[0-9a-f]{64}$/i.test(v) ? v : undefined))
        if (!values.some(Boolean)) throw new ProviderError('No usable balances.')
        return values
      }),
    ).catch(() => batch.map(() => undefined))
    results.push(...rows)
  }
  if (calls.length && !results.some(Boolean)) throw new ProviderError('No usable balances.')
  return results
}

// If a network cannot execute Multicall, check the issuer's list in
// ordinary ten-call RPC batches. Stop if a whole batch fails.
export async function directBalances(chain: number, owner: string, contracts: string[]) {
  const data = '0x70a08231' + owner.slice(2).padStart(64, '0')
  const found: string[] = []
  for (let i = 0; i < contracts.length; i += 10) {
    const batch = contracts.slice(i, i + 10)
    const values = await readBatch(
      chain,
      batch.map((to) => ({ to, data })),
    )
    for (const [index, value] of values.entries()) if (value && BigInt(value) > 0n) found.push(batch[index])
  }
  return found
}

export async function rpcTokens(n: Network, address: string, previous: Position[], warnings: string[]) {
  const chain = n.chain!
  const list = new Map<string, Position>()
  for (const [contract, symbol, tokenDecimals] of contracts[chain] ?? [])
    list.set(contract, {
      id: n.id + '-erc20-' + contract,
      contract,
      chain: n.name,
      name: symbol,
      symbol,
      quantity: 0,
      price: null,
      tokenDecimals,
    })
  for (const [contract, [symbol, name, coinId]] of liquidContracts(chain) ?? []) {
    if (!list.has(contract))
      list.set(contract, {
        id: n.id + '-erc20-' + contract,
        contract,
        chain: n.name,
        name,
        symbol,
        coinId,
        quantity: 0,
        price: null,
      })
  }
  for (const p of previous)
    if (p.contract && /^0x[a-f0-9]{40}$/i.test(p.contract)) {
      const id = p.contract.toLowerCase()
      list.set(id, { ...p, contract: id, tokenDecimals: list.get(id)?.tokenDecimals ?? p.tokenDecimals })
    }
  if (!list.size) throw new ProviderError('No known tokens.')
  const inputs: Call[] = []
  const all = [...list.values()].sort((a, b) => Number(!!b.quantity) - Number(!!a.quantity))
  const queries = all.slice(0, 100).map((p) => {
    const balance =
      inputs.push({ to: p.contract!, data: '0x70a08231' + address.slice(2).padStart(64, '0') }) - 1
    const decimals = p.tokenDecimals == null ? inputs.push({ to: p.contract!, data: '0x313ce567' }) - 1 : -1
    return { p, balance, decimals }
  })
  const result = await readBatch(chain, inputs)
  const tokens = all.slice(100).filter((p) => p.quantity)
  let missing = all.length > 100
  for (const { p, balance, decimals } of queries) {
    const raw = result[balance]
    const scale = p.tokenDecimals ?? Number(result[decimals])
    if (raw && BigInt(raw) === 0n) continue
    // Optional directory entries may refer to undeployed or deprecated contracts.
    if (!raw && !p.quantity && p.coinId && p.tokenDecimals == null) continue
    if (!raw || !Number.isInteger(scale) || scale < 0 || scale > 36) {
      missing = true
      if (p.quantity) tokens.push(p)
      continue
    }
    tokens.push({
      ...p,
      quantity: Number(raw) / 10 ** scale,
      tokenDecimals: scale,
      price: null,
      priceSource: undefined,
      change: undefined,
    })
  }
  if (missing) warnings.push(n.name + ' contract checks were incomplete. Some balances may be stale.')
  return tokens
}

// A saved item may come from any indexer. Older records don't identify
// ERC-721 vs ERC-1155, so try both ownership methods in the same RPC batch.
// A missing RPC result is never proof of a sale.
export async function rpcNfts(n: Network, address: string, saved: Position[], warnings: string[]) {
  const calls: Call[] = []
  const output: Position[] = []
  const wallet = address.slice(2).toLowerCase().padStart(64, '0')
  let stale = false
  const verified = saved.slice(0, 50).map((p) => {
    if (!p.tokenId || !/^\d{1,78}$/.test(p.tokenId) || !p.contract || !/^0x[0-9a-f]{40}$/i.test(p.contract))
      return
    const token = BigInt(p.tokenId).toString(16).padStart(64, '0')
    if (token.length !== 64) return
    const index = calls.length
    calls.push(
      { to: p.contract, data: '0x6352211e' + token },
      { to: p.contract, data: '0x00fdd58e' + wallet + token },
    )
    return index
  })
  const values = await readBatch(n.chain!, calls)
  for (const [i, p] of saved.entries()) {
    const k = verified[i]
    const owner = k == null ? undefined : values[k]
    const count = k == null ? undefined : values[k + 1]
    if (owner && BigInt(owner) > 0n && /^0x0{24}/.test(owner)) {
      if (owner.slice(2).toLowerCase() === wallet) output.push({ ...p, quantity: 1 })
    } else if (count && Number.isSafeInteger(Number(count))) {
      if (Number(count) > 0) output.push({ ...p, quantity: Number(count) })
    } else {
      stale = true
      output.push(p)
    }
  }
  if (stale)
    warnings.push(
      n.name + ' NFT ownership could not be verified for every saved item. Some balances may be stale.',
    )
  return output
}
