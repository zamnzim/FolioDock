import { useEffect, useState } from 'react'
import { type Position, type Account, type Snapshot } from '../shared/model.ts'
import {
  type Series,
  type WindowName,
  windows,
  duration,
  seriesKey,
  performanceFor,
  entrySummary,
  tradingPositions,
} from '../shared/performance.ts'
import { type Asset, money, quantity } from './format.ts'
import { type Comparison, request, useUI } from './context.ts'
import { AssetLogo } from './icons.tsx'
import { Chart, Change, Quote } from './charts.tsx'

const names: Record<WindowName, string> = {
  '5m': '5 minutes',
  '1h': '1 hour',
  '24h': '1 day',
  '7d': '1 week',
  '30d': '30 days',
  '90d': '90 days',
  '1y': '1 year',
}
export const measureTitle = ({ mode, range }: Comparison) =>
  mode === 'entry' ? 'From entry' : mode === 'pnl' ? range + ' P&L' : range + ' change'
export function useSeries(ps: Position[], range: WindowName, enabled = true) {
  const { data, demo } = useUI()
  const id = data.portfolioId
  const keys =
    enabled && !demo
      ? [...new Set(ps.filter((p) => !p.manual && p.assetClass !== 'nft').map(seriesKey))].sort()
      : []
  const signature = JSON.stringify([id, range, keys])
  const [current, setCurrent] = useState<{ signature: string; series: Series; loading: boolean }>()
  useEffect(() => {
    if (!keys.length) return
    let active = true
    let pending = false
    async function update() {
      if (pending) return
      pending = true
      const series: Series = Object.create(null)
      for (let i = 0; active && i < keys.length; i += 12) {
        const page = await request('history', { range, keys: keys.slice(i, i + 12) }, id).catch(() => ({}))
        if (!active) return
        Object.assign(series, page)
        setCurrent({ signature, series: { ...series }, loading: i + 12 < keys.length })
      }
      pending = false
    }
    const timer = setTimeout(() => void update(), 100)
    const repeat = setInterval(
      () => {
        if (!document.hidden) void update()
      },
      range === '5m' ? 60000 : 300000,
    )
    return () => {
      active = false
      clearTimeout(timer)
      clearInterval(repeat)
    }
  }, [signature])
  return current?.signature === signature ? current : { series: {}, loading: !!keys.length }
}

