import {
  assetKey,
  day,
  network,
  type Account,
  type Position,
  type Snapshot,
  type BasisFlow,
} from '../shared/model.ts'
import { chainId } from '../shared/locations.ts'
import { close, costBasis, fingerprint, type Fill, type Payout } from './trades.ts'
import { eligible, reconcile, walletHistory, type Receipt } from './receipts.ts'
import { rewardHistory, type RewardArchive } from './reward-history.ts'
import { solanaReader } from './solana-reader.ts'
import { entryPrice, trustedTicker, type EntryPrice } from './entry-prices.ts'
import { stockMint } from './xstocks.ts'
import type { Keys } from './providers.ts'
import type { MarketCache } from './market-cache.ts'

type Row = Receipt & { quote?: EntryPrice }
type Journal = { at: number; rows: Row[]; held: number; complete: boolean }
type Records = { destinations: string[]; journals: Record<string, Journal>; rewards?: RewardArchive }
// Private comparison material. Only calculated marks and their provenance are
// sent to the UI. Each portfolio owns an independent encrypted archive.
export type Archive = { payouts: Record<string, Payout[]>; wallets: Record<string, Records> }
export const archive = (): Archive => ({ payouts: {}, wallets: {} })
const key = (p: Position) => JSON.stringify([assetKey(p), p.id, p.chain])
type Target = {
  a: Account
  p: Position
  destinations: string[]
  events: Row[]
  confirmed: boolean
  matches: Map<Row, Payout>
}
const symbol = (p: Position) => (p.assetClass === 'stock' && stockMint(p) ? p.symbol : trustedTicker(p))
const netLabels: Record<string, number> = {
  ethereum: 1,
  erc20: 1,
  'ethereum network': 1,
  'arbitrum one': 42161,
  arbitrum: 42161,
  base: 8453,
  optimism: 10,
  polygon: 137,
  bsc: 56,
  'bnb smart chain': 56,
  'robinhood chain': 4663,
}
function routeFits(w: Payout, t: Target) {
  if (w.symbol !== symbol(t.p)) return false
  if (w.destination && !t.destinations.includes(w.destination)) return false
  const label = w.network?.toLowerCase().trim() ?? ''
  const net = Object.entries(netLabels).find(([name]) => label === name || label.startsWith(name + ' ('))?.[1]
  if (net && net !== (chainId(t.p.chain) ?? network(t.a.network)?.chain)) return false
  if (label.includes('solana') && t.a.network !== 'solana') return false
  return true
}
function matches(w: Payout, t: Target, r: Row) {
  if (r.qty <= 0 || !close(r.qty, w.qty) || !routeFits(w, t)) return false
  if (w.tx && r.tx) return w.tx === r.tx
  return !!w.destination && Math.abs(w.at - r.at) <= day
}
function link(targets: Target[], payouts: Payout[]) {
  // If an indexer has no receipt data, a verified destination and an exactly
  // reconciling set of debits can establish a direct match. Never use ticker,
  // amount or proximity in time alone.
  for (const t of targets) {
    if (t.confirmed || t.events.length) continue
    const direct = payouts.filter(
      (w) => w.destination && routeFits(w, t) && targets.filter((other) => routeFits(w, other)).length === 1,
    )
    if (
      direct.length &&
      close(
        direct.reduce((n, w) => n + w.qty, 0),
        t.p.quantity,
      )
    ) {
      t.events = direct.map((w) => ({ at: w.at, qty: w.qty }))
      direct.forEach((w, i) => t.matches.set(t.events[i], w))
    }
  }
  const claims = new Map<string, Array<{ t: Target; r: Row; w: Payout }>>()
  for (const t of targets) {
    if (!t.confirmed) continue
    for (const r of t.events) {
      const candidates = payouts.filter((w) => matches(w, t, r))
      if (candidates.length !== 1) continue
      const w = candidates[0]
      const list = claims.get(w.id) ?? []
      list.push({ t, r, w })
      claims.set(w.id, list)
    }
  }
  for (const list of claims.values())
    if (list.length === 1) {
      const [{ t, r, w }] = list
      t.matches.set(r, w)
    }
}

