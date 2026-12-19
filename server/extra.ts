import { network, networks, publicEvm, type Account, type Position } from '../shared/model.ts'
import { type Key, type Keys, request, coin, num, rpc, firstAvailable, ProviderError } from './providers.ts'
import { checked, report } from './health.ts'
import { nftPositions } from './nfts.ts'
import { stockLogo, stockSymbols, stocks } from './tokens.ts'
import evmStocks from './xstocks-evm.json' with { type: 'json' }
import emoney from './monerium.json' with { type: 'json' }

const aliases: Record<string, number> = {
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
}
export function chainId(name: string) {
  const label = name.toLowerCase()
  return aliases[label] ?? networks.find((n) => n.name.toLowerCase() === label || n.id === label)?.chain
}
const equities = new Map<string, [string, number[]]>(
  Object.entries(evmStocks) as [string, [string, number[]]][],
)
export function classify(p: Position) {
  if (p.manual || p.protocol || p.assetClass) return
  let symbol: string | undefined
  if (p.chain === 'Solana' && p.contract) symbol = stocks.get(p.contract)?.[0]
  else if (p.chain === 'Kraken' && (stockSymbols.has(p.symbol) || p.id.endsWith('.T'))) symbol = p.symbol
  else if (p.contract) {
    const issue = equities.get(p.contract.toLowerCase())
    if (issue && issue[1].includes(chainId(p.chain)!)) symbol = issue[0]
  }
  if (symbol) {
    p.assetClass = 'stock'
    p.symbol = symbol
    p.name = stockSymbols.get(symbol) ?? p.name
    p.logo = stockLogo(symbol)
    delete p.coinId
  }
}

const monerium = 'https://api.monerium.app'
export async function moneriumHeaders(k: Key) {
  let token = k.key
  if (k.secret) {
    const auth = await request(monerium + '/auth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: k.key,
        client_secret: k.secret,
      }).toString(),
    })
    if (typeof auth.access_token !== 'string' || !auth.access_token)
      throw new ProviderError('Missing Monerium token.')
    token = auth.access_token
  }
  return { Accept: 'application/vnd.monerium.api-v2+json', Authorization: 'Bearer ' + token }
}

async function moneyBalances(a: Account, key: Key, ps: Position[], warnings: string[]) {
  const n = network(a.network)!
  const tokens = emoney.filter((t) => n.id === 'evm' || n.chain === t.chainId)
  if (!tokens.length) return
  const auth = await checked('Monerium', () => moneriumHeaders(key)).catch(() => null)
  const wallet = a.address!
  const chains = [...new Set(tokens.map((t) => t.chainId))]
  let missing = false
  await Promise.all(
    chains.map(async (chain) => {
      const list = tokens.filter((t) => t.chainId === chain)
      const chainName = networks.find((n) => n.chain === chain)?.name ?? list[0].chain
      const balances = auth
        ? await checked('Monerium', async () => {
            const q = new URLSearchParams()
            for (const t of list) q.append('currency', t.currency)
            const data = await request(
              monerium + '/balances/' + list[0].chain + '/' + encodeURIComponent(wallet) + '?' + q,
              { headers: auth, signal: AbortSignal.timeout(5200) },
            )
            if (
              !Array.isArray(data.balances) ||
              (data.address && data.address.toLowerCase() !== wallet.toLowerCase()) ||
              (data.chain && data.chain !== list[0].chain)
            )
              throw new ProviderError('Mismatched Monerium response.')
            return new Map<string, number>(
              data.balances.map((b: { currency: string; amount: string }) => [b.currency, num(b.amount)]),
            )
          }).catch(() => null)
        : null
      await Promise.all(
        list.map(async (t) => {
          const contract = t.address.toLowerCase()
          const matches = (p: Position) =>
            !p.manual && !p.protocol && chainId(p.chain) === chain && p.contract?.toLowerCase() === contract
          if (ps.some(matches)) return
          const quantity = balances
            ? (balances.get(t.currency) ?? 0)
            : await firstAvailable(
                'Monerium token',
                (publicEvm[chain] ?? []).slice(0, 2).map((host) => async () => {
                  const raw = await rpc('https://' + host, 'eth_call', [
                    { to: contract, data: '0x70a08231' + wallet.slice(2).padStart(64, '0') },
                    'latest',
                  ])
                  if (!/^0x[0-9a-f]+$/i.test(raw)) throw new ProviderError('Invalid token balance.')
                  return num(raw) / 10 ** t.decimals
                }),
              ).catch(() => null)
          if (quantity == null) {
            missing = true
            ps.push(...a.positions.filter(matches))
          } else if (quantity > 0)
            ps.push({
              id: 'monerium-' + chain + '-' + contract,
              chain: chainName,
              contract,
              symbol: t.symbol,
              name: 'Monerium ' + t.symbol,
              quantity,
              price: null,
            })
        }),
      )
    }),
  )
  if (missing) warnings.push('Some Monerium balances could not be verified. Previous amounts may be stale.')
}

