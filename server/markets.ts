import { tokenChanges } from './token-history.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { robinhoodStocks } from './robinhood.ts'
import { stockChanges } from './stock-history.ts'
export type { MarketCache } from './market-cache.ts'
import { stripAddress, stockPriceSource, type Position, type Snapshot } from '../shared/model.ts'
import { coin, request, type Keys } from './providers.ts'
import { poolValue } from './pools.ts'
import { contracts, mints, stocks } from './tokens.ts'
import { stockMint, clearSwapQuote } from './xstocks.ts'
import { report } from './health.ts'

const positive = (v: unknown) =>
  (typeof v === 'number' || typeof v === 'string') && Number.isFinite(Number(v)) && Number(v) > 0
function apply(p: Position, provider: string, price: unknown, change?: unknown) {
  if (!positive(price)) return
  if (p.price == null) {
    p.price = Number(price)
    p.priceSource = provider
  }
  if (p.change == null && typeof change === 'number' && Number.isFinite(change)) p.change = change
}
async function get(url: string, headers: Record<string, string> = {}) {
  const read = (h: Record<string, string>) => request(url, { headers: h, signal: AbortSignal.timeout(4500) })
  try {
    return await read(headers)
  } catch (e) {
    if (
      [401, 403].includes((e as { status: number }).status) &&
      Object.keys(headers).length &&
      ['api.coingecko.com', 'api.jup.ag'].includes(new URL(url).hostname)
    )
      return read({}).catch(() => null)
    return null
  }
}
function groups<T>(list: T[], size: number) {
  const result: T[][] = []
  for (let i = 0; i < list.length; i += size) result.push(list.slice(i, i + size))
  return result
}
const unique = (ids: string[]) => [...new Set(ids)]
const networkNames: Record<string, string> = {
  'robinhood chain': 'robinhood',
  robinhood: 'robinhood',
  'robinhood-chain': 'robinhood',
  solana: 'solana',
  ethereum: 'ethereum',
  eth: 'ethereum',
  base: 'base',
  arbitrum: 'arbitrum',
  arb: 'arbitrum',
  'op mainnet': 'optimism',
  optimism: 'optimism',
  op: 'optimism',
  polygon: 'polygon',
  matic: 'polygon',
  'bnb chain': 'bsc',
  bsc: 'bsc',
  'avalanche c-chain': 'avax',
  avax: 'avax',
  avalanche: 'avax',
  zksync: 'era',
  scroll: 'scroll',
  linea: 'linea',
  celo: 'celo',
  fantom: 'fantom',
  gnosis: 'xdai',
  xdai: 'xdai',
  'gnosis chain': 'xdai',
}
export function contractKey(p: Position) {
  if (!p.contract) return
  const network = networkNames[p.chain.toLowerCase()]
  if (!network) return
  if (network === 'solana')
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.contract) ? 'solana:' + p.contract : undefined
  if (/^0x[0-9a-f]{40}$/i.test(p.contract)) return network + ':' + p.contract.toLowerCase()
}

// A Jupiter stock reference is per displayed share. Scale raw Helius
// balances once, never the reference price or already scaled RPC balances.
function scaleStock(ps: Position[], multiplier: unknown) {
  if (!positive(multiplier)) return
  for (const p of ps) {
    if (p.rawQuantity == null) continue
    const quantity = p.rawQuantity * Number(multiplier)
    if (!Number.isFinite(quantity)) continue
    p.quantity = quantity
    delete p.rawQuantity
  }
}

type StockPositions = Map<string, Position[]>
async function shareMultipliers(holdings: StockPositions) {
  const outstanding = [...holdings].filter(([, ps]) => ps.some((p) => p.rawQuantity != null))
  for (const batch of groups(outstanding, 4).slice(0, 6)) {
    await Promise.all(
      batch.map(async ([mint, ps]) => {
        const symbol = stocks.get(mint)![0]
        const units = await get(
          'https://api.xstocks.fi/api/v2/public/assets/' +
            encodeURIComponent(symbol) +
            '/multiplier?network=Solana',
        )
        scaleStock(ps, units?.currentMultiplier)
      }),
    )
  }
}

