import { createHash } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { type Account, type Basis, type Position, type TradeMark, isKrakenEarn } from '../shared/model.ts'
import { coinbaseJWT, request, type Key } from './providers.ts'
import { krakenRead, symbolOf } from './kraken.ts'
import { report } from './health.ts'
import { stockSymbols } from './tokens.ts'

// A positive quantity is a purchase. USD includes buy fees and is net of sell fees.
export type Fill = { symbol: string; at: number; qty: number; usd: number; estimated?: boolean }
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-8
const dollar = new Set(['USD', 'USDC', 'USDT'])
const valid = (n: number) => Number.isFinite(n) && n > 0
const usable = (f: Fill) =>
  valid(f.at) && f.at <= Date.now() + 60000 && valid(Math.abs(f.qty)) && valid(f.usd)
const ticker = (symbol: string) => {
  const stock = symbol.replace(/\.T$/, '').replace(/X$/, 'x')
  return stockSymbols.has(stock) ? stock : symbolOf(symbol)
}

export function costBasis(fills: Fill[], held: number): Basis | undefined {
  let qty = 0,
    cost = 0,
    realized = 0,
    purchases = 0,
    estimated = false
  const marks: TradeMark[] = []
  for (const f of fills.slice().sort((a, b) => a.at - b.at)) {
    if (!usable(f)) return
    estimated ||= !!f.estimated
    if (f.qty > 0) {
      cost += f.usd
      purchases += f.usd
      qty += f.qty
    } else {
      const sold = -f.qty
      if (!qty || (qty < sold && !close(qty, sold))) return
      const full = close(qty, sold)
      const released = full ? cost : (cost / qty) * sold
      realized += f.usd - released
      cost = full ? 0 : cost - released
      qty = full ? 0 : qty - sold
    }
    if (![cost, qty, purchases, realized].every(Number.isFinite)) return
    marks.push([f.at, qty, cost, realized, purchases, f.usd / Math.abs(f.qty)])
  }
  if (!marks.length || !close(qty, held)) return
  return { marks, ...(estimated && { estimated: true }) }
}

type Row = Record<string, any>
const incomplete = () => new Error('Incomplete exchange history')
type HistoryMethod = 'TradesHistory' | 'Ledgers'
// Kept only in the owning portfolio's runtime. Never put authenticated history
// into the shared market cache, the API response or a log.
export type HistoryCache = Map<HistoryMethod, { head: string; rows: Map<string, Row>; at: number }>
async function krakenPages(
  key: Key,
  method: HistoryMethod,
  throttle: () => Promise<void>,
  cache?: HistoryCache,
) {
  let head = ''
  const rows = new Map<string, Row>()
  const visited = new Set<string>()
  let cursor = ''
  for (let page = 0; page < 24; page++) {
    await throttle()
    const data = await krakenRead(key, method, {
      with_cursor: true,
      ...(cursor && { cursor }),
      // "sale" includes both spend and receive. Omit unrelated Earn payouts.
      ...(method === 'TradesHistory'
        ? { type: 'no position', limit: 100, consolidate_taker: false }
        : { type: 'trade,sale,deposit,withdrawal' }),
    })
    const items = method === 'TradesHistory' ? data.trades : data.ledger
    if (!items || typeof items !== 'object' || Array.isArray(items)) throw incomplete()
    const next = data.cursor?.next
    if (page === 0 && cache) {
      // Always verify access and the newest entries before reusing older pages.
      head = createHash('sha256')
        .update(JSON.stringify([key.key, items]))
        .digest('hex')
      const saved = cache.get(method)
      if (next && saved?.head === head && Date.now() - saved.at < 6 * 3600000) return saved.rows
      cache.delete(method)
    }
    for (const [id, item] of Object.entries(items)) {
      const row = item as Row
      if (!row || typeof row !== 'object') throw incomplete()
      const { type, time, pair, cost, vol, fee, price, postxid, margin, refid, asset, amount } = row
      rows.set(
        id,
        method === 'TradesHistory'
          ? { type, time, pair, cost, vol, fee, price, postxid, margin }
          : { type, time, refid, asset, amount, fee },
      )
    }
    if (!next) {
      if (data.count > rows.size) throw incomplete()
      if (page > 0) cache?.set(method, { head, rows, at: Date.now() })
      return rows
    }
    if (typeof next !== 'string' || next.length > 4096 || visited.has(next)) throw incomplete()
    visited.add(next)
    cursor = next
  }
  throw incomplete()
}
function krakenFill(t: Row): Fill | undefined {
  if (!t || Number(t.margin || 0) !== 0 || t.postxid || !['buy', 'sell'].includes(t.type)) return
  const part = String(t.pair)
    .replace(/[-/]/g, '')
    .match(/^([a-z0-9.]+?)(ZUSD|USDC|USDT|USD)$/i)
  if (!part) return
  const symbol = ticker(part[1])
  const sign = t.type === 'buy' ? 1 : -1
  const amount = Number(t.vol)
  const fee = Number(t.fee ?? 0)
  const cost = Number(t.cost ?? amount * Number(t.price))
  if (!valid(amount) || fee < 0 || !valid(cost)) return
  return {
    symbol,
    at: Math.round(t.time * 1000),
    qty: sign * amount,
    usd: cost + sign * fee,
    estimated: !['USD', 'ZUSD'].includes(part[2]),
  }
}

