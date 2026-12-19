import { publicEvm, type Position, type Network } from '../shared/model.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { firstAvailable, ProviderError, request, rpc, type Keys } from './providers.ts'
import { robinhoodAssets } from './robinhood.ts'
import { directBalances } from './evm-balances.ts'
import { contracts } from './tokens.ts'
import { report } from './health.ts'

// CoinGecko asset_platforms matched by numeric chain identifier. Only use
// addresses from that platform, never a ticker or an external RPC URL.
const platforms: Record<number, string> = {
  1: 'ethereum',
  10: 'optimistic-ethereum',
  14: 'flare-network',
  19: 'songbird',
  25: 'cronos',
  30: 'rootstock',
  40: 'telos',
  42: 'lukso',
  56: 'binance-smart-chain',
  57: 'syscoin',
  61: 'ethereum-classic',
  88: 'tomochain',
  130: 'unichain',
  137: 'polygon-pos',
  143: 'monad',
  146: 'sonic',
  199: 'bittorrent',
  250: 'fantom',
  288: 'boba',
  324: 'zksync',
  360: 'shape',
  592: 'astar',
  888: 'wanchain',
  999: 'hyperevm',
  1088: 'metis-andromeda',
  1116: 'core',
  1329: 'sei-v2',
  1514: 'story',
  4663: 'robinhood',
  5000: 'mantle',
  5031: 'somnia',
  5042: 'arc',
  8217: 'klay-token',
  8453: 'base',
  16661: '0g',
  36900: 'adi-chain',
  42161: 'arbitrum-one',
  42220: 'celo',
  42793: 'etherlink',
  43114: 'avalanche',
  59144: 'linea',
  80094: 'berachain',
  200901: 'bitlayer',
  534352: 'scroll',
  245022934: 'neon-evm',
}
const platformIds = new Map(Object.entries(platforms).map(([id, name]) => [name, Number(id)]))
const multicallChains = new Set([
  1, 10, 14, 19, 25, 30, 40, 42, 56, 57, 88, 130, 137, 143, 146, 199, 250, 288, 324, 360, 592, 888, 999, 1088,
  1116, 1329, 1514, 4663, 5000, 5042, 8217, 8453, 16661, 42161, 42220, 42793, 43114, 59144, 80094, 200901,
  534352, 245022934,
])
const url = 'https://api.coingecko.com/api/v3/coins/list?include_platform=true'
type Asset = { symbol: string; name: string; coinId?: string }
type Directory = Map<string, Asset>
function catalog(cache: MarketCache, keys: Keys) {
  return cachedFeed(
    cache,
    url,
    async () => {
      const headers: Record<string, string> = keys.CoinGecko
        ? { 'x-cg-demo-api-key': keys.CoinGecko.key }
        : {}
      const read = (h: Record<string, string>) =>
        request(url, { headers: h, signal: AbortSignal.timeout(8000) })
      const data = await read(headers).catch((e) =>
        keys.CoinGecko && [401, 403].includes(e.status) ? read({}).catch(() => null) : null,
      )
      if (!Array.isArray(data)) {
        if (data) report('CoinGecko', 'Missing public token directory.')
        return null
      }
      const byChain = new Map<number, Directory>()
      for (const coin of data) {
        if (typeof coin?.id !== 'string' || !/^[a-z0-9_.-]{1,120}$/.test(coin.id) || !coin.platforms) continue
        for (const [name, raw] of Object.entries(coin.platforms)) {
          const chain = platformIds.get(name)
          if (!chain || typeof raw !== 'string' || !/^0x[0-9a-f]{40}$/i.test(raw) || /^0x0{40}$/.test(raw))
            continue
          if (!byChain.has(chain)) byChain.set(chain, new Map())
          byChain.get(chain)!.set(raw.toLowerCase(), {
            coinId: coin.id,
            symbol: String(coin.symbol || coin.id)
              .slice(0, 30)
              .toUpperCase(),
            name: String(coin.name || coin.id).slice(0, 100),
          })
        }
      }
      return byChain
    },
    12 * 3600_000,
    600_000,
  )
}

