import {
  isStockReference,
  day,
  priceKey,
  verifiedCoin,
  type Position,
  type Snapshot,
} from '../shared/model.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { contractKey } from './markets.ts'
import { ids, request } from './providers.ts'
import { stockSeries } from './stock-history.ts'

export type EntryPrice = { price: number; quotedAt: number; source: string }
const valid = (n: number) => Number.isFinite(n) && n > 0
const minute = 60000,
  hour = 60 * minute
// Never price an unknown contract from the spelling of its ticker.
export function trustedTicker(p: Position) {
  if (p.assetClass === 'stock')
    return p.xStockMint && !isStockReference(p) && /^[A-Z0-9.]{1,20}x$/.test(p.symbol) ? p.symbol : undefined
  if (p.market && /^(Kraken|Coinbase):[A-Z0-9]{1,18}$/.test(p.market)) return p.market.split(':')[1]
  if (/^[A-Z0-9]{1,18}$/.test(p.symbol) && Object.hasOwn(ids, p.symbol) && verifiedCoin(p) === ids[p.symbol])
    return p.symbol
}
export async function entryPrice(
  p: Position,
  at: number,
  history: Snapshot[],
  cache: MarketCache,
  signal: AbortSignal,
): Promise<EntryPrice | undefined> {
  if (!valid(at) || at > Date.now() + 60000 || signal.aborted) return
  const key = priceKey(p)
  const saved = history.findLast((h) => h.at <= at && at - h.at <= 5 * minute && valid(h.prices[key]))
  if (saved) return { price: saved.prices[key], quotedAt: saved.at, source: 'Saved price' }
  if (isStockReference(p)) {
    const now = Date.now()
    const width = now - at <= 4 * day ? day : now - at <= 30 * day ? 30 * day : 730 * day
    const bars = await stockSeries(p, cache, width, now).catch(() => [])
    const bar = bars.findLast((b) => b[0] <= at && at - b[0] <= 4 * day)
    if (bar) return { price: bar[1], quotedAt: bar[0], source: 'Underlying stock' }
    return
  }
  const ticker = trustedTicker(p)
  const coin = verifiedCoin(p)
  const id = coin && /^[a-z0-9._-]{1,128}$/.test(coin) ? 'coingecko:' + coin : contractKey(p)
  if (!ticker && !id) return
  const start = Math.floor(at / minute) * minute
  const get = (url: string) =>
    request(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) }).catch(() => null)
  const result = await cachedFeed(
    cache,
    'receipt/' + (id ?? ticker) + '/' + start,
    async () => {
      if (ticker) {
        const params = new URLSearchParams({
          granularity: '60',
          start: new Date(start - 2 * minute).toISOString(),
          end: new Date(start + minute).toISOString(),
        })
        const rows = p.xStockMint
          ? []
          : await get('https://api.exchange.coinbase.com/products/' + ticker + '-USD/candles?' + params)
        if (Array.isArray(rows)) {
          const bar = rows
            .filter(
              (b) =>
                Array.isArray(b) &&
                Number(b[0]) * 1000 <= start &&
                start - Number(b[0]) * 1000 <= 2 * minute &&
                valid(Number(b[3])),
            )
            .sort((a, b) => b[0] - a[0])[0]
          if (bar) return { price: Number(bar[3]), quotedAt: Number(bar[0]) * 1000, source: 'Coinbase' }
        }
        const interval = [1, 5, 15, 30, 60].find((i) => Date.now() - start <= i * minute * 715)
        if (interval && !signal.aborted) {
          const pair = (ticker === 'BTC' ? 'XBT' : ticker === 'DOGE' ? 'XDG' : ticker) + 'USD'
          const r = await get(
            'https://api.kraken.com/0/public/OHLC?pair=' +
              pair +
              (p.xStockMint ? '&asset_class=tokenized_asset' : '') +
              '&interval=' +
              interval +
              '&since=' +
              (start / 1000 - interval * 120),
          )
          const list = Object.values(r?.result ?? {}).find(Array.isArray)
          const bar = list?.find(
            (b) =>
              Array.isArray(b) &&
              Number(b[0]) * 1000 <= start &&
              start - Number(b[0]) * 1000 < interval * minute &&
              valid(Number(b[1])),
          )
          if (bar) return { price: Number(bar[1]), quotedAt: Number(bar[0]) * 1000, source: 'Kraken' }
        }
      }
      if (id && !signal.aborted) {
        const data = await get(
          'https://coins.llama.fi/prices/historical/' + Math.floor(start / 1000) + '/' + id,
        )
        const row = data?.coins?.[id],
          price = Number(row?.price),
          quotedAt = Number(row?.timestamp) * 1000
        if (
          valid(price) &&
          valid(quotedAt) &&
          Math.abs(quotedAt - start) <= hour &&
          Number(row.confidence ?? 1) >= 0.5
        )
          return { price, quotedAt, source: 'DefiLlama' }
      }
      return null
    },
    day,
    120000,
  )
  if (result && Math.abs(result.quotedAt - at) <= hour) return result
}
