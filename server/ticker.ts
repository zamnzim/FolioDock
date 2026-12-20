import { portfolioSocket } from './access.ts'
import { marketOf, type Tick, type TickFrame } from '../shared/ticks.ts'
import type { Account } from '../shared/model.ts'

const endpoints = {
  Coinbase: 'wss://ws-feed.exchange.coinbase.com',
  Kraken: 'wss://ws.kraken.com/v2',
}
type Venue = keyof typeof endpoints
type Trade = { symbol?: string; last?: number; change_pct?: number; timestamp?: string }

export function parseTicks(venue: Venue, text: string, now: number): Tick[] {
  const ticks: Tick[] = []
  function add(market: string, price: unknown, change: unknown, stamp: unknown) {
    const time = typeof stamp === 'string' ? Date.parse(stamp) : NaN
    if (
      typeof price !== 'number' ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isFinite(time) ||
      time > now + 60_000 ||
      time < now - 60_000
    )
      return
    ticks.push({
      market,
      price,
      at: now,
      change: typeof change === 'number' && Number.isFinite(change) && change > -100 ? change : undefined,
    })
  }
  try {
    const data = JSON.parse(text)
    if (
      venue === 'Coinbase' &&
      data?.type === 'ticker' &&
      typeof data.product_id === 'string' &&
      data.product_id.endsWith('-USD')
    ) {
      const price = Number(data.price),
        open = Number(data.open_24h)
      if (typeof data.price === 'string')
        add(
          'Coinbase:' + data.product_id.slice(0, -4),
          price,
          open > 0 ? (price / open - 1) * 100 : undefined,
          data.time,
        )
    } else if (venue === 'Kraken' && data?.channel === 'ticker' && Array.isArray(data.data)) {
      for (const trade of data.data as Trade[]) {
        if (trade?.symbol?.endsWith('/USD'))
          add('Kraken:' + trade.symbol.slice(0, -4), trade.last, trade.change_pct, trade.timestamp)
      }
    }
  } catch {
    /* Skip an incomplete exchange frame. */
  }
  return ticks
}

// A single socket per venue serves all visible dashboards. Subscribe only
// to public, matched market symbols, never to account or wallet channels.
function connection(venue: Venue, receive: (tick: Tick) => void) {
  let socket: WebSocket | undefined
  let symbols: string[] = []
  let lastMessage = 0
  let retryAt = 0
  let backoff = 2000
  function close() {
    const previous = socket
    socket = undefined
    previous?.close()
  }
  function failed() {
    close()
    retryAt = Date.now() + backoff
    backoff = Math.min(60_000, backoff * 2)
  }
  function ensure(next: string[], now: number) {
    if (next.join(',') !== symbols.join(',')) {
      close()
      symbols = next
      retryAt = 0
      backoff = 2000
    }
    if (socket && now - lastMessage > 30_000) failed()
    if (!symbols.length || socket || now < retryAt) return
    lastMessage = now
    let ws: WebSocket
    try {
      ws = portfolioSocket(endpoints[venue])
      socket = ws
    } catch {
      failed()
      return
    }
    ws.onopen = () => {
      if (ws !== socket) return
      ws.send(
        JSON.stringify(
          venue === 'Coinbase'
            ? {
                type: 'subscribe',
                product_ids: symbols.map((s) => s + '-USD'),
                channels: ['ticker', 'heartbeat'],
              }
            : { method: 'subscribe', params: { channel: 'ticker', symbol: symbols.map((s) => s + '/USD') } },
        ),
      )
    }
    ws.onmessage = (event) => {
      if (ws !== socket || typeof event.data !== 'string') return
      lastMessage = Date.now()
      for (const tick of parseTicks(venue, event.data, lastMessage)) {
        if (!symbols.includes(tick.market.split(':')[1])) continue
        backoff = 2000
        receive(tick)
      }
    }
    ws.onerror = ws.onclose = () => {
      if (ws === socket) failed()
    }
  }
  return {
    ensure,
    ready: () => socket?.readyState === 1,
    waiting: () => symbols.length > 0 && retryAt > Date.now(),
  }
}

type Listener = (frame: TickFrame | null) => void
export function ticker(accounts: () => Account[]) {
  const listeners = new Set<Listener>()
  const pending = new Map<string, Tick>()
  const queue = (tick: Tick) => pending.set(tick.market, tick)
  const venues = ['Coinbase', 'Kraken'] as const
  const sockets = { Coinbase: connection('Coinbase', queue), Kraken: connection('Kraken', queue) }
  let timer: ReturnType<typeof setInterval> | undefined
  let lastAccounts: Account[] | undefined
  const markets = { Coinbase: [] as string[], Kraken: [] as string[] }
  let heartbeat = 0
  function flush() {
    const now = Date.now()
    const current = accounts()
    if (lastAccounts !== current) {
      lastAccounts = current
      const wanted = new Set(
        current.flatMap((a) => a.positions.map(marketOf)).filter((m): m is string => !!m),
      )
      for (const venue of venues)
        markets[venue] = Array.from(wanted)
          .filter((m) => m.startsWith(venue + ':'))
          .map((m) => m.split(':')[1])
          .sort()
          .slice(0, 100)
      for (const key of pending.keys()) if (!wanted.has(key)) pending.delete(key)
    }
    for (const venue of venues) sockets[venue].ensure(markets[venue], now)
    if (!pending.size && now - heartbeat < 5000) return
    heartbeat = now
    const frame: TickFrame = {
      at: now,
      ticks: [...pending.values()],
      connected: venues.filter((v) => sockets[v].ready()),
      retrying: venues.filter((v) => sockets[v].waiting()),
    }
    pending.clear()
    for (const listener of listeners) listener(frame)
  }
  function stop() {
    clearInterval(timer)
    timer = undefined
    lastAccounts = undefined
    pending.clear()
    for (const venue of venues) sockets[venue].ensure([], Date.now())
  }
  return {
    subscribe(listener: Listener) {
      listeners.add(listener)
      if (!timer) {
        heartbeat = 0
        timer = setInterval(flush, 500)
        timer.unref()
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) stop()
      }
    },
    close() {
      stop()
      for (const listener of listeners) listener(null)
      listeners.clear()
    },
  }
}
