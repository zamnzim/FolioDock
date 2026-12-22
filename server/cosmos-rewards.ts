import { cosmos } from '../shared/model.ts'
import { cosmosHosts } from './cosmos.ts'
import { request } from './providers.ts'
import type { EarnedHistory } from './reward-history.ts'
type Event = { type: string; attributes: { key: string; value: string }[] }
type Tx = { txhash: string; timestamp: string; code: number; events: Event[] }
const fields = (e: Event) => Object.fromEntries(e.attributes.map((a) => [a.key, a.value]))

// Validator rewards can also be withdrawn implicitly on a delegation change.
// Sum confirmed distribution events once and add pending rewards separately.
export async function cosmosRewards(network: string, owner: string, signal: AbortSignal) {
  if (!/^[a-z0-9]+$/.test(owner)) return
  const [, denom, decimals] = cosmos[network]
  for (const host of cosmosHosts(network).slice(0, 2)) {
    const rows = new Map<string, Tx>()
    let complete = false
    for (let page = 1; page <= 10 && !signal.aborted; page++) {
      const params = new URLSearchParams({
        query: "message.sender='" + owner + "'",
        page: String(page),
        limit: '100',
        order_by: 'ORDER_BY_ASC',
      })
      const response = await request('https://' + host + '/cosmos/tx/v1beta1/txs?' + params, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(4400)]),
      }).catch(() => null)
      if (!Array.isArray(response?.tx_responses)) break
      const before = rows.size
      for (const tx of response.tx_responses) {
        if (!tx.txhash) return
        rows.set(tx.txhash, tx)
      }
      const total = Number(response.total ?? response.pagination?.total)
      if (
        (total > 0 && total === rows.size) ||
        (!(total > 0) && !response.pagination?.next_key && response.tx_responses.length < 100)
      ) {
        complete = true
        break
      }
      if (before === rows.size) break
    }
    if (!complete || !rows.size) continue
    const result = new Map<string, { since: number; credited: number }>()
    for (const tx of rows.values()) {
      if (Number(tx.code) !== 0) continue
      const at = Date.parse(tx.timestamp)
      const senders = new Set(
        tx.events
          .filter((e) => e.type === 'message')
          .map((e) => fields(e).sender)
          .filter(Boolean),
      )
      for (const event of tx.events) {
        if (!['delegate', 'redelegate', 'withdraw_rewards'].includes(event.type)) continue
        const a = fields(event)
        if (a.delegator ? a.delegator !== owner : senders.size !== 1 || !senders.has(owner)) continue
        const validator = event.type === 'redelegate' ? a.destination_validator : a.validator
        if (!validator || !(at > 0)) return
        const current = result.get(validator) ?? { since: Infinity, credited: 0 }
        if (event.type !== 'withdraw_rewards') current.since = Math.min(current.since, at)
        else
          for (const item of (a.amount ?? '').split(',')) {
            const match = /^(\d+)(.+)$/.exec(item)
            if (match?.[2] === denom) current.credited += Number(match[1] + 'e-' + decimals)
          }
        result.set(validator, current)
      }
    }
    const history = new Map<string, EarnedHistory>()
    for (const [validator, item] of result) if (Number.isFinite(item.since)) history.set(validator, item)
    if (history.size) return history
  }
}
