import { blockscout } from '../shared/evm.ts'
import { checked } from './health.ts'
import { type Keys, firstAvailable, request, ProviderError } from './providers.ts'
import { createHash } from 'node:crypto'

// An unrecognized or exhausted PRO key can elicit an x402 payment challenge.
// Never pay or repeat it for each chain. A manual key test always bypasses the pause.
let pause: { keyId: string; until: number } | undefined
let checking: Promise<void> | undefined
export async function scoutPro(path: string, key: string, test = false) {
  const keyId = createHash('sha256').update(key).digest('hex')
  if (!test && checking) await checking
  if (!test && pause?.keyId === keyId && Date.now() < pause.until)
    throw new ProviderError('Blockscout PRO paused.', 402)
  const query = request('https://api.blockscout.com/' + path, {
    headers: { Authorization: 'Bearer ' + key },
    signal: AbortSignal.timeout(5500),
  })
    .then((d) => {
      if (pause?.keyId === keyId) pause = undefined
      return d
    })
    .catch((e) => {
      if (e instanceof ProviderError && e.status === 402) pause = { keyId, until: Date.now() + 900000 }
      throw e
    })
  if (!checking)
    checking = query
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        checking = undefined
      })
  return query
}

export async function scout<T>(
  chain: number,
  path: string,
  keys: Keys,
  parse: (data: any) => T,
  params?: URLSearchParams,
) {
  const host = blockscout[chain]
  const key = keys.Blockscout?.key
  const endpoint = '/api/v2/addresses/' + path + (params ? '?' + params : '')
  const methods: (() => Promise<T>)[] = []
  if (key) methods.push(() => checked('Blockscout', async () => parse(await scoutPro(chain + endpoint, key))))
  if (host)
    methods.push(async () =>
      parse(await request('https://' + host + endpoint, { signal: AbortSignal.timeout(5500) })),
    )
  return firstAvailable('Blockscout', methods)
}

// Paginated ERC-20 and NFT ownership is also available on the tokens route.
// Rebuild pagination locally and never send credentials to a public instance.
export async function scoutHoldings(chain: number, address: string, keys: Keys, type: string) {
  let params = new URLSearchParams()
  const items = []
  for (let page = 0; page < 20; page++) {
    params.set('type', type)
    const data = await scout(
      chain,
      encodeURIComponent(address) + '/tokens',
      keys,
      (data) => {
        if (!Array.isArray(data.items)) throw new ProviderError('Invalid token list.')
        return data
      },
      params,
    )
    items.push(...data.items)
    if (!data.next_page_params) return items
    params = new URLSearchParams(data.next_page_params)
    params.delete('apikey')
  }
  throw new ProviderError('Incomplete token list.')
}
