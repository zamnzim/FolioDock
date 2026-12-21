import {
  day,
  isStockReference,
  positionKind,
  priceKey,
  verifiedCoin,
  holdingKey,
  type Position,
  type Snapshot,
} from '../shared/model.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { request } from './providers.ts'

const hour = 3600000
const valid = (n: number) => Number.isFinite(n) && n > 0
const hasChange = (p: Position) => p.change != null && Number.isFinite(p.change) && p.change > -100
const get = (url: string) => request(url, { signal: AbortSignal.timeout(4300) }).catch(() => null)
function compare(p: Position, baseline: number) {
  if (!valid(baseline) || p.price == null || !valid(p.price)) return
  const change = 100 * (p.price / baseline - 1)
  if (Number.isFinite(change) && change > -100) p.change = change
}

// Request public history in batches and cache each ID separately, so two
// portfolios with overlapping assets do not repeat the same lookup.
export async function historical(
  ids: string[],
  cache: MarketCache,
  cutoff: number,
  range = '24h',
  gap = hour,
) {
  const prices = new Map<string, number>()
  const when = Math.floor(cutoff / 300000) * 300
  for (let i = 0; i < ids.length && i < 245; i += 35) {
    const batch = ids.slice(i, i + 35)
    const key = (id: string) => 'token-history/' + range + '/' + id
    const missing = batch.filter((id) => (cache.get(key(id))?.until ?? 0) <= Date.now())
    const response = missing.length
      ? get('https://coins.llama.fi/prices/historical/' + when + '/' + missing.join(','))
      : undefined
    await Promise.all(
      batch.map(async (id) => {
        const bar = await cachedFeed(
          cache,
          key(id),
          async () => {
            const item = (await response)?.coins?.[id]
            const value = Number(item?.price),
              at = Number(item?.timestamp) * 1000
            if (
              !valid(value) ||
              !valid(at) ||
              Math.abs(at - cutoff) > gap ||
              Number(item?.confidence ?? 1) < 0.5
            )
              return null
            return { value, at }
          },
          Math.min(gap / 2, 300000),
          120000,
        )
        if (bar && Math.abs(bar.at - cutoff) <= gap) prices.set(id, bar.value)
      }),
    )
  }
  return prices
}
async function exchangeOpen(market: string, cache: MarketCache, cutoff: number) {
  return cachedFeed(
    cache,
    'open/' + market,
    async () => {
      const [exchange, symbol] = market.split(':')
      if (exchange === 'Coinbase') {
        const stats = await get('https://api.exchange.coinbase.com/products/' + symbol + '-USD/stats')
        return valid(Number(stats?.open)) ? Number(stats.open) : null
      }
      // Kraken's Ticker open is midnight UTC. Use the five-minute bar
      // containing the 24h comparison time instead.
      const pair = (symbol === 'BTC' ? 'XBT' : symbol === 'DOGE' ? 'XDG' : symbol) + 'USD'
      const since = Math.floor(cutoff / 300000) * 300 - 300
      const data = await get(
        'https://api.kraken.com/0/public/OHLC?pair=' +
          pair +
          (symbol.endsWith('x') ? '&asset_class=tokenized_asset' : '') +
          '&interval=5&since=' +
          since,
      )
      const bars = Object.values(data?.result ?? {}).find(Array.isArray)
      if (!bars) return null
      const bar = bars.find(
        (row) =>
          Array.isArray(row) && Number(row[0]) * 1000 <= cutoff && Number(row[0]) * 1000 + 300000 > cutoff,
      )
      return valid(Number(bar?.[1])) ? Number(bar[1]) : null
    },
    300000,
    120000,
  )
}

export async function tokenChanges(
  ps: Position[],
  history: Snapshot[],
  cache: MarketCache,
  primaryOnly: boolean,
  contractKey: (p: Position) => string | undefined,
  now = Date.now(),
) {
  const tokens = ps.filter(
    (p) =>
      !p.manual &&
      (!p.assetClass || p.assetClass === 'token' || (!!p.xStockMint && !isStockReference(p))) &&
      ((!p.protocol && (positionKind(p) === 'asset' || !!p.liquidStaking)) || !!p.defiToken) &&
      p.price != null &&
      valid(p.price) &&
      p.quantity !== 0,
  )
  const cutoff = now - day
  const points = history
    .filter((s) => Math.abs(s.at - cutoff) <= hour)
    .sort((a, b) => Math.abs(a.at - cutoff) - Math.abs(b.at - cutoff))
  const known = new Map<string, number>()
  for (const p of tokens) {
    if (hasChange(p)) {
      known.set(holdingKey(p), p.price! / (1 + p.change! / 100))
      continue
    }
    delete p.change
    const k = priceKey(p)
    const saved = points.find((s) => valid(s.prices[k]))?.prices[k]
    if (saved) {
      compare(p, saved)
      known.set(holdingKey(p), saved)
    }
  }
  for (const p of tokens) if (!hasChange(p)) compare(p, known.get(holdingKey(p)) ?? 0)
  if (primaryOnly) return
  const lookup = new Map<Position, string>()
  for (const p of tokens) {
    if (hasChange(p)) continue
    const coin = verifiedCoin(p)
    const id = coin && /^[a-z0-9._-]{1,120}$/.test(coin) ? 'coingecko:' + coin : contractKey(p)
    if (id) lookup.set(p, id)
  }
  const past = await historical([...new Set(lookup.values())], cache, cutoff)
  for (const [p, id] of lookup) compare(p, past.get(id) ?? 0)
  const markets = new Set(
    tokens
      .filter(
        (p) =>
          !hasChange(p) &&
          p.market &&
          /^(?:(?:Coinbase|Kraken):[A-Z0-9]{1,20}|Kraken:[A-Z0-9.]{1,20}x)$/.test(p.market),
      )
      .map((p) => p.market!),
  )
  const queue = [...markets].slice(0, 12)
  for (let i = 0; i < queue.length; i += 3)
    await Promise.all(
      queue.slice(i, i + 3).map(async (market) => {
        const open = await exchangeOpen(market, cache, cutoff)
        if (open) for (const p of tokens) if (!hasChange(p) && p.market === market) compare(p, open)
      }),
    )
}
