import { chainId, locationOf } from './locations.ts'
import { contracts } from './contracts.ts'
import { publicEvm, blockscout, retiredEvm, meshExtra } from './evm.ts'
export { publicEvm }
import catalog from './networks.json' with { type: 'json' }

export const providers = [
  'Coinbase',
  'Kraken',
  'Helius',
  'Etherscan',
  'Zerion',
  'DeBank',
  'Vybe',
  'CoinGecko',
  'Jupiter',
  'NearBlocks',
  'Blockchair',
  'Blockscout',
  'CryptoCompare',
  'Beaconcha.in',
  'OpenSea',
  'Monerium',
  'DefiLlama Pro',
  'RouteMesh',
  'thirdweb',
] as const
export type Provider = (typeof providers)[number]
export type Exchange = 'Coinbase' | 'Kraken'
export type Network = {
  id: string
  name: string
  symbol: string
  chain?: number
  evm?: boolean
  explorer?: string
}
export const networks: Network[] = [
  { id: 'evm', name: 'All EVM networks', symbol: 'ETH', evm: true },
  ...catalog.sort((a, b) => a.name.localeCompare(b.name)),
  { id: 'other', name: 'Other network', symbol: '' },
]
export const evmNetworks = networks.filter((n) => n.evm && n.chain && publicEvm[n.chain]?.length)
export const network = (id: string) => networks.find((n) => n.id === id)
export const blockchair: Record<string, string> = {
  bitcoin_cash: 'bitcoin-cash',
  litecoin: 'litecoin',
  dogecoin: 'dogecoin',
  dash: 'dash',
  zcash: 'zcash',
  digibyte: 'digibyte',
  bitcoin_gold: 'bitcoin-gold',
  groestcoin: 'groestlcoin',
  ravencoin: 'ravencoin',
}
export const cosmos: Record<string, [string, string, number]> = {
  cosmos: ['cosmoshub', 'uatom', 6],
  osmo: ['osmosis', 'uosmo', 6],
  axelar: ['axelar', 'uaxl', 6],
  stargaze: ['stargaze', 'ustars', 6],
  stride: ['stride', 'ustrd', 6],
  injective: ['injective', 'inj', 18],
  dydx: ['dydx', 'adydx', 18],
  secret_network: ['secretnetwork', 'uscrt', 6],
  persistence: ['persistence', 'uxprt', 6],
  mantra: ['mantrachain', 'amantra', 18],
  coreum: ['coreum', 'ucore', 6],
  crypto_org: ['cryptoorgchain', 'basecro', 8],
  babylon: ['babylon', 'ubbn', 6],
  quicksilver: ['quicksilver', 'uqck', 6],
  xion: ['xion', 'uxion', 6],
  zenrock: ['zenrock', 'urock', 6],
  desmos: ['desmos', 'udsm', 6],
}
export const nativeNetworks = [
  'bitcoin',
  'ripple',
  'tron',
  'stellar',
  'algorand',
  'sui',
  'aptos',
  'cardano',
  'tezos',
  'near',
  'ton',
  'kaspa',
  'vechain',
  'hedera',
  'elrond',
  'stacks',
  'waves',
  'filecoin',
  'flow',
  'komodo',
  'zcoin',
  'zclassic',
  ...Object.keys(cosmos),
  ...Object.keys(blockchair),
]
export function coverage(id: string) {
  const n = network(id)
  if (id === 'bitcoin')
    return 'Use one address or an account xpub, ypub or zpub. FolioDock derives receiving and change addresses locally. Avoid adding the same addresses separately.'
  if (id === 'cardano')
    return 'A stake address covers the whole account including rewards. Delegated ADA appears in Staking and remains spendable. A payment address covers only that address. Avoid adding both.'
  if (id === 'near')
    return 'Track liquid NEAR, delegated stake and withdrawals. Enter the account name for a named wallet. An ed25519 key tracks its implicit account.'
  if (Object.hasOwn(cosmos, id))
    return 'Sync liquid balances, validator delegations, unbonding funds and pending native rewards through public Cosmos APIs.'
  if (id === 'solana')
    return 'SOL, SPL and NFTs via public RPC or Helius. Includes native staking, liquid staking, Jupiter Vote, Jupiter Lend and Kamino. Vybe adds indexed DeFi positions.'
  if (id === 'evm')
    return (
      'Checks native balances on ' +
      evmNetworks.length +
      ' public mainnets, including Robinhood Chain. Token coverage varies by chain. Add DeBank or Zerion for indexed tokens and DeFi.'
    )
  if (id === 'robinhood')
    return 'ETH, USDG, wrapped ETH, listed tokens and Robinhood stock tokens on mainnet. Add Blockscout for indexed balances and NFTs.'
  if (n?.evm && (!n.chain || !publicEvm[n.chain])) {
    if (!n.chain || retiredEvm.has(n.chain))
      return 'No current public balance route. Track manually or use the network that received migrated assets.'
    return (
      'No verified public RPC. Add ' +
      (meshExtra.has(n.chain) ? 'RouteMesh or ' : '') +
      'a thirdweb client ID to try a native balance lookup. Only current blocks are accepted. Otherwise track manually.'
    )
  }
  if (n?.chain)
    return (
      'Zerion for indexed tokens and DeFi. ' +
      (publicEvm[n.chain] ? 'Public RPC' : 'Etherscan') +
      ' for native balances where available.' +
      ([137, 8453].includes(n.chain)
        ? ' Public RPC checks common and previously discovered tokens. Add an indexer for wider coverage.'
        : blockscout[n.chain]
          ? ' Also checks for priced ERC-20s on Blockscout.'
          : '')
    )
  if (nativeNetworks.includes(id))
    return 'Automatic native balance via a public explorer or RPC. Provider limits may apply.'
  return 'Address book and manual positions. No automatic balance provider for this network.'
}

