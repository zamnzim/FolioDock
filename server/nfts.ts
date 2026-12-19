import {
  type Position,
  type Network,
  type Account,
  network,
  networks,
  stripAddress,
} from '../shared/model.ts'
import { blockscout } from '../shared/evm.ts'
import { request, num, type Keys, firstAvailable, ProviderError } from './providers.ts'
import { checked } from './health.ts'
import { scout } from './scout.ts'
import { artwork } from './tokens.ts'

const enc = encodeURIComponent
const seaChains: Record<number, string> = {
  1: 'ethereum',
  10: 'optimism',
  137: 'matic',
  42161: 'arbitrum',
  8453: 'base',
  43114: 'avalanche',
  56: 'bsc',
  81457: 'blast',
  7777777: 'zora',
  360: 'shape',
  130: 'unichain',
  2020: 'ronin',
  1868: 'soneium',
  999: 'hyperevm',
  2741: 'abstract',
  143: 'monad',
}
const magic = 'https://api-mainnet.magiceden.dev/v2/'
const sea = 'https://api.opensea.io/api/v2/'
const contractPattern = /^0x[0-9a-f]{40}$/i
const mintPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
function read(url: string, headers: Record<string, string> = {}) {
  return request(url, { headers, signal: AbortSignal.timeout(6000) })
}
function evmItem(
  n: Network,
  contract: string,
  tokenId: unknown,
  name: string,
  collection: string,
  amount: unknown,
  image: unknown,
): Position | undefined {
  if (!contractPattern.test(contract) || tokenId == null || !/^[0-9]{1,78}$/.test(String(tokenId))) return
  const quantity = num(amount ?? 1)
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return
  // A Uniswap position receipt does not represent another asset on top of the LP.
  if (
    /uniswap.*(position|liquidity)|nonfungiblepositionmanager/i.test(String(name) + ' ' + String(collection))
  )
    return
  const address = contract.toLowerCase(),
    id = String(tokenId)
  const symbol = String(collection || 'NFT').slice(0, 60)
  return {
    id: 'nft-' + n.chain + '-' + address + '-' + id,
    assetClass: 'nft',
    contract: address,
    tokenId: id,
    chain: n.name,
    symbol,
    collection: symbol,
    name: String(name || symbol + ' #' + id).slice(0, 125),
    quantity,
    price: null,
    ...artwork(image),
  }
}
function solItem(mint: string, name: string, collection: string, image: unknown): Position {
  const symbol = String(collection || 'Solana NFT').slice(0, 60)
  return {
    id: 'nft-sol-' + mint,
    assetClass: 'nft',
    contract: mint,
    tokenId: mint,
    chain: 'Solana',
    name: String(name || stripAddress(mint)).slice(0, 125),
    symbol,
    collection: symbol,
    quantity: 1,
    price: null,
    ...artwork(image),
  }
}
export function heliusItem(item: any) {
  if (
    !['V1_NFT', 'V2_NFT', 'LEGACY_NFT', 'ProgrammableNFT', 'MplCoreAsset'].includes(item.interface) ||
    !mintPattern.test(item.id) ||
    item.burnt ||
    item.ownership?.burnt
  )
    return
  const meta = item.content?.metadata
  const collection = item.grouping?.find(
    (g: { group_key: string }) => g.group_key === 'collection',
  )?.collection_metadata
  return solItem(
    item.id,
    meta?.name,
    collection?.name || meta?.symbol,
    item.content?.files?.[0]?.cdn_uri || item.content?.links?.image,
  )
}
async function magicItems(address: string) {
  const rows: Position[] = []
  for (let offset = 0; offset < 1000; offset += 100) {
    const page = await read(magic + 'wallets/' + enc(address) + '/tokens?limit=100&offset=' + offset)
    if (!Array.isArray(page)) throw new ProviderError('Invalid NFT list.')
    for (const t of page) {
      if (
        !mintPattern.test(t.mintAddress) ||
        t.isSpam ||
        (t.supply != null && Number(t.supply) !== 1) ||
        !t.collection
      )
        continue
      const p = solItem(t.mintAddress, t.name, t.collectionName || t.collection, t.image)
      rows.push({ ...p, slug: String(t.collection) })
    }
    if (page.length < 100) return rows
  }
  throw new ProviderError('NFT pagination limit reached.')
}
async function seaItems(n: Network, address: string, key: string) {
  const result: Position[] = []
  let next = ''
  for (let i = 0; i < 20; i++) {
    const data = await read(
      sea +
        'chain/' +
        seaChains[n.chain!] +
        '/account/' +
        enc(address) +
        '/nfts?limit=50&include_auto_hidden=false' +
        (next ? '&next=' + enc(next) : ''),
      { 'x-api-key': key },
    )
    if (!Array.isArray(data.nfts)) throw new ProviderError('Invalid OpenSea list.')
    for (const t of data.nfts) {
      if (t.is_disabled || t.is_spam || t.is_suspicious || t.is_hidden) continue
      const p = evmItem(
        n,
        t.contract,
        t.identifier,
        t.name,
        t.collection,
        t.quantity_string ?? t.quantity ?? t.balance,
        t.display_image_url || t.image_url,
      )
      if (p) result.push({ ...p, slug: typeof t.collection === 'string' ? t.collection : undefined })
    }
    if (!data.next) return result
    if (next === data.next) break
    next = data.next
  }
  throw new ProviderError('OpenSea pagination limit reached.')
}
async function scoutItems(n: Network, address: string, keys: Keys) {
  const output: Position[] = []
  let params = new URLSearchParams()
  for (let i = 0; i < 20; i++) {
    params.set('type', 'ERC-721,ERC-1155')
    const page = await scout(
      n.chain!,
      enc(address) + '/nft',
      keys,
      (data) => {
        if (!Array.isArray(data.items)) throw new ProviderError('Invalid NFT list.')
        return data
      },
      params,
    )
    for (const t of page.items) {
      if (t.is_spam || t.token?.is_spam || /spam|scam/i.test(t.token?.reputation)) continue
      const p = evmItem(
        n,
        t.token?.address_hash ?? t.token?.address,
        t.id,
        t.metadata?.name,
        t.token?.name,
        t.value ?? t.balance,
        t.image_url || t.metadata?.image,
      )
      if (p) output.push(p)
    }
    if (!page.next_page_params) return output
    params = new URLSearchParams(page.next_page_params)
    params.delete('apikey')
  }
  throw new ProviderError('Blockscout pagination limit reached.')
}
async function indexedItems(n: Network, address: string, key: string) {
  const id =
    ({ bsc: 'binance-smart-chain', avalanche_c_chain: 'avalanche' } as Record<string, string>)[n.id] || n.id
  const base = 'https://api.zerion.io/v1/wallets/' + enc(address) + '/nft-positions/'
  const query = new URLSearchParams({ 'filter[chain_ids]': id, currency: 'usd' })
  const result: Position[] = []
  for (let page = 0; page < 20; page++) {
    const data = await read(base + '?' + query, {
      Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64'),
    })
    if (!Array.isArray(data.data)) throw new ProviderError('Invalid indexed NFT list.')
    for (const row of data.data) {
      const a = row.attributes,
        t = a?.nft_info
      if (!t || t.flags?.is_trash || t.flags?.displayable === false || a.collection_info?.flags?.is_trash)
        continue
      const p = evmItem(
        n,
        t.contract_address,
        t.token_id,
        t.name,
        a.collection_info?.name,
        a.amount,
        t.preview?.url || t.content?.url,
      )
      if (!p) continue
      if (a.price > 0) {
        p.price = num(a.price)
        p.priceSource = 'Zerion collection floor'
      }
      result.push(p)
    }
    if (!data.links?.next) return result
    const cursor = new URL(data.links.next).searchParams.get('page[after]')
    if (!cursor) break
    query.set('page[after]', cursor)
  }
  throw new ProviderError('Indexed NFT pagination limit reached.')
}
async function floors(ps: Position[], key: string | undefined, warnings: string[]) {
  const slugs = [
    ...new Set(ps.map((p) => p.slug).filter((s): s is string => !!s && /^[a-zA-Z0-9_-]{1,130}$/.test(s))),
  ]
  if (slugs.length > 24) warnings.push('Floor lookups limited to 24 collections per network.')
  for (let i = 0; i < Math.min(24, slugs.length); i += 3) {
    await Promise.allSettled(
      slugs.slice(i, i + 3).map(async (slug) => {
        const group = ps.filter((p) => p.slug === slug)
        const sol = group[0].chain === 'Solana'
        if (!sol && !key) return
        const stats = sol
          ? await read(magic + 'collections/' + enc(slug) + '/stats')
          : await checked('OpenSea', () =>
              read(sea + 'collections/' + enc(slug) + '/stats', { 'x-api-key': key! }),
            )
        const symbol = sol ? 'SOL' : String(stats.total?.floor_price_symbol ?? '').toUpperCase()
        const amount = sol ? Number(stats.floorPrice) / 1e9 : Number(stats.total?.floor_price)
        if (
          !Number.isFinite(amount) ||
          amount <= 0 ||
          !['ETH', 'WETH', 'SOL', 'POL', 'MATIC', 'AVAX', 'BNB', 'USDC', 'USDT', 'USD'].includes(symbol)
        )
          return
        for (const p of group)
          p.floor = {
            symbol: symbol === 'WETH' ? 'ETH' : symbol === 'MATIC' ? 'POL' : symbol,
            amount,
            source: sol ? 'Magic Eden' : 'OpenSea',
          }
      }),
    )
  }
}
export async function nftPositions(a: Account, keys: Keys, base: Position[], warnings: string[]) {
  const n = network(a.network)!
  const previous = a.positions.filter((p) => !p.manual && p.assetClass === 'nft')
  const address = a.address!
  if (n.id === 'solana') {
    const owned = new Map(base.filter((p) => p.assetClass === 'nft').map((p) => [p.id, p]))
    try {
      for (const p of await magicItems(address)) {
        const das = owned.get(p.id)
        if (!keys.Helius || warnings.some((w) => w.startsWith('Helius')) || das)
          owned.set(p.id, { ...das, ...p })
      }
    } catch {
      if (!keys.Helius || warnings.some((w) => w.startsWith('Helius'))) {
        warnings.push('Solana NFT discovery failed. Saved items may be stale.')
        for (const saved of previous) owned.set(saved.id, saved)
      }
    }
    const ps = [...owned.values()]
    await floors(ps, undefined, warnings)
    return ps
  }
  if (!n.evm) return []
  const chains =
    n.id === 'evm'
      ? (keys.OpenSea || keys.Blockscout || keys.Zerion ? [1, 8453, 42161, 10, 137, 56, 43114] : [1]).map(
          (id) => networks.find((c) => c.chain === id)!,
        )
      : [n]
  const output = new Map<string, Position>()
  for (let i = 0; i < chains.length; i += 3)
    await Promise.all(
      chains.slice(i, i + 3).map(async (chain) => {
        const readers: (() => Promise<Position[]>)[] = []
        if (keys.OpenSea && seaChains[chain.chain!])
          readers.push(() => checked('OpenSea', () => seaItems(chain, address, keys.OpenSea!.key)))
        if (keys.Zerion)
          readers.push(() => checked('Zerion', () => indexedItems(chain, address, keys.Zerion!.key)))
        if (keys.Blockscout || blockscout[chain.chain!]) readers.push(() => scoutItems(chain, address, keys))
        if (!readers.length) return
        const list = await firstAvailable('NFTs', readers).catch(() => {
          warnings.push(chain.name + ' NFT discovery failed. Saved items may be stale.')
          return previous.filter((p) => p.chain === chain.name)
        })
        for (const p of list) output.set(p.id, p)
      }),
    )
  const ps = [...output.values()]
  await floors(ps, keys.OpenSea?.key, warnings)
  // A failed floor lookup is independent of ownership. Keep the OpenSea
  // quantities and match fallback USD floors only by chain, contract and ID.
  if (keys.OpenSea && keys.Zerion)
    for (const chain of chains) {
      const missing = ps.filter((p) => p.chain === chain.name && p.slug && !p.floor && p.price == null)
      if (!missing.length) continue
      const indexed = await checked('Zerion', () => indexedItems(chain, address, keys.Zerion!.key)).catch(
        () => [],
      )
      for (const p of missing) {
        const matched = indexed.find((item) => item.id === p.id)
        if (matched?.price) {
          p.price = matched.price
          p.priceSource = matched.priceSource
        }
      }
    }
  return ps
}
