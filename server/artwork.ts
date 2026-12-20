import { scopedSignal, cacheKey } from './access.ts'
import type { Position } from '../shared/model.ts'
import { publicEvm } from '../shared/evm.ts'
import { chainId } from '../shared/locations.ts'
import { createHash } from 'node:crypto'
import dns from 'node:dns/promises'
import https from 'node:https'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'

const maxImage = 24 * 1024 * 1024
const cacheLimit = 64 * 1024 * 1024
type Image = { bytes: Buffer; type: string }
const cache = new Map<string, Image>()
const pending = new Map<string, Promise<Image | undefined>>()
let cachedBytes = 0
export function discardArtwork(scope: string) {
  for (const [key, image] of cache) {
    if (!key.startsWith(scope + '/')) continue
    cachedBytes -= image.bytes.length
    cache.delete(key)
  }
}

function publicUrl(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 2048) return
  const address = raw
    .replace(/^ipfs:\/\/(?:ipfs\/)?/i, 'https://ipfs.io/ipfs/')
    .replace(/^ar:\/\//i, 'https://arweave.net/')
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return
  }
  const host = url.hostname
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    isIP(host) ||
    !host.includes('.') ||
    !/^[a-z0-9.-]+$/.test(host) ||
    host.endsWith('.') ||
    /\.(?:localhost|internal|lan|local|home|invalid|test|onion|arpa)$/.test(host)
  )
    return
  // Never retain query tokens, fragments or credentials supplied by metadata.
  url.search = ''
  url.hash = ''
  return url
}

export function artwork(
  raw: unknown,
  metadata = false,
): { artUrl?: string; logo?: string; artMetadata?: boolean } {
  const url = publicUrl(raw)
  if (!url) return {}
  const digest = createHash('sha256')
    .update((metadata ? 'metadata:' : '') + url.href)
    .digest('hex')
  return { artUrl: url.href, logo: 'nft/' + digest, ...(metadata && { artMetadata: true }) }
}

export function publicAddress(address: string) {
  if (!isIP(address)) return false
  const ip = ipaddr.parse(address)
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || (ip.toByteArray()[0] & 0xe0) === 0x20)
}

// Resolve once, reject mixed public/private answers, and pin the socket to
// the validated IP. TLS still checks the original name. Never follow redirects.
async function read(url: URL, limit: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const answers = await dns.lookup(url.hostname, { all: true })
  if (!answers.length || answers.some((a) => !publicAddress(a.address))) throw Error('Blocked address')
  const target = answers.find((a) => a.family === 4) ?? answers[0]
  signal.throwIfAborted()
  return new Promise<Buffer>((resolve, reject) => {
    const req = https.get(
      {
        hostname: target.address,
        servername: url.hostname,
        headers: {
          host: url.hostname,
          'user-agent': 'FolioDock/0.7 (+https://github.com/zamnzim/FolioDock)',
          'accept-encoding': 'identity',
          accept: limit === maxImage ? 'image/png,image/gif,image/jpeg,image/webp' : 'application/json',
        },
        path: url.pathname,
        signal,
        agent: false,
      },
      (res) => {
        if (
          res.statusCode !== 200 ||
          Number(res.headers['content-length']) > limit ||
          (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')
        ) {
          res.destroy()
          reject(Error('Unavailable artwork'))
          return
        }
        let size = 0
        const chunks: Buffer[] = []
        res.on('error', reject)
        res.on('data', (part: Buffer) => {
          size += part.length
          if (size > limit) {
            res.destroy(Error('Artwork too large'))
            return
          }
          chunks.push(part)
        })
        res.on('end', () => resolve(Buffer.concat(chunks)))
      },
    )
    req.on('error', reject)
  })
}

// Inspect image dimensions without running an image decoder on untrusted files.
export function rasterType(bytes: Buffer) {
  const valid = (w: number, h: number) => w > 0 && h > 0 && w * h <= 40_000_000
  const header = bytes.subarray(0, 12).toString('latin1')
  if (
    bytes.length >= 24 &&
    bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    bytes.toString('latin1', 12, 16) === 'IHDR' &&
    valid(bytes.readUInt32BE(16), bytes.readUInt32BE(20))
  )
    return 'image/png'
  if (bytes.length >= 13 && /^GIF8[79]a/.test(header) && valid(bytes.readUInt16LE(6), bytes.readUInt16LE(8)))
    return 'image/gif'
  if (bytes.length >= 30 && header.startsWith('RIFF') && header.endsWith('WEBP')) {
    const chunk = bytes.toString('latin1', 12, 16)
    if (chunk === 'VP8X' && valid(bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1))
      return 'image/webp'
    if (
      chunk === 'VP8 ' &&
      bytes.readUIntLE(23, 3) === 0x2a019d &&
      valid(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff)
    )
      return 'image/webp'
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const packed = bytes.readUInt32LE(21)
      if (valid((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1)) return 'image/webp'
    }
  }
  if (bytes.length >= 20 && bytes.readUInt16BE(0) === 0xffd8) {
    // Common JPEG frame markers (baseline, extended sequential, progressive).
    let offset = 2
    while (offset + 9 < Math.min(bytes.length, 1024 * 1024) && bytes[offset] === 0xff) {
      const marker = bytes[offset + 1]
      if (marker === 0xff) {
        offset++
        continue
      }
      const size = bytes.readUInt16BE(offset + 2)
      if (size < 2 || offset + 2 + size > bytes.length) return
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (size >= 8 && valid(bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5)))
          return 'image/jpeg'
        return
      }
      offset += size + 2
    }
  }
}
// Only derive a route for an item the signed-in portfolio already holds.
function evmToken(p: Position) {
  if (
    p.assetClass !== 'nft' ||
    p.manual ||
    !p.contract ||
    !/^0x[0-9a-f]{40}$/i.test(p.contract) ||
    !p.tokenId ||
    !/^\d{1,78}$/.test(p.tokenId)
  )
    return
  const chain = chainId(p.chain)
  const id = BigInt(p.tokenId).toString(16).padStart(64, '0')
  if (!chain || !publicEvm[chain]?.length || id.length !== 64) return
  return { chain, contract: p.contract.toLowerCase(), id }
}
export function nftLogo(p: Position) {
  const token = evmToken(p)
  return token
    ? 'nft/' +
        createHash('sha256').update([token.chain, token.contract, token.id, p.logo].join(':')).digest('hex')
    : p.logo
}

