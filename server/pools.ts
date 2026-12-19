import { type PoolToken, type Position, positionKind } from '../shared/model.ts'
import { num } from './providers.ts'

export type Leg = { p: Position; group?: string; pool?: boolean }

export function poolValue(tokens: PoolToken[]) {
  if (!tokens.length || tokens.some((t) => t.price == null)) return null
  return tokens.reduce((sum, t) => sum + t.quantity * t.price!, 0)
}

export function pair(tokens: PoolToken[]) {
  return [...new Set(tokens.filter((t) => t.role === 'deposit').map((t) => t.symbol))].join(' / ')
}

// Each invocation is scoped to one account. Never combine positions based
// solely on a protocol, tickers or a shared LP receipt contract.
export function combinePools(legs: Leg[]): Position[] {
  const groups = new Map<string, Leg[]>()
  const output: Position[] = []
  for (const leg of legs) {
    const { p, group } = leg
    if (!group || !p.protocol) {
      output.push(p)
      continue
    }
    const key = JSON.stringify([p.chain, group])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(leg)
  }
  for (const [key, entries] of groups) {
    const ps = entries.map((l) => l.p)
    const isReward = (p: Position) => /reward|fees?/i.test(p.category ?? '')
    const deposits = ps.filter((p) => !isReward(p))
    const lp = entries.some(
      ({ p, pool }) => pool || /uniswap/i.test(p.protocol!) || /liquidity|^lp$/i.test(p.category ?? ''),
    )
    if (!lp || !deposits.length || ps.some((p) => p.quantity < 0)) {
      if (deposits.some((p) => positionKind(p) === 'staking'))
        for (const p of ps) if (isReward(p)) p.staking = true
      output.push(...ps)
      continue
    }
    const pool: PoolToken[] = ps.map((p) => ({
      role: isReward(p) ? 'reward' : 'deposit',
      symbol: p.symbol,
      quantity: p.quantity,
      price: p.price,
      contract: p.contract,
    }))
    const name = pair(pool)
    const protocol = deposits.find((p) => p.protocol !== 'DeFi')?.protocol ?? deposits[0].protocol
    output.push({
      id: 'pool-' + key,
      protocol,
      category: 'Liquidity',
      symbol: name,
      name,
      chain: ps[0].chain,
      quantity: 1,
      price: poolValue(pool),
      apy: ps.find((p) => p.apy != null)?.apy,
      pool,
    })
  }
  return output
}

type DeBankToken = {
  symbol?: string
  display_symbol?: string
  amount?: string | number
  price?: number
  id?: string
}
export function depositDetails(supply: DeBankToken[], rewards: DeBankToken[]) {
  function parts(tokens: DeBankToken[], role: PoolToken['role']): PoolToken[] {
    return tokens
      .filter((t) => t.amount != null)
      .map((t) => ({
        role,
        symbol: t.display_symbol || t.symbol || 'Token',
        quantity: num(t.amount),
        price: t.price != null && t.price > 0 ? num(t.price) : null,
        contract: t.id,
      }))
  }
  return [...parts(supply, 'deposit'), ...parts(rewards, 'reward')]
}
