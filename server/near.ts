import { classifyLiquid, nearTokens } from './liquid.ts'
import { type Position } from '../shared/model.ts'
import { coin, firstAvailable, num, ProviderError, request, rpc, type Keys } from './providers.ts'

const roots = ['https://rpc.mainnet.near.org', 'https://rpc.mainnet.fastnear.com']

// Convert the exact yoctoNEAR digits and exponent in one rounding step.
function near(raw: unknown) {
  if (!/^\d+$/.test(String(raw))) throw new ProviderError('Invalid NEAR balance.')
  return num(String(raw) + 'e-24')
}
async function blocks(path: string, keys: Keys) {
  const url = 'https://api.nearblocks.io/v3/' + path
  const key = keys.NearBlocks?.key
  if (key) {
    const data = await request(url, { headers: { Authorization: 'Bearer ' + key } }).catch(() => null)
    if (data) return data
  }
  return request(url)
}
export async function nearLiquid(address: string, keys: Keys) {
  return firstAvailable('NEAR balance', [
    ...roots.map(
      (url) => async () =>
        near(
          (await rpc(url, 'query', { request_type: 'view_account', account_id: address, finality: 'final' }))
            .amount,
        ),
    ),
    async () =>
      near((await blocks('accounts/' + encodeURIComponent(address) + '/balance', keys)).data.amount),
  ])
}

function call(pool: string, method: string, args: object) {
  return firstAvailable(
    'NEAR staking pool',
    roots.map((url) => async () => {
      const r = await rpc(url, 'query', {
        request_type: 'call_function',
        account_id: pool,
        method_name: method,
        args_base64: Buffer.from(JSON.stringify(args)).toString('base64'),
        finality: 'final',
      })
      if (!Array.isArray(r.result)) throw new ProviderError('Invalid contract response.')
      const result = JSON.parse(Buffer.from(r.result).toString())
      if (method === 'ft_balance_of' && (typeof result !== 'string' || !/^\d+$/.test(result)))
        throw new ProviderError('Invalid liquid staking balance.')
      if (
        method === 'get_account' &&
        (!/^\d+$/.test(result.staked_balance) || !/^\d+$/.test(result.unstaked_balance))
      )
        throw new ProviderError('Missing pool balance.')
      return result
    }),
  )
}

