import { useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  ChevronRight,
  ChartPie,
  Layers,
  Search,
  Plus,
  ExternalLink,
  Copy,
  Pencil,
  TriangleAlert,
  RefreshCw,
  Trash2,
  Wallet,
  Landmark,
} from 'lucide-react'
import {
  type Account,
  type Position,
  sum,
  network,
  value,
  stripAddress,
  coverage,
  explorerUrl,
} from '../shared/model.ts'
import { Logo } from './icons.tsx'
import { assets, money, quantity, ago } from './format.ts'
import { Allocation, Balance, Change, Sparkline } from './charts.tsx'
import { useUI } from './context.ts'

export function AccountIcon({ a, size = 38 }: { a: Account; size?: number }) {
  return <Logo id={a.exchange || a.network} chain={!a.exchange} size={size} />
}
export function Empty({ title, detail, add = false }: { title: string; detail: string; add?: boolean }) {
  const { open } = useUI()
  return (
    <div className="empty">
      <ChartPie size={28} />
      <h3>{title}</h3>
      <p>{detail}</p>
      {add && (
        <button className="primary" onClick={() => open({ kind: 'add' })}>
          <Plus /> Add account
        </button>
      )}
    </div>
  )
}

function Movers({ accounts }: { accounts: Account[] }) {
  const { data, open, go, hidden } = useUI()
  const movers = assets(accounts, data.history)
    .filter((a) => a.change != null)
    .sort((a, b) => Math.abs(b.change!) - Math.abs(a.change!))
    .slice(0, 4)
  if (!movers.length) return null
  return (
    <section className="movers">
      <div className="row-between section-heading">
        <h2>
          Biggest movers <small>24h</small>
        </h2>
        {accounts.length > 1 && (
          <button className="link" onClick={() => go('assets?movers')}>
            View all <ArrowRight />
          </button>
        )}
      </div>
      <div className="mover-list">
        {movers.map((a) => (
          <button key={a.id} className="panel mover" onClick={() => open({ kind: 'asset', asset: a })}>
            <div className="row-between">
              <div className="identity">
                <Logo id={a.symbol} size={34} />
                <div>
                  <h3>{a.symbol}</h3>
                  <small>{a.name}</small>
                </div>
              </div>
              <Change n={a.change} pill />
            </div>
            <div className="row-between mover-bottom">
              <b>{hidden ? '••••' : money(a.price)}</b>
              <Sparkline values={a.values} positive={a.change! >= 0} />
            </div>
          </button>
        ))}
      </div>
    </section>
  )
}

