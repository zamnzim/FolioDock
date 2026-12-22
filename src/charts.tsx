import { TradeChart } from './performance.tsx'
import { YieldMetrics } from './yield.tsx'
import { locationOf } from '../shared/locations.ts'
import { useEffect, useRef, useId, useState, type CSSProperties } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  Eye,
  EyeOff,
  ChartNoAxesCombined,
  Info,
} from 'lucide-react'
import {
  type Account,
  type Snapshot,
  type Section,
  positionKind,
  sum,
  value,
  day,
  dailyPnL,
  inTotal,
  historyValue,
} from '../shared/model.ts'
import { useUI } from './context.ts'
import { money, percent } from './format.ts'

const periods = [
  ['24H', 1],
  ['7D', 7],
  ['30D', 30],
  ['3M', 90],
  ['1Y', 365],
  ['All', Infinity],
] as const
type Point = { at: number; balance: number }
export function Change({ n, pill = false }: { n?: number | null; pill?: boolean }) {
  if (n == null || !Number.isFinite(n)) return <span className="muted">—</span>
  const Icon = n >= 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span className={(n >= 0 ? 'up' : 'down') + ' change' + (pill ? ' tint' : '')}>
      <Icon size={15} strokeWidth={2.5} />
      {percent(n)}
    </span>
  )
}
// Flash only changes that are visible at the displayed precision. Keep
// the same DOM node so frequent trades don't restart the entrance effect.
function useFlash<T extends HTMLElement>(amount: number | null, hidden: boolean) {
  const { livePrices } = useUI()
  const ref = useRef<T>(null)
  const previous = useRef<number | null>(null)
  useEffect(() => {
    const old = previous.current
    previous.current = livePrices && !hidden ? amount : null
    if (
      old == null ||
      amount == null ||
      hidden ||
      !livePrices ||
      money(old) === money(amount) ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    const animation = ref.current?.animate([{ color: amount > old ? 'var(--mint)' : 'var(--red)' }, {}], {
      duration: 460,
      easing: 'ease-out',
    })
    return () => animation?.cancel()
  }, [amount, hidden, livePrices])
  return ref
}
export function Quote({ amount, hidden = false }: { amount: number | null; hidden?: boolean }) {
  const ref = useFlash<HTMLSpanElement>(amount, hidden)
  return (
    <span ref={ref} className="quote">
      {hidden ? '••••' : money(amount)}
    </span>
  )
}
function path(points: number[][], smooth = 0.14) {
  const pts = points.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)])
  let line = 'M' + pts[0]
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i],
      [a, b] = pts[i - 1],
      x0 = pts[i - 2] || pts[i - 1],
      x3 = pts[i + 1] || pts[i]
    const dx = (x - a) * 0.31
    line +=
      ' C' +
      (a + dx).toFixed(2) +
      ' ' +
      (b + (y - x0[1]) * smooth).toFixed(2) +
      ',' +
      (x - dx).toFixed(2) +
      ' ' +
      (y - (x3[1] - b) * smooth).toFixed(2) +
      ',' +
      x +
      ' ' +
      y
  }
  return line
}
export function Sparkline({ values, positive }: { values: number[]; positive: boolean }) {
  const id = useId()
  if (values.length < 2) return null
  const low = Math.min(...values),
    high = Math.max(...values)
  const pts = values.map((v, i) => [
    (i * 118) / (values.length - 1),
    high === low ? 22 : 39 - ((v - low) / (high - low)) * 34,
  ])
  const d = path(pts.filter((_, i) => !(i % Math.ceil(pts.length / 59)) || i === pts.length - 1))
  return (
    <svg
      className={'spark ' + (positive ? 'up' : 'down')}
      viewBox="0 0 118 48"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + ' L118 48 H0Z'} fill={'url(#' + id + ')'} />
      <path
        className="draw"
        d={d}
        pathLength="1"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.65"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
function ticks(low: number, high: number) {
  const span = high - low || Math.abs(high) * 0.05 || 1
  const possible = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10]
  const scale = 10 ** Math.floor(Math.log10(span / 4))
  const step = (possible.find((s) => s * scale >= span / 4) ?? 10) * scale
  const min = Math.floor((low - 0.035 * span) / step) * step
  const max = Math.ceil((high + 0.035 * span) / step) * step
  return {
    min,
    max,
    list: Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => max - i * step),
  }
}
export function Chart({
  points,
  hidden,
  live,
  label = 'Balance over time',
}: {
  points: Point[]
  hidden: boolean
  live: boolean
  label?: string
}) {
  const id = useId(),
    [hover, setHover] = useState<number>()
  if (points.length < 2)
    return (
      <div className="empty chart-empty">
        <ChartNoAxesCombined />
        <b>History starts here</b>
        <span>Your chart will appear as balance snapshots accumulate.</span>
      </div>
    )
  const first = points[0].at,
    last = points.at(-1)!.at
  const duration = last - first || 1
  const vals = points.map((p) => p.balance)
  const { min, max, list } = ticks(Math.min(...vals), Math.max(...vals))
  // A narrow live range can otherwise label several gridlines with the same cent.
  const axisValue = (tick: number) => money(tick, !live && Math.abs(tick) > 1000).replace(/\.00$/, '')
  const coords = points.map((p) => [
    ((p.at - first) / duration) * 720,
    ((max - p.balance) / (max - min)) * 210,
  ])
  const d = live ? 'M' + coords.map(([x, y]) => x.toFixed(2) + ',' + y.toFixed(2)).join(' L') : path(coords)
  const idx = hover !== undefined && points[hover] ? hover : points.length - 1
  const [x, y] = coords[idx],
    isUp = vals.at(-1)! >= vals[0]
  function move(pos: number) {
    const at = first + pos * duration
    let a = 0,
      b = points.length - 1
    while (a < b) {
      const mid = (a + b) >> 1
      if (points[mid].at < at) a = mid + 1
      else b = mid
    }
    setHover(a && at - points[a - 1].at < points[a].at - at ? a - 1 : a)
  }
  return (
    <div
      className={'chart ' + (isUp ? 'up' : 'down') + (live ? ' live-chart' : '')}
      onPointerLeave={() => setHover(undefined)}
    >
      <div
        className="plot"
        tabIndex={0}
        role="slider"
        aria-label={label}
        aria-valuenow={idx}
        aria-valuemin={0}
        aria-valuemax={points.length - 1}
        aria-valuetext={new Date(points[idx].at).toLocaleString() + (hidden ? '' : ', ' + money(vals[idx]))}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          move((e.clientX - r.left) / r.width)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            setHover(Math.max(0, Math.min(points.length - 1, idx + (e.key === 'ArrowLeft' ? -1 : 1))))
          }
        }}
        onBlur={() => setHover(undefined)}
      >
        {list.map((tick, i) => (
          <div className="gridline" key={i} style={{ top: (i * 100) / (list.length - 1) + '%' }}>
            <span>
              {hidden ? '••••' : i === 0 || axisValue(list[i - 1]) !== axisValue(tick) ? axisValue(tick) : ''}
            </span>
          </div>
        ))}
        <svg className="line-chart" viewBox="0 0 720 210" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".32" />
              <stop offset=".52" stopColor="currentColor" stopOpacity=".105" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".005" />
            </linearGradient>
          </defs>
          <path className="fade" d={d + ' L720 210 H0 Z'} fill={'url(#' + id + ')'} />
          <path
            d={d}
            className="draw"
            pathLength="1"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2.4"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {hover !== undefined && (
          <>
            <div className="cursor" style={{ left: x / 7.2 + '%' }} />
            <div
              className="tooltip"
              style={{ left: 'clamp(68px,' + x / 7.2 + '%,100% - 68px)', top: y < 78 ? '68%' : '18%' }}
            >
              <small>
                {new Date(points[idx].at).toLocaleString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                  second: live ? '2-digit' : undefined,
                })}
              </small>
              <strong>{hidden ? '••••' : money(vals[idx])}</strong>
            </div>
          </>
        )}
        <div
          className={'dot ' + (hover === undefined ? 'pulse' : '')}
          style={{ left: x / 7.2 + '%', top: y / 2.1 + '%' }}
        />
      </div>
      <div className="dates">
        {Array.from({ length: live ? 4 : 6 }, (_, i) => (
          <span key={i}>
            {new Date(first + (duration * i) / (live ? 3 : 5)).toLocaleString(
              'en-US',
              live
                ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }
                : duration <= day
                  ? { hour: 'numeric', minute: duration < day / 2 ? '2-digit' : undefined }
                  : duration > day * 120
                    ? { month: 'short', year: '2-digit' }
                    : { month: 'short', day: 'numeric' },
            )}
          </span>
        ))}
      </div>
    </div>
  )
}
export function Balance({
  accounts,
  history,
  hidden,
  toggle,
  section,
  includeNfts = false,
}: {
  includeNfts?: boolean
  accounts: Account[]
  history: Snapshot[]
  hidden: boolean
  toggle: () => void
  section?: Section
}) {
  const { livePrices, data, route, scope } = useUI()
  const [tradeChart, setTradeChart] = useState(false)
  const canChart =
    !section &&
    accounts.some((a) => a.closed?.length || a.positions.some((p) => p.basis || p.entryOverride != null))
  const [period, setPeriod] = useState(livePrices ? -1 : 2)
  const [samples, setSamples] = useState<Point[]>([])
  const liveChart = livePrices && period === -1
  const [periodName, days] = periods[period] ?? periods[2]
  const ps = accounts
    .flatMap((a) => a.positions)
    .filter((p) => (section ? positionKind(p) === section : inTotal(p, includeNfts)))
  const amount = sum(ps)
  const totalRef = useFlash<HTMLDivElement>(amount, hidden)
  useEffect(() => {
    setPeriod((old) => (livePrices ? -1 : old === -1 ? 2 : old))
    setSamples([])
  }, [livePrices, route, data.includeNfts, data.minimumUsd, scope])
  useEffect(() => {
    if (!livePrices || document.hidden) return
    const at = Date.now()
    setSamples((old) => {
      const next = old.filter((p) => p.at >= at - 300_000 && p.at < at).slice(-600)
      next.push({ at, balance: amount })
      return next
    })
  }, [amount, data.pricesUpdated, livePrices, route, data.includeNfts, data.minimumUsd, scope])
  const { delta, base, covered } = dailyPnL(ps)
  const points: Point[] = liveChart ? samples : []
  const end = history.at(-1)?.at ?? Date.now()
  if (!liveChart)
    for (const p of history) {
      if (p.at < end - days * day) continue
      // Older snapshots mixed both categories. Keep those points in the overall chart only.
      if (section && !p.staking) continue
      const balances = section ? p[section]! : p.values
      if (accounts.some((a) => Object.hasOwn(balances, a.id)))
        points.push({
          at: p.at,
          balance: accounts.reduce(
            (n, a) => n + (section ? (balances[a.id] ?? 0) : historyValue(p, a.id, includeNfts)),
            0,
          ),
        })
    }
  if (tradeChart && canChart)
    return <TradeChart accounts={accounts} history={history} exit={() => setTradeChart(false)} />
  const [dollars, cents] = money(amount).split('.')
  const rangeLabel = liveChart
    ? 'Live change'
    : days !== Infinity && points.length > 1 && end - points[0].at < days * day * 0.9
      ? 'Since first sync'
      : periodName + ' change'
  const periodDelta = points.length >= 2 ? amount - points[0].balance : null
  return (
    <section className="panel balance">
      <div className="balance-head">
        <div className="balance-label">
          {section === 'defi' ? 'Net DeFi value' : section === 'staking' ? 'Staking value' : 'Total balance'}
          <button
            className="bare eye"
            onClick={toggle}
            aria-label={hidden ? 'Show balances' : 'Hide balances'}
          >
            {hidden ? <EyeOff /> : <Eye />}
          </button>
        </div>
        <div className="periods">
          {livePrices && (
            <button
              className={liveChart ? 'active' : ''}
              aria-pressed={liveChart}
              title="Last five minutes in this tab"
              onClick={() => setPeriod(-1)}
            >
              Live
            </button>
          )}
          {periods.map(([label], i) => (
            <button
              key={label}
              className={period === i ? 'active' : ''}
              aria-pressed={period === i}
              onClick={() => setPeriod(i)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className={section ? 'balance-yield' : undefined}>
        <div className="big-number" ref={totalRef}>
          {hidden ? (
            '••••••'
          ) : (
            <>
              {dollars}
              <span>.{cents}</span>
            </>
          )}
        </div>
        {section && <YieldMetrics positions={ps} hidden={hidden} />}
      </div>
      <div className="summary">
        {covered > 0 ? (
          <>
            <Change n={base > 0 ? (delta / base) * 100 : null} pill />
            <b className={delta >= 0 ? 'up' : 'down'}>
              {hidden ? '••••' : (delta >= 0 ? '+' : '') + money(delta)}
            </b>
          </>
        ) : (
          <span>—</span>
        )}
        <span className="pnl" tabIndex={0}>
          {canChart ? '24h market' : '24h P&L'} <Info size={13} />
          <span className="tip">
            Estimated price change on today’s quantities for {covered} of {ps.length} holdings. Excludes cash
            flows, fees and realized gains.
          </span>
        </span>
        {canChart && (
          <button className="open-trades" onClick={() => setTradeChart(true)}>
            Trade P&L
          </button>
        )}
      </div>
      {liveChart && points.length < 2 ? (
        <div className="empty chart-empty">
          <ChartNoAxesCombined />
          <b>Waiting for the next quote</b>
          <span>Live shows up to five minutes of prices in this tab.</span>
        </div>
      ) : (
        <Chart key={period} points={points} hidden={hidden} live={liveChart} />
      )}
      {periodDelta !== null && (
        <div className="period-delta">
          {rangeLabel}{' '}
          <b className={periodDelta >= 0 ? 'up' : 'down'}>
            {hidden ? '••••' : (periodDelta >= 0 ? '+' : '') + money(periodDelta)}
          </b>
        </div>
      )}
    </section>
  )
}

const palette = ['var(--turquoise)', 'var(--blue)', '#ffb451', '#b59aff', '#e778ac', '#596782']
export function Allocation({
  accounts,
  hidden,
  section,
  includeNfts = false,
}: {
  includeNfts?: boolean
  accounts: Account[]
  hidden: boolean
  section?: Section
}) {
  const [mode, setMode] = useState(section === 'defi' ? 'Protocol' : 'Asset'),
    [hot, setHot] = useState<number>()
  const groups = new Map<string, number>()
  for (const a of accounts)
    for (const p of a.positions) {
      if (!inTotal(p, includeNfts) || (section && positionKind(p) !== section) || value(p) <= 0) continue
      const label =
        mode === 'Account'
          ? a.name
          : mode === 'Network'
            ? locationOf(a, p).name
            : mode === 'Protocol'
              ? p.protocol || 'Wallet'
              : p.symbol
      groups.set(label, (groups.get(label) ?? 0) + value(p))
    }
  const sorted = Array.from(groups, ([label, v]) => ({ label, v })).sort((a, b) => b.v - a.v)
  const total = sorted.reduce((a, b) => a + b.v, 0)
  const items =
    sorted.length > 5
      ? [...sorted.slice(0, 4), { label: 'Other', v: sorted.slice(4).reduce((a, b) => a + b.v, 0) }]
      : sorted
  let offset = 0
  const current = hot == null ? undefined : items[hot]
  return (
    <section className="panel allocation">
      <div className="row-between">
        <h2>Allocation</h2>
        <label className="select-mini">
          <select
            aria-label="Group allocation by"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value)
              setHot(undefined)
            }}
          >
            {[section === 'defi' ? 'Protocol' : 'Asset', 'Network', 'Account'].map((m) => (
              <option key={m} value={m}>
                {m}s
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
      </div>
      <div className="ring-area">
        <div className="ring">
          <svg viewBox="0 0 176 176" key={mode} aria-label="Positive holdings as a share of gross assets">
            <circle cx="88" cy="88" r="73" stroke="var(--track)" strokeWidth="19" fill="none" />
            {items.map(({ v, label }, i) => {
              const frac = (v / total) * 100,
                start = offset
              offset += frac
              const gap = items.length === 1 ? 0 : Math.min(0.8, frac * 0.12)
              return (
                <circle
                  key={i}
                  cx="88"
                  cy="88"
                  r="73"
                  pathLength="100"
                  transform="rotate(-90 88 88)"
                  stroke={palette[i]}
                  strokeWidth={hot === i ? 24 : 19}
                  opacity={current && hot !== i ? 0.45 : 1}
                  fill="none"
                  strokeDasharray={frac - gap + ' ' + (100 - frac + gap)}
                  strokeDashoffset={-start - gap / 2}
                  onPointerEnter={() => setHot(i)}
                  onPointerLeave={() => setHot(undefined)}
                >
                  <title>{label + ' ' + percent(frac, 1)}</title>
                </circle>
              )
            })}
          </svg>
          <div className="center">
            <strong>{current ? percent((current.v / total) * 100, 1) : sorted.length}</strong>
            <span>{current?.label ?? mode + (sorted.length !== 1 ? 's' : '')}</span>
          </div>
        </div>
      </div>
      <div className="legend">
        {items.map(({ v, label }, i) => (
          <div
            className="legend-row"
            key={i}
            onPointerEnter={() => setHot(i)}
            onPointerLeave={() => setHot(undefined)}
            style={{ '--dot': palette[i] } as CSSProperties}
          >
            <span className="legend-label">{label}</span>
            <span className="legend-value">{hidden ? '••••' : money(v)}</span>
            <span>{percent((v / total) * 100, 1)}</span>
          </div>
        ))}
        {!items.length && <div className="muted">No priced assets yet</div>}
      </div>
    </section>
  )
}
