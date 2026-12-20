import {
  day,
  priceKey,
  type Account,
  type Basis,
  type Position,
  type Snapshot,
  type TradeMark,
} from './model.ts'

export const windows = ['5m', '1h', '24h', '7d', '30d', '90d', '1y'] as const
export type WindowName = (typeof windows)[number]
export const duration: Record<WindowName, number> = {
  '5m': 300000,
  '1h': 3600000,
  '24h': day,
  '7d': 7 * day,
  '30d': 30 * day,
  '90d': 90 * day,
  '1y': 365 * day,
}
export type Measure = 'price' | 'entry' | 'pnl'
export type Sample = [at: number, price: number]
export type Series = Record<string, Sample[]>
export const seriesKey = (p: Position) => p.market || priceKey(p)
const tolerance: Record<WindowName, number> = {
  '5m': 70000,
  '1h': 300000,
  '24h': 3600000,
  '7d': 7200000,
  '30d': 8 * 3600000,
  '90d': day,
  '1y': day * 1.5,
}
const total = (values: number[]) => values.reduce((a, b) => a + b, 0)
function prior<T extends [number, ...number[]]>(rows: T[], time: number): T | undefined {
  let first = 0,
    last = rows.length
  while (first < last) {
    const i = (first + last) >> 1
    if (rows[i][0] <= time) first = i + 1
    else last = i
  }
  return rows[first - 1]
}
const empty: TradeMark = [0, 0, 0, 0, 0, 0]
const at = (b: Basis, time: number) => prior(b.marks, time) ?? empty

// Manual entries cover current units only. Keep imported fills intact for sales and period returns.
export function entrySummary(ps: Position[]) {
  let cost = 0,
    quantity = 0,
    realized = 0,
    marked = 0,
    priced = 0,
    manual = false,
    hasHistory = false,
    estimated = false,
    shared = false
  for (const p of ps) {
    const m = p.basis?.marks.at(-1)
    if (p.quantity <= 0) continue
    if (p.entryOverride != null) {
      manual = true
      cost += p.entryOverride * p.quantity
    } else if (m && m[1] > 0) {
      cost += (m[2] * p.quantity) / m[1]
      estimated ||= !!p.basis?.estimated
    } else continue
    quantity += p.quantity
    if (m && !p.basis?.shared) {
      hasHistory = true
      realized += m[3]
    }
    if (p.price != null) {
      marked += p.price * p.quantity
      priced += p.quantity
    }
    shared ||= !!p.basis?.shared
  }
  if (!quantity || !cost) return
  const gain = priced === quantity ? marked - cost : null
  return {
    average: cost / quantity,
    quantity,
    cost,
    realized: shared || !hasHistory ? null : realized,
    manual,
    gain,
    percent: gain == null ? null : (gain / cost) * 100,
    estimated,
    shared,
  }
}

export function tradingPositions(accounts: Account[]): Position[] {
  const result: Position[] = []
  for (const a of accounts) {
    const pool = new Set<string>()
    for (const p of a.positions) {
      if (!p.basis) {
        if (p.entryOverride != null) result.push(p)
        continue
      }
      if (!p.basis.shared) result.push(p)
      else if (!pool.has(p.symbol)) {
        const quantity = a.positions
          .filter((r) => r.symbol === p.symbol && r.basis?.shared)
          .reduce((v, r) => v + r.quantity, 0)
        if (Math.abs(quantity - p.basis.marks.at(-1)![1]) <= quantity * 1e-8)
          result.push({ ...p, quantity, basis: { ...p.basis, shared: false } })
        pool.add(p.symbol)
      }
    }
    if (!a.exchange) continue
    for (const { symbol, basis } of a.closed ?? []) {
      result.push({
        symbol,
        id: symbol,
        name: symbol,
        chain: a.exchange,
        quantity: 0,
        price: null,
        basis,
        market: /^[A-Z0-9]{1,18}$/.test(symbol) ? a.exchange + ':' + symbol : undefined,
      })
    }
  }
  return result
}
export type LinePoint = { at: number; balance: number }
type Track = {
  base: number
  delta: number
  quantity: number
  times: number[]
  read: (t: number) => number | undefined
}

function observations(p: Position, history: Snapshot[], series: Series, range: WindowName, now: number) {
  const start = now - duration[range],
    key = priceKey(p)
  const samples = new Map<number, number>()
  const take = (t: number, v: number) => {
    if (t <= now && t >= start - tolerance[range] && Number.isFinite(v) && v > 0) samples.set(t, v)
  }
  for (const f of p.basis?.flows ?? []) if (f.price) take(f.at, f.price)
  for (const h of history) take(h.at, h.prices[key])
  for (const [t, v] of series[seriesKey(p)] ?? []) take(t, v)
  if (range === '24h' && p.change != null && p.change > -100 && p.price != null)
    take(start, p.price / (1 + p.change / 100))
  if (p.price != null) take(now, p.price)
  return Array.from(samples.entries()).sort((a, b) => a[0] - b[0])
}

