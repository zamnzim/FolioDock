import { stripAddress, type Position } from '../shared/model.ts'
import { firstAvailable, ProviderError, rpc } from './providers.ts'
import { artwork, stocks } from './tokens.ts'

export const splPrograms = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
]
export const mintPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const metadataProgram = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'

export function solItem(mint: string, name?: string, collection?: string, image?: unknown): Position {
  const symbol = String(collection || 'Solana NFT').slice(0, 60)
  return {
    id: 'nft-sol-' + mint,
    assetClass: 'nft',
    contract: mint,
    tokenId: mint,
    chain: 'Solana',
    symbol,
    collection: symbol,
    name: String(name || stripAddress(mint)).slice(0, 125),
    quantity: 1,
    price: null,
    ...artwork(image),
  }
}

const interfaces = new Set([
  'V1_NFT',
  'V2_NFT',
  'LEGACY_NFT',
  'ProgrammableNFT',
  'MplCoreAsset',
  'V1_PRINT',
  'V2_PRINT',
])
function nftStandard(standard: unknown) {
  return (
    typeof standard === 'string' &&
    /^(programmable)?nonfungible(edition)?$/i.test(standard.replaceAll('_', ''))
  )
}
export function heliusNonTransferable(item: any) {
  const flag = item.mint_extensions?.non_transferable
  return flag != null && flag !== false
}
export function heliusItem(item: any) {
  if (!mintPattern.test(item.id) || item.burnt || item.ownership?.burnt || stocks.has(item.id)) return
  const meta = item.content?.metadata
  const token = item.token_info
  if (token?.balance != null && Number(token.balance) <= 0) return
  const standard = meta?.token_standard ?? item.token_standard
  const nft = interfaces.has(item.interface) || nftStandard(standard) || nftStandard(item.interface)
  const nonTransferable = heliusNonTransferable(item)
  const additional = item.mint_extensions?.token_metadata?.additional_metadata
  const bound =
    nonTransferable &&
    Number(token?.decimals) === 0 &&
    Number(token?.balance) === 1 &&
    (meta?.soulbound === true ||
      meta?.soulbound === 'true' ||
      (Array.isArray(additional) &&
        additional.some((pair) => pair?.[0] === 'soulbound' && pair[1] === 'true')))
  if (!nft && !bound) return
  const collection = item.grouping?.find(
    (g: { group_key: string }) => g.group_key === 'collection',
  )?.collection_metadata
  const p = solItem(
    item.id,
    meta?.name,
    collection?.name || meta?.symbol,
    item.content?.files?.[0]?.cdn_uri || item.content?.links?.image,
  )
  if (!p.artUrl && item.content?.json_uri) Object.assign(p, artwork(item.content.json_uri, true))
  if (nonTransferable) p.nonTransferable = true
  return p
}

type Extension = {
  extension: string
  state?: {
    name?: string
    symbol?: string
    uri?: string
    mint?: string
    additionalMetadata?: [string, string][]
  }
}
type MintInfo = {
  isInitialized?: boolean
  decimals: number
  supply: string
  mintAuthority: string | null
  extensions?: Extension[]
}
type MintAccount = { owner: string; data: { parsed?: { type: string; info: MintInfo } } }
type EditionAccount = { owner: string; data: [string, string] }

// RPC supports up to 100 addresses per request. Only mint or edition addresses
// are needed, so no token owner or API key is passed to another provider.
async function accounts<T>(urls: string[], ids: string[], edition = false) {
  const config = edition
    ? { encoding: 'base64', dataSlice: { offset: 0, length: 1 } }
    : { encoding: 'jsonParsed' }
  return firstAvailable(
    'Solana NFT metadata',
    urls.map((url) => async () => {
      const result = await rpc(url, 'getMultipleAccounts', [ids, config], AbortSignal.timeout(4500))
      if (!Array.isArray(result?.value) || result.value.length !== ids.length)
        throw new ProviderError('Invalid Solana account list.')
      return result.value as (T | null)[]
    }),
  )
}

