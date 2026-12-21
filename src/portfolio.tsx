import { ComparisonBar, compareAssets, comparisonPositions, useSeries } from './performance.tsx'
import { useState } from 'react'
import {
  Coins,
  ChartCandlestick,
  Images,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  ChevronRight,
  ChevronDown,
  Sprout,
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
  positionKind,
  isKrakenEarn,
  krakenEarnProduct,
  type Section,
  type AssetClass,
  inTotal,
  sum,
  network,
  value,
  stripAddress,
  coverage,
  explorerUrl,
} from '../shared/model.ts'
import { Logo, AssetLogo, SourceLogo, providerIcon } from './icons.tsx'
import { filterAccounts, filterHistory } from './networks.ts'
import { locationOf } from '../shared/locations.ts'
import { assets, money, quantity, ago, stakingRate, isVault } from './format.ts'
import { Earned, YieldMetrics } from './yield.tsx'
import { Allocation, Balance, Quote, Change, Sparkline } from './charts.tsx'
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
    .filter((a) => a.assetClass !== 'nft' && a.change != null)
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
                <AssetLogo asset={a} size={34} />
                <div>
                  <h3>{a.symbol}</h3>
                  <small>{a.name}</small>
                </div>
              </div>
              <Change n={a.change} pill />
            </div>
            <div className="row-between mover-bottom">
              <b>
                <Quote amount={a.price} hidden={hidden} />
              </b>
              <Sparkline values={a.values} positive={a.change! >= 0} />
            </div>
          </button>
        ))}
      </div>
    </section>
  )
}