function track(
  p: Position,
  history: Snapshot[],
  series: Series,
  range: WindowName,
  mode: Measure,
  now: number,
  linked: Set<string>,
): Track | undefined {
  const start = now - duration[range]
  if (p.quantity < 0 || (p.quantity > 0 && p.price == null)) return
  const prices = observations(p, history, series, range, now)
  const times = prices.map((s) => s[0])
  function quote(t: number) {
    const v = prior(prices, t)
    if (v && t - v[0] <= tolerance[range]) return v[1]
    // Discrete syncs may land just after the requested boundary.
    if (t === start && prices.length && Math.abs(prices[0][0] - start) <= tolerance[range])
      return prices[0][1]
  }
  // An override has no acquisition date. If the ledger is missing, a period
  // comparison is only an estimate on today's units, and needs an opening quote.
  if (mode === 'price' || (mode === 'pnl' && !p.basis && p.entryOverride != null)) {
    const unit = quote(start)
    if (!unit || !p.price || !p.quantity) return
    return {
      base: unit * p.quantity,
      delta: (p.price - unit) * p.quantity,
      quantity: p.quantity,
      times,
      read(t) {
        const price = quote(t)
        return price == null ? undefined : (mode === 'price' ? price : price - unit) * p.quantity
      },
    }
  }
  const b = p.basis
  if (mode === 'entry' && p.entryOverride != null && p.price != null && p.quantity > 0) {
    const unit = p.entryOverride
    return {
      base: unit * p.quantity,
      delta: (p.price - unit) * p.quantity,
      quantity: p.quantity,
      times,
      read(t) {
        const v = quote(t)
        return v == null ? undefined : (v - unit) * p.quantity
      },
    }
  }
  if (!b || (b.shared && mode === 'pnl')) return
  const end = b.marks.at(-1)!
  // Gains are changes in realized + open P&L. Do not treat purchases as inflows of profit.
  const before = at(b, start)
  const initialPrice = before[1] ? quote(start) : 0
  if (mode === 'pnl' && initialPrice == null) return
  const initial = before[1] * (initialPrice ?? 0)
  const spent = end[4] - before[4]
  const scale = b.shared ? p.quantity / end[1] : 1
  let base = mode === 'entry' ? end[2] * scale : initial + spent
  // A deposit carries its prior gains into the account. Exclude those gains
  // from this period's return. For two linked legs, the transfer value cancels
  // and the original purchase is counted just once in the denominator.
  const adjustments: Sample[] = []
  let adjustment = 0,
    internal = false
  if (mode === 'pnl')
    for (const f of b.flows ?? []) {
      if (f.at <= start || f.at > now || f.kind === 'receipt') continue
      const paired = !!f.id && linked.has(f.id)
      const rate = paired ? 0 : (f.price ?? quote(f.at))
      if (rate == null) return
      if (paired) internal = true
      if (f.quantity > 0) base += f.quantity * rate
      adjustment += f.quantity * rate - f.cost
      adjustments.push([f.at, adjustment])
    }
  if (base <= 0 && !internal) return
  const opening = before[3] + initial - before[2]
  for (const m of b.marks) if (m[0] > start && m[0] <= now) times.push(m[0])
  const read = (t: number) => {
    const m = at(b, t)
    // Mark the remaining units at the market quote. A trade price is only a fallback.
    const price = m[1] === 0 ? 0 : (quote(t) ?? (m[0] === t && t !== start && m[5] > 0 ? m[5] : undefined))
    if (price == null) return
    const open = m[1] * price - m[2]
    return mode === 'entry' ? open * scale : m[3] + open - opening - (prior(adjustments, t)?.[1] ?? 0)
  }
  const delta = read(now)
  if (delta == null) return
  return { base, delta, quantity: p.quantity, times, read }
}

export function performanceFor(
  ps: Position[],
  history: Snapshot[],
  series: Series,
  range: WindowName,
  mode: Measure,
  now = Date.now(),
) {
  const sent = new Set<string>(),
    received = new Set<string>()
  if (mode === 'pnl')
    for (const p of ps)
      for (const f of p.basis?.flows ?? [])
        if (f.id && f.at > now - duration[range] && f.at <= now) {
          if (f.kind === 'withdrawal') sent.add(f.id)
          if (f.kind === 'transfer') received.add(f.id)
        }
  const linked = new Set([...sent].filter((id) => received.has(id)))
  // If one side lacks an opening price, retry the other as an external flow.
  let tracks = ps.map((p) => track(p, history, series, range, mode, now, linked))
  let retry = false
  for (const [i, t] of tracks.entries())
    if (!t) for (const f of ps[i].basis?.flows ?? []) if (f.id && linked.delete(f.id)) retry = true
  if (retry) tracks = ps.map((p) => track(p, history, series, range, mode, now, linked))
  const lines = tracks.filter((p): p is Track => !!p)
  const base = total(lines.map((t) => t.base)),
    quantity = total(lines.map((t) => t.quantity))
  const delta = base > 0 ? total(lines.map((t) => t.delta)) : null
  const percent = delta == null ? null : (delta / base) * 100
  const points: LinePoint[] = []
  if (lines.length) {
    const start = now - duration[range]
    const times = [...new Set([start, ...lines.flatMap((l) => l.times), now])]
      .filter((t) => t >= start && t <= now)
      .sort((a, b) => a - b)
    const skip = Math.max(1, Math.ceil(times.length / 360))
    for (let i = 0; i < times.length; i++) {
      if (i % skip && i !== times.length - 1) continue
      const t = times[i],
        values = lines.map((l) => l.read(t))
      if (values.some((v) => v == null)) continue
      const value = total(values as number[])
      points.push({ at: t, balance: mode === 'price' ? value / quantity : value })
    }
  }
  return {
    percent,
    delta,
    points,
    covered: lines.length,
    quantity,
    estimated: mode === 'pnl' && ps.some((p, i) => !!tracks[i] && !p.basis && p.entryOverride != null),
    partial: lines.length > 0 && lines.length < ps.length,
  }
}
