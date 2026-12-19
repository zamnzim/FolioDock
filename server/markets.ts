import { stripAddress, type Position } from '../shared/model.ts'
import { request, type Keys } from './providers.ts'
import { poolValue } from './pools.ts'
import { stocks, stockSymbols } from './tokens.ts'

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
const get = (url: string, headers: Record<string, string> = {}) =>
  request(url, { headers, signal: AbortSignal.timeout(4500) }).catch(() => null)
function groups<T>(list: T[], size: number) {
  const result: T[][] = []
  for (let i = 0; i < list.length; i += size) result.push(list.slice(i, i + size))
  return result
}
const unique = (ids: string[]) => [...new Set(ids)]
const isStock = (p: Position) =>
  p.chain === 'Solana' ? stocks.has(p.contract ?? '') : p.chain === 'Kraken' && stockSymbols.has(p.symbol)
const networkNames: Record<string, string> = {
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
}
function contractKey(p: Position) {
  if (!p.contract) return
  const network = networkNames[p.chain.toLowerCase()]
  if (!network) return
  if (network === 'solana')
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.contract) ? 'solana:' + p.contract : undefined
  if (/^0x[0-9a-f]{40}$/i.test(p.contract)) return network + ':' + p.contract.toLowerCase()
}

// DAS returns unscaled shares. Public RPC uiAmountString is already scaled.
function scaleStock(p: Position, multiplier: unknown) {
  if (p.rawQuantity == null || !positive(multiplier)) return
  p.quantity = p.rawQuantity * Number(multiplier)
  if (p.price != null && !p.priceSource) p.price /= Number(multiplier)
  delete p.rawQuantity
}

async function issuer(ps: Position[]) {
  const stocks = ps.filter((p) => isStock(p) && (p.rawQuantity != null || p.price == null))
  for (const batch of groups(unique(stocks.map((p) => p.symbol)), 4).slice(0, 6)) {
    await Promise.all(
      batch.map(async (symbol) => {
        if (!stockSymbols.has(symbol)) return
        const url = 'https://api.xstocks.fi/api/v2/public/assets/' + encodeURIComponent(symbol)
        const matching = stocks.filter((p) => p.symbol === symbol)
        const [units, quote] = await Promise.all([
          matching.some((p) => p.rawQuantity != null) ? get(url + '/multiplier?network=Solana') : null,
          matching.some((p) => p.price == null) ? get(url + '/price-data') : null,
        ])
        for (const p of matching) {
          scaleStock(p, units?.currentMultiplier)
          if (p.rawQuantity == null) apply(p, 'xStocks indicative quote', quote?.quote)
        }
      }),
    )
  }
}

