import { createHash } from 'node:crypto'
import catalog from './xstocks.json' with { type: 'json' }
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

// No arbitrary URLs from token metadata. Restrict remote images to small,
// non-redirecting raster assets on known hosts. The browser only contacts us.
const cache = new Map<string, { bytes: Buffer; type: string }>()
const artHosts = new Set([
  'i.seadn.io',
  'i2c.seadn.io',
  'openseauserdata.com',
  'img-cdn.magiceden.dev',
  'cdn.helius-rpc.com',
  'img.zerion.io',
  'assets.zerion.io',
  'nft-cdn.alchemy.com',
  'nft-cdn.blockscout.com',
])
export function artwork(input: unknown) {
  if (typeof input !== 'string' || input.length > 1250) return {}
  try {
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !artHosts.has(url.hostname))
      return {}
    url.search = ''
    url.hash = ''
    return { artUrl: url.href, logo: 'nft/' + createHash('sha256').update(url.href).digest('hex') }
  } catch {
    return {}
  }
}
export async function tokenImage(key: string, artUrl?: string) {
  const saved = cache.get(key)
  if (saved) return saved
  const [source, id] = key.split('/')
  let url: string
  if (source === 'stock' && stockSymbols.has(id))
    url = 'https://xstocks-metadata.backed.fi/logos/tokens/' + encodeURIComponent(id) + '.png'
  else if (source === 'jupiter' && /^[a-f\d]{64}\.webp$/.test(id))
    url = 'https://static.datapi.jup.ag/token-icons/' + id
  else if (source === 'kraken' && /^[a-z0-9]{1,18}$/.test(id))
    url = 'https://assets.kraken.com/marketing/web/icons-uni-webp/s_' + id + '.webp'
  else if (source === 'nft' && artUrl && artwork(artUrl).logo === key) url = artUrl
  else return
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4500) })
  if (!r.ok || !r.body) return
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const part of r.body) {
    size += part.length
    if (size > (source === 'nft' ? 1024 : 256) * 1024) return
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