// All positions in an issue share one lookup, including Kraken and EVM.
// Never use usdPrice, usdPricePrescaled or priceChange24h for an xStock.
type JupiterStock = {
  stockData?: { id?: string; price?: unknown }
  scaledUiConfig?: { multiplier?: unknown; newMultiplier?: unknown; newMultiplierEffectiveAt?: string }
}
function stockReference(positions: Position[], item?: JupiterStock) {
  const scale = item?.scaledUiConfig
  if (scale)
    scaleStock(
      positions,
      Date.parse(scale.newMultiplierEffectiveAt ?? '') <= Date.now() ? scale.newMultiplier : scale.multiplier,
    )
  const data = item?.stockData
  if (!data || !positive(data.price) || (data.id != null && data.id !== 'xstocks')) {
    report('Jupiter', 'Underlying price unavailable for one or more xStocks.')
    return
  }
  for (const p of positions) {
    p.price = Number(data.price)
    p.priceSource = stockPriceSource
    delete p.change
    delete p.stockBaseline
  }
}

// Preserve the case of Solana mints. A ticker alone must never identify an
// arbitrary on-chain token, including one with the same symbol as an xStock.
async function jupiter(ps: Position[], holdings: StockPositions, keys: Keys, quotesOnly = false) {
  const sol = ps.filter(
    (p) =>
      p.chain === 'Solana' &&
      contractKey(p) &&
      (p.price == null || p.rawQuantity != null || (!p.coinId && !exchangeSource(p))),
  )
  const mints = [...holdings.keys(), ...unique(sol.map((p) => p.contract!)).slice(0, 300)]
  const headers: Record<string, string> = keys.Jupiter ? { 'x-api-key': keys.Jupiter.key } : {}
  // Limit the load from wallets containing large volumes of unsolicited tokens.
  const batches = groups(mints, 50)
  let last = 0
  async function read(path: string) {
    const wait = last + (keys.Jupiter ? 1050 : 2050) - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    last = Date.now()
    return get('https://api.jup.ag/' + path, headers)
  }
  for (const batch of batches) {
    const q = await read('price/v3?ids=' + batch.join(','))
    if (!q) break
    for (const mint of batch) {
      const positions = holdings.get(mint)
      if (positions) stockReference(positions, q[mint])
    }
    for (const p of sol) {
      if (!batch.includes(p.contract!)) continue
      const item = q?.[p.contract!]
      apply(p, 'Jupiter', item?.usdPrice, item?.priceChange24h)
    }
    if (quotesOnly) continue
    const missing = batch.filter(
      (mint) => !holdings.has(mint) && sol.some((p) => p.contract === mint && !p.coinId),
    )
    if (!missing.length) continue
    const rows = await read('tokens/v2/search?query=' + missing.join(','))
    if (!Array.isArray(rows)) break
    for (const p of sol) {
      if (!missing.includes(p.contract!)) continue
      const t = rows.find((r) => r?.id === p.contract)
      if (!t) continue
      if (t.symbol) p.symbol = String(t.symbol).slice(0, 32)
      if (t.name) p.name = String(t.name).slice(0, 100)
      const icon = /^https:\/\/static\.datapi\.jup\.ag\/token-icons\/([a-f0-9]{64}\.webp)$/.exec(t.icon)
      if (icon) p.logo = 'jupiter/' + icon[1]
      apply(p, 'Jupiter', t.usdPrice, t.stats24h?.priceChange)
    }
  }
}

function feed(url: string, cache: MarketCache, ttl = 14000) {
  return cachedFeed(cache, url, () => get(url), ttl)
}

const legacy: Record<string, string> = {
  BTC: 'XXBTZUSD',
  ETH: 'XETHZUSD',
  LTC: 'XLTCZUSD',
  XRP: 'XXRPZUSD',
  XLM: 'XXLMZUSD',
  DOGE: 'XDGUSD',
  XMR: 'XXMRZUSD',
  ZEC: 'XZECZUSD',
}
const knownDeployments = new Map<string, string>()
for (const [chain, items] of Object.entries(contracts))
  for (const [address, symbol] of items) {
    const network = (
      { 1: 'ethereum', 137: 'polygon', 8453: 'base', 4663: 'robinhood' } as Record<string, string>
    )[chain]
    knownDeployments.set(network + ':' + address, symbol)
  }
