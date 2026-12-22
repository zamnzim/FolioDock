import { type Position, day } from '../shared/model.ts'
import { firstAvailable, num, request, rpc } from './providers.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import yieldPools from './liquid-yields.json' with { type: 'json' }
import { report } from './health.ts'

// Pool UUIDs from yields.llama.fi/pools, limited to each issuer's staking product.
// The same collateral can appear in many unrelated lending and liquidity pools.
const pools = new Map(Object.entries(yieldPools))
pools.set('WSTETH', yieldPools.STETH)
pools.set('EETH', yieldPools.WEETH)
pools.set('WSTHYPE', yieldPools.STHYPE)
pools.set('WRSETH', yieldPools.RSETH)
export async function liquidYields(positions: Position[], cache: MarketCache = new Map()) {
  const groups = new Map<string, Position[]>()
  for (const p of positions) {
    if (!p.liquidStaking || p.apy != null || p.aprEstimate || p.manual) continue
    const pool = pools.get(p.symbol.toUpperCase())
    if (!pool) continue
    if (!groups.has(pool)) groups.set(pool, [])
    groups.get(pool)!.push(p)
  }
  const work = [...groups]
  await Promise.all(
    Array.from({ length: Math.min(3, work.length) }, async () => {
      for (let next = work.pop(); next; next = work.pop()) {
        const [pool, ps] = next
        const apy = await cachedFeed(
          cache,
          'lst-apy:' + pool,
          async () => {
            const response = await request('https://yields.llama.fi/chart/' + pool, {
              signal: AbortSignal.timeout(5500),
            })
            const point = response.data.at(-1)
            const age = Date.now() - Date.parse(point?.timestamp)
            const rate = num(point?.apy)
            if (!(age >= -day && age <= 7 * day) || rate < -100 || rate > 1000) {
              report('DefiLlama yields', 'Invalid or stale staking rate')
              return null
            }
            return rate
          },
          60 * 60_000,
        ).catch(() => null)
        if (apy != null)
          for (const p of ps) {
            p.apy = apy
            p.apySource = 'DefiLlama estimate for the underlying staking pool'
          }
      }
    }),
  )
}

// Cosmos REST returns outstanding rewards, not a full account statement.
// Start with outstanding rewards and count increases only. A lower pending
// amount after a claim starts the next accrual window.
export async function cosmosYield(
  positions: Position[],
  previous: Position[],
  validators: Map<string, string>,
  pending: Map<string, number>,
  host: string,
) {
  const stakes = positions.filter((p) => p.category === 'Staking' && validators.has(p.id))
  if (!stakes.length) return
  for (const p of stakes) {
    const old = previous.find((x) => x.id === p.id)
    const now = pending.get(validators.get(p.id)!)
    if (now != null) {
      p.pending = now
      const before = old?.pending ?? 0
      p.earned = (old?.earned ?? 0) + (now >= before ? now - before : now)
      p.earnedSource = 'tracked'
    } else if (old?.earned != null) {
      p.earned = old.earned
      p.pending = old.pending
      p.earnedSource = 'tracked'
      // Yesterday's pending amount may have been claimed already.
      p.rewardsIncomplete = true
      p.earnedNote = 'The latest pending rewards were unavailable. Showing the previous observation.'
    }
  }
  const read = (path: string) =>
    request('https://' + host + '/cosmos/' + path, { signal: AbortSignal.timeout(4000) })
  const metadata = Promise.allSettled(
    stakes.slice(0, 24).map(async (p) => {
      const { validator } = await read(
        'staking/v1beta1/validators/' + encodeURIComponent(validators.get(p.id)!),
      )
      if (validator.description?.moniker) p.poolName = String(validator.description.moniker).slice(0, 100)
      return { p, validator }
    }),
  )
  const [mint, pool, dist] = await Promise.all([
    read('mint/v1beta1/annual_provisions'),
    read('staking/v1beta1/pool'),
    read('distribution/v1beta1/params'),
  ]).catch(async (err) => {
    await metadata
    throw err
  })
  const names = await metadata
  const gross =
    (num(mint.annual_provisions) / num(pool.pool.bonded_tokens)) * (1 - num(dist.params.community_tax))
  if (!Number.isFinite(gross) || gross < 0 || gross > 2) return
  await Promise.allSettled(
    names.map(async (row) => {
      if (row.status === 'rejected') return
      const { p, validator } = row.value
      if (validator.jailed || validator.status !== 'BOND_STATUS_BONDED') return
      const fee = num(validator.commission.commission_rates.rate)
      if (fee < 0 || fee > 1) return
      p.apy = 100 * Math.expm1(365 * Math.log1p((gross * (1 - fee)) / 365))
      p.apySource =
        'Estimated from current issuance, bonded supply, community tax and validator commission with daily compounding'
    }),
  )
}

