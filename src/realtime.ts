import { useEffect, useMemo, useState } from 'react'
import { marketOf, revalue, type Tick, type TickFrame } from '../shared/ticks.ts'
import { scopedUrl, type Data } from './context.ts'

type Quotes = {
  portfolioId?: string
  ticks: Map<string, Tick>
  at: number
  connected: string[]
  retrying: string[]
}

export function useQuotes(base: Data | null, enabled: boolean) {
  const active = enabled && !!base?.accounts.some((a) => a.positions.some(marketOf))
  const portfolioId = base?.portfolioId
  const [current, setQuotes] = useState<Quotes>()
  const quotes = current?.portfolioId === portfolioId ? current : undefined
  useEffect(() => {
    if (!active || typeof EventSource === 'undefined') return
    let stream: EventSource | undefined
    let watchdog: number | undefined
    function close() {
      stream?.close()
      stream = undefined
      window.clearTimeout(watchdog)
      setQuotes(undefined)
    }
    function connect() {
      close()
      if (document.hidden) return
      const source = (stream = new EventSource(scopedUrl('/api/stream', portfolioId)))
      function watch() {
        window.clearTimeout(watchdog)
        watchdog = window.setTimeout(connect, 15_000)
      }
      watch()
      source.onerror = () => {
        if (stream === source) setQuotes(undefined)
      }
      source.onmessage = (e) => {
        if (source !== stream) return
        watch()
        const frame: TickFrame = JSON.parse(e.data)
        setQuotes((previous) => {
          const ticks = new Map(previous?.portfolioId === portfolioId ? previous?.ticks : undefined)
          for (const [key, tick] of ticks) if (tick.at < frame.at - 15_000) ticks.delete(key)
          for (const tick of frame.ticks) ticks.set(tick.market, tick)
          return { ...frame, ticks, portfolioId }
        })
      }
    }
    connect()
    document.addEventListener('visibilitychange', connect)
    return () => {
      document.removeEventListener('visibilitychange', connect)
      close()
    }
  }, [active, portfolioId])

  const data = useMemo(
    () => (base && active && quotes?.ticks.size ? revalue(base, quotes.ticks, quotes.at) : base),
    [base, active, quotes],
  )
  const status = quotes?.connected.length
    ? 'Streaming ' + quotes.connected.join(' and ')
    : active
      ? 'Connecting to live markets'
      : 'Checking prices every 15s'
  const detail = quotes?.retrying.length
    ? ' · Retrying ' + quotes.retrying.join(' and ') + ' with periodic quotes in the meantime'
    : ''
  return { data, status: status + detail, streaming: !!quotes?.connected.length }
}
