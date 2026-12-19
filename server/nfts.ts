import {
  type Position,
  type Network,
  type Account,
  network,
  evmNetworks,
  stripAddress,
} from '../shared/model.ts'
import { chainId } from './xstocks.ts'
import { rpcNfts } from './evm-balances.ts'
import { blockscout, scoutChains } from '../shared/evm.ts'
import { request, num, type Keys, firstAvailable, ProviderError } from './providers.ts'
import { checked } from './health.ts'
import { scout, scoutHoldings } from './scout.ts'
import { artwork, stocks } from './tokens.ts'
import { mintPattern, solItem } from './solana-nfts.ts'
export { heliusItem } from './solana-nfts.ts'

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
function magicItem(t: any) {
  if (!mintPattern.test(t?.mintAddress) || t.isSpam || t.burnt || t.isBurnt || stocks.has(t.mintAddress))
    return
  const slug = typeof t.collection === 'string' ? t.collection.trim() : ''
  // A collection slug is only required for pricing. Many standalone NFTs
  // and membership badges are returned by the wallet endpoint without one.
  if (t.supply != null && Number(t.supply) !== 1) return
  if (!slug && t.supply == null && !t.name && !t.image) return
  const p = solItem(t.mintAddress, t.name, t.collectionName || slug, t.image)
  if (slug) p.slug = slug
  return p
}

async function magicItems(address: string) {
  const rows: Position[] = []
  for (let offset = 0; offset < 1000; offset += 100) {
    const page = await read(magic + 'wallets/' + enc(address) + '/tokens?limit=100&offset=' + offset)
    if (!Array.isArray(page)) throw new ProviderError('Invalid NFT list.')
    for (const t of page) {
      const item = magicItem(t)
      if (item) rows.push(item)
    }
    if (page.length < 100) return rows
  }
  throw new ProviderError('NFT pagination limit reached.')
}

function mergeSolanaItem(owned: Position | undefined, market: Position) {
  if (!owned) return market
  const item = { ...owned, ...market, quantity: owned.quantity }
  if (market.artUrl) delete item.artMetadata
  if (market.name === stripAddress(market.contract!)) item.name = owned.name
  if (market.collection === 'Solana NFT') {
    item.collection = owned.collection
    item.symbol = owned.symbol
  }
  return item
}

async function solanaItems(
  address: string,
  base: Position[],
  previous: Position[],
  helius: boolean,
  warnings: string[],
) {
  const owned = new Map<string, Position>()
  const held = new Map<string, Position>()
  for (const p of base) {
    if (!p.contract || p.protocol || p.manual || p.quantity <= 0) continue
    if (p.assetClass === 'nft') owned.set(p.contract, p)
    else held.set(p.contract, p)
  }
  // Trust a previous identification only if the mint is still in the wallet.
  // Rebuild without carrying a prior estimate into the next refresh.
  for (const saved of previous) {
    if (!saved.contract) continue
    const current = owned.get(saved.contract)
    const token = held.get(saved.contract)
    if (current) {
      if (current.name === stripAddress(saved.contract)) current.name = saved.name
      current.nonTransferable ??= saved.nonTransferable
      if (current.collection === 'Solana NFT') current.symbol = current.collection = saved.symbol
    } else if (
      token &&
      !token.assetClass &&
      !token.coinId &&
      !token.tokenDecimals &&
      (token.quantity === 1 || saved.nonTransferable)
    ) {
      const p = solItem(saved.contract, saved.name, saved.collection, saved.artUrl)
      if (saved.artMetadata) Object.assign(p, artwork(saved.artUrl, true))
      p.nonTransferable = token.nonTransferable || saved.nonTransferable
      p.quantity = token.quantity
      owned.set(saved.contract, p)
    }
  }
  try {
    for (const market of await magicItems(address)) {
      const mint = market.contract!
      const token = held.get(mint)
      if (token && (token.tokenDecimals || token.coinId || token.assetClass || token.quantity !== 1)) continue
      // Helius may report an owned collectible under FungibleAsset instead
      // of the NFT interfaces, especially for Token-2022.
      if (helius && !token && !owned.has(mint)) continue
      const item = mergeSolanaItem(owned.get(mint), market)
      if (token?.nonTransferable) item.nonTransferable = true
      owned.set(mint, item)
    }
  } catch {
    if (!helius) {
      warnings.push('Solana NFT discovery failed. Saved items may be stale.')
      for (const saved of previous)
        if (saved.contract && !owned.has(saved.contract) && !held.has(saved.contract))
          owned.set(saved.contract, saved)
    }
  }
  const ps = [...owned.values()]
  await floors(
    ps.filter((p) => !p.nonTransferable),
    undefined,
    warnings,
  )
  return ps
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
  const direct = async () => {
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

      output.push(...page.items)
      if (!page.next_page_params) return output
      params = new URLSearchParams(page.next_page_params)
      params.delete('apikey')
    }
    throw new ProviderError('Blockscout pagination limit reached.')
  }
  const holdings = async () => {
    const items = await scoutHoldings(n.chain!, address, keys, 'ERC-721,ERC-1155')
    return items.map((t) => {
      const id = t.token_id ?? t.token_instance?.id
      if (id == null) throw new ProviderError('Incomplete token identifiers.')
      return { ...t.token_instance, id, token: t.token, value: t.value, is_spam: t.is_spam }
    })
  }
  const rows = await firstAvailable<any[]>(
    'Blockscout NFTs',
    n.chain === 1 ? [holdings, direct] : [direct, holdings],
  )
  const output: Position[] = []
  for (const t of rows) {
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
  return output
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
    const helius = !!keys.Helius && !warnings.some((w) => w.startsWith('Helius'))
    return solanaItems(address, base, previous, helius, warnings)
  }
  if (!n.evm) return []
  const chains =
    n.id === 'evm'
      ? evmNetworks.filter(
          (c) =>
            c.chain === 1 ||
            previous.some((p) => p.chain === c.name) ||
            (keys.OpenSea && seaChains[c.chain!]) ||
            (keys.Blockscout && scoutChains.has(c.chain!)) ||
            (keys.Zerion &&
              (seaChains[c.chain!] || base.some((p) => chainId(p.chain) === c.chain && p.quantity))),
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
        if ((keys.Blockscout && scoutChains.has(chain.chain!)) || blockscout[chain.chain!]) {
          const reader = () => scoutItems(chain, address, keys)
          if (chain.chain === 4663) readers.unshift(reader)
          else readers.push(reader)
        }
        const saved = previous.filter((p) => p.chain === chain.name)
        if (!readers.length && !saved.length) return
        const list = await firstAvailable('NFTs', readers).catch(async () => {
          if (saved.length) {
            const checked = await rpcNfts(chain, address, saved, warnings).catch(() => null)
            if (checked) {
              warnings.push(
                chain.name + ' NFT discovery unavailable. Only previously saved items were checked.',
              )
              return checked
            }
          }
          warnings.push(
            chain.name + ' NFT discovery failed.' + (saved.length ? ' Saved items may be stale.' : ''),
          )
          return saved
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