function RangeSelect({ range, choose }: { range: WindowName; choose: (r: WindowName) => void }) {
  return (
    <select
      aria-label="Time frame"
      className="window-select"
      value={range}
      onChange={(e) => choose(e.target.value as WindowName)}
    >
      {windows.map((r) => (
        <option key={r} value={r}>
          {names[r]}
        </option>
      ))}
    </select>
  )
}
export function ComparisonBar({
  compact = false,
  loading = false,
}: {
  compact?: boolean
  loading?: boolean
}) {
  const { comparison, compare } = useUI()
  const { mode, range } = comparison
  return (
    <div className={'comparison-bar' + (compact ? ' compact' : '')} aria-busy={loading}>
      <div className="measure-choices" role="group" aria-label="Compare performance">
        {(['price', 'pnl', 'entry'] as const).map((m, i) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => compare({ ...comparison, mode: m })}
            title={
              [
                'Market price change',
                'Gains and losses over the selected period, adjusted for purchases and sales',
                'Unrealized return from average entry',
              ][i]
            }
          >
            {['Price', 'P&L', 'From entry'][i]}
          </button>
        ))}
      </div>
      {!compact && (
        <div className="window-buttons" role="group" aria-label="Time frame">
          {windows.map((r) => (
            <button
              key={r}
              aria-label={names[r]}
              title={names[r]}
              aria-pressed={range === r}
              onClick={() => compare({ mode, range: r })}
            >
              {r}
            </button>
          ))}
        </div>
      )}
      <RangeSelect range={range} choose={(range) => compare({ mode, range })} />
    </div>
  )
}
export function comparisonPositions(a: Asset, { mode, range }: Comparison) {
  const ps = a.entries.map((e) => e.p)
  if (mode === 'pnl')
    for (const { p } of a.sources)
      if ((p.basis?.marks.at(-1)?.[0] ?? 0) > Date.now() - duration[range]) ps.push(p)
  return ps
}
export function compareAssets(rows: Asset[], history: Snapshot[], series: Series, comparison: Comparison) {
  const { range, mode } = comparison
  if (mode === 'price' && range === '24h') return rows
  const now = Date.now()
  return rows.map((a) => {
    const result = performanceFor(comparisonPositions(a, comparison), history, series, range, mode, now)
    return {
      ...a,
      change: result.percent,
      partialChange: result.partial || result.estimated,
      values: result.points.map((p) => p.balance),
    }
  })
}
function signed(n: number | null) {
  return n == null ? '—' : (n > 0 ? '+' : '') + money(n)
}
export function EntryEditor({ id, positions }: { id: string; positions: Position[] }) {
  const { hidden, demo, save, comparison, compare } = useUI()
  const [draft, setDraft] = useState<string>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const current = positions.find((p) => p.entryOverride != null)?.entryOverride
  if (hidden || demo || !positions.some((p) => p.quantity > 0)) return null
  async function update(price: number | null) {
    setPending(true)
    setError('')
    try {
      await save(
        'entry',
        { asset: id, price },
        price == null ? 'Automatic entry restored' : 'Average entry saved',
      )
      setDraft(undefined)
      if (price != null) compare({ ...comparison, mode: 'entry' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save this entry.')
    } finally {
      setPending(false)
    }
  }
  if (draft === undefined)
    return (
      <button
        className="secondary entry-action"
        type="button"
        onClick={() => setDraft(String(current ?? entrySummary(positions)?.average ?? ''))}
      >
        {current != null
          ? 'Edit manual entry'
          : entrySummary(positions)
            ? 'Override average entry'
            : 'Add average entry'}
      </button>
    )
  return (
    <form
      className="entry-editor"
      onSubmit={(e) => {
        e.preventDefault()
        void update(Number(draft))
      }}
    >
      <label>
        Average entry (USD per unit)
        <input
          autoFocus
          required
          type="number"
          inputMode="decimal"
          min="0"
          max="1000000000000000"
          step="any"
          placeholder="0.00"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      <small>
        Applies to this asset across this portfolio until you clear it. Imported trades and realized gains
        stay unchanged.
      </small>
      {error && <small role="alert">{error}</small>}
      <div>
        <button className="primary" disabled={pending || !(Number(draft) > 0)}>
          Save entry
        </button>
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={() => {
            setDraft(undefined)
            setError('')
          }}
        >
          Cancel
        </button>
        {current != null && (
          <button type="button" className="entry-action" disabled={pending} onClick={() => update(null)}>
            Use automatic
          </button>
        )}
      </div>
    </form>
  )
}

function Entry({ asset: a }: { asset: Asset }) {
  const { hidden } = useUI()
  const ps = a.entries.map((e) => e.p)
  const b = entrySummary(ps)
  if (!b) {
    const reason = ps.some((p) => p.basisIssue === 'quote')
      ? 'A receipt was found, but no historical price was available near that time.'
      : ps.some((p) => p.basisIssue === 'receipts')
        ? 'No verified transfer or supported wallet history was found. Refresh balances and check API status.'
        : ps.some((p) => p.basisIssue === 'balance')
          ? 'The available transactions do not explain the balance. Earlier transfers or rewards may be missing.'
          : ps.some((p) => p.basisIssue === 'history')
            ? 'Check read access to your exchange history, then refresh balances.'
            : a.entries.some((e) => e.account.exchange)
              ? 'No matching USD purchase history. Check the exchange permissions and refresh balances.'
              : 'Refresh balances to look for linked purchases and historical wallet deposits.'
    return (
      <div className="basis-note">
        <b>Average entry unavailable</b>
        <small>{reason}</small>
      </div>
    )
  }
  const partial = b.quantity < a.quantity - 1e-10
  const matches = a.entries.filter((e) => e.p.basis)
  const receipts = matches
    .flatMap(({ p, account }) =>
      (p.basis?.flows ?? [])
        .filter((f) => f.kind === 'transfer' || f.kind === 'receipt')
        .map((f) => ({ f, account })),
    )
    .sort((a, b) => b.f.at - a.f.at)
  const sources = [
    ...new Set(
      [
        ...matches.map((e) => e.account.exchange),
        ...receipts.map(({ f }) => f.exchange ?? 'Receipt estimate'),
      ].filter(Boolean),
    ),
  ]
  const hasEstimate = receipts.some(({ f }) => f.kind === 'receipt')
  const realized =
    b.realized == null
      ? null
      : b.realized + a.sources.reduce((n, { p }) => n + (p.basis?.marks.at(-1)?.[3] ?? 0), 0)
  const date = (t: number) =>
    new Date(t).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  return (
    <div className="basis-card">
      <div className="basis-grid">
        <div>
          <small>Average entry</small>
          <b>{hidden ? '••••' : money(b.average)}</b>
        </div>
        <div>
          <small>Unrealized P&L</small>
          {hidden ? '••••' : <Change n={b.percent} />}
        </div>
      </div>
      <small>
        {partial ? 'Partial history · ' : ''}
        {hidden ? '••••' : quantity(b.quantity) + (partial ? ' of ' + quantity(a.quantity) : '')} {a.symbol} ·{' '}
        {b.manual ? 'Manual entry' : sources.join(' + ')}
      </small>
      {receipts.length > 0 && (
        <details className="receipt-details">
          <summary>
            {receipts.length === 1 ? 'Wallet receipt' : receipts.length + ' wallet receipts'}
            {hasEstimate
              ? receipts.some(({ f }) => f.kind === 'transfer')
                ? ' · Mixed sources'
                : ' · Estimated'
              : ' · Matched'}
          </summary>
          <div className="receipt-list">
            {receipts.map(({ f, account }, i) => (
              <div key={account.id + i}>
                <div className="row-between">
                  <b>
                    {f.exchange ? f.exchange + ' → ' + account.name : 'Receipt estimate · ' + account.name}
                  </b>
                  <b>{hidden ? '••••' : money(f.cost / f.quantity)}</b>
                </div>
                <small>
                  {hidden ? '••••' : quantity(f.quantity) + ' ' + a.symbol} · {date(f.receivedAt ?? f.at)}
                </small>
                <small>
                  {f.kind === 'transfer'
                    ? f.match === 'transaction'
                      ? 'Matched transaction · Original average entry'
                      : 'Matched destination and amount · Original average entry'
                    : f.source + ' quote · ' + date(f.quotedAt!)}
                </small>
              </div>
            ))}
          </div>
          <small>
            Times are local. Receipt estimates use the market price when units arrived. A transfer is never
            counted as a sale.
          </small>
        </details>
      )}
      <details>
        <summary>Trade breakdown</summary>
        {!b.manual &&
          matches.length > 1 &&
          matches.map(({ account, p }) => (
            <div className="row-between" key={account.id + p.id}>
              <span>{account.name} average</span>
              <b>{hidden ? '••••' : money(entrySummary([p])!.average)}</b>
            </div>
          ))}
        {(
          [
            ['Remaining cost', money(b.cost)],
            ['Unrealized P&L', signed(b.gain)],
            ['Realized P&L · all sales', signed(realized)],
          ] as const
        ).map(([key, v]) => (
          <div key={key} className="row-between">
            <span>{key}</span>
            <b>{hidden ? '••••' : v}</b>
          </div>
        ))}
        <small>
          {b.manual
            ? 'Manual entry applies to remaining units. Realized gains use imported trades. '
            : 'Purchases include reported fees. Sales keep the average entry of remaining units unchanged. '}
          {b.estimated && !hasEstimate
            ? 'Some trades use native USD estimates or a $1 stablecoin conversion. '
            : ''}
          {b.shared ? 'The average includes Kraken Earn. Sales cannot be split between spot and Earn.' : ''}
        </small>
      </details>
    </div>
  )
}

export function AssetPerformance({ asset: a }: { asset: Asset }) {
  const { data, hidden, comparison } = useUI()
  const { mode, range } = comparison
  const positions = comparisonPositions(a, comparison)
  const { series, loading } = useSeries(positions, range)
  const result = performanceFor(positions, data.history, series, range, mode)
  const market = mode === 'price'
  const current = market && range === '24h' ? a.change : result.percent
  return (
    <>
      <div className="identity">
        <AssetLogo asset={a} size={46} />
        <div>
          <h2>
            <Quote amount={a.price} />
          </h2>
          <small>
            {a.symbol} · USD · {measureTitle(comparison)}
            {result.partial ? ' (partial)' : ''}
          </small>
        </div>
        {hidden && !market ? <span>••••</span> : <Change n={current} pill />}
      </div>
      <ComparisonBar compact loading={loading} />
      <div className="asset-plot">
        {result.points.length >= 2 ? (
          <Chart
            points={result.points}
            hidden={hidden && !market}
            live={false}
            label={market ? 'Unit price' : mode === 'entry' ? 'Unrealized P&L' : 'Period P&L'}
          />
        ) : (
          <small>
            {loading
              ? 'Loading history…'
              : !market && !entrySummary(positions)
                ? 'No matched purchases or priced receipts.'
                : 'No reliable comparison for this interval.'}
          </small>
        )}
      </div>
      {!market && (
        <small className="trade-caption">
          {mode === 'entry'
            ? positions.some((p) => p.entryOverride != null)
              ? 'The chart compares the current quantity at each market price with your manual entry.'
              : 'The chart shows unrealized P&L. The percentage compares today’s price with average entry.'
            : result.estimated
              ? 'Estimated period P&L uses the current quantity for manual entries without trade history.'
              : 'Period P&L includes sales and changes in open gains, adjusted for purchases.'}
        </small>
      )}
      <Entry asset={a} />
      <EntryEditor key={a.id} id={a.id} positions={a.entries.map(({ p }) => p)} />
    </>
  )
}

export function TradeChart({
  accounts,
  history,
  exit,
}: {
  accounts: Account[]
  history: Snapshot[]
  exit: () => void
}) {
  const { hidden, comparison, compare } = useUI()
  const { range } = comparison
  const start = Date.now() - duration[range]
  const trades = tradingPositions(accounts).filter(
    (p) => p.quantity > 0 || (p.basis?.marks.at(-1)?.[0] ?? 0) > start,
  )
  const [fromEntry, setFromEntry] = useState(trades.every((p) => !p.basis))
  const ps = fromEntry
    ? accounts
        .flatMap((a) => a.positions)
        .filter((p) => p.quantity > 0 && (p.entryOverride != null || p.basis))
    : trades
  const { series, loading } = useSeries(ps, range)
  const r = performanceFor(ps, history, series, range, fromEntry ? 'entry' : 'pnl')
  return (
    <section className="panel balance trading-chart">
      <div className="row-between">
        <div className="measure-choices">
          <button onClick={exit}>Balance</button>
          <button aria-pressed={!fromEntry} onClick={() => setFromEntry(false)}>
            Trade P&L
          </button>
          <button aria-pressed={fromEntry} onClick={() => setFromEntry(true)}>
            From entry
          </button>
        </div>
        <RangeSelect range={range} choose={(range) => compare({ ...comparison, range })} />
      </div>
      <div className="big-number">{hidden ? '••••' : signed(r.delta)}</div>
      <div className="summary">
        {!hidden && <Change n={r.percent} pill />}
        <span>
          {fromEntry ? 'Unrealized P&L' : range + ' P&L'} · {r.covered} of {ps.length} positions
        </span>
      </div>
      {r.points.length >= 2 ? (
        <Chart
          points={r.points}
          hidden={hidden}
          live={false}
          label={fromEntry ? 'Unrealized P&L over time' : 'Trade P&L over time'}
        />
      ) : (
        <div className="empty chart-empty">
          {loading
            ? 'Loading prices…'
            : fromEntry
              ? 'Waiting for more price history.'
              : 'No matching trades and opening prices for this interval.'}
        </div>
      )}
      <small>
        {fromEntry
          ? 'Open gains use the average entry for each holding. Manual entries apply to today’s quantity.'
          : r.estimated
            ? 'Estimated for manual entries without trade history using the current quantity and opening price.'
            : 'Matched holdings only. Transfers between tracked accounts count once. Returns use opening value plus purchases and external deposits.'}
      </small>
    </section>
  )
}
