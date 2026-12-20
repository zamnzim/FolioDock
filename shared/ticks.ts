import {
  holdingKey,
  assetTotals,
  meetsMinimum,
  positionKind,
  snapshot,
  type Account,
  type Portfolio,
  type Position,
} from './model.ts'

export type Tick = { market: string; price: number; change?: number; at: number }
export type TickFrame = { ticks: Tick[]; connected: string[]; retrying: string[]; at: number }

// The backend assigns a market only after matching a real USD product,
// including the deployment for on-chain tokens. Never match by display name.
export function marketOf(p: Position) {
  if (p.manual || p.pool || p.aggregate || p.rawQuantity != null || p.assetClass === 'nft' || !p.market)
    return
  if (p.assetClass === 'stock') {
    if (
      p.xStockMint &&
      p.priceSource === 'Kraken' &&
      p.market === 'Kraken:' + p.symbol &&
      /^[A-Z0-9.]{1,20}x$/.test(p.symbol)
    )
      return p.market
    return
  }
  if (/^(Coinbase|Kraken):[A-Z0-9]{1,20}$/.test(p.market) && p.market.startsWith(p.priceSource + ':'))
    return p.market
}

export function revalue<T extends Portfolio>(base: T, ticks: Map<string, Tick>, now: number): T {
  let latest = 0
  let accounts: Account[] = base.accounts.map((account) => ({
    ...account,
    positions: account.positions.map((p) => {
      const market = marketOf(p)
      const tick = market && ticks.get(market)
      if (!tick || tick.at < now - 15_000 || !Number.isFinite(tick.price) || tick.price <= 0) return p
      latest = Math.max(latest, tick.at)
      const change =
        tick.change ??
        (p.price && p.change != null ? (tick.price / p.price) * (100 + p.change) - 100 : p.change)
      return { ...p, price: tick.price, change }
    }),
  }))
  if (!latest) return base
  const min = base.minimumUsd ?? 0
  if (min) {
    const totals = assetTotals(accounts)
    accounts = accounts.map((a) => ({
      ...a,
      positions: a.positions.filter(
        (p) =>
          p.assetClass === 'nft' ||
          positionKind(p) !== 'asset' ||
          meetsMinimum(totals.get(holdingKey(p))!, min),
      ),
    }))
  }
  // Replace only the current chart point. Always start from the server's
  // unmodified view, so a price recovery can reverse a threshold crossing.
  const at = Math.max(latest, base.pricesUpdated ?? 0, base.history.at(-1)?.at ?? 0)
  const point = snapshot(accounts, at)
  delete point.components
  const history = base.history.slice()
  if (Math.floor((history.at(-1)?.at ?? 0) / 300_000) === Math.floor(at / 300_000)) history.pop()
  history.push(point)
  return { ...base, accounts, pricesUpdated: at, history }
}
