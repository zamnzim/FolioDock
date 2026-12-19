import {
  day,
  priceKey,
  robinhoodPriceSource,
  stockPriceSource,
  type Position,
  type Snapshot,
} from '../shared/model.ts'
import { stockMint } from './xstocks.ts'
import { stocks } from './tokens.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { request, ProviderError } from './providers.ts'
import { report } from './health.ts'
import overrides from './stock-listings.json' with { type: 'json' }

type Baseline = NonNullable<Position['stockBaseline']>
type Bar = { at: number; price: number }
type Series = { bars: Bar[]; splits: number[] }
const hour = 3_600_000
const pauses = new WeakMap<MarketCache, number>()
// Exceptions from the issuer's public Solana asset directory, keyed by
// verified issue. Most USD listings just drop the final lowercase x.
const listings = new Map(Object.entries(overrides))
function listing(mint: string) {
  const symbol = stocks.get(mint)?.[0]
  if (!symbol) return
  return listings.get(symbol) ?? (/^[A-Z]{1,6}x$/.test(symbol) ? [symbol.slice(0, -1), 'USD'] : undefined)
}

function localBaseline(ps: Position[], history: Snapshot[], cutoff: number) {
  const keys = new Set(ps.map(priceKey))
  let closest: Baseline | undefined
  let distance = hour
  for (const point of history) {
    const gap = Math.abs(point.at - cutoff)
    if (gap > distance) continue
    for (const key of keys) {
      const price = point.prices[key]
      if (!Number.isFinite(price) || price <= 0) continue
      closest = {
        price,
        at: point.at,
        source: ps[0].priceSource === robinhoodPriceSource ? 'Robinhood' : 'Jupiter',
      }
      distance = gap
      break
    }
  }
  return closest
}

type Chart = {
  meta?: { symbol?: string; currency?: string; instrumentType?: string; dataGranularity?: string }
  timestamp?: number[]
  indicators?: { quote?: { close?: (number | null)[] }[] }
  events?: { splits?: Record<string, { date: number }> }
}
const widths = { '1m': 60000, '5m': 300000, '1h': hour, '1d': day }
type Width = keyof typeof widths
function parse(chart: Chart | undefined, ticker: string, currency: string, width: Width): Series | null {
  const meta = chart?.meta
  const pence = currency === 'GBP' && (meta?.currency === 'GBp' || meta?.currency === 'GBX')
  const closes = chart?.indicators?.quote?.[0]?.close
  if (
    meta?.symbol?.toUpperCase() !== ticker ||
    meta.dataGranularity !== width ||
    (!pence && meta.currency !== currency) ||
    (ticker.endsWith('=X')
      ? meta.instrumentType !== 'CURRENCY'
      : !['EQUITY', 'ETF'].includes(meta.instrumentType ?? '')) ||
    !Array.isArray(chart?.timestamp) ||
    !Array.isArray(closes) ||
    closes.length !== chart.timestamp.length
  )
    return null
  const bars: Bar[] = []
  for (const [i, time] of chart.timestamp.entries()) {
    const price = closes[i]
    // Timestamps mark the start of the interval.
    if (Number.isSafeInteger(time) && price != null && Number.isFinite(price) && price > 0)
      bars.push({ at: time * 1000 + widths[width], price: pence ? price / 100 : price })
  }
  const splits = Object.values(chart.events?.splits ?? {}).map((s) => s.date * 1000)
  return bars.length ? { bars, splits } : null
}

