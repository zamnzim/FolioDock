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
  Check,
  LockKeyhole,
} from 'lucide-react'
import '@fontsource-variable/geist'
import './style.css'
import { Dashboard, Accounts, Holdings } from './portfolio.tsx'
import { Dialog, KeysPage } from './dialogs.tsx'
import { type Data, type Modal, UI, request } from './context.ts'
import { demo as sample } from './demo.ts'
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
const path = () => location.hash.slice(1) || 'overview'
function Tide() {
  return (
    <svg className="tide" viewBox="0 0 240 175" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="wave" x1="0" x2="1" y1="0" y2="0">
          <stop stopColor="#31cfff" />
          <stop offset=".5" stopColor="#38f5bc" />
          <stop offset="1" stopColor="#1decce" />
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
function App() {
  const [route, setRoute] = useState(path)
  const [live, setLive] = useState<Data | null>(null)
  const [livePrices, setLivePrices] = useState(false)
  const [demoData, setSample] = useState(sample)
  const [modal, setModal] = useState<Modal | null>(null)
  const [toast, setToast] = useState('')
  const [mobile, setMobile] = useState(false)
  const [hidden, setHidden] = useState(localStorage.getItem('hide') === '1')
  const [offline, setOffline] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [tick, setTick] = useState(0)
  const inFlight = useRef(0)
  const quotes = useQuotes(live, livePrices && !offline)
  const data: Data = quotes.data ?? demoData,
    demo = !live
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
  const load = useCallback(async (quotes = false) => {
    const version = inFlight.current
    try {
      const d = await (quotes ? request('prices', {}) : request('state'))
      if (version === inFlight.current) {
        setLive(d)
        setOffline(false)
      }
    } catch (e) {
      if (version !== inFlight.current) return
      if ((e as { status: number }).status === 401) {
        setOffline(false)
        setLive(null)
        setModal(null)
      } else setOffline(true)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    if (demo) setLivePrices(false)
    const quotes = livePrices && !demo && !offline && !data.busy
    let pending = false
    async function poll() {
      if (document.hidden || pending) return
      pending = true
      try {
        if (!demo || offline) await load(quotes)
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
  }, [load, demo, offline, data.busy, livePrices])
  useEffect(() => {
    const navigate = () => {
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
    inFlight.current++
    try {
      const d = await request(endpoint, body)
      setLive(endpoint === 'logout' ? null : d)
      setOffline(false)
      if (message) notify(message)
      return d
    } catch (e) {
      if ((e as { status: number }).status === 401 && endpoint !== 'login') {
        setLive(null)
        open({ kind: 'login' })
      }
      throw e
    } finally {
      inFlight.current++
    }
  }
  async function refresh() {
    setRefreshing(true)
    try {
      if (offline) await load()
      else if (demo) {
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
  return (
    <UI.Provider value={{ data, livePrices, demo, hidden, route, toggle, go, open, save, notify }}>
      <div className={'app ' + (mobile ? 'menu-open ' : '')}>
        {mobile && (
          <button className="shade" onClick={() => setMobile(false)} aria-label="Close navigation" />
        )}
        <aside>
          <div className="brand">
            <button className="bare" title="FolioDock" onClick={() => go('overview')}>
              <img src="/logo.svg" alt="" /> <span>FolioDock</span>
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
              <span className="avatar">{demo ? <FlaskConical /> : <LockKeyhole />}</span>
              <span className="who">
                <b>{demo ? 'Demo portfolio' : 'My portfolio'}</b>
                <small>{demo ? 'Unlock my portfolio' : 'Private workspace'}</small>
              </span>
              <ChevronsUpDown size={16} />
            </button>
          </div>
        </aside>
        <main>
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
              {page === 'keys' && demo && (
                <button className="primary" onClick={() => open({ kind: 'login' })}>
                  Unlock
                </button>
              )}
            </div>
          </header>
          {demo && (
            <button className="mobile-demo" onClick={() => open({ kind: 'login' })}>
              <FlaskConical />
              Demo portfolio
              <span>
                Unlock portfolio <LockKeyhole />
              </span>
            </button>
          )}
          <div className="content" key={route + (demo ? 'demo' : 'private')}>
            {account ? (
              <Dashboard account={account} />
            ) : page === 'assets' ? (
              <Holdings accounts={data.accounts} />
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
            FolioDock v{version} <span>USD · {demo ? 'Demo data' : 'Read-only'}</span>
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