// Kraken's instant purchases have spend/receive legs in the ledger. Some
// exchange fills also have ledger legs. Use only one record per reference.
function ledgerFills(
  entries: Map<string, Row>,
  trades: Map<string, Fill>,
  unmatched: Set<string>,
  useLedgerTrades: boolean,
) {
  const groups = new Map<string, Row[]>()
  for (const row of entries.values()) {
    if (!row?.refid || !row.asset) continue
    if (
      ['deposit', 'withdrawal'].includes(row.type) &&
      Number(row.amount) !== 0 &&
      !dollar.has(ticker(row.asset))
    ) {
      unmatched.add(ticker(row.asset))
    }
    if (!['trade', 'spend', 'receive', 'sale', 'purchase'].includes(row.type)) continue
    const group = groups.get(row.refid) ?? []
    group.push(row)
    groups.set(row.refid, group)
  }
  for (const [id, legs] of groups) {
    if (legs.length !== 2) continue
    const amounts = legs.map((r) => ({ symbol: ticker(r.asset), net: Number(r.amount) - Number(r.fee || 0) }))
    const cash = amounts.find((r) => r.symbol === 'USD') ?? amounts.find((r) => dollar.has(r.symbol))
    const asset = amounts.find((r) => r !== cash)
    if (!cash || !asset || cash.net * asset.net >= 0) continue
    const fill = {
      symbol: asset.symbol,
      at: Math.round(1000 * legs[0].time),
      qty: asset.net,
      usd: Math.abs(cash.net),
      estimated: cash.symbol !== 'USD',
    }
    if (!usable(fill)) continue
    // For matching trade legs the ledger gives the actual fee currency.
    const prior = trades.get(id)
    if (prior && prior.symbol === fill.symbol && Math.sign(prior.qty) === Math.sign(fill.qty)) {
      trades.set(id, { ...fill, at: prior.at })
    } else if (!prior && (useLedgerTrades || !legs.some((r) => r.type === 'trade'))) trades.set(id, fill)
  }
}

async function krakenHistory(key: Key, warnings: string[], unmatched: Set<string>, cache?: HistoryCache) {
  // History costs two counter units per request. After Balance and two Earn
  // calls, six pages fit in Kraken's starter allowance. Space deeper pages.
  let calls = 0
  const throttle = async () => {
    if (++calls > 6) await pause(6100)
  }
  const trades = new Map<string, Fill>()
  let available = false
  try {
    const raw = await krakenPages(key, 'TradesHistory', throttle, cache)
    for (const [id, row] of raw) {
      const f = krakenFill(row)
      if (f) trades.set(id, f)
    }
    available = true
  } catch {
    trades.clear()
    report('Kraken trades', 'Incomplete trade history')
    warnings.push('Kraken trades unavailable. Enable Query closed orders & trades for average entry.')
  }
  try {
    const ledger = await krakenPages(key, 'Ledgers', throttle, cache)
    ledgerFills(ledger, trades, unmatched, !available)
    available = true
  } catch {
    report('Kraken ledger', 'Incomplete ledger')
    warnings.push(
      'Kraken ledger unavailable. Enable Query ledger entries to include instant purchases and sales.',
    )
  }
  return available ? [...trades.values()] : undefined
}

