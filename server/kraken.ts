import { createHash, createHmac } from 'node:crypto'
import { krakenEarnProduct, type Position } from '../shared/model.ts'
import { stockSymbols, stockLogo } from './tokens.ts'
import { coin, num, request, ProviderError, type Key } from './providers.ts'
import { report } from './health.ts'

export function krakenSign(path: string, body: string, nonce: string, secret: string) {
  const digest = createHash('sha256')
    .update(nonce + body)
    .digest()
  return createHmac('sha512', Buffer.from(secret, 'base64')).update(path).update(digest).digest('base64')
}
let previous = 0

export async function krakenRead(
  key: Key,
  method: 'Balance' | 'Earn/Allocations' | 'Earn/Strategies' | 'TradesHistory' | 'Ledgers' | 'WithdrawStatus',
  params: Record<string, unknown> = {},
) {
  const path = '/0/private/' + method
  const nonce = String((previous = Math.max(Date.now(), previous + 1)))
  const body =
    method === 'Balance'
      ? 'nonce=' + nonce
      : JSON.stringify({
          ...params,
          nonce: Number(nonce),
          ...(method === 'Earn/Allocations' ? { hide_zero_allocations: true } : {}),
        })
  const data = await request('https://api.kraken.com' + path, {
    method: 'POST',
    headers: {
      'API-Key': key.key,
      'API-Sign': krakenSign(path, body, nonce, key.secret!),
      'Content-Type': method === 'Balance' ? 'application/x-www-form-urlencoded' : 'application/json',
    },
    body,
    signal: AbortSignal.timeout(method === 'Balance' ? 12000 : 6000),
  })
  if (
    data.error?.length ||
    !data.result ||
    typeof data.result !== 'object' ||
    (method !== 'WithdrawStatus' && Array.isArray(data.result))
  )
    throw new ProviderError('Kraken rejected the request. Check Query Funds and API credentials.')
  return data.result
}

const names: Record<string, string> = {
  MIDNIGHT: 'NIGHT',
  XXBT: 'BTC',
  XBT: 'BTC',
  XETH: 'ETH',
  XXRP: 'XRP',
  XLTC: 'LTC',
  XXLM: 'XLM',
  XDG: 'DOGE',
  XXDG: 'DOGE',
  XZEC: 'ZEC',
  XXMR: 'XMR',
  ZUSD: 'USD',
  ZEUR: 'EUR',
  ZGBP: 'GBP',
  ZCAD: 'CAD',
  ZJPY: 'JPY',
  ZAUD: 'AUD',
}
export function symbolOf(asset: string) {
  return Object.hasOwn(names, asset) ? names[asset] : asset
}

function balance(id: string, amount: unknown): Position {
  const product = krakenEarnProduct(id)
  const asset = product || id.endsWith('.T') ? id.slice(0, -2) : id
  const stock = stockSymbols.has(asset) ? asset : id.endsWith('.T') ? asset.replace(/X$/, 'x') : undefined
  if (stock && stockSymbols.has(stock)) {
    const p = coin(stock, amount, 'Kraken', stockSymbols.get(stock))
    delete p.coinId
    return { ...p, id, logo: stockLogo(stock), assetClass: 'stock' }
  }
  const symbol = id === 'ETH2.S' ? 'ETH' : symbolOf(asset)
  const label = symbol === 'NIGHT' ? 'Midnight' : symbol === 'VVV' ? 'Venice Token' : symbol
  return {
    ...coin(symbol, amount, 'Kraken', label),
    id,
    logo: 'kraken/' + symbol.toLowerCase(),
    ...(product ? { staking: true, protocol: 'Kraken', category: 'Kraken Earn', poolName: product } : {}),
  }
}

type Allocation = {
  strategy_id: string
  native_asset: string
  amount_allocated: { total: { native: string } }
  total_rewarded?: { native?: string }
}
type Strategy = {
  id: string
  asset: string
  lock_type?: { type?: string }
  apr_estimate?: { low: string; high: string }
}

function positiveOrZero(input: unknown) {
  if (typeof input !== 'number' && (typeof input !== 'string' || !input.trim())) return
  const value = Number(input)
  if (Number.isFinite(value) && value >= 0) return value
}