export type PoolToken = {
  role: 'deposit' | 'reward'
  symbol: string
  quantity: number
  price: number | null
  contract?: string
}

export type AssetClass = 'token' | 'stock' | 'nft'
// Trade history is stored as account-local running balances. No order IDs or exchange payloads.
export type TradeMark = [
  at: number,
  quantity: number,
  cost: number,
  realized: number,
  purchases: number,
  price: number,
]
// Flows move units at carrying cost. A random, portfolio-local ID connects both sides.
// Public addresses and exchange transaction IDs are never part of the browser model.
export type BasisFlow = {
  kind: 'withdrawal' | 'transfer' | 'receipt' | 'outgoing'
  at: number
  quantity: number
  cost: number
  id?: string
  exchange?: Exchange
  receivedAt?: number
  price?: number
  quotedAt?: number
  source?: string
  match?: 'transaction' | 'destination'
}
export type Basis = { marks: TradeMark[]; estimated?: boolean; shared?: boolean; flows?: BasisFlow[] }
export type Position = {
  entryOverride?: number
  xStockMint?: string
  liquidStaking?: boolean
  // Wallet-held DeFi tokens retain the same entry history as other fungible balances.
  defiToken?: boolean
  vaultId?: string
  vaultShares?: number
  vaultAsset?: string
  receiptMint?: string
  underlying?: { symbol: string; perShare: number; price?: number; stale?: boolean }
  earnedNote?: string
  earnedSince?: number
  rewardsIncomplete?: boolean
  stakeAccount?: string
  yieldStart?: { at: number; rate: number }
  basis?: Basis
  basisIssue?: 'history' | 'balance' | 'unsupported' | 'receipts' | 'quote' | 'ambiguous'
  assetClass?: AssetClass
  tokenId?: string
  tokenDecimals?: number
  nonTransferable?: boolean
  slug?: string
  artUrl?: string
  artMetadata?: boolean
  collection?: string
  floor?: { symbol: string; amount: number; source: string }
  poolName?: string
  validator?: string
  id: string
  symbol: string
  name: string
  chain: string
  quantity: number
  price: number | null
  change?: number | null
  market?: string
  stockMultiplier?: number
  stockBaseline?: { at: number; price: number; source: 'Jupiter' | 'Yahoo Finance' | 'Robinhood' }
  protocol?: string
  category?: string
  apy?: number
  aprEstimate?: { low: number; high: number }
  earned?: number
  earnedSource?: 'estimated' | 'tracked' | 'reported' | 'manual' | 'history'
  apySource?: string
  rewardEpoch?: number
  pending?: number
  staking?: boolean
  pool?: PoolToken[]
  partialPool?: boolean
  aggregate?: boolean
  logo?: string
  priceSource?: string
  rawQuantity?: number
  manual?: boolean
  coinId?: string
  contract?: string
}
export const bitcoinTypes = ['native', 'nested', 'legacy', 'taproot'] as const
export type BitcoinType = (typeof bitcoinTypes)[number]
export const isBitcoinKey = (address: string) => /^[xyz]pub/.test(address)
export function explorerUrl(id: string, address?: string) {
  if (!address || isBitcoinKey(address)) return
  if (id === 'cardano' && address.startsWith('stake1'))
    return 'https://cardanoscan.io/stakeKey/' + encodeURIComponent(address)
  return network(id)?.explorer?.replace('$address', encodeURIComponent(address))
}