async function deployments(cache: MarketCache) {
  const data = await feed('https://api.exchange.coinbase.com/currencies', cache, 24 * 3600000)
  const symbols = new Map(knownDeployments)
  if (!Array.isArray(data)) return symbols
  for (const item of data) {
    if (!/^[A-Z0-9]{2,20}$/.test(item?.id) || !Array.isArray(item.supported_networks)) continue
    for (const net of item.supported_networks) {
      const key = contractKey({ chain: String(net?.id), contract: net?.contract_address } as Position)
      if (key) symbols.set(key, item.id)
    }
  }
  return symbols
}
const exchangeSource = (p: Position) => p.priceSource === 'Coinbase' || p.priceSource === 'Kraken'
// Do not use an unrelated ticker for a renamed or thinly listed native coin.
const idOnly = (p: Position) => ['story-2', 'ether-1', 'thunder-token', 'velas'].includes(p.coinId ?? '')
async function exchangePrices(ps: Position[], cache: MarketCache) {
  const symbols = new Map<Position, string>()
  const unresolved: Position[] = []
  for (const p of ps) {
    if ((p.symbol === 'USD' && !p.contract) || idOnly(p)) continue
    if (p.contract) {
      const known = knownDeployments.get(contractKey(p) ?? '')
      if (known) symbols.set(p, known)
      else if (p.chain === 'Solana' && Object.hasOwn(mints, p.contract)) symbols.set(p, mints[p.contract][0])
      else if (contractKey(p)) unresolved.push(p)
    } else if (p.coinId || p.chain === 'Coinbase' || p.chain === 'Kraken') symbols.set(p, p.symbol)
  }
  if (unresolved.length) {
    const directory = await deployments(cache)
    for (const p of unresolved) {
      const ticker = directory.get(contractKey(p)!)
      if (!ticker) continue
      symbols.set(p, ticker)
      if (p.symbol === stripAddress(p.contract!)) p.symbol = ticker
    }
  }
  if (!symbols.size) return
  const [products, kraken] = await Promise.all([
    feed('https://api.coinbase.com/api/v3/brokerage/market/products?product_type=SPOT&limit=1000', cache),
    feed('https://api.kraken.com/0/public/Ticker', cache),
  ])
  // The brokerage API can mark even BTC-USD as trading_disabled while
  // Coinbase Exchange still publishes trades. Confirm the public market
  // is online before accepting those quotes for this read-only view.
  const wanted = new Set([...symbols.values()].map((s) => s + '-USD'))
  const online = new Set<string>()
  if (
    Array.isArray(products?.products) &&
    products.products.some(
      (t: { product_id?: string; trading_disabled?: boolean }) =>
        t?.product_id && wanted.has(t.product_id) && t.trading_disabled,
    )
  ) {
    const directory = await feed('https://api.exchange.coinbase.com/products', cache, 3600000)
    if (Array.isArray(directory))
      for (const t of directory)
        if (t?.status === 'online' && !t.trading_disabled && !t.cancel_only && t.quote_currency === 'USD')
          online.add(t.id)
  }
  const usd = new Map<string, { price: number; change?: number }>()
  if (Array.isArray(products?.products))
    for (const t of products.products) {
      if (
        !wanted.has(t?.product_id) ||
        (t.trading_disabled && !online.has(t.product_id)) ||
        t.is_disabled ||
        !positive(t.price)
      )
        continue
      const diff = t.price_percentage_change_24h
      usd.set(t.product_id.slice(0, -4), {
        price: Number(t.price),
        change: diff != null && diff !== '' && Number.isFinite(Number(diff)) ? Number(diff) : undefined,
      })
    }
  const missing = new Map<Position, string>()
  for (const [p, symbol] of symbols) {
    const market = kraken?.result
    const ticker =
      market?.[symbol + 'USD'] ?? market?.[legacy[symbol]] ?? market?.[symbol === 'BTC' ? 'XBTUSD' : '']
    const last = ticker?.c?.[0]
    const cb = usd.get(symbol)
    if (positive(last) && (p.chain === 'Kraken' || !cb)) {
      p.price = Number(last)
      p.priceSource = 'Kraken'
      p.market = 'Kraken:' + symbol
    } else if (cb) {
      p.price = cb.price
      p.priceSource = 'Coinbase'
      p.market = 'Coinbase:' + symbol
    } else missing.set(p, symbol)
    if (cb?.change != null) p.change = cb.change
  }
  if (missing.size) {
    const data = await feed('https://api.coinbase.com/v2/exchange-rates?currency=USD', cache)
    for (const [p, symbol] of missing) {
      const rate = data?.data?.rates?.[symbol]
      if (positive(rate) && positive(1 / Number(rate))) {
        p.price = 1 / Number(rate)
        p.priceSource = 'Coinbase'
      }
    }
  }
}