async function prepare(
  a: Account,
  records: Archive,
  keys: Keys,
  fresh: boolean,
  used: string[],
  signal: AbortSignal,
) {
  const positions = a.positions.filter(eligible)
  const prior = records.wallets[a.id]
  const destinations = used.length
    ? used.map((address) => fingerprint(address)!)
    : (prior?.destinations ?? [fingerprint(a.address)!])
  const journals: Record<string, Journal> = {}
  const refresh: Position[] = []
  for (const p of positions) {
    const old = prior?.journals[key(p)]
    if (old && close(old.held, p.quantity) && (!fresh || (old.complete && Date.now() - old.at < 6 * 3600000)))
      journals[key(p)] = old
    else if (fresh) refresh.push(p)
  }
  const reader = a.network === 'solana' ? solanaReader(keys, signal) : undefined
  const rewards = fresh
    ? rewardHistory(a, keys, prior?.rewards, reader, signal).catch(() => prior?.rewards)
    : prior?.rewards
  if (refresh.length) {
    const scan = await walletHistory(a, refresh, keys, used, signal, reader).catch(
      () => new Map<Position, Receipt[]>(),
    )
    for (const p of refresh) {
      const old = prior?.journals[key(p)]
      const recent = scan.get(p) ?? []
      const rows = reconcile(recent, p.quantity)
      if (!rows && old?.complete && close(old.held, p.quantity) && !recent.length) {
        journals[key(p)] = old
        continue
      }
      const events: Row[] = (rows ?? recent.slice(0, 1)).map((r) => ({
        ...r,
        quote: old?.rows.find((v) => r.at === v.at && r.tx === v.tx && r.qty === v.qty)?.quote,
      }))
      journals[key(p)] = { held: p.quantity, at: Date.now(), rows: events, complete: !!rows }
    }
  }
  records.wallets[a.id] = { destinations, journals, rewards: await rewards }
  return positions.map((p): Target => {
    const j = journals[key(p)]
    return { a, p, destinations, events: j?.rows ?? [], confirmed: !!j?.complete, matches: new Map() }
  })
}

export async function reconcileTransfers(
  accounts: Account[],
  fresh: Set<Account>,
  records: Archive,
  keys: Keys,
  cache: MarketCache,
  history: Snapshot[],
  derived: Map<string, string[]> = new Map(),
) {
  const wallets = accounts.filter((a) => a.address && !a.manualOnly && !a.exchange)
  if (!wallets.length) return
  const payouts = accounts.flatMap((a) => (a.exchange ? (records.payouts[a.id] ?? []) : []))
  const sent = new Map<string, BasisFlow[]>()
  for (const a of accounts)
    if (a.exchange) {
      for (const { basis } of [...a.positions, ...(a.closed ?? [])])
        for (const f of basis?.flows ?? []) {
          if (f.kind !== 'withdrawal' || !f.id) continue
          const list = sent.get(f.id) ?? []
          list.push(f)
          sent.set(f.id, list)
        }
    }
  const signal = AbortSignal.timeout(35000)
  const targets: Target[] = []
  for (let i = 0; i < wallets.length; i += 3) {
    const batch = await Promise.all(
      wallets
        .slice(i, i + 3)
        .map((a) => prepare(a, records, keys, fresh.has(a), derived.get(a.id) ?? [], signal)),
    )
    targets.push(...batch.flat())
  }
  link(targets, payouts)
  let lookups = 0
  for (let i = 0; i < targets.length; i += 3)
    await Promise.all(
      targets.slice(i, i + 3).map(async (t) => {
        const { p, events } = t
        delete p.basis
        delete p.basisIssue
        if (!t.confirmed && (!events.length || t.matches.size !== events.length)) {
          p.basisIssue = events.length ? 'balance' : 'receipts'
          return
        }
        const fills: Fill[] = []
        for (const r of events) {
          const w = t.matches.get(r)
          if (!r.quote && lookups < 72 && !signal.aborted) {
            lookups++
            r.quote = await entryPrice(p, r.at, history, cache, signal).catch(() => undefined)
          }
          if (w) {
            const flow: BasisFlow = {
              kind: 'transfer',
              id: w.id,
              at: w.at,
              receivedAt: t.confirmed ? r.at : undefined,
              quantity: r.qty,
              cost: w.usd,
              exchange: w.exchange,
              match: w.tx && w.tx === r.tx ? 'transaction' : 'destination',
              ...r.quote,
            }
            for (const out of sent.get(w.id) ?? []) Object.assign(out, r.quote)
            fills.push({ symbol: p.symbol, at: w.at, qty: r.qty, usd: w.usd, estimated: w.estimated, flow })
          } else if (r.qty < 0) {
            fills.push({
              symbol: p.symbol,
              at: r.at,
              qty: r.qty,
              usd: 0,
              flow: { kind: 'outgoing', at: r.at, quantity: r.qty, cost: 0, ...r.quote },
            })
          } else if (r.quote) {
            const cost = r.qty * r.quote.price
            fills.push({
              symbol: p.symbol,
              at: r.at,
              qty: r.qty,
              usd: cost,
              estimated: true,
              flow: { kind: 'receipt', at: r.at, quantity: r.qty, cost, ...r.quote },
            })
          } else {
            p.basisIssue = 'quote'
            return
          }
        }
        p.basis = costBasis(fills, p.quantity)
        if (!p.basis) p.basisIssue = 'balance'
      }),
    )
}

export function clearExchangeLinks(accounts: Account[], records: Archive | undefined, a: Account) {
  if (!a.exchange) return
  if (records) delete records.payouts[a.id]
  for (const wallet of accounts)
    if (!wallet.exchange)
      for (const p of wallet.positions) {
        if (p.basis?.flows?.some((f) => f.exchange === a.exchange)) {
          delete p.basis
          p.basisIssue = 'history'
        }
      }
}
