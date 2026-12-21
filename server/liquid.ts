import { chainId } from '../shared/locations.ts'
import { isKrakenEarn, type Position } from '../shared/model.ts'
import catalog from './liquid-tokens.json' with { type: 'json' }

// Mint, symbol and pool identifiers from the Sanctum LST list (excluding
// ReservePool). EVM deployments and price IDs from CoinGecko's platform list.
// https://github.com/igneous-labs/sanctum-lst-list
// https://api.coingecko.com/api/v3/coins/list?include_platform=true
export const nearTokens = new Map([
  ['meta-pool.near', ['stNEAR', 'Meta Pool', 'staked-near']],
  ['linear-protocol.near', ['LiNEAR', 'LiNEAR', 'linear-protocol']],
])
const solana = new Map(Object.entries(catalog.solana))
const networks = new Map(
  Object.entries(catalog.evm).map(([id, rows]) => [Number(id), new Map(Object.entries(rows))]),
)
export const liquidContracts = (id: number) => networks.get(id)

// Only custodial balances have a trusted ticker without a deployment.
// Restrict to unambiguous codes, e.g. ETH2.S belongs to Earn.
const custodial = new Map<string, string[]>()
const exchangeCodes = new Set(
  'JITOSOL MSOL JUPSOL BSOL STETH WSTETH CBETH RETH WEETH SAVAX BNSOL BBSOL WSTHYPE STHYPE WBETH ETHX EZETH EETH RSETH OSETH PUFETH SWETH XORCA'.split(
    ' ',
  ),
)
for (const [symbol, pool, id] of [
  ...solana.values(),
  ...[...networks.values()].flatMap((n) => [...n.values()]),
]) {
  const ticker = symbol.toUpperCase()
  if (!custodial.has(ticker) && exchangeCodes.has(ticker)) custodial.set(ticker, [symbol, pool, id])
}

export function classifyLiquid(p: Position) {
  if (
    p.manual ||
    p.pool ||
    p.aggregate ||
    p.staking ||
    isKrakenEarn(p) ||
    p.assetClass === 'nft' ||
    p.assetClass === 'stock' ||
    !(p.quantity > 0) ||
    (p.protocol && !/^(asset|wallet)$/i.test(p.category ?? ''))
  )
    return
  const match = p.contract
    ? p.chain.toLowerCase() === 'solana'
      ? solana.get(p.contract)
      : p.chain === 'NEAR'
        ? nearTokens.get(p.contract)
        : networks.get(chainId(p.chain) ?? -1)?.get(p.contract.toLowerCase())
    : p.chain === 'Kraken' || p.chain === 'Coinbase'
      ? custodial.get(p.symbol.toUpperCase())
      : undefined
  if (!match) return
  const [symbol, pool, id] = match
  // Keep one balance, with its own token price. Adding a synthetic stake or
  // valuing the underlying separately would double-count these shares.
  if (p.contract) p.symbol = symbol
  p.poolName = pool
  p.category = 'Liquid staking'
  p.liquidStaking = true
  p.staking = true
  p.coinId = id
  delete p.protocol
}
