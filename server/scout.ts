import { blockscout } from '../shared/evm.ts'
import { checked } from './health.ts'
import { type Keys, firstAvailable, request, ProviderError } from './providers.ts'

// Only the official gateway ever receives the key. Public instances get a
// fresh, unauthenticated request and never an upstream-supplied continuation URL.
export async function scout<T>(
  chain: number,
  path: string,
  keys: Keys,
  parse: (data: any) => T,
  params?: URLSearchParams,
) {
  const host = blockscout[chain]
  const key = keys.Blockscout?.key
  const read = async (root: string, auth = false) => {
    const url = new URL(root + '/api/v2/addresses/' + path)
    if (params) url.search = params.toString()
    if (auth && key) url.searchParams.set('apikey', key)
    return parse(await request(url.href, { signal: AbortSignal.timeout(5200) }))
  }
  const methods: (() => Promise<T>)[] = []
  if (key) methods.push(() => checked('Blockscout', () => read('https://api.blockscout.com/' + chain, true)))
  if (host) methods.push(() => read('https://' + host))
  if (!methods.length) throw new ProviderError('No Blockscout instance for chain.')
  return firstAvailable('Blockscout', methods)
}