async function nearPools(address: string, keys: Keys, previous: Position[], warnings: string[]) {
  const id = encodeURIComponent(address)
  const [activity, ledger] = await Promise.all([
    request('https://api.fastnear.com/v1/account/' + id + '/staking').catch(() => null),
    firstAvailable(
      'NEAR net deposits',
      [
        () => blocks('kitwallet/staking-deposits/' + id, keys),
        () => request('https://api.kitwallet.app/staking-deposits/' + id),
      ].map((read) => async () => {
        const rows = await read()
        if (!Array.isArray(rows)) throw new ProviderError('Invalid deposit list.')
        return rows
      }),
    ).catch(() => null),
  ])
  if (!Array.isArray(activity?.pools) && !ledger)
    throw new ProviderError('NEAR staking discovery unavailable.')
  const deposits = new Map<string, bigint>()
  const pools = new Set<string>()
  const valid = (p: unknown): p is string => typeof p === 'string' && /^[a-z0-9._-]{2,64}$/.test(p)
  for (const row of ledger ?? [])
    if (valid(row.validator_id)) {
      pools.add(row.validator_id)
      if (/^-?\d+$/.test(row.deposit)) deposits.set(row.validator_id, BigInt(row.deposit))
    }
  if (Array.isArray(activity?.pools))
    for (const row of activity.pools) if (valid(row.pool_id)) pools.add(row.pool_id)
  for (const p of previous) if (p.protocol === 'NEAR' && valid(p.name)) pools.add(p.name)
  if (!pools.size) return []
  const info = await blocks('validators/info', keys).catch(() => null)
  const rate = Number(info?.data?.last_epoch_apy)
  const rows: Position[] = []
  const queue = [...pools]
  let failures = 0
  // Discovery endpoints can include former validators. Read the pool contract
  // for the current balance, never use a historical deposit as today's stake.
  async function load() {
    while (queue.length) {
      const pool = queue.shift()!
      const record = await call(pool, 'get_account', { account_id: address }).catch(() => null)
      if (!record) {
        const saved = previous.filter((p) => p.protocol === 'NEAR' && p.name === pool)
        rows.push(...saved)
        if (saved.length || (deposits.get(pool) ?? 1n) > 0n) failures++
        continue
      }
      const staked = BigInt(record.staked_balance),
        unstaked = BigInt(record.unstaked_balance)
      const net = deposits.get(pool)
      const earned = net != null ? staked + unstaked - net : undefined
      const make = (raw: bigint, category: string, suffix: string): Position => ({
        ...coin('NEAR', near(raw), 'NEAR', pool),
        id: 'near-' + pool + '-' + suffix,
        protocol: 'NEAR',
        poolName: pool,
        category,
        staking: true,
      })
      let primary: Position | undefined
      if (staked > 0n) {
        primary = make(staked, 'Staking', 'stake')
        const validator = await blocks('validators/' + encodeURIComponent(pool), keys).catch(() => null)
        const v = validator?.data
        const fee = v?.fee_denominator ? Number(v.fee_numerator) / Number(v.fee_denominator) : NaN
        if (
          v?.staking_status === 'active' &&
          Number.isFinite(rate) &&
          info.data.last_epoch_apy != null &&
          fee >= 0 &&
          fee <= 1
        ) {
          primary.apy = rate * (1 - fee)
          primary.apySource = 'Estimated from the last NEAR epoch, less the validator fee'
        }
        rows.push(primary)
      }
      if (unstaked > 1000000000000n) {
        const unstake = make(unstaked, record.can_withdraw ? 'Withdrawable' : 'Unbonding', 'unstaked')
        primary ??= unstake
        rows.push(unstake)
      }
      // Already part of the pool balances. Do not add earnings to NAV again.
      if (primary && earned != null && earned >= 0n) {
        primary.earned = near(earned)
        primary.earnedSource = 'estimated'
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, load))
  if (failures) warnings.push('Some NEAR pools could not be read. Saved amounts may be stale.')
  return rows
}
// Both NEP-141 contracts use 24 decimals. Read the owner's shares separately
// from native NEAR and delegated balances and only value the shares once.
async function liquidStakes(address: string, previous: Position[]) {
  const contracts = [...nearTokens.keys()]
  const reads = await Promise.allSettled(
    contracts.map((contract) => call(contract, 'ft_balance_of', { account_id: address })),
  )
  const positions: Position[] = []
  for (const [i, result] of reads.entries()) {
    const contract = contracts[i]
    if (result.status === 'rejected') {
      const saved = previous.find((p) => p.liquidStaking && p.contract === contract)
      if (saved) positions.push(saved)
      continue
    }
    const quantity = near(result.value)
    if (!quantity) continue
    const [symbol, pool] = nearTokens.get(contract)!
    const p = { ...coin(symbol, quantity, 'NEAR', pool), id: 'near-' + contract, contract, tokenDecimals: 24 }
    classifyLiquid(p)
    positions.push(p)
  }
  return { positions, incomplete: reads.some((r) => r.status === 'rejected') }
}

export async function nearWallet(address: string, keys: Keys, previous: Position[], warnings: string[]) {
  const old = previous.filter((p) => !p.manual)
  const [balance, stakes, liquid] = await Promise.allSettled([
    nearLiquid(address, keys),
    nearPools(address, keys, old, warnings),
    liquidStakes(address, old),
  ])
  const shares = liquid.status === 'fulfilled' ? liquid.value.positions : old.filter((p) => p.liquidStaking)
  if (balance.status === 'rejected' && stakes.status === 'rejected' && !shares.length)
    throw new ProviderError('NEAR balances and staking unavailable.')
  if (balance.status === 'rejected') warnings.push('Liquid NEAR unavailable. Saved amounts may be stale.')
  if (stakes.status === 'rejected') warnings.push('NEAR staking unavailable. Saved amounts may be stale.')
  if (liquid.status === 'rejected' || liquid.value.incomplete)
    warnings.push('Some NEAR liquid staking tokens could not be checked. Saved amounts may be stale.')
  return [
    ...(balance.status === 'fulfilled'
      ? [coin('NEAR', balance.value, 'NEAR', 'NEAR')]
      : old.filter((p) => !p.protocol && !p.liquidStaking)),
    ...(stakes.status === 'fulfilled' ? stakes.value : old.filter((p) => p.protocol === 'NEAR')),
    ...shares,
  ]
}