export type Account = {
  id: string
  name: string
  network: string
  address?: string
  bitcoinType?: BitcoinType
  validatorIds?: number[]
  exchange?: Exchange
  positions: Position[]
  warnings: string[]
  updated?: number
  attempted?: number
  manualOnly?: boolean
  hiddenManual?: Position[]
  closed?: { symbol: string; basis: Basis }[]
}
export type Snapshot = {
  at: number
  values: Record<string, number>
  defi: Record<string, number>
  staking?: Record<string, number>
  nfts?: Record<string, number>
  prices: Record<string, number>
  // Kept only in encrypted storage to revalue old charts when the minimum changes.
  components?: Record<string, [number, number, boolean, string?][]>
  // Only aggregate wallets need a separate history per network. Pairs hold the balance excluding NFTs, then the NFT total.
  chains?: Record<string, Record<string, [number, number]>>
}
export type Health = Record<string, { checked: number; error?: string; success?: boolean }>
export const priceSources = [
  'Auto',
  'Kraken',
  'Coinbase',
  'Jupiter',
  'CoinGecko',
  'DefiLlama',
  'CryptoCompare',
  'DEX Screener',
] as const
export type PriceSource = (typeof priceSources)[number]
export type Portfolio = {
  primaryPriceSource?: PriceSource
  accounts: Account[]
  history: Snapshot[]
  keys: Provider[]
  interval: number
  minimumUsd?: number
  includeNfts?: boolean
  showNftArtwork?: boolean
  pricesUpdated?: number
  health?: Health
}
export const inTotal = (p: Position, includeNfts = false) => includeNfts || p.assetClass !== 'nft'
export const historyValue = (point: Snapshot, id: string, includeNfts = false) =>
  (point.values[id] ?? 0) + (includeNfts ? (point.nfts?.[id] ?? 0) : 0)
