import { priceKey, day, isStockReference, type Position } from '../shared/model.ts'
import { monitor } from './health.ts'
import { prices, type MarketCache } from './markets.ts'
import { record, type State } from './store.ts'

// Quote updates share the public feeds with full syncs. They do not read
// wallet balances or private exchange accounts, or write to the volume.
export function livePrices(feeds: MarketCache) {
  let current: { base: State; view: State; checked: number } | undefined
  let pending: Promise<void> | undefined
  let lastFallback = 0
  const read = (base: State) => (current?.base === base ? current.view : base)
  async function update(base: State, full: boolean) {
    const previous = read(base)
    const view: State = {
      ...previous,
      accounts: structuredClone(previous.accounts),
      history: previous.history.map((point) => ({ ...point })),
    }
    const targets = view.accounts
      .flatMap((a) => a.positions)
      .filter(
        (p) =>
          !p.manual &&
          !p.pool &&
          !p.aggregate &&
          p.rawQuantity == null &&
          (p.assetClass === 'nft'
            ? !!p.floor
            : !!(
                p.coinId ||
                p.contract ||
                p.chain === 'GoChain' ||
                p.chain === 'Expanse' ||
                p.chain === 'Coinbase' ||
                p.chain === 'Kraken'
              )),
      )
    const quotes: Position[] = targets.map((p) => ({
      ...p,
      price: null,
      priceSource: undefined,
      change: undefined,
    }))
    const lastSync = Math.max(0, ...base.accounts.map((a) => a.updated ?? 0))
    const primaryOnly = !full && Date.now() - Math.max(lastFallback, lastSync) < 120_000
    await monitor(view, () =>
      prices(quotes, view.keys, feeds, primaryOnly, view.history, view.primaryPriceSource),
    )
    if (!primaryOnly) lastFallback = Date.now()
    const now = Date.now()
    const yesterday = view.history.find((p) => p.at >= now - day && p.at < now - day + 3600000)
    let refreshed = false
    for (const [i, quote] of quotes.entries()) {
      const item = targets[i]
      if (quote.price == null || !Number.isFinite(quote.price)) {
        if (
          (!primaryOnly && item.xStockMint && item.priceSource) ||
          (isStockReference(item) && !item.xStockMint)
        )
          item.priceSource = 'Previous ' + item.priceSource!.replace(/^Previous /, '')
        continue
      }
      const before = yesterday?.prices[priceKey(quote)]
      if (quote.xStockMint) {
        item.xStockMint = quote.xStockMint
        item.stockBaseline = quote.stockBaseline
        if (isStockReference(item) !== isStockReference(quote)) delete item.change
      }
      if (isStockReference(quote)) {
        item.assetClass = quote.assetClass
        item.name = quote.name
        item.symbol = quote.symbol
        item.logo = quote.logo
        item.stockMultiplier = quote.stockMultiplier
        item.stockBaseline = quote.stockBaseline
        item.change = quote.change
      } else if (quote.change != null) item.change = quote.change
      else if (before && before > 0) item.change = (quote.price / before - 1) * 100
      else if (item.price && item.change != null)
        item.change = (quote.price / item.price) * (100 + item.change) - 100
      item.market = quote.market
      item.price = quote.price
      item.priceSource = quote.priceSource
      refreshed = true
    }
    if (refreshed) {
      view.pricesUpdated = now
      record(view, now)
    }
    current = { base, view, checked: now }
  }
  return {
    read,
    async refresh(base: State, full = false) {
      if (pending) {
        if (!full) return pending
        await pending
      }
      if (!full && current?.base === base && Date.now() - current.checked < 12_000) return
      pending = update(base, full).finally(() => {
        pending = undefined
      })
      return pending
    },
  }
}