function allocations(items: Allocation[]) {
  const seen = new Set<string>()
  const active: Position[] = []
  for (const item of items) {
    // The total already includes bonding, unbonding and ETH in the exit queue.
    const amount = num(item?.amount_allocated?.total?.native)
    if (amount === 0) continue
    const id = item.strategy_id
    if (
      amount < 0 ||
      typeof id !== 'string' ||
      !/^[\w-]{1,100}$/.test(id) ||
      seen.has(id) ||
      typeof item.native_asset !== 'string' ||
      !/^[a-zA-Z0-9]{1,32}$/.test(item.native_asset)
    )
      throw new ProviderError('Invalid Kraken Earn allocation.')
    seen.add(id)
    const p = balance(item.native_asset, amount)
    if (p.assetClass === 'stock') continue
    const earned = positiveOrZero(item.total_rewarded?.native)
    active.push({
      ...p,
      id: 'earn:' + id,
      staking: true,
      protocol: 'Kraken',
      category: 'Kraken Earn',
      ...(earned == null ? {} : { earned, earnedSource: 'reported' }),
    })
  }
  return active
}

function applyStrategies(active: Position[], strategies: Strategy[]) {
  const byId = new Map(strategies.map((s) => ['earn:' + s.id, s]))
  for (const p of active) {
    const s = byId.get(p.id)
    if (!s || symbolOf(s.asset) !== p.symbol) continue
    switch (s.lock_type?.type) {
      case 'flex':
        p.poolName = 'Auto Earn'
        break
      case 'instant':
        p.poolName = 'Flexible'
        break
      case 'bonded':
        p.poolName = 'Bonded'
        break
      case 'timed':
        p.poolName = 'Fixed term'
        break
    }
    const low = positiveOrZero(s.apr_estimate?.low)
    const high = positiveOrZero(s.apr_estimate?.high)
    if (low != null && high != null && high >= low) p.aprEstimate = { low, high }
  }
}

function reconcile(balances: Position[], active: Position[], warnings: string[]) {
  // Allocations explain existing balances. Replace matching Earn rows or split
  // unsuffixed balances. A separately reported spot balance stays untouched.
  const result = new Set(balances)
  for (const symbol of new Set(active.map((p) => p.symbol))) {
    const rows = active.filter((p) => p.symbol === symbol)
    const matches = balances.filter((p) => p.symbol === symbol && !p.assetClass)
    const marked = matches.filter((p) => p.staking)
    const source = marked.length ? marked : matches
    const allocated = rows.reduce((sum, p) => sum + p.quantity, 0)
    const available = source.reduce((sum, p) => sum + p.quantity, 0)
    const tolerance = 1e-10 * Math.max(allocated, Math.abs(available))
    if (
      source.length &&
      (allocated > available + tolerance || (marked.length && allocated < available - tolerance))
    ) {
      // The two snapshots can disagree during a transfer. Never inflate the balance.
      warnings.push('Kraken Earn amounts differ for ' + symbol + '. Showing the balance reported by Kraken.')
      continue
    }
    for (const p of source) result.delete(p)
    if (available - allocated > tolerance) result.add({ ...source[0], quantity: available - allocated })
    for (const row of rows) {
      row.poolName ??= marked.length === 1 ? marked[0].poolName : 'Earn allocation'
      result.add(row)
    }
  }
  return [...result]
}

export async function kraken(key: Key, warnings: string[] = []) {
  // Read in sequence to keep the signed nonces ordered. Earn is optional.
  const data = await krakenRead(key, 'Balance')
  const balances = Object.entries(data)
    .filter(([, v]) => num(v) !== 0)
    .map(([id, v]) => balance(id, v))
  let active: Position[]
  try {
    active = allocations((await krakenRead(key, 'Earn/Allocations')).items)
  } catch {
    report('Kraken Earn allocations', 'Invalid or incomplete allocations')
    warnings.push('Kraken Earn allocations unavailable. Showing balances from Kraken without reward details.')
    return balances
  }
  if (!active.length) return balances
  try {
    applyStrategies(active, (await krakenRead(key, 'Earn/Strategies')).items)
  } catch {
    report('Kraken Earn strategies', 'Invalid or incomplete strategies')
    warnings.push('Kraken Earn strategies unavailable. Some product names and rates are missing.')
  }
  return reconcile(balances, active, warnings)
}