export async function beaconRead(
  key: string,
  endpoint: 'balances' | 'metadata',
  selection: { withdrawal: string } | { validator_identifiers: number[] },
) {
  const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
  let epoch: number | undefined
  if (endpoint === 'balances') {
    const state = await request('https://beaconcha.in/api/v2/ethereum/state', {
      method: 'POST',
      headers,
      body: JSON.stringify({ chain: 'mainnet' }),
      signal: AbortSignal.timeout(6000),
    })
    epoch = state.data?.data_freshness?.validator_data_epoch
    if (!Number.isSafeInteger(epoch)) throw new ProviderError('Beaconcha.in epoch unavailable.')
  }
  const rows = []
  let cursor = ''
  for (let i = 0; i < 20; i++) {
    const response = await request('https://beaconcha.in/api/v2/ethereum/validators/' + endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        chain: 'mainnet',
        epoch,
        validator: selection,
        page_size: 10,
        cursor: cursor || undefined,
      }),
      signal: AbortSignal.timeout(6000),
    })
    if (!Array.isArray(response.data)) throw new ProviderError('Missing validators.')
    rows.push(...response.data)
    cursor = response.paging?.next_cursor
    if (!cursor) return rows
  }
  throw new ProviderError('Incomplete validator data.')
}
async function ethStakes(a: Account, keys: Keys, warnings: string[]) {
  const ids = a.validatorIds ?? []
  const address = a.address!.toLowerCase()
  const name = 'Beaconcha.in'
  const key = keys[name]
  if (!ids.length && !key) return []
  function stake(id: number, amount: number, poolName?: string): Position {
    if (!Number.isSafeInteger(id)) throw new ProviderError('Invalid validator index.')
    return {
      ...coin('ETH', amount, 'Ethereum', 'Ethereum validator #' + id),
      id: 'beacon-' + id,
      protocol: name,
      category: 'Staking',
      poolName: typeof poolName === 'string' && poolName ? poolName.slice(0, 100) : 'Validator #' + id,
      validator: String(id),
    }
  }
  const reads: (() => Promise<Position[]>)[] = []
  if (key)
    reads.push(() =>
      checked(name, async () => {
        const selection = ids.length ? { validator_identifiers: ids } : { withdrawal: address }
        const balances = await beaconRead(key.key, 'balances', selection)
        if (!balances.length && !ids.length) return []
        const meta = await beaconRead(key.key, 'metadata', selection).catch(() => null)
        const positions: Position[] = []
        if (
          ids.length &&
          (!meta ||
            !ids.every(
              (id) =>
                balances.some((b) => b.validator?.index === id) &&
                meta.some((m) => m.validator?.index === id),
            ))
        )
          throw new ProviderError('Incomplete validator metadata.')
        for (const row of balances) {
          const id = row.validator.index
          const info = meta?.find((m) => m.validator.index === id)
          if (ids.length && !ids.includes(id)) continue
          const withdrawal = info?.withdrawal_credentials?.address?.toLowerCase()
          if ((ids.length || withdrawal) && withdrawal !== address) {
            warnings.push('Validator #' + id + ' has a different withdrawal address and was skipped.')
            continue
          }
          const amount = num(row.balance.current) / 1e18
          if (amount > 0)
            positions.push(stake(id, amount, info?.name || info?.operator?.name || info?.owner?.name))
        }
        return positions
      }),
    )
  if (ids.length)
    for (const host of ['ethereum-beacon-api.publicnode.com', 'lodestar-mainnet.chainsafe.io'])
      reads.push(async () => {
        const response = await request(
          'https://' + host + '/eth/v1/beacon/states/finalized/validators?id=' + ids.join(','),
          { signal: AbortSignal.timeout(5500) },
        )
        if (
          !Array.isArray(response.data) ||
          !ids.every((id) => response.data.some((r: { index: string }) => Number(r.index) === id))
        )
          throw new ProviderError('Missing validator.')
        const result = []
        for (const row of response.data) {
          const id = num(row.index)
          if (!ids.includes(id)) continue
          const credential = String(row.validator?.withdrawal_credentials).toLowerCase()
          if (!/^0x0[12]0{22}[a-f0-9]{40}$/.test(credential) || !credential.endsWith(address.slice(2))) {
            warnings.push('Validator #' + id + ' has a different withdrawal address and was skipped.')
            continue
          }
          if (num(row.balance) > 0)
            result.push(
              stake(id, num(row.balance) / 1e9, a.positions.find((p) => p.id === 'beacon-' + id)?.poolName),
            )
        }
        return result
      })
  return firstAvailable('Ethereum validators', reads).catch(() => {
    warnings.push(
      'Ethereum validator lookup failed. Check Beaconcha.in access or add validator indices. Saved amounts may be stale.',
    )
    return a.positions.filter(
      (p) => !p.manual && p.protocol === name && (!ids.length || ids.includes(Number(p.validator))),
    )
  })
}

export async function supplement(a: Account, keys: Keys, positions: Position[], warnings: string[]) {
  const n = network(a.network)!
  const ps = positions.filter((p) => p.assetClass !== 'nft')
  const [items, stakes] = await Promise.all([
    nftPositions(a, keys, positions, warnings).catch(() => {
      warnings.push('NFT discovery incomplete.')
      return a.positions.filter((p) => p.assetClass === 'nft' && !p.manual)
    }),
    n.chain === 1 || n.id === 'evm' ? ethStakes(a, keys, warnings) : Promise.resolve([]),
    n.evm && keys.Monerium
      ? moneyBalances(a, keys.Monerium, ps, warnings).catch(() => {
          report('Monerium', 'Invalid balance response')
          warnings.push('Monerium balances unavailable.')
        })
      : Promise.resolve(),
  ])
  // A confirmed NFT mint may also have appeared as an SPL token via public RPC.
  const mints = new Set(items.filter((p) => p.chain === 'Solana').map((p) => p.contract))
  const result = ps.filter((p) => !p.contract || !mints.has(p.contract))
  for (const p of result) classify(p)
  const indexed = result.some(
    (p) => p.protocol && /beacon chain|eth(ereum)? 2(\.0)?|ethereum validator/i.test(p.protocol),
  )
  if (indexed && stakes.length)
    warnings.push(
      'Validator balances are already covered by the EVM indexer. Beaconcha.in values were skipped.',
    )
  return [...result, ...items, ...(indexed ? [] : stakes)]
}
