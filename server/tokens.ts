import { scopedSignal, portfolioFetch } from './access.ts'
import { nftImage } from './artwork.ts'
export { artwork } from './artwork.ts'
import catalog from './xstocks.json' with { type: 'json' }
// Built-in contract checks also work when the public lists are down.
// Never match ERC-20s by ticker.
export { contracts } from '../shared/contracts.ts'

export const mints: Record<string, [string, string]> = {
  VVV4UdRywr7SLafPHzqXwRCw7myXkmgCtitXUvj8g8c: ['VVV', 'Venice Token'],
  So11111111111111111111111111111111111111112: ['SOL', 'Wrapped SOL'],
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: ['USDC', 'USD Coin'],
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: ['USDT', 'Tether'],
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: ['JUP', 'Jupiter'],
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: ['JITOSOL', 'Jito Staked SOL'],
}
export const stocks = new Map(Object.entries(catalog))
export const stockSymbols = new Map([...stocks.values()].map(([symbol, name]) => [symbol, name]))
const local = new Set([
  'AAPLx',
  'TSLAx',
  'NVDAx',
  'SPYx',
  'COINx',
  'QQQx',
  'MSTRx',
  'MSFTx',
  'GOOGLx',
  'AMZNx',
  'METAx',
])
export const stockLogo = (ticker: string) => (local.has(ticker) ? undefined : 'stock/' + ticker)

// Fungible token icons use known hosts. NFT artwork has a separate opt-in
// proxy with DNS and image validation. The browser only contacts FolioDock.
const cache = new Map<string, { bytes: Buffer; type: string }>()
export async function tokenImage(key: string, artUrl?: string, metadata = false) {
  if (key.startsWith('nft/')) return nftImage(key, artUrl, metadata)
  const saved = cache.get(key)
  if (saved) return saved
  const [source, id] = key.split('/')
  let url: string
  if (source === 'stock' && stockSymbols.has(id))
    url = 'https://xstocks-metadata.backed.fi/logos/tokens/' + encodeURIComponent(id) + '.png'
  else if (source === 'robinhood' && /^0x[a-f0-9]{40}$/.test(id))
    url = 'https://cdn.robinhood.com/ncw_assets/logos/' + id + '.png'
  else if (source === 'jupiter' && /^[a-f\d]{64}\.webp$/.test(id))
    url = 'https://static.datapi.jup.ag/token-icons/' + id
  else if (source === 'kraken' && /^[a-z0-9]{1,18}$/.test(id))
    url = 'https://assets.kraken.com/marketing/web/icons-uni-webp/s_' + id + '.webp'
  else return
  const r = await portfolioFetch(url, { redirect: 'error', signal: scopedSignal(AbortSignal.timeout(4500)) })
  if (!r.ok || !r.body) return
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const part of r.body) {
    size += part.length
    if (size > 256 * 1024) return
    chunks.push(part)
  }
  const bytes = Buffer.concat(chunks)
  const type =
    bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      ? 'image/png'
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
        ? 'image/webp'
        : bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
          ? 'image/jpeg'
          : null
  if (!type) return
  if (cache.size >= 160) cache.delete(cache.keys().next().value!)
  const image = { bytes, type }
  cache.set(key, image)
  return image
}
