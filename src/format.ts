import { tradingPositions, entrySummary } from '../shared/performance.ts'
import { locationsOf } from '../shared/locations.ts'
import {
  dailyPnL,
  isKrakenEarn,
  priceKey,
  positionKind,
  holdingKey,
  value,
  day,
  sum,
  type Account,
  type Position,
  type Snapshot,
} from '../shared/model.ts'

export function money(x: number | null | undefined, compact = false) {
  if (x == null || !Number.isFinite(x)) return '—'
  return x.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: compact ? 1 : x !== 0 && Math.abs(x) < 1 ? 6 : 2,
    minimumFractionDigits: compact ? 0 : 2,
    notation: compact ? 'compact' : 'standard',
  })
}
export const quantity = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 8 })
export const percent = (x: number, digits = 2) => Math.abs(x).toFixed(digits) + '%'
export function stakingRate(p: Position) {
  if (isKrakenEarn(p) || p.aprEstimate) {
    const range = p.aprEstimate
    const rate =
      range &&
      (range.low === range.high ? range.low.toFixed(2) : range.low.toFixed(2) + '–' + range.high.toFixed(2))
    return { label: 'Est. APR', value: rate ? rate + '%' : undefined, unit: 'APR' }
  }
  return {
    label: p.apySource ? 'Est. APY' : 'APY',
    value: p.apy == null ? undefined : p.apy.toFixed(2) + '%',
    unit: 'APY',
  }
}
export function isVault(p: Position) {
  return (
    positionKind(p) === 'defi' &&
    !p.pool &&
    (!!p.vaultId ||
      /vault|earn|private credit/i.test(p.category ?? '') ||
      (!!p.manual && (!!p.poolName || p.earned != null)))
  )
}

export function earnedValue(p: Position) {
  if (p.earned == null) return
  const price = p.underlying?.price ?? (p.price == null ? undefined : p.price / (p.underlying?.perShare ?? 1))
  const usd = price == null || p.aggregate ? undefined : p.earned * price
  const tokens =
    p.earned.toLocaleString('en-US', { maximumFractionDigits: 9 }) + ' ' + (p.underlying?.symbol ?? p.symbol)
  return { tokens, usd }
}

export function yieldStats(positions: Position[]) {
  let principal = 0,
    apyIncome = 0,
    aprIncome = 0,
    aprCount = 0,
    covered = 0
  for (const p of positions) {
    const balance = value(p)
    if (!Number.isFinite(balance) || balance <= 0 || p.partialPool) continue
    if (p.apy != null && Number.isFinite(p.apy)) {
      apyIncome += (balance * p.apy) / 100
      principal += balance
    } else if (p.aprEstimate && Number.isFinite(p.aprEstimate.low + p.aprEstimate.high)) {
      aprIncome += (balance * (p.aprEstimate.low + p.aprEstimate.high)) / 200
      aprCount++
    } else continue
    covered++
  }
  return {
    apy: principal > 0 ? (100 * apyIncome) / principal : undefined,
    yearly: covered ? apyIncome + aprIncome : undefined,
    covered,
    aprCount,
  }
}
export function ago(at?: number) {
  if (!at) return 'Not synced'
  const mins = Math.floor((Date.now() - at) / 60000)
  return mins < 1
    ? 'Just now'
    : mins < 60
      ? mins + 'm ago'
      : mins < 1440
        ? Math.floor(mins / 60) + 'h ago'
        : Math.floor(mins / 1440) + 'd ago'
}
export const assetNames: Record<string, string> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  USDC: 'USD Coin',
  USDT: 'Tether',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  BNB: 'BNB',
  ADA: 'Cardano',
  JUP: 'Jupiter',
  DOGE: 'Dogecoin',
  DOT: 'Polkadot',
  XRP: 'XRP',
  UNI: 'Uniswap',
  AAVE: 'Aave',
  ARB: 'Arbitrum',
}
export function assets(accounts: Account[], history: Snapshot[]) {
  const groups = new Map<string, { account: Account; p: Position }[]>()
  for (const account of accounts)
    for (const p of account.positions) {
      if (positionKind(p) !== 'asset') continue
      const k = holdingKey(p)
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k)!.push({ p, account })
    }
  const closed = accounts.flatMap((a) =>
    a.closed?.length ? tradingPositions([{ ...a, positions: [] }]).map((p) => ({ account: a, p })) : [],
  )
  const recent = history.filter((s) => s.at >= Date.now() - day - 60000)
  return [...groups]
    .map(([id, entries]) => {
      const ps = entries.map((e) => e.p)
      const p = ps.find((x) => x.change != null) ?? ps.find((x) => x.price != null) ?? ps[0]
      const key = priceKey(p)
      const pnl = dailyPnL(ps)
      const transfers = new Set(
        ps.flatMap((p) =>
          (p.basis?.flows ?? []).filter((f) => f.kind === 'transfer' && f.id).map((f) => f.id),
        ),
      )
      const sources = transfers.size
        ? closed.filter((s) => s.p.basis?.flows?.some((f) => f.id && transfers.has(f.id)))
        : []

      const values =
        p.assetClass === 'stock' && !p.manual && p.price == null
          ? []
          : recent.map((s) => s.prices[key]).filter(Number.isFinite)
      return {
        id,
        entries,
        sources,
        average: entrySummary(ps)?.average,
        locations: locationsOf(entries),
        values,
        symbol: p.symbol,
        assetClass: p.assetClass ?? ('token' as const),
        collection: p.collection,
        logo: p.logo,
        priceSource: p.priceSource,
        stockBaseline: p.stockBaseline,
        pnl24h: pnl.covered ? pnl.delta : null,
        name: p.name === p.symbol ? assetNames[p.symbol] || p.name : p.name,
        price: p.price,
        change: ps.length > 1 && pnl.covered && pnl.base > 0 ? (100 * pnl.delta) / pnl.base : p.change,
        partialChange: pnl.covered > 0 && pnl.covered < ps.length,
        quantity: ps.reduce((s, p) => s + p.quantity, 0),
        value: ps.every((p) => p.price == null) ? null : sum(ps),
      }
    })
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity))
}
export type Asset = ReturnType<typeof assets>[number]