function collectible(p: Position, info: MintInfo) {
  const mint = p.contract!
  const extensions = Array.isArray(info.extensions) ? info.extensions : []
  const metadata = extensions.find((e) => e?.extension === 'tokenMetadata')?.state
  const meta = metadata?.mint === mint ? metadata : undefined
  const fields = Array.isArray(meta?.additionalMetadata) ? meta.additionalMetadata : []
  const field = (name: string) => fields.find((pair) => pair?.[0] === name)?.[1]
  const nonTransferable = !!p.nonTransferable || extensions.some((e) => e?.extension === 'nonTransferable')
  // A membership badge can be issued to many owners from one Token-2022 mint.
  // Its global supply is not the quantity owned by this account.
  // Non-transferable points and credits can also have zero decimals.
  const bound = nonTransferable && field('soulbound') === 'true'
  if (!bound && !(info.supply === '1' && info.mintAuthority === null && p.quantity === 1)) return
  const item = solItem(mint, meta?.name || p.name, field('collection') || meta?.symbol)
  if (meta?.uri) Object.assign(item, artwork(meta.uri, true))
  item.quantity = p.quantity
  if (nonTransferable) item.nonTransferable = true
  return item
}

export async function resolveSolanaMints(positions: Position[], urls: string[], warnings: string[]) {
  const candidates = new Map<string, Position>()
  for (const p of positions) {
    if (
      !p.contract ||
      !mintPattern.test(p.contract) ||
      p.assetClass ||
      p.coinId ||
      p.tokenDecimals !== 0 ||
      !Number.isSafeInteger(p.quantity) ||
      p.quantity <= 0
    )
      continue
    const held = candidates.get(p.contract)
    if (held) held.quantity += p.quantity
    else candidates.set(p.contract, { ...p })
  }
  if (!candidates.size) return positions
  const ids = [...candidates.keys()]
  const found = new Map<string, Position>()
  // Bound work for accounts with many unsolicited tokens.
  if (ids.length > 1000) warnings.push('On-chain NFT detection limited to 1,000 Solana mints.')
  for (let i = 0; i < Math.min(ids.length, 1000); i += 100) {
    const batch = ids.slice(i, i + 100)
    const rows = await accounts<MintAccount>(urls, batch).catch(() => null)
    if (!rows) {
      warnings.push('Solana mint metadata unavailable. Some collectibles may be missing.')
      break
    }
    const editions: { authority: string; token: Position }[] = []
    for (const [j, mint] of batch.entries()) {
      const account = rows[j]
      if (!account || !splPrograms.includes(account.owner) || account.data?.parsed?.type !== 'mint') continue
      const info = account.data.parsed.info
      if (info?.decimals !== 0 || info.isInitialized === false || !/^[1-9]\d*$/.test(info.supply)) continue
      const token = candidates.get(mint)!
      const item = collectible(token, info)
      if (item) found.set(mint, item)
      else if (
        info.supply === '1' &&
        token.quantity === 1 &&
        info.mintAuthority &&
        mintPattern.test(info.mintAuthority)
      ) {
        editions.push({ authority: info.mintAuthority, token })
      }
    }
    // Metaplex transfers mint authority to the edition account. A one-unit
    // balance of an ordinary mintable token is insufficient evidence.
    if (!editions.length) continue
    const proofs = await accounts<EditionAccount>(
      urls,
      editions.map((e) => e.authority),
      true,
    ).catch(() => null)
    if (!proofs) {
      warnings.push('Some Solana NFT editions could not be verified.')
      continue
    }
    for (const [j, { token }] of editions.entries()) {
      const proof = proofs[j]
      if (
        proof?.owner !== metadataProgram ||
        proof.data?.[1] !== 'base64' ||
        typeof proof.data[0] !== 'string'
      )
        continue
      // EditionV1, MasterEditionV1 and MasterEditionV2.
      if ([1, 2, 6].includes(Buffer.from(proof.data[0], 'base64')[0])) {
        const item = solItem(token.contract!, token.name)
        if (token.nonTransferable) item.nonTransferable = true
        found.set(token.contract!, item)
      }
    }
  }
  return [...positions.filter((p) => !p.contract || !found.has(p.contract)), ...found.values()]
}