export const value = (p: Position) => p.quantity * (p.price ?? 0)
export const sum = (ps: Position[]) => ps.reduce((s, p) => s + value(p), 0)
export const stripAddress = (s: string) => (s.length > 18 ? s.slice(0, 7) + '…' + s.slice(-6) : s)
export const day = 86_400_000
export function dailyPnL(ps: Position[]) {
  const priced = ps.filter((p) => p.price !== null && p.change != null && p.change > -100)
  const delta = priced.reduce((s, p) => s + (value(p) * p.change!) / (100 + p.change!), 0)
  return { delta, base: sum(priced) - delta, covered: priced.length }
}
export type Section = 'defi' | 'staking'
export function krakenEarnProduct(id: string) {
  if (id.endsWith('.S')) return 'Staking'
  if (id.endsWith('.M')) return 'Opt-in rewards'
  if (id.endsWith('.F')) return 'Auto Earn'
  if (id.endsWith('.B')) return 'Earn balance'
}
export function isKrakenEarn(p: Position) {
  return (
    p.chain === 'Kraken' &&
    !p.manual &&
    (!p.assetClass || p.assetClass === 'token') &&
    (p.category === 'Kraken Earn' || !!krakenEarnProduct(p.id))
  )
}
export function positionKind(p: Position): Section | 'asset' {
  if (p.staking || isKrakenEarn(p)) return 'staking'
  if (!p.protocol) return 'asset'
  if (p.pool) return 'defi'
  const category = p.category ?? ''
  if (
    /\b(stake|staked|staking|unstaking|unstaked|unbonding|delegating|delegated|delegation|redelegating)\b/i.test(
      category.replaceAll('_', ' '),
    )
  )
    return 'staking'
  if (category === 'Rewards' && Object.keys(cosmos).some((id) => network(id)?.name === p.protocol))
    return 'staking'
  return 'defi'
}
export function assetTotals(accounts: Account[]) {
  const totals = new Map<string, number>()
  for (const a of accounts)
    for (const p of a.positions) {
      if (positionKind(p) !== 'asset') continue
      const key = holdingKey(p)
      totals.set(key, (totals.get(key) ?? 0) + value(p))
    }
  return totals
}
export function meetsMinimum(amount: number, minimum: number) {
  // Retain liabilities. A one-ULP rounding error at the threshold must not hide a holding.
  return minimum === 0 || amount < 0 || amount >= minimum || minimum - amount <= Number.EPSILON * minimum
}
export function snapshot(accounts: Account[], at = Date.now()): Snapshot {
  const values: Record<string, number> = {},
    defi: Record<string, number> = {},
    staking: Record<string, number> = {},
    nfts: Record<string, number> = {},
    prices: Record<string, number> = Object.create(null)
  const totals = assetTotals(accounts)
  const components: NonNullable<Snapshot['components']> = {}
  const chains: NonNullable<Snapshot['chains']> = {}
  for (const a of accounts) {
    components[a.id] = a.positions
      .filter((p) => positionKind(p) === 'asset' && p.price != null)
      .map((p) => {
        const v = value(p),
          total = totals.get(holdingKey(p))!,
          nft = p.assetClass === 'nft'
        return a.network === 'evm' ? [v, total, nft, locationOf(a, p).id] : [v, total, nft]
      })
    if (a.network === 'evm') {
      const totals: Record<string, [number, number]> = Object.create(null)
      for (const p of a.positions) {
        const key = locationOf(a, p).id
        const pair = (totals[key] ??= [0, 0])
        pair[p.assetClass === 'nft' ? 1 : 0] += value(p)
      }
      chains[a.id] = totals
    }
    values[a.id] = sum(a.positions.filter((p) => inTotal(p)))
    nfts[a.id] = sum(a.positions.filter((p) => !inTotal(p)))
    defi[a.id] = sum(a.positions.filter((p) => positionKind(p) === 'defi'))
    staking[a.id] = sum(a.positions.filter((p) => positionKind(p) === 'staking'))
    for (const p of a.positions)
      if (
        p.price !== null &&
        (positionKind(p) === 'asset' || !!p.liquidStaking || !!p.defiToken) &&
        (!isStockReference(p) || p.priceSource === stockPriceSource || p.priceSource === robinhoodPriceSource)
      )
        prices[priceKey(p)] = p.price
  }
  return {
    at,
    values,
    defi,
    staking,
    nfts,
    prices,
    components,
    ...(Object.keys(chains).length ? { chains } : {}),
  }
}
export const robinhoodPriceSource = 'Robinhood stock reference'
export const stockPriceSource = 'Jupiter stock reference'
export const isStockReference = (p: Pick<Position, 'priceSource'>) =>
  p.priceSource === stockPriceSource ||
  p.priceSource === 'Previous ' + stockPriceSource ||
  p.priceSource === robinhoodPriceSource ||
  p.priceSource === 'Previous ' + robinhoodPriceSource