export function Holdings({ accounts, short = false }: { accounts: Account[]; short?: boolean }) {
  const { data, route, go, open, hidden } = useUI()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'price' | 'change' | 'value' | 'name' | 'movers'>(
    route.includes('?movers') ? 'movers' : 'value',
  )
  const [desc, setDesc] = useState(true)
  const rows = assets(accounts, data.history).filter((a) =>
    (a.name + ' ' + a.symbol).toLowerCase().includes(query.trim().toLowerCase()),
  )
  rows.sort(
    (a, b) =>
      (desc ? 1 : -1) *
      (sort === 'name'
        ? b.name.localeCompare(a.name)
        : sort === 'movers'
          ? Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0)
          : (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity)),
  )
  function head(id: 'price' | 'change' | 'value' | 'name', txt: string) {
    const active = sort === id || (sort === 'movers' && id === 'change')
    return (
      <button
        className={'sort ' + (active ? 'current' : '')}
        onClick={() => {
          setSort(id)
          setDesc(active ? !desc : true)
        }}
      >
        {txt}
        {active && (desc ? <ArrowDown /> : <ArrowUp />)}
      </button>
    )
  }
  return (
    <section className="panel list-panel assets">
      <div className="row-between panel-head">
        <h2>
          {short ? 'Holdings' : 'Asset holdings'} <small>{rows.length}</small>
        </h2>
        {short ? (
          <button className="link" onClick={() => go('assets')}>
            View all <ArrowRight />
          </button>
        ) : (
          <label className="filter">
            <Search size={15} />
            <input
              aria-label="Search holdings"
              placeholder="Search assets"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
      </div>
      {rows.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{head('name', 'Asset')}</th>
                <th>{head('price', 'Price')}</th>
                <th>{head('change', '24h')}</th>
                {!short && <th>Last 24h</th>}
                <th>Balance</th>
                <th>{head('value', 'Value')}</th>
              </tr>
            </thead>
            <tbody>
              {(short ? rows.slice(0, 6) : rows).map((a) => (
                <tr key={a.id} onClick={() => open({ kind: 'asset', asset: a })}>
                  <td>
                    <button className="identity bare">
                      <Logo id={a.symbol} size={32} />
                      <span>
                        <b>{a.name}</b>
                        <small>{a.symbol}</small>
                      </span>
                    </button>
                  </td>
                  <td>{money(a.price)}</td>
                  <td>
                    <Change n={a.change} />
                  </td>
                  {!short && (
                    <td>
                      <Sparkline positive={(a.change ?? 0) >= 0} values={a.values} />
                    </td>
                  )}
                  <td>{hidden ? '••••' : quantity(a.quantity)}</td>
                  <td>
                    <b>{hidden ? '••••' : money(a.value)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title={query ? 'No matching assets' : 'No coins yet'}
          detail={
            query ? 'Try another name or ticker.' : 'Wallet and exchange balances appear here after a sync.'
          }
        />
      )}
    </section>
  )
}

function PositionRow({ p, a }: { p: Position; a: Account }) {
  const { open, hidden } = useUI()
  return (
    <button className="position-row" onClick={() => open({ kind: 'position', account: a, position: p })}>
      <div className="identity">
        <Logo id={p.protocol!} fallback={p.symbol} size={34} />
        <div>
          <b>{p.protocol}</b>
          <small>
            {p.category || 'DeFi'} · {p.coinId && !hidden ? quantity(p.quantity) + ' ' : ''}
            {p.symbol}
          </small>
        </div>
      </div>
      <span className="right">
        <b>{hidden ? '••••' : p.price == null ? '—' : money(value(p))}</b>
        <small className={p.apy != null ? 'up' : ''}>
          {p.apy != null ? p.apy.toFixed(2) + '% APY' : p.chain}
        </small>
      </span>
    </button>
  )
}
export function DefiList({ accounts, short = false }: { accounts: Account[]; short?: boolean }) {
  const { go, hidden } = useUI()
  const positions = accounts
    .flatMap((a) => a.positions.filter((p) => p.protocol).map((p) => ({ p, a })))
    .sort((x, y) => value(y.p) - value(x.p))
  return (
    <section className="panel list-panel defi-list">
      <div className="row-between panel-head">
        <h2>
          DeFi positions <small>{positions.length}</small>
        </h2>
        {short ? (
          <button className="link" onClick={() => go('defi')}>
            View all <ArrowRight />
          </button>
        ) : (
          <Layers size={18} />
        )}
      </div>
      {!!positions.length && (
        <div className="defi-total">
          <span>Net value</span>
          <strong>{hidden ? '••••' : money(sum(positions.map((e) => e.p)))}</strong>
        </div>
      )}
      <div className="positions">
        {(short ? positions.slice(0, 5) : positions).map(({ a, p }, i) => (
          <PositionRow a={a} p={p} key={i} />
        ))}
      </div>
      {!positions.length && (
        <Empty
          title="No DeFi positions"
          detail="Add Zerion or DeBank for EVM, Vybe for broader Solana coverage, or a manual position from an account."
        />
      )}
    </section>
  )
}

export function AccountSummary({ a }: { a: Account }) {
  const { go, hidden } = useUI()
  return (
    <button className="panel account-card" onClick={() => go('account/' + a.id)}>
      <div className="row-between">
        <div className="identity">
          <AccountIcon a={a} />
          <div>
            <h3>{a.name}</h3>
            <small>{a.exchange || network(a.network)?.name}</small>
          </div>
        </div>
        <ChevronRight size={18} />
      </div>
      <div className="account-value">{hidden ? '••••' : money(sum(a.positions))}</div>
      <div className="row-between">
        <small>{a.address ? stripAddress(a.address) : a.positions.length + ' holdings'}</small>
        <small className={a.warnings.length ? 'warning' : 'up'}>
          {a.warnings.length ? 'Check sync' : a.manualOnly ? 'Manual' : ago(a.updated)}
        </small>
      </div>
    </button>
  )
}

function AccountDetails({ a }: { a: Account }) {
  const { open, save, demo, notify, data } = useUI()
  const n = network(a.network)
  const url = explorerUrl(a.network, a.address)
  const manual = a.positions.filter((p) => p.manual)
  const refresh = () => save('sync', { id: a.id }, 'Refreshing account').catch((e) => notify(e.message))
  return (
    <>
      <div className="panel account-details">
        <div className="row-between wrap">
          <div className="identity">
            <AccountIcon a={a} size={44} />
            <div>
              <h3>{n?.name ?? a.exchange}</h3>
              <small>
                {a.address ? stripAddress(a.address) + ' · ' : ''}
                {a.manualOnly ? 'Manual tracking' : ago(a.updated)}
              </small>
            </div>
            {a.address && !demo && (
              <>
                <button
                  className="icon"
                  title="Copy address"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(a.address!)
                      .then(() => notify('Address copied'))
                      .catch(() => notify('Clipboard requires HTTPS'))
                  }
                >
                  <Copy />
                </button>
                {url && (
                  <a className="icon" title="Open explorer" href={url} target="_blank" rel="noreferrer">
                    <ExternalLink />
                  </a>
                )}
              </>
            )}
          </div>
          {!demo && (
            <div className="actions">
              <button className="secondary" onClick={() => open({ kind: 'holding', account: a })}>
                <Plus /> Position
              </button>
              {!a.manualOnly && (
                <button className="icon" disabled={data.busy} title="Refresh account" onClick={refresh}>
                  <RefreshCw />
                </button>
              )}
              <button className="icon" title="Rename" onClick={() => open({ kind: 'rename', account: a })}>
                <Pencil />
              </button>
              <button
                className="icon"
                title="Remove account"
                onClick={() => open({ kind: 'remove', account: a })}
              >
                <Trash2 />
              </button>
            </div>
          )}
        </div>
        {!demo && a.address && (
          <p className="account-info">
            {a.manualOnly ? 'Manual positions only. Automatic syncing is off.' : coverage(a.network)}
          </p>
        )}
        {a.warnings.map((w) => (
          <p className="warning account-info" key={w}>
            <TriangleAlert size={15} /> {w}
          </p>
        ))}
        {!!manual.length && (
          <div className="manual">
            {manual.map((p) => (
              <button
                className="secondary"
                key={p.id}
                onClick={() => open({ kind: 'holding', account: a, position: p })}
              >
                <Pencil /> {p.symbol} · Manual
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

export function Dashboard({ account, defi = false }: { account?: Account; defi?: boolean }) {
  const { data, hidden, toggle, open } = useUI()
  const accounts = account ? [account] : data.accounts
  const ps = accounts.flatMap((a) => a.positions).filter((p) => !defi || p.protocol)
  if (!accounts.length)
    return (
      <div className="panel welcome">
        <Empty
          title="Your portfolio is ready"
          detail="Add a public wallet address or connect an exchange with a read-only key."
          add
        />
      </div>
    )
  return (
    <>
      {account && <AccountDetails a={account} />}
      {!account && !!accounts.some((a) => a.warnings.length) && (
        <button className="warning notice" onClick={() => open({ kind: 'notices' })}>
          <TriangleAlert size={16} />
          Some balances may be missing or stale. Review sync details <ArrowUpRight size={16} />
        </button>
      )}
      {!!ps.length && (
        <div className="dashboard-grid">
          <Balance accounts={accounts} history={data.history} hidden={hidden} toggle={toggle} defi={defi} />
          <Allocation accounts={accounts} hidden={hidden} defi={defi} />
        </div>
      )}
      {!defi && <Movers accounts={accounts} />}
      {defi ? (
        <DefiList accounts={accounts} />
      ) : !account ? (
        <div className="dashboard-grid lower">
          <Holdings accounts={accounts} short />
          <DefiList accounts={accounts} short />
        </div>
      ) : (
        <>
          <Holdings accounts={accounts} />
          <DefiList accounts={accounts} />
        </>
      )}
    </>
  )
}
export function Accounts({ exchanges }: { exchanges: boolean }) {
  const { data, open } = useUI()
  const accounts = data.accounts.filter((a) => !!a.exchange === exchanges)
  const Icon = exchanges ? Landmark : Wallet
  return (
    <>
      <div className="management-intro">
        <p>
          {exchanges
            ? 'Track exchange balances using read-only credentials.'
            : 'Track public addresses across networks, including Ledger wallets.'}
        </p>
      </div>
      <section className="account-grid">
        {accounts.map((a) => (
          <AccountSummary a={a} key={a.id} />
        ))}
        <button
          className="panel account-card new-account"
          onClick={() => open({ kind: exchanges ? 'exchange' : 'wallet' }, true)}
        >
          <Icon />
          <b>{exchanges ? 'Connect exchange' : 'Add wallet'}</b>
          <Plus size={16} />
        </button>
      </section>
    </>
  )
}