async function cbPage(key: Key, path: string, params: Record<string, string>) {
  return request('https://api.coinbase.com' + path + '?' + new URLSearchParams(params), {
    headers: { Authorization: 'Bearer ' + coinbaseJWT(key, path) },
    signal: AbortSignal.timeout(5500),
  })
}
export function coinbaseFill(f: Row): Fill | undefined {
  const pair = String(f.product_id).split('-')
  if (pair.length !== 2 || !dollar.has(pair[1]) || !['BUY', 'SELL'].includes(f.side)) return
  const rate = Number(f.price),
    size = Number(f.size)
  const fee = Number(f.commission ?? f.commission_detail_total?.total_commission ?? 0)
  if (!valid(rate) || !valid(size) || fee < 0) return
  const sign = f.side === 'BUY' ? 1 : -1
  const quote = f.size_in_quote === true || f.size_in_quote === 'true'
  return {
    symbol: pair[0],
    at: Date.parse(f.trade_time),
    qty: sign * (quote ? size / rate : size),
    usd: (quote ? size : size * rate) + sign * fee,
    estimated: pair[1] !== 'USD',
  }
}
async function advanced(key: Key) {
  const trades = new Map<string, Fill>(),
    seen = new Set<string>()
  let cursor = ''
  for (let page = 0; page < 30; page++) {
    const data = await cbPage(key, '/api/v3/brokerage/orders/historical/fills', {
      limit: '100',
      ...(cursor && { cursor }),
    })
    for (const row of data.fills) {
      const item = coinbaseFill(row)
      if (!item) continue
      const id = row.entry_id || (row.trade_id && row.product_id + '-' + row.trade_id)
      if (!id) throw incomplete()
      trades.set(id, item)
    }
    if (!data.cursor || data.has_next === false || !data.fills.length) {
      if (data.has_next) throw incomplete()
      return [...trades.values()]
    }
    if (typeof data.cursor !== 'string' || seen.has(data.cursor) || data.cursor.length > 4096)
      throw incomplete()
    seen.add(data.cursor)
    cursor = data.cursor
  }
  throw incomplete()
}
async function retail(key: Key, p: Position, unmatched: Set<string>) {
  if (!/^[a-z0-9-]{1,80}$/i.test(p.id)) throw incomplete()
  const seen = new Set<string>(),
    fills = new Map<string, Fill>()
  let after = ''
  for (let page = 0; page < 12; page++) {
    const data = await cbPage(key, '/v2/accounts/' + p.id + '/transactions', {
      limit: '100',
      ...(after && { starting_after: after }),
    })
    for (const row of data.data) {
      if (row.status !== 'completed' || row.amount?.currency !== p.symbol) continue
      if (['send', 'receive', 'transfer'].includes(row.type)) unmatched.add(p.symbol)
      // Advanced trades are already supplied by List Fills.
      if (!['buy', 'sell'].includes(row.type)) continue
      const amount = row[row.type]?.total ?? row.native_amount
      if (!row.id || amount?.currency !== 'USD') continue
      fills.set(row.id, {
        symbol: p.symbol,
        qty: (row.type === 'buy' ? 1 : -1) * Math.abs(Number(row.amount.amount)),
        usd: Math.abs(Number(amount.amount)),
        at: Date.parse(row.created_at),
        estimated: !row[row.type]?.total,
      })
    }
    // Rebuild the URL from the account we queried. Never follow a provider URL with credentials.
    if (!data.pagination?.next_uri) return [...fills.values()]
    after = data.data.at(-1)?.id
    if (!after || typeof after !== 'string' || seen.has(after)) throw incomplete()
    seen.add(after)
  }
  throw incomplete()
}

async function coinbaseHistory(key: Key, positions: Position[], warnings: string[], unmatched: Set<string>) {
  const fills = await advanced(key).catch(() => {
    report('Coinbase fills', 'Incomplete fill history')
    warnings.push('Coinbase Advanced fills unavailable. Check View access for this portfolio.')
    return undefined
  })
  const combined = fills ?? []
  const targets = positions.filter(
    (p) =>
      !dollar.has(p.symbol) &&
      !costBasis(
        combined.filter((f) => f.symbol === p.symbol),
        p.quantity,
      ),
  )
  // Only query retail accounts that Advanced fills could not reconcile.
  let failed = targets.length > 24
  let available = !!fills
  for (let i = 0; i < Math.min(24, targets.length); i += 3) {
    const results = await Promise.allSettled(targets.slice(i, i + 3).map((p) => retail(key, p, unmatched)))
    for (const result of results) {
      if (result.status === 'fulfilled') {
        combined.push(...result.value)
        available = true
      } else failed = true
    }
  }
  if (failed) warnings.push('Coinbase retail history incomplete. Some average entries may be unavailable.')
  return available ? combined : undefined
}

export async function importTrades(
  a: Account,
  key: Key,
  positions: Position[],
  warnings: string[],
  cache?: HistoryCache,
) {
  for (const p of positions) {
    delete p.basis
    delete p.basisIssue
  }
  const exchange = positions.filter((p) => !p.manual && !p.pool && p.assetClass !== 'nft')
  const unmatched = new Set<string>()
  const fills =
    a.exchange === 'Kraken'
      ? await krakenHistory(key, warnings, unmatched, cache)
      : await coinbaseHistory(key, exchange, warnings, unmatched)
  const groups = new Map<string, Fill[]>()
  for (const f of fills ?? []) {
    if (!groups.has(f.symbol)) groups.set(f.symbol, [])
    groups.get(f.symbol)!.push(f)
  }
  a.closed = []
  for (const symbol of new Set([...groups.keys(), ...exchange.map((p) => p.symbol)])) {
    if (symbol === 'USD') continue
    const ps = exchange.filter((p) => p.symbol === symbol)
    const held = ps.reduce((n, p) => n + p.quantity, 0)
    const history = groups.get(symbol) ?? []
    const book = !unmatched.has(symbol) && costBasis(history, held)
    if (!ps.length) {
      if (book) a.closed.push({ symbol, basis: book })
      continue
    }
    for (const p of ps) {
      if (book && p.quantity > 0 && (ps.length === 1 || ps.some(isKrakenEarn))) {
        p.basis = ps.length === 1 ? book : { ...book, shared: true }
      } else
        p.basisIssue = !fills
          ? 'history'
          : history.length || unmatched.has(symbol)
            ? 'balance'
            : 'unsupported'
    }
  }
}