// Exchange tickers alone are ambiguous for these native coins. In
// particular DATA also identifies an unrelated asset on other venues.
async function nativeFallbacks(ps: Position[], cache: MarketCache) {
  for (const [chain, symbol, id] of [
    ['GoChain', 'GO', 'go-gochain'],
    ['Expanse', 'EXP', 'exp-expanse'],
    ['Story', 'DATA', 'ip-story'],
  ]) {
    const pending = ps.filter(
      (p) => !p.contract && !p.protocol && p.price == null && p.chain === chain && p.symbol === symbol,
    )
    if (!pending.length) continue
    const data = await feed('https://api.coinpaprika.com/v1/tickers/' + id, cache, 300_000)
    const age = Date.now() - Date.parse(data?.last_updated)
    if (
      data?.id !== id ||
      data.symbol !== symbol ||
      !Number.isFinite(age) ||
      age < -300_000 ||
      age > 86_400_000
    )
      continue
    for (const p of pending)
      apply(p, 'CoinPaprika', data.quotes?.USD?.price, data.quotes?.USD?.percent_change_24h)
  }
}
async function gecko(ps: Position[], keys: Keys) {
  const headers: Record<string, string> = keys.CoinGecko ? { 'x-cg-demo-api-key': keys.CoinGecko.key } : {}
  const ids = unique(ps.filter((p) => p.coinId && p.price == null).map((p) => p.coinId!))
  const root = 'https://api.coingecko.com/api/v3/simple/'
  for (const batch of groups(ids, 100)) {
    const data = await get(
      root +
        'price?vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true&ids=' +
        batch.join(','),
      headers,
    )
    if (!data) return
    for (const p of ps)
      if (p.coinId && batch.includes(p.coinId)) {
        const item = data?.[p.coinId]
        const age = Date.now() / 1000 - Number(item?.last_updated_at)
        if (
          (item?.last_updated_at != null || p.coinId === 'ether-1') &&
          (!Number.isFinite(age) || age > 86400 || age < -300)
        )
          continue
        apply(p, 'CoinGecko', item?.usd, item?.usd_24h_change)
      }
  }
  const solana = ps.filter((p) => p.price == null && p.chain === 'Solana' && contractKey(p))
  for (const batch of groups(unique(solana.map((p) => p.contract!)), 30).slice(0, 4)) {
    const data = await get(
      root +
        'token_price/solana?vs_currencies=usd&include_24hr_change=true&contract_addresses=' +
        batch.join(','),
      headers,
    )
    if (!data) break
    for (const p of solana) {
      const item = data[p.contract!]
      apply(p, 'CoinGecko', item?.usd, item?.usd_24h_change)
    }
  }
}
async function cryptoCompare(ps: Position[], key: string) {
  const candidates = ps.filter(
    (p) => !p.contract && p.coinId && !idOnly(p) && p.price == null && /^[A-Z0-9]{2,14}$/.test(p.symbol),
  )
  for (const symbols of groups(unique(candidates.map((p) => p.symbol)), 40)) {
    const data = await get(
      'https://min-api.cryptocompare.com/data/pricemulti?fsyms=' + symbols.join(',') + '&tsyms=USD',
      { authorization: 'Apikey ' + key },
    )
    if (!data) break
    for (const p of candidates) if (symbols.includes(p.symbol)) apply(p, 'CryptoCompare', data[p.symbol]?.USD)
  }
}

async function llama(ps: Position[], key?: string) {
  const ids = new Map<Position, string>()
  for (const p of ps) {
    const id = contractKey(p) ?? (p.coinId ? 'coingecko:' + p.coinId : undefined)
    if (p.price == null && id) ids.set(p, id)
  }
  for (const batch of groups(unique([...ids.values()]), 35).slice(0, 7)) {
    const data = key
      ? await get('https://pro-api.llama.fi/coins/prices/current/' + batch.join(','), { 'x-api-key': key })
      : await get('https://coins.llama.fi/prices/current/' + batch.join(','))
    if (!data?.coins) break
    for (const [p, id] of ids) {
      const item = data.coins[id]
      if (
        !item ||
        Number(item.confidence) < 0.5 ||
        (p.coinId === 'ether-1' && !Number.isFinite(item.timestamp)) ||
        (item.timestamp && Date.now() / 1000 - item.timestamp > 86400)
      )
        continue
      apply(p, key ? 'DefiLlama Pro' : 'DefiLlama', item.price)
      if (p.contract && p.symbol === stripAddress(p.contract) && item.symbol)
        p.symbol = String(item.symbol).slice(0, 32)
    }
  }
}
async function dex(ps: Position[]) {
  const sol = ps.filter((p) => p.price == null && p.chain === 'Solana' && contractKey(p))
  for (const batch of groups(unique(sol.map((p) => p.contract!)), 30).slice(0, 6)) {
    const pairs = await get('https://api.dexscreener.com/tokens/v1/solana/' + batch.join(','))
    if (!Array.isArray(pairs)) break
    const sorted = pairs
      .filter((r) => r?.chainId === 'solana' && Number(r.liquidity?.usd) >= 10000 && positive(r.priceUsd))
      .sort((a, b) => b.liquidity.usd - a.liquidity.usd)
    for (const p of sol) {
      const pair = sorted.find((r) => r.baseToken?.address === p.contract)
      if (!pair) continue
      apply(p, 'DEX Screener', pair.priceUsd, pair.priceChange?.h24)
      if (p.symbol === stripAddress(p.contract!)) {
        p.symbol = String(pair.baseToken.symbol || p.symbol).slice(0, 32)
        p.name = String(pair.baseToken.name || p.symbol).slice(0, 100)
      }
    }
  }
}