function series(cache: MarketCache, ticker: string, currency: string, width: Width = '5m', span = '5d') {
  const url =
    'https://query1.finance.yahoo.com/v8/finance/chart/' +
    encodeURIComponent(ticker) +
    '?range=' +
    span +
    '&interval=' +
    width +
    '&includePrePost=true&events=splits'
  return cachedFeed(
    cache,
    url,
    async () => {
      if ((pauses.get(cache) ?? 0) > Date.now()) return null
      try {
        const data = await request(url, {
          headers: {
            'User-Agent': 'FolioDock (https://github.com/zamnzim/FolioDock)',
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(3500),
        })
        const result = parse(data.chart?.result?.[0], ticker, currency, width)
        if (!result) report('Yahoo Finance', 'Missing or incompatible stock history.')
        return result
      } catch (e) {
        if (e instanceof ProviderError && (!e.status || [403, 429].includes(e.status) || e.status >= 500))
          pauses.set(cache, Date.now() + 300_000)
        return null
      }
    },
    width === '1m' ? 60_000 : width === '1h' ? hour : 6 * hour,
    300_000,
  )
}

export async function stockSeries(
  p: Position,
  cache: MarketCache,
  length: number,
  now: number,
): Promise<[number, number][]> {
  const robinhood = p.priceSource === robinhoodPriceSource
  const mint = stockMint(p)
  const pair =
    robinhood && p.stockMultiplier && /^[A-Z0-9.]{1,15}$/.test(p.symbol)
      ? [p.symbol.replaceAll('.', '-'), 'USD']
      : mint
        ? listing(mint)
        : undefined
  if (!pair || p.manual || ![stockPriceSource, robinhoodPriceSource].includes(p.priceSource ?? '')) return []
  const [ticker, currency] = pair
  const width: Width = length <= hour ? '1m' : length <= day ? '5m' : length <= day * 30 ? '1h' : '1d'
  const span = width === '1m' || width === '5m' ? '5d' : width === '1h' ? '3mo' : '2y'
  const chart = await series(cache, ticker, currency, width, span)
  if (!chart) return []
  const fx = currency === 'USD' ? null : await series(cache, currency + 'USD=X', 'USD', width, span)
  const split = Math.max(0, ...chart.splits)
  const out: [number, number][] = []
  for (const bar of chart.bars) {
    if (bar.at <= split || bar.at > now || bar.at < now - length - 4 * day) continue
    const rate = currency === 'USD' ? 1 : previousBar(fx, bar.at, now)?.price
    if (rate) out.push([bar.at, bar.price * rate * (robinhood ? p.stockMultiplier! : 1)])
  }
  return out.slice(-720)
}
function previousBar(series: Series | null, cutoff: number, now: number) {
  if (!series) return
  let last: Bar | undefined
  for (const bar of series.bars) {
    if (bar.at <= cutoff && bar.at >= cutoff - 4 * day && (!last || bar.at > last.at)) last = bar
  }
  if (!last || series.splits.some((at) => at > last.at && at <= now)) return
  return last
}

async function underlying(
  mint: string,
  cache: MarketCache,
  cutoff: number,
  now: number,
  stock: Position,
): Promise<Baseline | undefined> {
  const robinhood = stock.priceSource === robinhoodPriceSource
  const market = robinhood ? [stock.symbol.replaceAll('.', '-'), 'USD'] : listing(mint)
  if (!market) return
  const [ticker, currency] = market
  const bar = previousBar(await series(cache, ticker, currency), cutoff, now)
  if (!bar) return
  const fx =
    currency === 'USD' ? 1 : previousBar(await series(cache, currency + 'USD=X', 'USD'), cutoff, now)?.price
  if (!fx) return
  return {
    price: bar.price * fx * (robinhood ? stock.stockMultiplier! : 1),
    at: bar.at,
    source: 'Yahoo Finance',
  }
}

// Only the comparison leg may use an underlying equity/ETF chart. The
// current quote stays with its issuer-specific reference provider.
export async function stockChanges(
  ps: Position[],
  history: Snapshot[],
  cache: MarketCache,
  now = Date.now(),
) {
  const groups = new Map<string, Position[]>()
  for (const p of ps) {
    if (
      (p.priceSource !== stockPriceSource && p.priceSource !== robinhoodPriceSource) ||
      p.manual ||
      p.pool ||
      p.aggregate ||
      p.assetClass === 'nft' ||
      p.rawQuantity != null
    )
      continue
    const mint =
      p.priceSource === robinhoodPriceSource && p.contract && p.stockMultiplier
        ? 'robinhood:' + p.contract
        : stockMint(p)
    if (!mint) continue
    delete p.change
    delete p.stockBaseline
    if (!p.price || p.price <= 0) continue
    if (!groups.has(mint)) groups.set(mint, [])
    groups.get(mint)!.push(p)
  }
  const cutoff = now - day
  const entries = Array.from(groups)
  for (let i = 0; i < entries.length; i += 4) {
    await Promise.all(
      entries.slice(i, i + 4).map(async ([mint, positions]) => {
        const baseline =
          localBaseline(positions, history, cutoff) ??
          (await underlying(mint, cache, cutoff, now, positions[0]))
        if (!baseline) return
        for (const p of positions) {
          const change = (p.price! / baseline.price - 1) * 100
          if (!Number.isFinite(change) || change <= -100) continue
          p.change = change
          p.stockBaseline = baseline
        }
      }),
    )
  }
}
