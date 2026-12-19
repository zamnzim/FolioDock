import type { Account, Snapshot } from '../shared/model.ts'
import { locationOf, type Location } from '../shared/locations.ts'

export function networksIn(accounts: Account[]) {
  const options = new Map<string, Location>()
  for (const a of accounts) {
    if (a.network === 'evm') {
      for (const p of a.positions) {
        const item = locationOf(a, p)
        options.set(item.id, item)
      }
    } else {
      const item = locationOf(a)
      options.set(item.id, item)
    }
  }
  return [...options.values()].sort(
    (a, b) => Number(a.exchange) - Number(b.exchange) || a.name.localeCompare(b.name),
  )
}
export function filterAccounts(accounts: Account[], scope: string) {
  if (!scope) return accounts
  return accounts.flatMap((a) => {
    if (a.network !== 'evm') return locationOf(a).id === scope ? [a] : []
    const positions = a.positions.filter((p) => locationOf(a, p).id === scope)
    if (!positions.length) return []
    return [{ ...a, positions, hiddenManual: a.hiddenManual?.filter((p) => locationOf(a, p).id === scope) }]
  })
}
// Account-wide samples from older installations cannot be attributed to
// one of the chains in an aggregate wallet. Never chart them as that chain.
export function filterHistory(history: Snapshot[], accounts: Account[], scope: string) {
  const multi = accounts.filter((a) => a.network === 'evm')
  if (!scope || !multi.length) return history
  return history.flatMap((point) => {
    if (multi.some((a) => Object.hasOwn(point.values, a.id) && !point.chains?.[a.id])) return []
    const values = { ...point.values },
      nfts = { ...point.nfts }
    for (const a of multi) {
      if (!point.chains?.[a.id]) continue
      const pair = point.chains[a.id][scope]
      values[a.id] = pair?.[0] ?? 0
      nfts[a.id] = pair?.[1] ?? 0
    }
    return [{ ...point, values, nfts }]
  })
}