export async function prices(
  positions: Position[],
  keys: Keys,
  cache: MarketCache = new Map(),
  primaryOnly = false,
  history: Snapshot[] = [],
) {
  const conversions = new Map<string, Position>()
  for (const p of positions)
    if (p.floor && !p.manual) conversions.set(p.floor.symbol, coin(p.floor.symbol, 1, 'Reference'))
  const ps = [...positions, ...conversions.values()].filter(
    (p) =>
      !p.manual &&
      p.assetClass !== 'nft' &&
      !p.pool &&
      (!p.protocol || p.coinId || p.contract || p.chain === 'Kraken'),
  )
  for (const p of ps) {
    delete p.market
    if (p.price === 0) p.price = null
  }

  // An LP can have an authoritative net value even if individual token quotes
  // are absent. Fill its components by contract without adding them to NAV.
  const components = positions
    .filter((p) => !p.manual)
    .flatMap((p) =>
      (p.pool ?? [])
        .filter((t) => t.contract && (t.price == null || stockMint({ ...t, chain: p.chain })))
        .map((t) => ({
          token: t,
          parent: p,
          quote: { ...t, id: t.contract!, chain: p.chain, name: t.symbol } satisfies Position,
        })),
    )
  // Split out xStocks before considering any market or provider quotes.
  const holdings: StockPositions = new Map()
  const market: Position[] = []
  function route(p: Position) {
    const mint = stockMint(p)
    if (!mint) return false
    clearSwapQuote(p)
    if (!holdings.has(mint)) holdings.set(mint, [])
    holdings.get(mint)!.push(p)
    return true
  }
  const rh = await robinhoodStocks(ps, cache)
  for (const p of ps) if (!rh.has(p) && !route(p)) market.push(p)
  const targets = [...market]
  for (const { quote, parent } of components) {
    if (!route(quote)) targets.push(quote)
    else if (!parent.aggregate) parent.price = null
  }
  await exchangePrices(targets, cache)
  await jupiter(primaryOnly ? market.filter((p) => p.price == null) : market, holdings, keys, primaryOnly)
  if (!primaryOnly) {
    await shareMultipliers(holdings)
    const pro = keys['DefiLlama Pro']
    if (pro) await llama(targets, pro.key)
    if (keys.CryptoCompare) await cryptoCompare(market, keys.CryptoCompare.key)
    await gecko(market, keys)
    await llama(targets)
    await dex(market)
    await nativeFallbacks(market, cache)
  }
  for (const { token, quote } of components) token.price = quote.price
  for (const p of positions) {
    if (p.manual || !p.pool || (p.price != null && !p.partialPool)) continue
    const priced = p.pool.filter((t) => t.price != null)
    p.price = poolValue(priced)
    p.partialPool = priced.length !== p.pool.length && priced.length > 0
  }
  for (const p of positions)
    if (p.floor && !p.manual) {
      const rate = conversions.get(p.floor.symbol)?.price
      if (rate != null) {
        p.price = p.floor.amount * rate
        p.priceSource = p.floor.source + ' collection floor'
      }
    }
  // A share quote can't value a raw Token-2022 amount without its multiplier.
  for (const p of ps)
    if (p.rawQuantity != null && p.priceSource) {
      p.price = null
      delete p.priceSource
    }
  await Promise.all([
    tokenChanges(market, history, cache, primaryOnly, contractKey),
    holdings.size || rh.size ? stockChanges(ps, history, cache) : undefined,
  ])
}