function gateways(url: URL) {
  if (!/^\/ipfs\/(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{30,115})(?:\/|$)/.test(url.pathname)) return [url]
  const hosts = ['gateway.pinata.cloud', 'ipfs.io', 'dweb.link']
  if (!hosts.includes(url.hostname)) return [url]
  return hosts.map((h) => new URL('https://' + h + url.pathname))
}
async function viaGateways<T>(
  url: URL,
  limit: number,
  parse: (bytes: Buffer) => T | undefined,
  signal: AbortSignal,
) {
  const urls = gateways(url)
  for (const target of urls) {
    signal.throwIfAborted()
    try {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(urls.length > 1 ? 11000 : 6500)])
      const value = parse(await read(target, limit, timeout))
      if (value) return value
    } catch (e) {
      if (target === urls.at(-1)) throw e
    }
  }
}
async function load(url: URL, metadata: boolean, signal: AbortSignal) {
  const image = metadata
    ? await viaGateways(
        url,
        256 * 1024,
        (bytes) => {
          const json = JSON.parse(bytes.toString('utf8'))
          return publicUrl(json?.image) ?? publicUrl(json?.image_url)
        },
        signal,
      )
    : url
  if (!image) return
  return viaGateways(
    image,
    maxImage,
    (bytes) => {
      const type = rasterType(bytes)
      if (type) return { bytes, type }
    },
    signal,
  )
}

// ERC-721 tokenURI and ERC-1155 uri return an ABI string. Treat it as
// untrusted metadata. The RPC endpoint comes only from the mainnet catalog.
async function contractMetadata(token: NonNullable<ReturnType<typeof evmToken>>, signal: AbortSignal) {
  for (const host of publicEvm[token.chain].slice(0, 2)) {
    for (const selector of ['c87b56dd', '0e89341c']) {
      signal.throwIfAborted()
      try {
        const res = await fetch('https://' + host, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'eth_call',
            params: [{ to: token.contract, data: '0x' + selector + token.id }, 'latest'],
          }),
        })
        if (!res.ok || !res.body) break
        const chunks: Uint8Array[] = []
        let length = 0
        for await (const chunk of res.body) {
          length += chunk.length
          if (length > 8192) throw Error('Metadata URI too large')
          chunks.push(chunk)
        }
        const hex = JSON.parse(Buffer.concat(chunks).toString()).result
        if (typeof hex !== 'string' || !/^0x[0-9a-f]+$/i.test(hex) || BigInt(hex.slice(0, 66)) !== 32n)
          continue
        const size = Number('0x' + hex.slice(66, 130))
        if (!size || size > 2048 || hex.length < 130 + size * 2) continue
        const raw = Buffer.from(hex.slice(130, 130 + size * 2), 'hex')
          .toString('utf8')
          .replaceAll('{id}', token.id)
        const url = publicUrl(raw)
        if (url) return url
      } catch {
        break
      }
    }
  }
}

// The caller separately checks portfolio ownership and the artwork preference.
export async function nftImage(key: string, raw?: string, metadata = false, owned?: Position) {
  const url = publicUrl(raw)
  const token = owned && evmToken(owned)
  if (token && owned ? nftLogo(owned) !== key : !url || artwork(url.href, metadata).logo !== key) return
  key = cacheKey(key)
  const hit = cache.get(key)
  if (hit) return hit
  if (pending.has(key)) return pending.get(key)
  if (pending.size >= 100) return
  const job = (async () => {
    while (active >= 4) await new Promise<void>((resolve) => queue.push(resolve))
    active++
    try {
      const signal = scopedSignal(AbortSignal.timeout(token ? 35000 : 26000))
      const image = await Promise.race([
        (async () => {
          if (!token) return url && load(url, metadata, signal)
          const direct = url && (await load(url, metadata, signal).catch(() => undefined))
          if (direct) return direct
          const uri = await contractMetadata(token, signal)
          return uri && (await load(uri, true, signal))
        })(),
        new Promise<undefined>((resolve) =>
          signal.addEventListener('abort', () => resolve(undefined), { once: true }),
        ),
      ])
      if (signal.aborted) return
      if (image) {
        while (cachedBytes + image.bytes.length > cacheLimit || cache.size >= 80) {
          const oldest = cache.keys().next().value!
          cachedBytes -= cache.get(oldest)!.bytes.length
          cache.delete(oldest)
        }
        cache.set(key, image)
        cachedBytes += image.bytes.length
      }
      return image
    } finally {
      active--
      queue.shift()?.()
    }
  })().finally(() => pending.delete(key))
  pending.set(key, job)
  return job
}
const queue: (() => void)[] = []
let active = 0