// Preserve the case of Solana mints. A ticker alone must never identify an
// arbitrary on-chain token, including one with the same symbol as an xStock.
async function jupiter(ps: Position[], keys: Keys) {
  const sol = ps.filter(
    (p) => p.chain === 'Solana' && contractKey(p) && (p.price == null || p.rawQuantity != null || !p.coinId),
  )
  const mints = unique(sol.map((p) => p.contract!)).sort(
    (a, b) => Number(stocks.has(b)) - Number(stocks.has(a)),
  )
  const headers: Record<string, string> = keys.Jupiter ? { 'x-api-key': keys.Jupiter.key } : {}
  // Limit the load from wallets containing large volumes of unsolicited tokens.
  const batches = groups(mints, 50).slice(0, 6)
  let last = 0
  async function read(path: string) {
    const wait = last + (keys.Jupiter ? 1050 : 2050) - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    last = Date.now()
    return get('https://api.jup.ag/' + path, headers)
  }
  for (const batch of batches) {
    const q = await read('price/v3?ids=' + batch.join(','))
    for (const p of sol) {
      if (!batch.includes(p.contract!)) continue
      const item = q?.[p.contract!]
      const scale = item?.scaledUiConfig
      if (p.rawQuantity != null && scale) {
        const multiplier =
          Date.parse(scale.newMultiplierEffectiveAt) <= Date.now() ? scale.newMultiplier : scale.multiplier
        if (positive(multiplier)) {
          scaleStock(p, multiplier)
          if (positive(item.usdPrice)) p.price = null
        }
      }
      apply(p, 'Jupiter', item?.usdPrice, item?.priceChange24h)
    }
    const missing = batch.filter(
      (mint) => !stocks.has(mint) && sol.some((p) => p.contract === mint && !p.coinId),
    )
    if (!missing.length) continue
    const rows = await read('tokens/v2/search?query=' + missing.join(','))
    if (!Array.isArray(rows)) continue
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

async function krakenPrices(ps: Position[]) {
  const quotes = ps.filter((p) => p.price == null && (p.chain === 'Kraken' || isStock(p)))
  await Promise.all(
    [true, false].map(async (stock) => {
      const matching = quotes.filter((p) => isStock(p) === stock)
      if (!matching.length) return
      // Kraken's public ticker includes both modern and legacy pair codes.
      const data = await get(
        'https://api.kraken.com/0/public/Ticker' + (stock ? '?asset_class=tokenized_asset' : ''),
      )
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
      for (const p of matching) {
        const ticker = data?.result?.[p.symbol + 'USD'] ?? data?.result?.[legacy[p.symbol]]
        apply(p, 'Kraken', ticker?.c?.[0])
      }
    }),
  )
}
async function gecko(ps: Position[], keys: Keys) {
  const headers: Record<string, string> = keys.CoinGecko ? { 'x-cg-demo-api-key': keys.CoinGecko.key } : {}
  const ids = unique(
    ps.filter((p) => p.coinId && (p.price == null || p.change == null)).map((p) => p.coinId!),
  )
  const root = 'https://api.coingecko.com/api/v3/simple/'
  for (const batch of groups(ids, 100)) {
    const data = await get(
      root + 'price?vs_currencies=usd&include_24hr_change=true&ids=' + batch.join(','),
      headers,
    )
    for (const p of ps)
      if (p.coinId && batch.includes(p.coinId)) {
        const item = data?.[p.coinId]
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
async function llama(ps: Position[]) {
  const ids = new Map<Position, string>()
  for (const p of ps) {
    const id = contractKey(p) ?? (p.coinId ? 'coingecko:' + p.coinId : undefined)
    if (p.price == null && id) ids.set(p, id)
  }
  for (const batch of groups(unique([...ids.values()]), 35).slice(0, 7)) {
    const data = await get('https://coins.llama.fi/prices/current/' + batch.join(','))
    if (!data?.coins) break
    for (const [p, key] of ids) {
      const item = data.coins[key]
      if (
        !item ||
        Number(item.confidence) < 0.5 ||
        (item.timestamp && Date.now() / 1000 - item.timestamp > 86400)
      )
        continue
      apply(p, 'DefiLlama', item.price)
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

export async function prices(positions: Position[], keys: Keys) {
  const ps = positions.filter(
    (p) => !p.manual && !p.pool && (!p.protocol || p.coinId || p.contract || p.chain === 'Kraken'),
  )
  for (const p of ps) if (p.price === 0) p.price = null
  await jupiter(ps, keys)
  await krakenPrices(ps)
  await issuer(ps)
  await gecko(ps, keys)
  // An LP can have an authoritative net value even if individual token quotes
  // are absent. Fill its components by contract without adding them to NAV.
  const components = positions.flatMap((p) =>
    (p.pool ?? [])
      .filter((t) => t.contract && t.price == null)
      .map((t) => ({ token: t, quote: { ...t, id: t.contract!, chain: p.chain, name: t.symbol } })),
  )
  await llama([...ps, ...components.map((c) => c.quote)])
  for (const { token, quote } of components) token.price = quote.price
  for (const p of positions) {
    if (!p.pool || (p.price != null && !p.partialPool)) continue
    const priced = p.pool.filter((t) => t.price != null)
    p.price = poolValue(priced)
    p.partialPool = priced.length !== p.pool.length && priced.length > 0
  }
  const missing = ps.filter(
    (p) =>
      p.price == null &&
      !p.contract &&
      !isStock(p) &&
      (p.coinId || p.chain === 'Coinbase' || p.chain === 'Kraken'),
  )
  if (missing.length) {
    const data = await get('https://api.coinbase.com/v2/exchange-rates?currency=USD')
    for (const p of missing) {
      const rate = data?.data?.rates?.[p.symbol]
      if (positive(rate)) apply(p, 'Coinbase', 1 / Number(rate))
    }
  }
  await dex(ps)
  // A share quote can't value a raw Token-2022 amount without its multiplier.
  for (const p of ps)
    if (p.rawQuantity != null && p.priceSource) {
      p.price = null
      delete p.priceSource
    }
}
