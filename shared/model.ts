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
  'Blockchair',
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
  cosmos: ['cosmos', 'uatom', 6],
  osmo: ['osmosis', 'uosmo', 6],
  axelar: ['axelar', 'uaxl', 6],
  stargaze: ['stargaze', 'ustars', 6],
  stride: ['stride', 'ustrd', 6],
  injective: ['injective', 'inj', 18],
  dydx: ['dydx', 'adydx', 18],
  secret_network: ['secretnetwork', 'uscrt', 6],
  persistence: ['persistence', 'uxprt', 6],
  mantra: ['mantra', 'uom', 6],
  coreum: ['coreum', 'ucore', 6],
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
  ...Object.keys(cosmos),
  ...Object.keys(blockchair),
]
export const publicEvm: Record<number, string> = {
  1: 'ethereum-rpc.publicnode.com',
  8453: 'base-rpc.publicnode.com',
  42161: 'arbitrum-one-rpc.publicnode.com',
  10: 'optimism-rpc.publicnode.com',
  137: 'polygon.drpc.org',
  56: 'bsc-rpc.publicnode.com',
  43114: 'avalanche-c-chain-rpc.publicnode.com',
  100: 'gnosis-rpc.publicnode.com',
  250: 'fantom-rpc.publicnode.com',
  61: 'ethereum-classic-rpc.publicnode.com',
  25: 'cronos-evm-rpc.publicnode.com',
  146: 'sonic-rpc.publicnode.com',
  324: 'zksync-era-rpc.publicnode.com',
  59144: 'linea-rpc.publicnode.com',
  5000: 'mantle-rpc.publicnode.com',
  534352: 'scroll-rpc.publicnode.com',
  81457: 'blast-rpc.publicnode.com',
  42220: 'celo-rpc.publicnode.com',
}
export function coverage(id: string) {
  const n = network(id)
  if (id === 'solana')
    return 'SOL and SPL via public RPC or Helius. Includes native staking and Kamino. Vybe replaces this DeFi scan when configured.'
  if (id === 'evm')
    return 'Add DeBank or Zerion for multichain tokens and DeFi. Without either, sync native coins on seven major networks.'
  if (n?.chain)
    return (
      'Zerion for indexed tokens and DeFi. ' +
      (publicEvm[n.chain] ? 'Public RPC' : 'Etherscan') +
      ' for native balances where available.'
    )
  if (nativeNetworks.includes(id))
    return 'Automatic native balance via a public explorer or RPC. Provider limits may apply.'
  return 'Address book and manual positions. No automatic balance provider for this network.'
}

export type Position = {
  id: string
  symbol: string
  name: string
  chain: string
  quantity: number
  price: number | null
  change?: number | null
  protocol?: string
  category?: string
  apy?: number
  manual?: boolean
  coinId?: string
  contract?: string
}
export type Account = {
  id: string
  name: string
  network: string
  address?: string
  exchange?: Exchange
  positions: Position[]
  warnings: string[]
  updated?: number
  attempted?: number
  manualOnly?: boolean
}
export type Snapshot = {
  at: number
  values: Record<string, number>
  defi: Record<string, number>
  prices: Record<string, number>
}
export type Portfolio = { accounts: Account[]; history: Snapshot[]; keys: Provider[]; interval: number }
export const value = (p: Position) => p.quantity * (p.price ?? 0)
export const sum = (ps: Position[]) => ps.reduce((s, p) => s + value(p), 0)
export const stripAddress = (s: string) => (s.length > 18 ? s.slice(0, 7) + '…' + s.slice(-6) : s)
export const day = 86_400_000
export function dailyPnL(ps: Position[]) {
  const priced = ps.filter((p) => p.price !== null && p.change != null && p.change > -100)
  const delta = priced.reduce((s, p) => s + (value(p) * p.change!) / (100 + p.change!), 0)
  return { delta, base: sum(priced) - delta, covered: priced.length }
}
export function snapshot(accounts: Account[], at = Date.now()): Snapshot {
  const values: Record<string, number> = {},
    defi: Record<string, number> = {},
    prices: Record<string, number> = Object.create(null)
  for (const a of accounts) {
    values[a.id] = sum(a.positions)
    defi[a.id] = sum(a.positions.filter((p) => p.protocol))
    for (const p of a.positions) if (p.price !== null && !p.protocol) prices[assetKey(p)] = p.price
  }
  return { at, values, defi, prices }
}
// Unverified on-chain assets must not inherit the price of a well-known ticker.
export function assetKey(p: Position) {
  if (p.contract) return p.chain + ':' + p.contract
  return p.coinId ? 'cg:' + p.coinId : 'ticker:' + p.symbol
}