export function Holdings({ accounts, short = false }: { accounts: Account[]; short?: boolean }) {
  const { data, route, go, open, hidden, demo, comparison } = useUI()
  const { mode, range } = comparison
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'price' | 'change' | 'value' | 'name' | 'movers'>(
    route.includes('?movers') ? 'movers' : 'value',
  )
  const [desc, setDesc] = useState(true)
  const [tab, setTab] = useState<AssetClass>('token')
  const all = assets(accounts, data.history)
  const sections = [
    ['token', 'Tokens', Coins],
    ['stock', 'Stocks', ChartCandlestick],
    ['nft', 'NFTs', Images],
  ] as const
  const split = !short && !route.includes('?movers')
  const matches = all
    .filter((a) => (split ? a.assetClass === tab : a.assetClass !== 'nft'))
    .filter((a) => (a.name + ' ' + a.symbol).toLowerCase().includes(query.trim().toLowerCase()))
  const { series, loading } = useSeries(
    matches
      .flatMap((a) => comparisonPositions(a, comparison))
      .filter((p) => mode === 'price' || p.basis || p.entryOverride != null)
      .filter((p) => range !== '24h' || (mode === 'pnl' && p.change == null)),
    range,
    !split || tab !== 'nft',
  )
  const rows = compareAssets(matches, data.history, series, comparison)
  rows.sort((a, b) => {
    const dir = desc ? 1 : -1
    if (sort === 'name') return dir * b.name.localeCompare(a.name)
    const key = sort === 'movers' ? 'change' : sort
    const left = a[key],
      right = b[key]
    if (left == null || right == null) return Number(left == null) - Number(right == null)
    return dir * (sort === 'movers' ? Math.abs(right) - Math.abs(left) : right - left)
  })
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
      {split && (
        <>
          {!!data.minimumUsd && tab !== 'nft' && (
            <div className="nft-note">
              Showing tokens and stocks worth {money(data.minimumUsd)} or more.{' '}
              <button className="link" onClick={() => open({ kind: 'settings' })}>
                Edit minimum
              </button>
            </div>
          )}
          <div className="asset-tabs" role="group" aria-label="Asset type">
            {sections.map(([kind, label, Icon]) => {
              const list = all.filter((x) => x.assetClass === kind)
              const total = list.reduce((n, x) => n + (x.value ?? 0), 0)
              return (
                <button
                  key={kind}
                  aria-pressed={tab === kind}
                  onClick={() => {
                    setTab(kind)
                    setQuery('')
                  }}
                >
                  <span>
                    <Icon size={16} />
                    {label}
                    <small>{list.length}</small>
                  </span>
                  <strong>
                    {hidden ? '••••' : list.length && list.every((x) => x.value == null) ? '—' : money(total)}
                  </strong>
                </button>
              )
            })}
          </div>
          {tab === 'nft' && (
            <div className="nft-note">
              Collection floors are estimates.{' '}
              {data.includeNfts
                ? 'Priced NFTs count toward your total.'
                : 'NFTs are excluded from your total.'}{' '}
              <button className="link" onClick={() => open({ kind: 'settings' })}>
                Settings
              </button>
            </div>
          )}
        </>
      )}
      {(!split || tab !== 'nft') && (
        <>
          <ComparisonBar compact={short} loading={loading} />
          {mode !== 'price' && !short && (
            <div className="comparison-note">
              {mode === 'entry'
                ? 'Unrealized return vs. average entry. The interval changes the chart.'
                : 'Return on opening value plus purchases, including sales and fees.'}{' '}
              {loading ? 'Loading prices…' : '* Partial coverage. Open an asset for sources and estimates.'}
            </div>
          )}
        </>
      )}
      {split && tab === 'nft' && rows.length ? (
        <div className="nft-grid">
          {rows.map((a) => (
            <button key={a.id} className="nft-card" onClick={() => open({ kind: 'asset', asset: a })}>
              {demo ? (
                <span aria-hidden className={'nft-cover sample-' + a.symbol} />
              ) : (
                <span className="nft-cover">
                  <Logo nft key={a.logo} id={a.symbol} logo={a.logo} size={62} />
                </span>
              )}
              <b>{a.name}</b>
              <small>
                {a.entries[0].p.chain} ·{' '}
                {a.entries.some((e) => e.p.nonTransferable) ? 'Soulbound' : a.collection || a.symbol}
              </small>
              <div className="row-between">
                <span>{hidden ? '••••' : money(a.value)}</span>
                <small>{hidden ? '••••' : quantity(a.quantity) + ' owned'}</small>
              </div>
            </button>
          ))}
        </div>
      ) : rows.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{head('name', 'Asset')}</th>
                <th>{head('price', 'Price')}</th>
                <th>
                  {head(
                    'change',
                    mode === 'price' ? range + ' %' : mode === 'entry' ? 'Entry %' : range + ' P&L %',
                  )}
                </th>
                {!short && <th>{mode === 'price' ? 'Last ' + range : range + ' trend'}</th>}
                <th>Balance</th>
                <th>{head('value', 'Value')}</th>
              </tr>
            </thead>
            <tbody>
              {(short ? rows.slice(0, 8) : rows).map((a) => (
                <tr key={a.id} onClick={() => open({ kind: 'asset', asset: a })}>
                  <td>
                    <button className="identity bare">
                      <AssetLogo asset={a} size={34} />
                      <span>
                        <b>{a.name}</b>
                        <small>{a.symbol}</small>
                      </span>
                    </button>
                  </td>
                  <td>
                    <Quote amount={a.price} />
                    {mode === 'entry' && !hidden && a.average != null && (
                      <small className="average-unit">Avg. {money(a.average)}</small>
                    )}
                  </td>
                  <td>
                    {hidden && mode !== 'price' ? (
                      '••••'
                    ) : (
                      <>
                        <Change n={a.change} />
                        {a.partialChange && a.change != null && mode !== 'price' && (
                          <sup title="Only holdings with matched trades and prices">*</sup>
                        )}
                      </>
                    )}
                  </td>
                  {!short && (
                    <td>
                      {(!hidden || mode === 'price') && (
                        <Sparkline positive={(a.change ?? 0) >= 0} values={a.values} />
                      )}
                    </td>
                  )}
                  <td>{hidden ? '••••' : quantity(a.quantity)}</td>
                  <td>
                    <b>
                      <Quote amount={a.value} hidden={hidden} />
                    </b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title={
            query || (data.minimumUsd && tab !== 'nft')
              ? 'No matching assets'
              : tab === 'stock'
                ? 'No stocks yet'
                : tab === 'nft'
                  ? 'No NFTs yet'
                  : 'No coins yet'
          }
          detail={
            query
              ? 'Try another name or ticker.'
              : data.minimumUsd && tab !== 'nft'
                ? 'Lower the minimum asset value in Settings to see more holdings.'
                : tab === 'nft'
                  ? 'Sync a supported wallet or add an NFT manually from your account.'
                  : tab === 'stock'
                    ? 'Tokenized equities and manual stock positions will appear here.'
                    : 'Wallet and exchange balances appear here after a sync.'
          }
        />
      )}
    </section>
  )
}

function PoolRow({ p, a }: { p: Position; a: Account }) {
  const { hidden } = useUI()
  const [expanded, setExpanded] = useState(false)
  const deposits = p.pool!.filter((t) => t.role === 'deposit')
  const rewards = p.pool!.filter((t) => t.role === 'reward')
  return (
    <div className="pool">
      <button
        className="position-row pool-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span className="identity">
          <span className="pair-icons">
            {deposits.slice(0, 2).map((t, i) => (
              <Logo key={i} id={t.symbol} size={27} />
            ))}
            {p.protocol && (
              <span className="provider-badge">
                <Logo id={providerIcon(p.protocol)} size={17} />
              </span>
            )}
          </span>
          <span>
            <b>{p.symbol}</b>
            <small>
              {p.protocol} · {p.chain}
            </small>
          </span>
        </span>
        <span className="right">
          <b>{hidden ? '••••' : p.price == null ? '—' : money(value(p))}</b>
          <small className={p.partialPool ? 'warning' : p.apy == null ? '' : 'up'}>
            {p.partialPool ? 'Partial value' : p.apy == null ? 'Pool value' : p.apy.toFixed(2) + '% APY'}
          </small>
        </span>
        <ChevronDown size={16} />
      </button>
      {expanded && (
        <div className="pool-details">
          <small>
            {a.name} · {p.protocol} · {p.chain}
          </small>
          {(
            [
              ['Deposits', deposits],
              ['Rewards', rewards],
            ] as const
          ).map(([label, tokens]) => (
            <div key={label}>
              <div className="pool-heading">{label}</div>
              {tokens.map((t, i) => (
                <div className="row-between" key={i}>
                  <div className="identity">
                    <SourceLogo id={t.symbol} size={24} locations={[locationOf(a, p)]} />
                    <b>
                      {hidden ? '••••' : quantity(t.quantity)} {t.symbol}
                    </b>
                  </div>
                  <span>{hidden ? '••••' : money(t.price == null ? null : t.price * t.quantity)}</span>
                </div>
              ))}
              {!tokens.length && <small>No rewards reported</small>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
function YieldRow({ p, a, short }: { p: Position; a: Account; short: boolean }) {
  const { open, hidden } = useUI()
  const rate = stakingRate(p)
  const earn = isKrakenEarn(p)
  const vault = isVault(p)
  const source =
    p.earnedSource === 'estimated'
      ? 'Estimated'
      : p.earnedSource === 'tracked'
        ? 'Tracked'
        : p.earnedSource === 'manual'
          ? 'Manual'
          : ''
  const label = p.protocol || p.chain
  const validator =
    p.poolName ??
    (earn ? krakenEarnProduct(p.id) : undefined) ??
    (p.validator
      ? stripAddress(p.validator)
      : p.name !== p.chain && p.name !== p.symbol && p.name !== label && p.name !== p.category
        ? p.name
        : undefined)
  return (
    <button
      className={'position-row yield-row ' + (vault ? 'vault' : 'stake') + (short ? ' compact' : '')}
      onClick={() => open({ kind: 'position', account: a, position: p })}
    >
      <span className="identity">
        <SourceLogo
          id={vault && p.protocol ? providerIcon(p.protocol) : p.symbol}
          fallback={p.symbol}
          logo={p.logo}
          locations={[locationOf(a, p)]}
          size={34}
        />
        <span>
          <b>
            {p.symbol} ·{' '}
            {vault
              ? p.protocol
              : earn
                ? 'Kraken Earn'
                : p.category === 'Staking'
                  ? label === p.symbol
                    ? 'Staked'
                    : label
                  : p.category || label}
          </b>
          <small title={validator}>
            {vault && 'Vault · '}
            {validator ? validator + ' · ' : ''}
            {a.name}
          </small>
        </span>
      </span>
      <span className="right stake-amount">
        <b>{hidden ? '••••' : money(p.price == null ? null : value(p))}</b>
        <small className={short && rate.value ? 'up' : ''}>
          {short && rate.value
            ? rate.value + ' ' + rate.unit
            : p.aggregate
              ? p.chain
              : hidden
                ? '••••'
                : quantity(p.quantity) + ' ' + p.symbol}
        </small>
      </span>
      {(!short || vault || p.earned != null) && (
        <span className="right stake-earned">
          <small>Total earned{source ? ' · ' + source : ''}</small>
          <Earned p={p} hidden={hidden} />
        </span>
      )}
      {!short && (
        <>
          <span className="right stake-apy">
            <small>{rate.label}</small>
            <b>{rate.value ?? '—'}</b>
          </span>
          <ChevronRight size={16} />
        </>
      )}
    </button>
  )
}

function PositionRow({ p, a }: { p: Position; a: Account }) {
  const { open, hidden } = useUI()
  return (
    <button className="position-row" onClick={() => open({ kind: 'position', account: a, position: p })}>
      <div className="identity">
        <SourceLogo
          id={providerIcon(p.protocol!)}
          fallback={p.symbol}
          locations={[locationOf(a, p)]}
          size={34}
        />
        <div>
          <b>{p.protocol}</b>
          <small>
            {p.poolName && p.poolName !== p.protocol ? p.poolName : p.category || 'DeFi'} ·{' '}
            {p.coinId && !hidden ? quantity(p.quantity) + ' ' : ''}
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
function Positions({
  accounts,
  section,
  short = false,
}: {
  accounts: Account[]
  section: Section
  short?: boolean
}) {
  const staking = section === 'staking'
  const title = staking ? 'Staking' : 'DeFi positions'
  const { go, hidden } = useUI()
  const positions = accounts
    .flatMap((a) => a.positions.filter((p) => positionKind(p) === section).map((p) => ({ p, a })))
    .sort((x, y) => value(y.p) - value(x.p))
  const all = positions.map((e) => e.p)
  const vaults = all.filter(isVault)
  const visible = short ? positions.slice(0, staking ? 2 : 3) : positions
  // Keep one vault and its earnings visible even when larger loans fill the preview.
  if (short && vaults.length && !visible.some((row) => isVault(row.p))) {
    visible[visible.length - 1] = positions.find((row) => row.p === vaults[0])!
  }
  return (
    <section className={'panel list-panel ' + section + '-list'}>
      <div className="row-between panel-head">
        <h2>
          {title} <small>{positions.length}</small>
        </h2>
        {short ? (
          <button className="link" onClick={() => go(section)}>
            View all <ArrowRight />
          </button>
        ) : staking ? (
          <Sprout size={18} />
        ) : (
          <Layers size={18} />
        )}
      </div>
      {!!positions.length && (
        <div className="defi-total">
          <div>
            <small>{staking ? 'Staking value' : 'Net value'}</small>
            <strong>{hidden ? '••••' : money(sum(all))}</strong>
          </div>
          <YieldMetrics positions={all} hidden={hidden} />
        </div>
      )}
      {!!vaults.length && vaults.length < all.length && (
        <div className="defi-total vault-total">
          <div>
            <small>In vaults</small>
            <strong>{hidden ? '••••' : money(sum(vaults))}</strong>
          </div>
          <YieldMetrics positions={vaults} hidden={hidden} />
        </div>
      )}
      <div className="positions">
        {visible.map(({ a, p }) => {
          const key = a.id + ':' + p.id
          if (staking || isVault(p)) return <YieldRow key={key} p={p} a={a} short={short} />
          if (p.pool) return <PoolRow key={key} p={p} a={a} />
          return <PositionRow a={a} p={p} key={key} />
        })}
      </div>
      {!positions.length && (
        <Empty
          title={staking ? 'No staking positions' : 'No DeFi positions'}
          detail={
            staking
              ? 'Sync a wallet with delegated tokens, connect Kraken Earn or add a staking position from an account.'
              : 'Add Zerion or DeBank for EVM, Vybe for broader Solana coverage, or a manual position from an account.'
          }
        />
      )}
    </section>
  )
}

export function AccountSummary({ a }: { a: Account }) {
  const { go, hidden, data, scope } = useUI()
  return (
    <button className="panel account-card" onClick={() => go('account/' + a.id)}>
      <div className="row-between">
        <div className="identity">
          <AccountIcon a={a} />
          <div>
            <h3>{a.name}</h3>
            <small>
              {a.network === 'evm' && scope
                ? locationOf(a, a.positions[0]).name
                : a.exchange || network(a.network)?.name}
            </small>
          </div>
        </div>
        <ChevronRight size={18} />
      </div>
      <div className="account-value">
        {hidden ? '••••' : money(sum(a.positions.filter((p) => inTotal(p, data.includeNfts))))}
      </div>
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
  const manual = [...a.positions.filter((p) => p.manual), ...(a.hiddenManual ?? [])]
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

export function Dashboard({ account, section }: { account?: Account; section?: Section }) {
  const { data, hidden, toggle, open, scope } = useUI()
  const accounts = filterAccounts(account ? [account] : data.accounts, scope)
  const ps = accounts.flatMap((a) => a.positions).filter((p) => !section || positionKind(p) === section)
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
      {account && <AccountDetails a={accounts[0]} />}
      {!account &&
        (accounts.some((a) => a.warnings.length) ||
          Object.values(data.health ?? {}).some((s) => s.error)) && (
          <button className="warning notice" onClick={() => open({ kind: 'notices' })}>
            <TriangleAlert size={16} />
            Some requests need attention. Review sync details <ArrowUpRight size={16} />
          </button>
        )}
      {(!!ps.length || (!section && !!data.minimumUsd)) && (
        <div className="dashboard-grid">
          <Balance
            includeNfts={data.includeNfts}
            accounts={accounts}
            history={filterHistory(data.history, accounts, scope)}
            hidden={hidden}
            toggle={toggle}
            section={section}
          />
          <Allocation includeNfts={data.includeNfts} accounts={accounts} hidden={hidden} section={section} />
        </div>
      )}
      {!section && <Movers accounts={accounts} />}
      {section ? (
        <Positions accounts={accounts} section={section} />
      ) : !account ? (
        <div className="dashboard-grid lower">
          <Holdings accounts={accounts} short />
          <div className="overview-positions">
            <Positions accounts={accounts} section="defi" short />
            <Positions accounts={accounts} section="staking" short />
          </div>
        </div>
      ) : (
        <>
          <Holdings accounts={accounts} />
          <Positions accounts={accounts} section="defi" />
          <Positions accounts={accounts} section="staking" />
        </>
      )}
    </>
  )
}
export function Accounts({ exchanges }: { exchanges: boolean }) {
  const { data, open } = useUI()
  const { scope } = useUI()
  const accounts = filterAccounts(
    data.accounts.filter((a) => !!a.exchange === exchanges),
    scope,
  )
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
