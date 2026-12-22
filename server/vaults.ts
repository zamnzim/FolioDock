import type { Position } from '../shared/model.ts'
import { request } from './providers.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'

const key = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const numeric = (x: unknown) =>
  (typeof x === 'number' || (typeof x === 'string' && x.trim() !== '')) && Number.isFinite(Number(x))

// The wallet portfolio has the net value. Vault metrics contain protocol-wide
// interest. Use only the owner's own history or indexed PnL for earnings.
export async function enrichKamino(p: Position, owner: string, cache: MarketCache, old?: Position) {
  const id = p.vaultId
  if (!id || !key.test(id)) return
  const base = 'https://api.kamino.finance/kvaults/'
  const read = (path: string) => request(base + path, { signal: AbortSignal.timeout(5000) })
  const publicData = (suffix: string, ttl: number) =>
    cachedFeed(cache, 'kamino:' + id + suffix, () => read('vaults/' + id + suffix), ttl).catch(() => null)
  const [vault, metrics, pnl] = await Promise.all([
    p.receiptMint && p.poolName ? null : publicData('', 86400_000),
    p.apy == null ? publicData('/metrics', 900_000) : null,
    read('users/' + encodeURIComponent(owner) + '/vaults/' + id + '/pnl').catch(() => null),
  ])
  if (vault?.address === id && vault.state) {
    const { sharesMint, name } = vault.state
    if (typeof sharesMint === 'string' && key.test(sharesMint)) p.receiptMint = sharesMint
    if (typeof name === 'string' && name.trim()) p.name = p.poolName = name.trim().slice(0, 100)
  }
  p.receiptMint ??= old?.receiptMint
  p.poolName ??= old?.poolName
  const apy = [metrics?.apyActual, metrics?.apy7d, metrics?.apy].find(numeric)
  if (apy != null) {
    p.apy = Number(apy) * 100
    p.apySource = 'Kamino vault supply yield, excluding separate incentives'
  }
  if (p.aggregate) return
  // A withdrawal ticket is separate from the active vault balance. Wait until
  // it settles before reconciling that balance against all deposits.
  if (Number(pnl?.queuedValue?.token) > 0) p.rewardsIncomplete = true
  if (Number(pnl?.totalCostBasis?.token) > 0 && numeric(pnl.totalPnl?.token) && !p.rewardsIncomplete) {
    p.earned = Number(pnl.totalPnl.token)
    p.earnedSource = 'reported'
    p.earnedNote =
      'Kamino reports net vault earnings in the deposit token. The dollar equivalent uses its current price.'
  } else if (p.vaultShares && old?.vaultShares && p.symbol === old.symbol && p.vaultId === old.vaultId) {
    const growth = p.quantity / p.vaultShares - old.quantity / old.vaultShares
    p.earned = (old.earned ?? 0) + growth * Math.min(p.vaultShares, old.vaultShares)
    p.earnedSource = 'tracked'
    p.earnedNote =
      'Change in redeemable tokens on the overlapping vault shares between syncs. Deposits and withdrawals between syncs can affect this estimate.'
  }
}