// Resolve stake accounts by the delegation's vote key, never its owner.
export async function solanaNames(stakes: Position[], previous: Position[]) {
  const missing = new Set(stakes.flatMap((p) => (p.validator ? [p.validator] : [])))
  if (!missing.size) return
  for (const provider of [
    'https://api.stakewiz.com/validators',
    'https://validators-api.marinade.finance/validators',
  ]) {
    const result = await request(provider, { signal: AbortSignal.timeout(5000) }).catch(() => null)
    const rows = result?.validators ?? result
    if (!Array.isArray(rows)) continue
    for (const row of rows) {
      const vote = row?.vote_identity ?? row?.vote_account
      if (!missing.has(vote)) continue
      const name = row.name ?? row.info_name
      if (typeof name !== 'string' || !name.trim()) continue
      for (const p of stakes)
        if (p.validator === vote) {
          p.poolName = name.trim().slice(0, 100)
          if (p.apy == null && typeof row.staking_apy === 'number' && row.staking_apy >= 0) {
            p.apy = row.staking_apy
            p.apySource = 'Stakewiz validator staking yield estimate'
          }
        }
      missing.delete(vote)
    }
    if (!missing.size) break
  }
  for (const p of stakes)
    if (p.validator && !p.poolName) p.poolName = previous.find((x) => x.validator === p.validator)?.poolName
}

export async function solanaYield(stakes: Position[], previous: Position[], urls: string[]) {
  if (!stakes.length) return
  const read = (method: string, args: unknown[]) =>
    firstAvailable(
      method,
      urls.map((url) => () => rpc(url, method, args)),
    )
  for (const p of stakes) {
    const old = previous.find((x) => x.id === p.id && !x.manual)
    if (old?.rewardEpoch != null) {
      p.rewardEpoch = old.rewardEpoch
      p.earned = old.earned
      p.earnedSource = 'tracked'
    }
  }
  for (let i = 0; i < stakes.length; i += 100) {
    const group = stakes.slice(i, i + 100)
    const rewards = await read('getInflationReward', [group.map((p) => p.id), { commitment: 'finalized' }])
    if (!Array.isArray(rewards)) continue
    const slot = rewards.find((r) => r?.effectiveSlot)?.effectiveSlot
    let ms = 0
    if (slot) {
      try {
        const info = await read('getEpochInfo', [])
        const [start, end] = await Promise.all([
          read('getBlockTime', [slot - num(info.slotsInEpoch)]),
          read('getBlockTime', [slot]),
        ])
        ms = (num(end) - num(start)) * 1000
      } catch {}
    }
    group.forEach((p, j) => {
      const r = rewards[j]
      if (!r || !Number.isSafeInteger(r.epoch) || !Number.isFinite(r.amount) || r.amount < 0) return
      if (p.rewardEpoch == null || p.rewardEpoch < r.epoch) {
        p.earned = (p.earned ?? 0) + r.amount / 1e9
        p.earnedSource = 'tracked'
        p.rewardEpoch = r.epoch
      }
      const base = Number(r.postBalance) - r.amount
      if (base > 0 && ms > day / 4 && ms < day * 7 && r.effectiveSlot === slot) {
        const estimate = 100 * Math.expm1((Math.log1p(r.amount / base) * 365 * day) / ms)
        if (Number.isFinite(estimate)) {
          p.apy = estimate
          p.apySource = 'Estimated by compounding the last observed epoch reward over a year'
        }
      }
    })
  }
}
