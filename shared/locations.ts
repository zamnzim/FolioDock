import catalog from './networks.json' with { type: 'json' }
import type { Account, Position } from './model.ts'

const byName = new Map(
  catalog.flatMap(
    (n) =>
      [
        [n.id, n],
        [n.name.toLowerCase(), n],
      ] as const,
  ),
)
const byNumber = new Map(catalog.filter((n) => n.chain).map((n) => [n.chain, n]))
const aliases: Record<string, number> = {
  'robinhood-chain': 4663,
  robinhood_chain: 4663,
  rhood: 4663,
  'bittorent chain': 199,
  btt: 199,
  bttc: 199,
  etc: 61,
  rbtc: 30,
  'ethereum-classic': 61,
  'data-network': 1514,
  'sei-v2': 1329,
  'sei-evm': 1329,
  'neon-evm': 245022934,
  'metis-andromeda': 1088,
  'polygon-zkevm': 1101,
  'arbitrum-one': 42161,
  arbitrum_one: 42161,
  op_mainnet: 10,
  'optimistic-ethereum': 10,
  'avalanche-c-chain': 43114,
  'polygon-pos': 137,
  bnb: 56,
  ftm: 250,
  era: 324,
  zksync_era: 324,
  mnt: 5000,
  scrl: 534352,
  bera: 80094,
  cro: 25,
  flr: 14,
  hyper: 999,
  hype: 999,
  sonic: 146,
  s: 146,
  unichain: 130,
  uni: 130,
  klay: 8217,
  ether1: 1313114,
  'etho protocol': 1313114,
  'gnosis chain': 100,
  'ethereum mainnet': 1,
  'base-mainnet': 8453,
  'op-mainnet': 10,
  eth: 1,
  arb: 42161,
  op: 10,
  bsc: 56,
  matic: 137,
  avax: 43114,
  xdai: 100,
  'binance-smart-chain': 56,
  arbitrum: 42161,
  optimism: 10,
  avalanche: 43114,
  gnosis: 100,
  polygon: 137,
  ink: 57073,
  manta: 169,
  'manta-pacific': 169,
  opbnb: 204,
  fraxtal: 252,
  mode: 34443,
  aurora: 1313161554,
  xlayer: 196,
  'x-layer': 196,
  'x layer': 196,
}
export function chainId(name: string) {
  const label = name.trim().toLowerCase()
  if (/^\d+$/.test(label)) return Number(label)
  return Object.hasOwn(aliases, label) ? aliases[label] : byName.get(label)?.chain
}

export type Location = { id: string; name: string; exchange: boolean }
export function locationOf(a: Pick<Account, 'network' | 'exchange'>, p?: Pick<Position, 'chain'>): Location {
  const exchange = a.exchange
  if (exchange) return { id: exchange, name: exchange, exchange: true }
  const addressBook = byName.get(a.network)
  if (addressBook && !addressBook.evm) return { id: addressBook.id, name: addressBook.name, exchange: false }
  const label = p?.chain?.trim() || a.network
  const n = addressBook ?? byNumber.get(chainId(label)) ?? byName.get(label.toLowerCase())
  if (n) return { id: n.id, name: n.name, exchange: false }
  if (a.network === 'other') return { id: 'other', name: 'Other network', exchange: false }
  if (/^(evm|all evm networks)$/i.test(label)) return { id: 'evm', name: 'Unspecified EVM', exchange: false }
  return { id: 'chain-' + (chainId(label) ?? label.toLowerCase()), name: label, exchange: false }
}
export function locationsOf(entries: { account: Account; p: Position }[]) {
  const out = new Map<string, Location>()
  for (const { account, p } of entries) {
    const item = locationOf(account, p)
    if (!out.has(item.id)) out.set(item.id, item)
  }
  return [...out.values()].sort((a, b) => Number(a.exchange) - Number(b.exchange))
}
