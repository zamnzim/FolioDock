import { createHash } from 'node:crypto'
import { day } from '../shared/model.ts'
import { extraRpc, publicEvm, retiredEvm } from '../shared/evm.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { rpc, ProviderError, type Keys } from './providers.ts'
import { report } from './health.ts'

type Source = 'RouteMesh' | 'thirdweb'
export function keyedSources(chain: number, keys: Keys) {
  const available: Source[] = []
  if (retiredEvm.has(chain)) return available
  if (keys.RouteMesh && (publicEvm[chain] || extraRpc(chain, ['RouteMesh']))) available.push('RouteMesh')
  if (keys.thirdweb) available.push('thirdweb')
  return available
}

// The provider URL is built from a catalog ID and sent only to the provider
// selected by the owner. Check chain and freshness before sending an address.
export async function keyedBalance(
  provider: Source,
  chain: number,
  key: string,
  address: string,
  cache: MarketCache,
) {
  if (!Number.isSafeInteger(chain) || chain <= 0 || !key || key === '.' || key === '..')
    throw new ProviderError('Invalid RPC configuration.')
  const root =
    provider === 'RouteMesh'
      ? 'https://lb.routeme.sh/rpc/' + chain + '/'
      : 'https://' + chain + '.rpc.thirdweb.com/'
  const read = (method: string, params: unknown[]) =>
    rpc(root + encodeURIComponent(key), method, params, AbortSignal.timeout(4500))
  const id = provider + ':' + chain + ':' + createHash('sha256').update(key).digest('hex')
  const fresh = await cachedFeed(
    cache,
    id,
    async () => {
      try {
        if (Number(await read('eth_chainId', [])) !== chain) return false
        const block = await read('eth_getBlockByNumber', ['latest', false])
        const age = Date.now() - Number(block?.timestamp) * 1000
        return Number.isFinite(age) && age >= -3600000 && age < day
      } catch {
        return false
      }
    },
    300000,
    900000,
  )
  if (!fresh) {
    report(provider, 'No recent block on the expected network. Check chain support and key permissions.')
    throw new ProviderError('No recent block for this network.')
  }
  const result = await read('eth_getBalance', [address, 'latest'])
  if (typeof result !== 'string' || !/^0x[0-9a-f]{1,64}$/i.test(result))
    throw new ProviderError('Invalid RPC balance.')
  return Number(result)
}
