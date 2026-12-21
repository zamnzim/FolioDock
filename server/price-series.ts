import { type Position, type Account, verifiedCoin, positionKind, isStockReference } from '../shared/model.ts'
import {
  duration,
  type WindowName,
  type Sample,
  type Series,
  seriesKey,
  tradingPositions,
} from '../shared/performance.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { request } from './providers.ts'
import { contractKey } from './markets.ts'
import { historical } from './token-history.ts'
import { stockSeries } from './stock-history.ts'

// Use each candle's opening price at its timestamp, never its later close.
const steps: Record<WindowName, [number, number]> = {
  '5m': [1, 1],
  '1h': [1, 1],
  '24h': [5, 5],
  '7d': [60, 60],
  '30d': [240, 360],
  '90d': [240, 1440],
  '1y': [1440, 1440],
}
const get = (url: string) => request(url, { signal: AbortSignal.timeout(3900) })
async function candles(symbol: string, range: WindowName, kraken: boolean, now: number) {
  const minutes = steps[range][kraken ? 0 : 1]
  const step = 60 * minutes
  const start = Math.floor((now - duration[range]) / 1000 / step) * step
  const end = Math.floor(now / 1000)
  let data: unknown[] = []
  if (kraken) {
    const pair = (symbol === 'BTC' ? 'XBT' : symbol === 'DOGE' ? 'XDG' : symbol) + 'USD'
    const r = await get(
      'https://api.kraken.com/0/public/OHLC?pair=' +
        pair +
        (symbol.endsWith('x') ? '&asset_class=tokenized_asset' : '') +
        '&interval=' +
        minutes +
        '&since=' +
        (start - step),
    )
    data = Object.values(r.result ?? {}).find(Array.isArray) ?? []
  } else {
    for (let from = start; from < end; from += step * 295) {
      const params = new URLSearchParams({
        granularity: String(step),
        start: new Date(from * 1000).toISOString(),
        end: new Date(Math.min(end, from + 295 * step) * 1000).toISOString(),
      })
      const rows = await get(
        'https://api.exchange.coinbase.com/products/' + symbol + '-USD/candles?' + params,
      )
      if (Array.isArray(rows)) data.push(...rows)
    }
  }
  const points = new Map<number, number>()
  for (const row of data) {
    if (!Array.isArray(row)) continue
    const at = Number(row[0]),
      price = Number(row[kraken ? 1 : 3])
    if (Number.isSafeInteger(at) && at >= start && at <= end && Number.isFinite(price) && price > 0)
      points.set(at * 1000, price)
  }
  return [...points.entries()].sort((a, b) => a[0] - b[0])
}
async function marketHistory(
  p: Position,
  cache: MarketCache,
  range: WindowName,
  now: number,
): Promise<Sample[]> {
  if (isStockReference(p)) return stockSeries(p, cache, duration[range], now)
  if (!p.market || !/^(?:(?:Coinbase|Kraken):[A-Z0-9]{1,20}|Kraken:[A-Z0-9.]{1,20}x)$/.test(p.market))
    return []
  const [venue, symbol] = p.market.split(':')
  const result = await cachedFeed(
    cache,
    'chart/' + range + '/' + p.market,
    async () => {
      let partial: Sample[] = []
      for (const source of p.xStockMint ? [true] : [venue === 'Kraken', venue !== 'Kraken']) {
        const rows = await candles(symbol, range, source, now).catch(() => [])
        if (rows.length && rows[0][0] <= now - duration[range] + 60000) return rows
        if (rows.length > partial.length) partial = rows
      }
      return partial.length ? partial : null
    },
    Math.min(duration[range] / 10, 300000),
    60000,
  )
  return result ?? []
}

// Restrict lookups to actual portfolio holdings. Requests to public providers
// contain only market names, time ranges and verified asset IDs.
export async function priceSeries(
  accounts: Account[],
  requested: string[],
  range: WindowName,
  cache: MarketCache,
  now = Date.now(),
) {
  const wanted = new Set(requested)
  const ps = [...accounts.flatMap((a) => a.positions), ...tradingPositions(accounts)]
  const allowed = new Map<string, Position>()
  for (const p of ps) {
    const key = seriesKey(p)
    if (
      !wanted.has(key) ||
      p.manual ||
      p.assetClass === 'nft' ||
      (positionKind(p) !== 'asset' && !p.basis && !p.liquidStaking && !p.defiToken)
    )
      continue
    allowed.set(key, p)
  }
  const out: Series = Object.create(null)
  const missing = new Map<string, string>()
  const items = [...allowed]
  for (let i = 0; i < items.length; i += 4) {
    await Promise.all(
      items.slice(i, i + 4).map(async ([key, p]) => {
        const bars = await marketHistory(p, cache, range, now).catch(() => [])
        out[key] = bars
        if (isStockReference(p) || (bars.length && bars[0][0] <= now - duration[range] + 60000)) return
        const id = verifiedCoin(p)
        const name = id && /^[a-z0-9._-]{1,120}$/.test(id) ? 'coingecko:' + id : contractKey(p)
        if (name) missing.set(key, name)
      }),
    )
  }
  if (missing.size) {
    const start = now - duration[range]
    const values = await historical(
      [...new Set(missing.values())],
      cache,
      start,
      range,
      Math.min(3600000, duration[range] / 5),
    )
    for (const [key, id] of missing) {
      const price = values.get(id)
      if (price) out[key].unshift([start, price])
    }
  }
  return out
}
