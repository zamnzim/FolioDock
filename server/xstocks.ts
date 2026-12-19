import { isStockReference, type Position } from '../shared/model.ts'
import { stocks, stockSymbols } from './tokens.ts'
import evmStocks from './xstocks-evm.json' with { type: 'json' }

import { chainId } from '../shared/locations.ts'
export { chainId }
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
