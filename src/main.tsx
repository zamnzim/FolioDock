import { networksIn, filterAccounts } from './networks.ts'
import { NetworkSelect, Wordmark } from './icons.tsx'
import { version } from '../package.json'
import { useEffect, useState, useRef, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  Layers,
  Sprout,
  Wallet,
  Landmark,
  KeyRound,
  ArrowLeft,
  ChevronsUpDown,
  Plus,
  Settings,
  RefreshCw,
  Menu,
  X,
  Search,
  Coins,
  FlaskConical,
  Heart,
  Check,
} from 'lucide-react'
import '@fontsource-variable/geist'
import './style.css'
import './account.css'
import type { PublicAccess } from '../shared/identity.ts'
import { isSignupLink, takeInvitation } from './invitations.ts'
import { UserMenu } from './account.tsx'
import { Dashboard, Accounts, Holdings } from './portfolio.tsx'
import { Dialog, KeysPage, LockScreen, PortfolioAvatar, ProjectLinks } from './dialogs.tsx'
import { type Data, type Modal, type Comparison, UI, request } from './context.ts'
import { useQuotes } from './realtime.ts'
import { ago } from './format.ts'

const pages = [
  { id: 'overview', title: 'Overview', icon: LayoutDashboard },
  { id: 'assets', title: 'Assets', icon: Coins },
  { id: 'defi', title: 'DeFi positions', icon: Layers },
  { id: 'staking', title: 'Staking', icon: Sprout },
  { id: 'wallets', title: 'Wallets', icon: Wallet },
  { id: 'exchanges', title: 'Exchanges', icon: Landmark },
  { id: 'keys', title: 'API keys', icon: KeyRound },
]
const path = () => (isSignupLink() ? 'overview' : location.hash.slice(1) || 'overview')
function Tide() {
  return (
    <svg className="tide" viewBox="0 0 240 175" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="wave" x1="0" x2="1" y1="0" y2="0">
          <stop stopColor="var(--blue)" />
          <stop offset=".66" stopColor="var(--turquoise)" />
        </linearGradient>
      </defs>
      {Array.from({ length: 32 }, (_, i) => (
        <path
          key={i}
          d={
            'M -25 ' +
            (33 + i * 3.6) +
            ' C 59 ' +
            (24 + i * 4.1) +
            ' 100 ' +
            (210 - i * 4) +
            ' 158 ' +
            (85 - i * 1.1) +
            ' S 257 ' +
            (56 + i * 5.5) +
            ' 297 ' +
            (1 + i * 5.1)
          }
          stroke="url(#wave)"
          strokeWidth=".85"
          fill="none"
          opacity={0.1 + Math.sin((i / 32) * Math.PI) * 0.32}
        />
      ))}
    </svg>
  )
}
const empty: Data = { accounts: [], history: [], keys: [], interval: 0, busy: false }
function App() {
  const [route, setRoute] = useState(path)
  const [invitation, setInvitation] = useState<string>()
  const [comparison, setComparison] = useState<Comparison>({ mode: 'price', range: '24h' })
  const [networkFilter, setNetworkFilter] = useState('')
  const [live, setLive] = useState<Data | null>(null)
  const [livePrices, setLivePrices] = useState(false)
  const [demoData, setSample] = useState<Data | null>(null)
  const [access, setAccess] = useState<PublicAccess>({
    registration: 'closed',
    setupRequired: false,
    demoAvailable: false,
  })
  const [loading, setLoading] = useState(true)
  const selection = useRef(sessionStorage.getItem('portfolio') ?? undefined)
  const saving = useRef(false)
  const [modal, setModal] = useState<Modal | null>(null)
  const [toast, setToast] = useState('')
  const [mobile, setMobile] = useState(false)
  const [hidden, setHidden] = useState(localStorage.getItem('hide') === '1')
  const [offline, setOffline] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [tick, setTick] = useState(0)
  const inFlight = useRef(0)
  const quotes = useQuotes(live, livePrices && !offline)
  const data: Data = quotes.data ?? demoData ?? empty
  const demo = !!demoData && !live
  const active = data.portfolios?.find((p) => p.id === data.portfolioId)
  const account = route.startsWith('account/')
    ? data.accounts.find((a) => a.id === route.slice(8))
    : undefined
  const page = route.startsWith('account/')
    ? account?.exchange
      ? 'exchanges'
      : 'wallets'
    : route.split('?')[0]
  const title = account?.name || pages.find((p) => p.id === page)?.title || 'Overview'
  const btn =
    page === 'wallets'
      ? 'Add wallet'
      : page === 'exchanges'
        ? 'Connect exchange'
        : page === 'keys'
          ? 'API keys'
          : 'Add account'
  const go = useCallback((p: string) => {
    setModal(null)
    setMobile(false)
    location.hash = p
    setRoute(p)
    window.scrollTo(0, 0)
  }, [])
  function open(m: Modal | null, locked = false) {
    setMobile(false)
    setModal(demo && locked ? { kind: 'login', next: m ?? undefined } : m)
  }
  function toggle() {
    setHidden(!hidden)
    localStorage.setItem('hide', hidden ? '0' : '1')
  }
  const notify = (msg: string) => {
    setToast(msg)
    setTick((t) => t + 1)
  }
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(''), 3200)
    return () => clearTimeout(id)
  }, [toast, tick])
  const apply = useCallback((next: Data | null) => {
    if (!next || next.portfolioId !== selection.current) setNetworkFilter('')
    selection.current = next?.portfolioId
    if (next?.portfolioId) sessionStorage.setItem('portfolio', next.portfolioId)
    else sessionStorage.removeItem('portfolio')
    setSample(null)
    setLive(next)
    setOffline(false)
    if (!next) {
      setModal(null)
      setLivePrices(false)
      setMobile(false)
      setToast('')
    }
  }, [])
  const channel = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const tabs = new BroadcastChannel('foliodock-session')
    tabs.onmessage = ({ data }) => {
      if (data?.action !== 'logout') return
      setAccess(data.access)
      inFlight.current++
      apply(null)
      go('overview')
    }
    channel.current = tabs
    return () => {
      channel.current = null
      tabs.close()
    }
  }, [apply, go])
  function compare(value: Comparison) {
    setComparison(value)
    // Selecting a short range asks for one fresh mark. Continuous updates stay opt-in.
    if (
      live &&
      !livePrices &&
      !data.busy &&
      (value.range === '5m' || value.range === '1h') &&
      value.range !== comparison.range
    )
      void load(true)
  }
  const load = useCallback(
    async (quotes = false) => {
      if (saving.current) return
      const version = inFlight.current
      try {
        const d = await request(quotes ? 'prices' : 'state', quotes ? {} : undefined, selection.current)
        if (version === inFlight.current) apply(d)
      } catch (e) {
        if (version !== inFlight.current) return
        const error = e as { status: number; access: PublicAccess }
        if (error.status === 401) {
          setAccess(error.access)
          apply(null)
        } else if (error.status === 409) {
          // The selected portfolio was removed in another tab. Discard any
          // open forms before returning to the remaining portfolio.
          apply(null)
          go('overview')
          try {
            const next = await request('state')
            if (version === inFlight.current) apply(next)
          } catch {
            if (version === inFlight.current) setOffline(true)
          }
        } else setOffline(true)
      } finally {
        setLoading(false)
      }
    },
    [apply, go],
  )
  useEffect(() => {
    const code = takeInvitation()
    if (code !== undefined) setInvitation(code)
    void load()
  }, [load])
  useEffect(() => {
    if (live && invitation !== undefined) {
      setInvitation(undefined)
      notify('Already signed in. Open the invitation in a private window to register.')
      return
    }
    if (live || demo || invitation !== undefined || !access.demoAvailable || loading) return
    let cancelled = false
    import('./demo.ts')
      .then(({ demo }) => {
        if (!cancelled) setSample(demo())
      })
      .catch(() => setOffline(true))
    return () => {
      cancelled = true
    }
  }, [!!live, demo, access.demoAvailable, loading, invitation])
  useEffect(() => {
    if (loading) return
    const quotes = livePrices && !!live && !offline && !data.busy
    let pending = false
    async function poll() {
      if (document.hidden || pending) return
      pending = true
      try {
        if (!live) {
          const version = inFlight.current
          try {
            const d = await request('state')
            if (version === inFlight.current) {
              setModal(null)
              apply(d)
            }
          } catch (e) {
            const error = e as { status: number; access: PublicAccess }
            if (error.status === 401 && version === inFlight.current) {
              setAccess(error.access)
              if (demo && !error.access.demoAvailable) apply(null)
            }
          }
        } else await load(quotes)
        setTick((t) => t + 1)
      } finally {
        pending = false
      }
    }
    if (quotes) void poll()
    const id = setInterval(poll, data.busy ? 900 : quotes ? 15000 : 30000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [load, demo, offline, data.busy, livePrices, data.portfolioId, apply, loading])
  useEffect(() => {
    const navigate = () => {
      const code = takeInvitation()
      setInvitation(code)
      if (code !== undefined) setSample(null)
      setModal(null)
      setMobile(false)
      setRoute(path())
      window.scrollTo(0, 0)
    }
    const keys = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!document.querySelector('dialog')) {
          setMobile(false)
          setModal({ kind: 'search' })
        }
      }
      if (e.key === 'Escape') setMobile(false)
    }
    window.addEventListener('hashchange', navigate)
    window.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('keydown', keys)
    }
  }, [])
  useEffect(() => {
    document.title = title + ' · FolioDock'
  }, [title])
  async function save(endpoint: string, body: unknown, message?: string) {
    if (saving.current) throw new Error('Please wait for the previous change to finish.')
    saving.current = true
    inFlight.current++
    try {
      const d = await request(endpoint, body, endpoint === 'login' ? undefined : selection.current)
      if (endpoint === 'logout') {
        setAccess(d.access)
        channel.current?.postMessage({ action: 'logout', access: d.access })
      }
      apply(endpoint === 'logout' ? null : d)
      if (message) notify(message)
      return d
    } catch (e) {
      const status = (e as { status: number }).status
      if (status === 401 && endpoint !== 'login') {
        setAccess((e as { access: PublicAccess }).access)
        apply(null)
      }
      if (status === 409) {
        apply(null)
        go('overview')
        const d = await request('state')
        apply(d)
        notify('Portfolio unavailable. Opened the current portfolio.')
      }
      throw e
    } finally {
      saving.current = false
      inFlight.current++
    }
  }
  async function refresh() {
    setRefreshing(true)
    try {
      if (offline) await load()
      else if (demo) {
        const { demo: sample } = await import('./demo.ts')
        setSample(sample())
        notify('Demo snapshot refreshed')
      } else await save('sync', account ? { id: account.id } : {}, 'Refreshing balances')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setTimeout(() => setRefreshing(false), 800)
    }
  }
  const recent = account?.updated ?? Math.max(0, ...data.accounts.map((a) => a.updated ?? 0))
  const syncing = data.busy || refreshing
  const actions = () => {
    if (page === 'wallets' || page === 'exchanges')
      open({ kind: page === 'wallets' ? 'wallet' : 'exchange' }, true)
    else open({ kind: 'add' })
  }
  const options =
    account && !account.exchange
      ? networksIn([account])
      : page === 'wallets'
        ? networksIn(data.accounts.filter((a) => !a.exchange))
        : page === 'assets' || page === 'overview'
          ? networksIn(data.accounts)
          : []
  const scope = options.some((o) => o.id === networkFilter) ? networkFilter : ''
  const picker =
    options.length > 0 ? <NetworkSelect options={options} selected={scope} choose={setNetworkFilter} /> : null
  function accept(result: Data) {
    setInvitation(undefined)
    inFlight.current++
    apply(result)
  }
  const ui = {
    access,
    accept,
    data,
    comparison,
    compare,
    scope,
    livePrices,
    demo,
    hidden,
    route,
    toggle,
    go,
    open,
    save,
    notify,
  }
  if (!live && !demoData)
    return (
      <UI.Provider value={ui}>
        <LockScreen
          invitation={invitation}
          loading={loading || (!offline && access.demoAvailable && invitation === undefined)}
          offline={offline}
          retry={() => void load()}
        />
      </UI.Provider>
    )
  return (
    <UI.Provider value={ui}>
      <div className={'app ' + (mobile ? 'menu-open ' : '')}>
        {mobile && (
          <button className="shade" onClick={() => setMobile(false)} aria-label="Close navigation" />
        )}
        <aside>
          <div className="brand">
            <button className="bare" title="FolioDock" onClick={() => go('overview')}>
              <Wordmark />
            </button>
            <button className="icon hamburger" onClick={() => setMobile(false)} aria-label="Close menu">
              <X />
            </button>
          </div>
          <nav>
            {['Portfolio', 'Connections'].map((group, index) => (
              <div className="nav-group" key={group}>
                <div className="nav-title">{group}</div>
                {(index ? pages.slice(4) : pages.slice(0, 4)).map((p) => {
                  const count =
                    p.id === 'wallets'
                      ? data.accounts.filter((a) => !a.exchange).length
                      : p.id === 'exchanges'
                        ? data.accounts.filter((a) => a.exchange).length
                        : p.id === 'keys'
                          ? Object.values(data.health ?? {}).filter((s) => s.error).length
                          : 0
                  return (
                    <a
                      key={p.id}
                      href={'#' + p.id}
                      aria-current={page === p.id ? 'page' : undefined}
                      title={p.title}
                      onClick={() => setMobile(false)}
                    >
                      <p.icon />
                      <span>{p.title}</span>
                      {count > 0 && <em>{count}</em>}
                    </a>
                  )
                })}
              </div>
            ))}
          </nav>
          <ProjectLinks />
          <button className="support-button" onClick={() => open({ kind: 'support' })} aria-haspopup="dialog">
            <Heart size={16} />
            Support FolioDock
          </button>
          <div className="bottom">
            <Tide />
            <button className="setting bare" title="Settings" onClick={() => open({ kind: 'settings' })}>
              <Settings />
              <span>Settings</span>
            </button>
            <button
              className="workspace bare"
              title="Switch portfolio"
              onClick={() => open({ kind: 'workspace' })}
            >
              {demo ? (
                <span className="avatar">
                  <FlaskConical />
                </span>
              ) : (
                <PortfolioAvatar id={data.portfolioId} />
              )}
              <span className="who">
                <b>{demo ? 'Demo portfolio' : (active?.name ?? 'My portfolio')}</b>
                <small>
                  {demo
                    ? access.registration === 'closed'
                      ? 'Sign in'
                      : 'Sign in or register'
                    : 'Switch portfolio'}
                </small>
              </span>
              <ChevronsUpDown size={16} />
            </button>
          </div>
        </aside>
        <main>
          {demo && (
            <div className="demo-notice">
              <div>
                <FlaskConical size={17} />
                <b>Demo portfolio</b>
                <span>
                  Sample balances
                  {access.registration === 'open'
                    ? ' · Sign up 100% free'
                    : access.registration === 'invite'
                      ? ' · Free with an invite'
                      : ''}
                </span>
              </div>
              <button className="bare" onClick={() => open({ kind: 'login' })}>
                Log in
              </button>
              {access.registration !== 'closed' && (
                <button className="primary" onClick={() => open({ kind: 'login', signup: true })}>
                  {access.registration === 'invite' ? 'Use invite' : 'Sign up free'}
                </button>
              )}
            </div>
          )}
          <header>
            <div className="page-title">
              <button className="icon hamburger" aria-label="Menu" onClick={() => setMobile(true)}>
                <Menu />
              </button>
              {account && (
                <button className="icon" title="Back to accounts" onClick={() => go(page)}>
                  <ArrowLeft />
                </button>
              )}
              <h1>{title}</h1>
            </div>
            {picker}
            <div className="tools">
              <button
                className="icon search-button"
                onClick={() => open({ kind: 'search' })}
                aria-label="Search"
                title="Search  ⌘ K"
              >
                <Search />
              </button>
              <span className="splitter" />
              {!demo && (
                <button
                  className={'live-prices' + (livePrices && quotes.streaming ? ' streaming' : '')}
                  role="switch"
                  aria-label="Live prices"
                  aria-checked={livePrices}
                  title={
                    livePrices
                      ? offline
                        ? 'Offline. Prices paused.'
                        : quotes.status +
                          (data.pricesUpdated
                            ? ' Last update ' + new Date(data.pricesUpdated).toLocaleTimeString()
                            : '')
                      : 'Stream Coinbase and Kraken trades and refresh other quotes while visible'
                  }
                  onClick={() => {
                    inFlight.current++
                    if (livePrices) setLive(data)
                    setLivePrices((v) => !v)
                    notify(livePrices ? 'Live prices paused' : 'Live prices on · Watching for trades')
                  }}
                >
                  <span aria-hidden="true" />
                  <span>
                    {livePrices && offline ? 'Paused' : 'Live'}
                    <span className="prices-label">
                      {livePrices ? (offline ? '' : quotes.streaming ? ' · Streaming' : ' · 15s') : ' prices'}
                    </span>
                  </span>
                </button>
              )}
              <button
                className={'sync ' + (offline ? 'warning' : '')}
                onClick={refresh}
                disabled={syncing}
                title="Refresh balances"
                aria-label="Refresh balances"
              >
                <RefreshCw className={syncing ? 'spin' : ''} />
                <span>
                  {offline
                    ? 'Offline'
                    : syncing
                      ? 'Refreshing'
                      : recent
                        ? (livePrices ? 'Balances ' : 'Updated ') + ago(recent).toLowerCase()
                        : 'Refresh'}
                </span>
              </button>
              {page !== 'keys' && (
                <button className="primary add" onClick={actions} aria-label={btn}>
                  <Plus />
                  <span>{btn}</span>
                </button>
              )}
              {data.user && <UserMenu user={data.user} />}
            </div>
          </header>
          <div className="mobile-scope">
            {active && (
              <button
                className="mobile-portfolio"
                onClick={() => open({ kind: 'workspace' })}
                title="Switch portfolio"
              >
                <PortfolioAvatar id={active.id} />
                <b>{active.name}</b>
                <ChevronsUpDown size={15} />
              </button>
            )}
            {picker}
          </div>
          <div className="content" key={route + (demo ? 'demo' : (data.portfolioId ?? 'private'))}>
            {account ? (
              <Dashboard account={account} />
            ) : page === 'assets' ? (
              <Holdings accounts={filterAccounts(data.accounts, scope)} />
            ) : page === 'defi' || page === 'staking' ? (
              <Dashboard section={page} />
            ) : page === 'wallets' || page === 'exchanges' ? (
              <Accounts exchanges={page === 'exchanges'} />
            ) : page === 'keys' ? (
              <KeysPage />
            ) : (
              <Dashboard />
            )}
          </div>
          <footer>
            <span className="version">
              <img src="/logo.svg" width={22} height={22} alt="FolioDock" /> v{version}
            </span>
            <span>USD · {demo ? 'Demo data' : 'Read-only'}</span>
          </footer>
        </main>
      </div>
      {modal && <Dialog key={modal.kind} m={modal} />}
      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          {toast}
        </div>
      )}
    </UI.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
