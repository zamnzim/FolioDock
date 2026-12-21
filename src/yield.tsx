import { Info } from 'lucide-react'
import { type Position } from '../shared/model.ts'
import { earnedValue, money, yieldStats } from './format.ts'

export function Earned({ p, hidden }: { p: Position; hidden: boolean }) {
  const amount = earnedValue(p)
  if (!amount) return <>—</>
  if (hidden) return <>••••</>
  return (
    <>
      <b className={p.earned! < 0 ? 'down' : 'up'}>{amount.tokens}</b>
      <small className="earned-usd">{money(amount.usd)}</small>
    </>
  )
}

export function YieldMetrics({ positions, hidden }: { positions: Position[]; hidden: boolean }) {
  const { apy, yearly, covered, aprCount } = yieldStats(positions)
  const note =
    'Average APY is weighted by current USD value for positions with an APY. Yearly estimates hold prices and rates constant. ' +
    (aprCount ? 'They include APR at the midpoint of any range. APR is excluded from average APY. ' : '') +
    covered +
    ' of ' +
    positions.length +
    (positions.length === 1 ? ' position contributes' : ' positions contribute') +
    ' to the yearly estimate. Missing rates, partial values and debt are excluded.'
  return (
    <div className="yield-metrics">
      <div>
        <small>Avg. APY</small>
        <strong>{apy == null ? '—' : apy.toFixed(2) + '%'}</strong>
      </div>
      <div>
        <small>
          Est. yearly{' '}
          <span className="yield-note" tabIndex={0} aria-label={note}>
            <Info size={12} />
            <span role="tooltip">{note}</span>
          </span>
        </small>
        <strong>{hidden ? '••••' : money(yearly)}</strong>
      </div>
    </div>
  )
}
