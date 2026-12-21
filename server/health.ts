import { AsyncLocalStorage } from 'node:async_hooks'
import type { Health, Provider } from '../shared/model.ts'

// Scope diagnostics to this refresh, even when accounts and providers run in parallel.
// Never keep URLs, credentials, response bodies or exception strings.
const scope = new AsyncLocalStorage<Health>()
export async function monitor<T>(state: { health?: Health }, run: () => Promise<T>) {
  const current: Health = {}
  try {
    return await scope.run(current, run)
  } finally {
    state.health = { ...state.health, ...current }
    // Retire diagnostics from the two discontinued public explorer routes.
    delete state.health['base.blockscout.com']
    delete state.health['polygon.blockscout.com']
  }
}
const hosts: Record<string, string> = {
  'api.etherscan.io': 'Etherscan',
  'api.blockscout.com': 'Blockscout',
  'api.blockchair.com': 'Blockchair',
  'api.zerion.io': 'Zerion',
  'pro-openapi.debank.com': 'DeBank',
  'mainnet.helius-rpc.com': 'Helius',
  'api.vybenetwork.xyz': 'Vybe',
  'api.jup.ag': 'Jupiter',
  'query1.finance.yahoo.com': 'Yahoo Finance',
  'api.exchange.coinbase.com': 'Coinbase token directory',
  'api.coingecko.com': 'CoinGecko',
  'api.coinpaprika.com': 'CoinPaprika',
  'api.nearblocks.io': 'NearBlocks',
  'pro-api.llama.fi': 'DefiLlama Pro',
  'coins.llama.fi': 'DefiLlama',
  'api.opensea.io': 'OpenSea',
  'beaconcha.in': 'Beaconcha.in',
  'min-api.cryptocompare.com': 'CryptoCompare',
  'api.monerium.app': 'Monerium',
  'api.stakewiz.com': 'Stakewiz',
  'validators-api.marinade.finance': 'Marinade',
  'api-mainnet.magiceden.dev': 'Magic Eden',
  'api.kamino.finance': 'Kamino',
  'yields.llama.fi': 'DefiLlama yields',
  'api.dexscreener.com': 'DEX Screener',
  'api.xstocks.fi': 'xStocks',
  'api.fastnear.com': 'FastNEAR',
}
export function source(url: string) {
  const { hostname, pathname } = new URL(url)
  if (hostname === 'api.jup.ag' && pathname.startsWith('/lend/')) return 'Jupiter Lend'
  if (hostname === 'api.kamino.finance' && pathname.startsWith('/kvaults/')) return 'Kamino vaults'
  if (hostname === 'lb.routeme.sh') return 'RouteMesh'
  if (hostname.endsWith('.rpc.thirdweb.com') && pathname !== '/') return 'thirdweb'
  if (hostname === 'api.robinhood.com')
    return pathname.endsWith('/assets') ? 'Robinhood stock registry' : 'Robinhood stock prices'
  if (hostname === 'api.kraken.com') {
    if (pathname === '/0/private/TradesHistory') return 'Kraken trades'
    if (pathname === '/0/private/WithdrawStatus') return 'Kraken withdrawal history'
    if (pathname === '/0/private/Ledgers') return 'Kraken ledger'
    if (pathname === '/0/private/Earn/Allocations') return 'Kraken Earn allocations'
    if (pathname === '/0/private/Earn/Strategies') return 'Kraken Earn strategies'
    return pathname.includes('/private/') ? 'Kraken' : 'Kraken prices'
  }
  if (
    hostname === 'api.exchange.coinbase.com' &&
    (pathname.endsWith('/stats') || pathname.endsWith('/candles'))
  )
    return 'Coinbase price history'
  if (hostname === 'coins.llama.fi' && pathname.startsWith('/prices/historical/'))
    return 'DefiLlama price history'
  if (hostname === 'api.exchange.coinbase.com' && pathname === '/products') return 'Coinbase Exchange markets'
  if (hostname === 'api.coinbase.com' && pathname.endsWith('/historical/fills')) return 'Coinbase fills'
  if (hostname === 'api.coinbase.com' && pathname.endsWith('/transactions')) return 'Coinbase transactions'
  if (hostname === 'api.coinbase.com')
    return pathname.includes('/brokerage/accounts') ? 'Coinbase' : 'Coinbase prices'
  return hosts[hostname] ?? hostname
}
export function report(name: string, reason?: string) {
  const health = scope.getStore()
  if (!health) return
  const row = (health[name] ??= { checked: Date.now() })
  if (reason) row.error ??= reason
  else row.success = true
}
export async function checked<T>(name: Provider, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    report(
      name,
      name === 'Blockscout' && (e as { status?: number })?.status === 402
        ? 'HTTP 402. Check your Blockscout PRO key and remaining credits.'
        : 'Invalid or incomplete response',
    )
    throw e
  }
}
export function responseProblem(name: string, data: any): string | undefined {
  if (
    (data.error && (!Array.isArray(data.error) || data.error.length)) ||
    data.Err?.message ||
    data.Response === 'Error' ||
    data.errors?.length ||
    (name === 'Etherscan' && data.status !== '1')
  ) {
    // Convert known business errors to neutral, fixed labels.
    const message = JSON.stringify(data).slice(0, 500)
    if (/rate.limit|too many|quota/i.test(message)) return 'Rate limit reached'
    if (/invalid.*key|unauthori|denied|permission|forbidden/i.test(message))
      return 'Access denied. Check key and plan'
    return 'Provider rejected the request'
  }
  if (
    (name === 'NearBlocks' && !Array.isArray(data) && data.data == null) ||
    (name === 'Blockchair' && !data.data) ||
    (name === 'Stakewiz' && !Array.isArray(data)) ||
    (name === 'Marinade' && !Array.isArray(data.validators)) ||
    (name === 'Magic Eden' && !Array.isArray(data) && !('floorPrice' in data))
  )
    return 'Incomplete response'
  if (
    (name === 'Coinbase' && !Array.isArray(data.accounts)) ||
    (name === 'Coinbase fills' && !Array.isArray(data.fills)) ||
    (name === 'Coinbase transactions' && !Array.isArray(data.data)) ||
    (name === 'Kraken trades' && !data.result?.trades) ||
    (name === 'Kraken ledger' && !data.result?.ledger) ||
    (name === 'Kraken' && !data.result) ||
    (name.startsWith('Kraken Earn ') && !Array.isArray(data.result?.items)) ||
    (name === 'Helius' && data.result == null) ||
    (name === 'Zerion' && !Array.isArray(data.data)) ||
    (name === 'Vybe' && !Array.isArray(data.data?.portfolio ?? data.portfolio)) ||
    (name === 'Jupiter Lend' && !Array.isArray(data)) ||
    (name === 'DeBank' && !Array.isArray(data)) ||
    (name === 'DefiLlama yields'
      ? !Array.isArray(data.data)
      : name.startsWith('DefiLlama') && (!data.coins || typeof data.coins !== 'object')) ||
    (name === 'OpenSea' && !Array.isArray(data.nfts) && !data.total) ||
    (name === 'Beaconcha.in' && !Array.isArray(data.data) && !data.data?.data_freshness)
  )
    return 'Incomplete response'
}