// Keep reference-price history separate from the pre-upgrade swap series.
// The asset identity and already recorded portfolio totals stay unchanged.
export function priceKey(p: Position) {
  return (isStockReference(p) ? 'reference:' : '') + assetKey(p)
}

// Group only by a verified deployment, a trusted coin ID or a network's native asset.
// Keep price history per deployment, even when the table groups them together.
const reviewed: Record<string, string> = {
  USDC: 'usd-coin',
  USDT: 'tether',
  WETH: 'weth',
  WBTC: 'wrapped-bitcoin',
  DAI: 'dai',
  VVV: 'venice-token',
  GLMR: 'moonbeam',
  MOVR: 'moonriver',
  USDG: 'global-dollar',
  cbBTC: 'coinbase-wrapped-btc',
}
const knownCoins = new Map<string, string>()
for (const [id, items] of Object.entries(contracts))
  for (const [contract, symbol] of items)
    if (reviewed[symbol]) knownCoins.set(id + ':' + contract, reviewed[symbol])
knownCoins.set('solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'usd-coin')
knownCoins.set('solana:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'tether')
const nativeIds: Record<string, string> = {
  ETH: 'ethereum',
  BTC: 'bitcoin',
  SOL: 'solana',
  BNB: 'binancecoin',
  POL: 'polygon-ecosystem-token',
  AVAX: 'avalanche-2',
  USDC: 'usd-coin',
}
export function verifiedCoin(p: Position) {
  if (p.assetClass === 'nft' || p.assetClass === 'stock') return
  const chain = chainId(p.chain)
  if (p.contract && !/^0x(0{40}|e{40})$/i.test(p.contract)) {
    const key =
      p.chain.toLowerCase() === 'solana' ? 'solana:' + p.contract : chain + ':' + p.contract.toLowerCase()
    return knownCoins.get(key) ?? p.coinId
  }
  if (p.coinId) return p.coinId
  if ((p.chain === 'Coinbase' || p.chain === 'Kraken') && Object.hasOwn(nativeIds, p.symbol))
    return nativeIds[p.symbol]
  if (
    Object.hasOwn(nativeIds, p.symbol) &&
    networks.some(
      (n) =>
        (chain ? n.chain === chain : n.name.toLowerCase() === p.chain.toLowerCase()) && n.symbol === p.symbol,
    )
  )
    return nativeIds[p.symbol]
}
export function canSetEntry(p: Position) {
  return (
    p.assetClass !== 'nft' &&
    p.quantity > 0 &&
    (positionKind(p) === 'asset' || !!p.liquidStaking || !!p.defiToken)
  )
}

export function holdingKey(p: Position) {
  if (p.xStockMint && !p.manual) return 'xstock:' + p.symbol
  if (
    p.assetClass === 'stock' &&
    !p.manual &&
    isStockReference(p) &&
    p.priceSource?.endsWith(stockPriceSource)
  )
    return 'xstock:' + p.symbol
  const coin = verifiedCoin(p)
  if (coin) return 'cg:' + coin
  if (
    p.contract &&
    p.assetClass !== 'stock' &&
    p.assetClass !== 'nft' &&
    /^0x[0-9a-f]{40}$/i.test(p.contract)
  )
    return (chainId(p.chain) ?? p.chain) + ':' + p.contract.toLowerCase()
  return assetKey(p)
}

// Unverified on-chain assets must not inherit the price of a well-known ticker.
export function assetKey(p: Position) {
  if (p.assetClass === 'nft') return 'nft:' + JSON.stringify([p.chain, p.contract, p.tokenId ?? p.id])
  if (p.assetClass === 'stock') return 'stock:' + (p.contract ? p.chain + ':' + p.contract : p.symbol)
  if (p.contract) return p.chain + ':' + p.contract
  return p.coinId ? 'cg:' + p.coinId : 'ticker:' + p.symbol
}
