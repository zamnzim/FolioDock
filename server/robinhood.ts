import { type Position, robinhoodPriceSource } from '../shared/model.ts'
import { request } from './providers.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { report } from './health.ts'
import { chainId } from './xstocks.ts'

const api = 'https://api.robinhood.com/rhj/'
type Listing = { symbol: string; name: string; multiplier: number }
type Deployment = { chainId: number; contractAddress: string }
const deployed = (deployments: Deployment[] | undefined, contract: string) =>
  Array.isArray(deployments) &&
  deployments.some(
    (d) =>
      d?.chainId === 4663 &&
      typeof d.contractAddress === 'string' &&
      d.contractAddress.toLowerCase() === contract,
  )
const get = (path: string) => request(api + path, { signal: AbortSignal.timeout(5500) })

// The official directory maps the security and its current share multiplier
// to one particular mainnet contract. On-chain ticker text is untrusted.
export function robinhoodAssets(cache: MarketCache) {
  return cachedFeed(
    cache,
    api + 'assets',
    async () => {
      const rows = await get('assets').catch(() => null)
      const result = new Map<string, Listing>()
      if (Array.isArray(rows?.assets))
        for (const asset of rows.assets) {
          const symbol = asset?.tokenSymbol,
            multiplier = Number(asset?.currentMultiplier)
          if (
            typeof symbol !== 'string' ||
            !/^[A-Z][A-Z0-9.-]{0,15}$/.test(symbol) ||
            !Number.isFinite(multiplier) ||
            multiplier <= 0 ||
            !Array.isArray(asset.deployments)
          )
            continue
          for (const d of asset.deployments) {
            const address = typeof d?.contractAddress === 'string' ? d.contractAddress.toLowerCase() : ''
            if (d?.chainId === 4663 && /^0x[0-9a-f]{40}$/.test(address))
              result.set(address, {
                symbol,
                name: String(asset.tokenName || symbol).slice(0, 100),
                multiplier,
              })
          }
        }
      if (result.size) return result
      if (rows) report('Robinhood stock registry', 'Incomplete token directory.')
      return null
    },
    300_000,
  )
}

export async function robinhoodStocks(ps: Position[], cache: MarketCache) {
  const candidates = ps.filter(
    (p) =>
      p.contract &&
      chainId(p.chain) === 4663 &&
      !p.manual &&
      !p.protocol &&
      !p.pool &&
      p.assetClass !== 'nft',
  )
  const handled = new Set<Position>()
  if (!candidates.length) return handled
  const registry = await robinhoodAssets(cache)
  const groups = new Map<string, Position[]>()
  for (const p of candidates) {
    const address = p.contract!.toLowerCase()
    const issue = registry?.get(address)
    if (!issue && !p.logo?.startsWith('robinhood/')) continue
    handled.add(p)
    p.assetClass = 'stock'
    p.logo = 'robinhood/' + address
    p.price = null
    delete p.priceSource
    delete p.coinId
    delete p.stockBaseline
    delete p.change
    if (!issue) continue
    p.symbol = issue.symbol
    p.name = issue.name
    p.stockMultiplier = issue.multiplier
    if (!groups.has(address)) groups.set(address, [])
    groups.get(address)!.push(p)
  }
  const entries = Array.from(groups)
  for (let i = 0; i < entries.length; i += 6)
    await Promise.all(
      entries.slice(i, i + 6).map(async ([address, positions]) => {
        const issue = registry!.get(address)!
        const path = 'prices/' + encodeURIComponent(issue.symbol)
        const data = await cachedFeed(cache, api + path, () => get(path).catch(() => null), 12_000)
        const quotes = Array.isArray(data?.quotes) ? data.quotes : []
        const quote = quotes.find(
          (q: { tokenSymbol: string; currency: string; deployments: Deployment[] }) =>
            q?.tokenSymbol === issue.symbol && q.currency === 'USD' && deployed(q.deployments, address),
        )
        // /prices supplies raw underlying bid/ask. Apply shares per token once.
        const bid = Number(quote?.bid),
          ask = Number(quote?.ask)
        const price = ((bid + ask) / 2) * issue.multiplier
        if (!(bid > 0 && ask >= bid && Number.isFinite(price) && price > 0)) {
          if (data) report('Robinhood stock prices', 'Missing or invalid stock quote.')
          return
        }
        for (const p of positions) {
          p.price = price
          p.priceSource = robinhoodPriceSource
        }
      }),
    )
  return handled
}