const word = (n: number) => n.toString(16).padStart(64, '0')
// Multicall3 tryAggregate(false, (address,bytes)[]). Every call reads
// balanceOf(owner) and every valid reply is one uint256. Ignore reverts.
export function balanceQuery(contracts: string[], owner: string) {
  const data = '70a08231' + owner.slice(2).padStart(64, '0')
  const offsets = contracts.map((_, i) => word(contracts.length * 32 + 160 * i))
  const entries = contracts.map(
    (contract) => contract.slice(2).padStart(64, '0') + word(64) + word(36) + data.padEnd(128, '0'),
  )
  return '0xbce38bd7' + word(0) + word(64) + word(contracts.length) + offsets.join('') + entries.join('')
}
export function positiveBalances(raw: unknown, contracts: string[]) {
  const invalid = () => new ProviderError('Invalid Multicall balance response.')
  if (
    typeof raw !== 'string' ||
    raw.length > 2_000_000 ||
    !/^0x[0-9a-f]+$/i.test(raw) ||
    raw.length % 64 !== 2
  )
    throw invalid()
  function number(at: number) {
    if (!Number.isSafeInteger(at) || at % 32 !== 0 || at < 0 || 2 + (at + 32) * 2 > String(raw).length)
      throw invalid()
    return Number('0x' + String(raw).slice(2 + at * 2, 66 + at * 2))
  }
  if (number(0) !== 32 || number(32) !== contracts.length) throw invalid()
  const found: string[] = []
  let checked = 0
  for (let i = 0; i < contracts.length; i++) {
    const start = 64 + number(64 + 32 * i)
    if (start < 64 + contracts.length * 32) throw invalid()
    if (number(start) !== 1 || number(start + 32) !== 64 || number(start + 64) !== 32) continue
    checked++
    if (number(start + 96) > 0) found.push(contracts[i])
  }
  if (!checked) throw invalid()
  return found
}
async function balances(chain: number, batch: string[], owner: string) {
  const call = { to: '0xcA11bde05977b3631167028862bE2a173976CA11', data: balanceQuery(batch, owner) }
  return firstAvailable(
    'Token discovery',
    (publicEvm[chain] ?? []).map((host) => async () => {
      const result = await rpc('https://' + host, 'eth_call', [call, 'latest'], AbortSignal.timeout(6000))
      return positiveBalances(result, batch)
    }),
  )
}

export async function discoverTokens(
  n: Network,
  owner: string,
  keys: Keys,
  cache: MarketCache,
  active: boolean,
  warnings: string[],
) {
  const chain = n.chain!
  const result: Position[] = []
  if (!platforms[chain] || !/^0x[0-9a-f]{40}$/i.test(owner)) return result
  const [tokens, stocks] = await Promise.all([
    catalog(cache, keys),
    chain === 4663 ? robinhoodAssets(cache) : null,
  ])
  const unavailable = 'CoinGecko token directory unavailable. New token discovery is limited.'
  if (!tokens && !warnings.includes(unavailable)) warnings.push(unavailable)
  if (chain === 4663 && !stocks)
    warnings.push('Robinhood stock registry unavailable. Some stock tokens may be missing.')
  const list: Directory = new Map()
  if (stocks)
    for (const [address, issue] of stocks) list.set(address, { symbol: issue.symbol, name: issue.name })
  for (const [address, asset] of tokens?.get(chain) ?? []) if (!list.has(address)) list.set(address, asset)
  for (const [contract] of contracts[chain] ?? []) list.delete(contract)
  // Probe common assets even in gas-less wallets. A stock transfer can
  // arrive on Robinhood Chain before the wallet has ever held native ETH.
  let entries = [...list.keys()]
  if (!active && chain !== 4663 && entries.length > 180)
    entries = entries.filter((address) =>
      /^(USD[CTG]|USDT0|USDC\.E|WBTC|WETH|DAI|WBNB|WAVAX)$/.test(list.get(address)!.symbol),
    )
  if (!entries.length) return result
  let candidates = entries
  if (multicallChains.has(chain)) {
    candidates = []
    for (let i = 0; i < entries.length && i < 6400; i += 200) {
      try {
        candidates.push(...(await balances(chain, entries.slice(i, i + 200), owner)))
      } catch {
        if (stocks && i < stocks.size) {
          const fallback = await directBalances(chain, owner, [...stocks.keys()].slice(i, 6400)).catch(
            () => null,
          )
          if (fallback) candidates.push(...fallback)
          if (fallback && entries.length === stocks.size) break
        }
        warnings.push(
          n.name + ' listed token discovery was incomplete. Known contracts are checked separately.',
        )
        break
      }
    }
  } else candidates = candidates.slice(0, 20)
  for (const contract of candidates) {
    const info = list.get(contract)!
    result.push({
      ...info,
      id: n.id + '-erc20-' + contract,
      contract,
      chain: n.name,
      quantity: 0,
      price: null,
    })
  }
  return result
}
