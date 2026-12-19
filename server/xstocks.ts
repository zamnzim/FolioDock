import { networks, isStockReference, type Position } from '../shared/model.ts'
import { stocks, stockSymbols } from './tokens.ts'
import evmStocks from './xstocks-evm.json' with { type: 'json' }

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
  xlayer: 196,
  'x-layer': 196,
  'x layer': 196,
}
export function chainId(name: string) {
  const label = name.toLowerCase()
  if (/^\d+$/.test(label)) return Number(label)
  return aliases[label] ?? networks.find((n) => n.name.toLowerCase() === label || n.id === label)?.chain
}
const equities = new Map<string, [string, number[]]>(
  Object.entries(evmStocks) as [string, [string, number[]]][],
)

const mintBySymbol = new Map(Array.from(stocks, ([mint, [symbol]]) => [symbol, mint]))

// An on-chain ticker is untrusted. Require the exact Solana mint or EVM
// deployment on the right chain. Kraken identifies its balances by symbol.
export function stockSymbol(p: Pick<Position, 'chain' | 'contract' | 'symbol'>) {
  if (p.chain === 'Kraken' && !p.contract) return stockSymbols.has(p.symbol) ? p.symbol : undefined
  if (!p.contract) return
  if (p.chain.toLowerCase() === 'solana') return stocks.get(p.contract)?.[0]
  const issue = equities.get(p.contract.toLowerCase())
  if (issue && issue[1].includes(chainId(p.chain)!)) return issue[0]
}

export function stockMint(p: Pick<Position, 'chain' | 'contract' | 'symbol'>) {
  const symbol = stockSymbol(p)
  return symbol && mintBySymbol.get(symbol)
}

// Older versions and indexers may have populated both fields from swaps.
export function clearSwapQuote(p: Position) {
  delete p.market
  if (isStockReference(p)) return
  p.price = null
  delete p.priceSource
  delete p.change
  delete p.stockBaseline
}
