import type { UserView } from '../shared/identity.ts'
import type { HistoryCache } from './trades.ts'
import { InputError } from './addresses.ts'
import { livePrices } from './live.ts'
import { ticker } from './ticker.ts'
import { testKeys } from './checks.ts'
import type { MarketCache } from './markets.ts'
import { refresh, portfolioView, type State, type Store } from './store.ts'

// One runtime per portfolio. Requests and in-flight jobs keep their original
// target even when the owner opens another portfolio in a different tab.
export function portfolio(store: Store, id: string, feeds: MarketCache, profile?: () => UserView) {
  let busy = false
  let lastAttempt = Date.now()
  const live = livePrices(feeds)
  const historyCache: HistoryCache = new Map()
  const latest = () => live.read(store.read(id))
  const stream = ticker(() => latest().accounts)
  const view = () => ({
    ...portfolioView(latest()),
    busy,
    portfolioId: id,
    portfolios: store.list(),
    user: profile?.(),
  })
  function edit(action: (s: State) => void) {
    if (busy) throw new InputError('A sync is in progress. Try again shortly.')
    const s = structuredClone(latest())
    action(s)
    if (s.keys.Kraken?.key !== latest().keys.Kraken?.key || !s.accounts.some((a) => a.exchange === 'Kraken'))
      historyCache.clear()
    store.save(s, id)
  }
  async function sync(only?: string) {
    if (busy) return
    busy = true
    try {
      const next = structuredClone(latest())
      await refresh(next, only, feeds, historyCache)
      store.save(next, id)
      if (!only) lastAttempt = Date.now()
    } finally {
      busy = false
    }
  }
  function startSync(only?: string) {
    void sync(only).catch(() => {
      if (!store.isClosed()) console.error('Refresh failed. Check disk space and volume permissions.')
    })
  }

  async function quotes(persist = false) {
    if (!busy) {
      const base = store.read(id)
      await live.refresh(base, persist)
      if (persist && !busy && base === store.read(id)) store.save(live.read(base), id)
    }
    return view()
  }
  function checkKeys() {
    if (busy) throw new InputError('Wait for the current sync to finish.')
    busy = true
    const next = structuredClone(latest())
    void testKeys(next)
      .then(() => store.save(next, id))
      .catch(() => {
        if (!store.isClosed()) console.error('Unable to save API status.')
      })
      .finally(() => {
        busy = false
      })
    return view()
  }
  function autoSync() {
    const { interval, accounts } = store.read(id)
    if (interval && accounts.length && Date.now() - lastAttempt >= interval * 60000) startSync()
  }
  return {
    id,
    view,
    edit,
    stream,
    checkKeys,
    quotes,
    startSync,
    autoSync,
    read: () => store.read(id),
    isBusy: () => busy,
  }
}
