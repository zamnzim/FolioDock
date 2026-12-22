import { type Account, type Position, cosmos, positionKind } from '../shared/model.ts'
import type { SolanaReader } from './solana-reader.ts'
import { solanaRewards } from './solana-rewards.ts'
import { evmRewards, evmRewardContract } from './evm-rewards.ts'
import { cosmosRewards } from './cosmos-rewards.ts'
import { request, type Keys } from './providers.ts'
import { close } from './trades.ts'

// The encrypted transfer archive stores the reconciled cash flow in the
// deposit token. Transaction bodies are discarded at the end of each sync.
export type EarnedHistory = { since: number } & ({ principal: number } | { credited: number })
type Saved = {
  checked: number
  held: number
  result: EarnedHistory
  earned?: number
  underlying?: Position['underlying']
}
export type RewardArchive = Record<string, Saved>

type VaultTx = {
  kvault: string
  transaction: string
  instruction: string
  tokenMint: string
  tokenAmount: string
  numberOfShares: string
  createdOn: string
}
export function kaminoHistory(p: Position, transactions: VaultTx[]): EarnedHistory | undefined {
  if (!p.vaultId || !p.vaultShares || p.aggregate || p.rewardsIncomplete || !Array.isArray(transactions))
    return
  const rows = transactions.filter((t) => t.kvault === p.vaultId).reverse()
  const mint = rows[0]?.tokenMint
  if (!mint || (p.vaultAsset && mint !== p.vaultAsset)) return
  let shares = 0,
    principal = 0,
    since = 0
  const seen = new Set<string>()
  for (const row of rows) {
    const type = row.instruction?.replace(/[_ -]/g, '').toLowerCase()
    const sign = type === 'deposit' ? 1 : type === 'withdraw' || type === 'withdrawal' ? -1 : 0
    const at = Date.parse(row.createdOn),
      qty = Math.abs(Number(row.numberOfShares)),
      amount = Math.abs(Number(row.tokenAmount))
    if (
      !sign ||
      !row.transaction ||
      row.tokenMint !== mint ||
      !(at > 0) ||
      !(qty > 0 && amount > 0) ||
      !Number.isFinite(qty + amount)
    )
      return
    const id = JSON.stringify([row.transaction, type, qty, amount])
    if (seen.has(id)) continue
    seen.add(id)
    if (!since || at < since) since = at
    shares += sign * qty
    principal += sign * amount
    if (shares < -1e-9) return
  }
  if (!since || !close(shares, p.vaultShares)) return
  return { since, principal }
}

function apply(p: Position, history: EarnedHistory) {
  if (!(history.since > 0) || history.since > Date.now() + 60000 || p.underlying?.stale) return false
  const rewards = 'credited' in history
  const amount = rewards
    ? history.credited + (p.pending ?? 0)
    : p.quantity * (p.underlying?.perShare ?? 1) - history.principal
  if (!Number.isFinite(amount)) return false
  p.earned = Math.abs(amount) < 1e-12 ? 0 : amount
  p.earnedSource = 'history'
  p.earnedSince = history.since
  p.earnedNote = rewards
    ? p.protocol === 'Jupiter DAO'
      ? 'JUP credited to this escrow by the Jupiter ASR distributor. Other airdrops are excluded.'
      : 'Claimed delegation rewards plus the current pending amount for this validator.'
    : p.protocol === 'Solana'
      ? 'Stake account balance less net funding, including withdrawals, stake splits, transfers and rent.'
      : p.underlying
        ? 'Current redeemable tokens plus historical withdrawals minus deposits. Share transfers are included only when their redemption values can be verified.'
        : 'Current token balance plus withdrawals minus deposits since the first verified deposit.'
  return true
}

export async function rewardHistory(
  a: Account,
  keys: Keys,
  previous: RewardArchive = {},
  reader: SolanaReader | undefined,
  signal: AbortSignal,
) {
  const archive: RewardArchive = {}
  if (!a.address || a.exchange || a.manualOnly) return archive
  const owner = a.address
  const isCosmos = Object.hasOwn(cosmos, a.network)
  let kamino: Promise<VaultTx[]> | undefined
  let claims: ReturnType<typeof cosmosRewards> | undefined
  const active = a.positions.filter(
    (p) =>
      !p.manual &&
      !p.aggregate &&
      !p.rewardsIncomplete &&
      p.quantity > 0 &&
      (positionKind(p) === 'staking' || p.vaultId),
  )
  const queue = [...active]
  const run = async (p: Position) => {
    const id = JSON.stringify([
      p.chain,
      p.protocol,
      p.contract,
      p.id,
      p.vaultId,
      p.vaultAsset,
      p.stakeAccount,
      p.symbol,
    ])
    const old = previous[id],
      held = p.vaultShares ?? p.quantity
    const stable = old && old.held === held
    const evm = evmRewardContract(p)
    // Only reuse reconciled flows for unchanged balances, never an old
    // exchange rate. Keep the last verified result through provider outages.
    if (stable) archive[id] = old
    const reuse = stable && !isCosmos && Date.now() - old.checked < 3600000
    const needsRate = p.liquidStaking || p.protocol === 'Jupiter Lend'
    let result: EarnedHistory | undefined
    if (reuse && !evm && (!needsRate || p.underlying)) {
      result = old.result
    } else if (p.underlying?.stale) return
    else if (signal.aborted) result = undefined
    else if (reader && p.protocol === 'Kamino' && p.vaultId && p.vaultShares) {
      kamino ??= request(
        'https://api.kamino.finance/kvaults/users/' + encodeURIComponent(owner) + '/transactions',
        { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]) },
      )
      result = kaminoHistory(p, await kamino)
    } else if (reader) {
      result = await solanaRewards(p, owner, reader, signal)
    } else if (isCosmos && p.validator && p.category === 'Staking' && p.pending != null) {
      claims ??= cosmosRewards(a.network, owner, signal)
      result = (await claims)?.get(p.validator)
    } else if (evm) {
      result = await evmRewards(p, evm, owner, keys, signal, reuse ? old.result : undefined).catch(
        () => undefined,
      )
    }
    if (result && apply(p, result)) {
      archive[id] = {
        checked: reuse ? old.checked : Date.now(),
        held,
        result,
        earned: p.earned,
        underlying: p.underlying,
      }
    } else if (stable && p.earned == null && old.earned != null && evm) {
      if (old.underlying) p.underlying = { ...old.underlying, stale: true }
      p.earned = old.earned
      p.earnedSource = 'tracked'
      p.earnedNote = 'Last verified earnings. Current transaction history or redemption rate unavailable.'
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(3, active.length) }, async () => {
      while (queue.length) {
        const p = queue.shift()!
        await run(p).catch(() => {})
      }
    }),
  )
  return archive
}
