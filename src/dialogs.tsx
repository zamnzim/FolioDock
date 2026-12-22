import { SetupWizard, ServerPanel, ProxySettings } from './administration.tsx'
import { AccessForm, ProfileSettings, SecuritySettings, Users } from './account.tsx'
import { useState, useRef, useEffect, type FormEvent, type ReactNode } from 'react'
import {
  ArrowUpRight,
  GitFork,
  Bug,
  ChevronRight,
  TriangleAlert,
  Trash2,
  KeyRound,
  Wallet,
  Landmark,
  LockKeyhole,
  UserRound,
  Pencil,
  FolderPlus,
  Check,
  ShieldCheck,
  LogOut,
  Search,
  X,
  Plus,
  ChevronsUpDown,
} from 'lucide-react'
import {
  positionKind,
  priceSources,
  holdingKey,
  isKrakenEarn,
  krakenEarnProduct,
  type Provider,
  type Exchange,
  type Account,
  type Position,
  providers,
  networks,
  coverage,
  network,
  stripAddress,
  value,
} from '../shared/model.ts'
import { useUI, keyInfo, type Modal } from './context.ts'
import { Logo, AssetLogo, LocationLogo, Wordmark, providerIcon } from './icons.tsx'
import { locationOf } from '../shared/locations.ts'
import { filterAccounts } from './networks.ts'
import { ago, assets, money, quantity, stakingRate, isVault, yieldStats } from './format.ts'
import { Earned } from './yield.tsx'
import { AccountIcon } from './portfolio.tsx'
import { AssetPerformance, EntryEditor } from './performance.tsx'
import { entrySummary } from '../shared/performance.ts'
import { Quote } from './charts.tsx'
import { SupportFolioDock } from './support.tsx'
import { ThemePicker } from './theme.tsx'

function KeyIcon({ id }: { id: Provider }) {
  if (id === 'Coinbase' || id === 'Kraken') return <Logo id={id} size={40} />
  const colors = {
    RouteMesh: '#72dce3',
    thirdweb: '#bb8bfc',
    Helius: '#ff8750',
    Zerion: '#619aff',
    Etherscan: '#a7b5ff',
    CoinGecko: '#aded58',
    DeBank: '#ff795e',
    Vybe: '#dd90fc',
    Jupiter: '#94e2b4',
    NearBlocks: '#b4c7ff',
    Blockchair: '#facf65',
    Blockscout: '#85daa0',
    CryptoCompare: '#4ea2ff',
    'Beaconcha.in': '#f2ac6b',
    OpenSea: '#66aff9',
    Monerium: '#a691ff',
    'DefiLlama Pro': '#62c0ff',
  }
  const color = colors[id]
  return (
    <span
      className="key-icon"
      style={{
        background: color + '1c',
        color: `color-mix(in srgb, ${color}, #09162e var(--provider-mix, 0%))`,
      }}
    >
      {id[0]}
    </span>
  )
}

export function KeysPage() {
  const { data, open, save, notify } = useUI()
  const health = data.health ?? {}
  const otherNames = [
    ...new Set(['DefiLlama', ...Object.keys(health).filter((name) => !providers.some((p) => p === name))]),
  ]
  function status(name: string) {
    const state = health[name]
    if (!state) return <small className="api-result">Not checked yet</small>
    return (
      <small className={'api-result ' + (state.error ? 'warning' : 'up')}>
        {state.error ?? 'Responding'} · {ago(state.checked)}
      </small>
    )
  }
  return (
    <>
      <div className="management-intro">
        <p>
          Keys are encrypted on this server. Give exchanges read-only access and keep trading and withdrawals
          disabled. Jupiter, NearBlocks and CoinGecko work without keys at public limits. Kraken prices,
          DefiLlama and DEX Screener need no setup.
        </p>
      </div>
      <section className="panel health-panel">
        <div className="row-between">
          <h2>API status</h2>
          <button
            className="secondary"
            disabled={data.busy || !data.keys.length}
            onClick={() => save('keys/check', {}, 'Checking saved keys').catch((e) => notify(e.message))}
          >
            <ShieldCheck size={16} />
            {data.busy ? 'Checking…' : 'Test saved keys'}
          </button>
        </div>
        <p>
          Shows the latest checks, including failed requests that used a fallback. Tests use read-only
          requests and may consume provider credits.
        </p>
        {Object.entries(health)
          .filter(([, s]) => s.error)
          .map(([name, s]) => (
            <div className="health-error" key={name}>
              <TriangleAlert size={14} />
              <b>{name}</b> {s.error}
            </div>
          ))}
      </section>
      {['Exchanges', 'Wallets & market data'].map((section, i) => (
        <section className="panel integrations" key={section}>
          <h2>{section}</h2>
          {providers
            .filter((_, idx) => (i ? idx >= 2 : idx < 2))
            .map((id) => {
              const saved = data.keys.includes(id)
              return (
                <div key={id} className="integration row-between">
                  <div className="identity">
                    <KeyIcon id={id} />
                    <div>
                      <h3>{id}</h3>
                      <small>{keyInfo[id].detail}</small>
                      {(saved || health[id]) && status(id)}
                    </div>
                  </div>
                  <div className="actions">
                    {saved && (
                      <small className="up">
                        <Check size={14} /> Saved
                      </small>
                    )}
                    <button className="secondary" onClick={() => open({ kind: 'key', provider: id }, true)}>
                      {saved ? (
                        'Replace'
                      ) : (
                        <>
                          <Plus /> Add key
                        </>
                      )}
                    </button>
                    {saved && (
                      <button
                        className="icon"
                        title={'Remove ' + id}
                        onClick={() => open({ kind: 'removeKey', provider: id })}
                      >
                        <Trash2 />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
        </section>
      ))}
      <section className="panel integrations">
        <h2>Public connections</h2>
        {otherNames.map((name) => (
          <div key={name} className="integration row-between">
            <div>
              <h3>{name}</h3>
              <small>
                {name === 'DefiLlama' ? 'Free USD quotes by coin or contract · Automatic' : 'Automatic'}
              </small>
            </div>
            {status(name)}
          </div>
        ))}
      </section>
    </>
  )
}

function useForm() {
  const { save, open } = useUI()
  const [pending, setPending] = useState(false),
    [error, setError] = useState('')
  async function submit(path: string, body: unknown, after?: (accounts: Account[]) => void, msg?: string) {
    setPending(true)
    setError('')
    try {
      const next = await save(path, body, msg)
      if (after) after(next.accounts)
      else open(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  function form(action: (form: FormData) => void) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault()
      if (!pending) action(new FormData(e.currentTarget))
    }
  }
  function button(label: string, danger = false) {
    return (
      <>
        {error && (
          <p role="alert" className="down">
            {error}
          </p>
        )}
        <button className={danger ? 'danger primary' : 'primary full'} disabled={pending}>
          {pending ? 'Please wait…' : label}
        </button>
      </>
    )
  }
  return { submit, form, button, pending, error }
}
function Row({
  icon,
  title,
  subtitle,
  onClick,
  active = false,
}: {
  icon: ReactNode
  title: string
  subtitle?: string
  onClick: () => void
  active?: boolean
}) {
  return (
    <button type="button" className="option" onClick={onClick}>
      <span className="option-icon">{icon}</span>
      <span>
        <b>{title}</b>
        {subtitle && <small>{subtitle}</small>}
      </span>
      {active ? <Check className="up" /> : <ChevronRight />}
    </button>
  )
}

function AddWallet() {
  const { submit, form, button } = useForm()
  const { go, open } = useUI()
  const [id, setId] = useState('evm')
  const [filter, setFilter] = useState('')
  const [choosing, choose] = useState(false)
  const recommended = [
    'evm',
    'solana',
    'bitcoin',
    'ethereum',
    'base',
    'arbitrum',
    'polygon',
    'ripple',
    'other',
  ]
  const [address, setAddress] = useState('')
  const [walletName, setWalletName] = useState('')
  const chosen = network(id)!
  const isXpub = id === 'bitcoin' && address.trim().startsWith('xpub')
  const labels: Record<string, [string, string]> = {
    bitcoin: ['Public address or extended public key', 'bc1…, 1…, 3…, xpub, ypub or zpub'],
    near: ['NEAR account or public key', 'name.near, 64 hex characters or ed25519:…'],
    cardano: ['Payment or stake address', 'addr1…, stake1… or stake key hash'],
    injective: ['Public address', 'inj1… or 0x…'],
  }
  const [label, placeholder] = labels[id] ?? ['Public address', chosen.evm ? '0x…' : 'Paste public address']
  const list = [
    ...recommended.map((id) => network(id)!),
    ...networks.filter((n) => !recommended.includes(n.id)),
  ]
  return (
    <form
      onSubmit={form((f) =>
        submit(
          'wallets',
          {
            name: f.get('name'),
            address: f.get('address'),
            network: id,
            manualOnly: f.has('manual'),
            validatorIds: validatorInput(f),
            bitcoinType: isXpub ? f.get('bitcoinType') : undefined,
          },
          (accounts) => {
            open(null)
            go('account/' + accounts.at(-1)!.id)
          },
          'Wallet added',
        ),
      )}
    >
      {choosing ? (
        <>
          <label>
            Find a network
            <input
              autoFocus
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Name, ticker or chain ID"
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault()
              }}
            />
          </label>
          <div className="results">
            {list
              .filter((n) =>
                (n.name + ' ' + n.symbol + ' ' + (n.chain ?? ''))
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
              )
              .map((n) => (
                <Row
                  icon={<Logo id={n.id} chain size={28} />}
                  key={n.id}
                  title={n.name}
                  subtitle={n.symbol}
                  active={n.id === id}
                  onClick={() => {
                    if (id !== n.id) setAddress('')
                    setId(n.id)
                    choose(false)
                    setFilter('')
                  }}
                />
              ))}
          </div>
          <button type="button" className="secondary" onClick={() => choose(false)}>
            Back
          </button>
        </>
      ) : (
        <>
          <div className="field">
            Network
            <button type="button" className="select-network" onClick={() => choose(true)}>
              <Logo id={chosen.id} chain size={24} />
              {chosen.name}
              <ChevronsUpDown size={16} />
            </button>
          </div>
          <p className="hint">{coverage(id)}</p>
          <label>
            Wallet name
            <input
              name="name"
              value={walletName}
              onChange={(e) => setWalletName(e.target.value)}
              placeholder="e.g. Ledger Nano X"
              maxLength={60}
              required
            />
          </label>
          <label>
            {label}
            <input
              name="address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={placeholder}
              autoComplete="off"
              spellCheck={false}
              maxLength={256}
              required
            />
          </label>
          {(chosen.chain === 1 || id === 'evm') && <ValidatorField />}
          {isXpub && (
            <label>
              Bitcoin address type
              <select name="bitcoinType" defaultValue="native">
                <option value="native">Native SegWit (bc1q…)</option>
                <option value="nested">Nested SegWit (3…)</option>
                <option value="legacy">Legacy (1…)</option>
                <option value="taproot">Taproot (bc1p…)</option>
              </select>
            </label>
          )}
          {id === 'bitcoin' && /^[xyz]pub/.test(address.trim()) && (
            <p className="hint">
              Only derived addresses go to explorers. These requests can link addresses in your account. Keep
              your extended key private.
            </p>
          )}
          <label className="check">
            <input type="checkbox" name="manual" /> Manual tracking only
          </label>
          <p className="hint">
            Synced addresses are sent to network providers. Never enter a recovery phrase or wallet private
            key.
          </p>
          {button('Add wallet')}
        </>
      )}
    </form>
  )
}

function AddExchange({ initial }: { initial?: Exchange }) {
  const { data, open, go } = useUI()
  const { form, submit, button } = useForm()
  const [exchange, set] = useState(initial)
  if (!exchange)
    return (
      <div className="options">
        {(['Coinbase', 'Kraken'] as const).map((e) => (
          <Row
            key={e}
            title={e}
            subtitle={
              data.accounts.some((a) => a.exchange === e)
                ? 'View connected account'
                : data.keys.includes(e)
                  ? 'API key saved'
                  : 'Set up read-only access'
            }
            icon={<Logo id={e} />}
            onClick={() => {
              const a = data.accounts.find((a) => a.exchange === e)
              if (a) {
                open(null)
                go('account/' + a.id)
              } else if (data.keys.includes(e)) set(e)
              else open({ kind: 'key', provider: e, connect: true })
            }}
          />
        ))}
      </div>
    )
  return (
    <form
      onSubmit={form((f) =>
        submit(
          'exchanges',
          { exchange, name: f.get('name') },
          (accounts) => {
            open(null)
            go('account/' + accounts.at(-1)!.id)
          },
          'Exchange added',
        ),
      )}
    >
      <div className="identity">
        <Logo id={exchange} />
        <h3>{exchange}</h3>
      </div>
      <label>
        Account name
        <input name="name" required maxLength={60} defaultValue={exchange} />
      </label>
      <p>
        FolioDock will fetch balances with the saved {exchange} API key.{' '}
        {exchange === 'Kraken'
          ? 'Earn balances appear in Staking. Trade history requires read access to closed orders and ledger entries.'
          : 'View access includes trade history where available.'}
      </p>
      {button('Connect ' + exchange)}
    </form>
  )
}

function validatorInput(f: FormData) {
  if (!f.has('validatorIds')) return undefined
  const text = String(f.get('validatorIds')).trim()
  return text ? text.split(/[,\s]+/).map((v) => (/^\d+$/.test(v) ? Number(v) : null)) : []
}
function ValidatorField({ ids }: { ids?: number[] }) {
  return (
    <label>
      Ethereum validator indices · optional
      <input
        name="validatorIds"
        placeholder="e.g. 1234, 5678"
        defaultValue={ids?.join(', ')}
        maxLength={650}
      />
      <small>
        Only include your own validators. FolioDock checks their withdrawal address before counting ETH.
      </small>
    </label>
  )
}
function KeyForm({ provider, connect }: { provider: Provider; connect?: boolean }) {
  const { open } = useUI()
  const { submit, form, button } = useForm()
  const info = keyInfo[provider]
  return (
    <form
      autoComplete="off"
      onSubmit={form((f) =>
        submit(
          'keys',
          { provider, key: f.get('key'), secret: f.get('secret') || undefined },
          () => open(connect ? { kind: 'exchange', exchange: provider as Exchange } : null),
          'Key saved',
        ),
      )}
    >
      <p>{info.hint}</p>
      <a className="inline-link" href={info.url} target="_blank" rel="noreferrer">
        Open {provider} <ArrowUpRight size={16} />
      </a>
      <label>
        {provider === 'Coinbase'
          ? 'API key name'
          : provider === 'Monerium'
            ? 'Client ID or access token'
            : provider === 'thirdweb'
              ? 'Client ID'
              : 'API key'}
        <input
          required
          name="key"
          autoComplete="new-password"
          type={provider === 'Coinbase' ? 'text' : 'password'}
          placeholder={
            provider === 'Coinbase'
              ? 'organizations/…/apiKeys/…'
              : provider === 'thirdweb'
                ? 'Paste your client ID'
                : 'Paste your API key'
          }
        />
      </label>
      {provider === 'Coinbase' && (
        <label>
          API private key (PEM)
          <textarea
            name="secret"
            required
            autoComplete="off"
            placeholder="-----BEGIN EC PRIVATE KEY-----"
            spellCheck={false}
            rows={4}
          />
        </label>
      )}
      {provider === 'Monerium' && (
        <label>
          Client secret · leave blank for access token
          <input name="secret" type="password" autoComplete="new-password" />
        </label>
      )}
      {provider === 'Kraken' && (
        <label>
          API secret
          <input
            required
            type="password"
            name="secret"
            autoComplete="new-password"
            placeholder="Paste your private API key"
          />
        </label>
      )}
      <p className="hint">
        <ShieldCheck size={15} /> Encrypted locally. Saving replaces the existing key. Credentials are checked
        when an account syncs.
      </p>
      {button(connect ? 'Save and continue' : 'Save key')}
    </form>
  )
}

function Manual({ a, p }: { a: Account; p?: Position }) {
  const { form, button, submit } = useForm()
  const [kind, set] = useState<string>(
    p ? (positionKind(p) === 'asset' ? (p.assetClass ?? 'token') : positionKind(p)) : 'token',
  )
  const [remove, confirm] = useState(false)
  return (
    <form
      onSubmit={form((f) =>
        remove
          ? submit('positions/remove', { account: a.id, id: p!.id }, undefined, 'Position removed')
          : submit(
              'positions',
              {
                account: a.id,
                id: p?.id,
                symbol: f.get('symbol'),
                assetClass: ['token', 'nft', 'stock'].includes(kind) ? kind : undefined,
                poolName: kind === 'staking' ? f.get('protocol') : f.get('poolName') || undefined,
                quantity: Number(f.get('quantity')),
                price: Number(f.get('price')),
                protocol: f.get('protocol') || undefined,
                category: kind === 'staking' ? 'Staking' : f.get('category') || undefined,
                earned: f.get('earned') ? Number(f.get('earned')) : undefined,
                apy: f.get('apy') ? Number(f.get('apy')) : undefined,
              },
              undefined,
              'Position saved',
            ),
      )}
    >
      {remove ? (
        <p>
          Remove {p!.symbol} from {a.name}?
        </p>
      ) : (
        <>
          <p>Manual values stay fixed until you edit them. Only add holdings missing from your sync.</p>
          <label>
            Type
            <select value={kind} onChange={(e) => set(e.target.value)}>
              <option value="token">Coin or token</option>
              <option value="stock">Stock</option>
              <option value="nft">NFT</option>
              <option value="defi">DeFi position</option>
              <option value="staking">Staking</option>
            </select>
          </label>
          <label>
            Asset or pair
            <input name="symbol" required defaultValue={p?.symbol} placeholder="e.g. ETH" maxLength={32} />
          </label>
          {(kind === 'defi' || kind === 'staking') && (
            <div className="fields">
              <label>
                {kind === 'staking' ? 'Validator or provider' : 'Protocol'}
                <input
                  name="protocol"
                  placeholder={kind === 'staking' ? 'e.g. Lido' : 'e.g. Aave'}
                  required
                  defaultValue={p?.protocol}
                />
              </label>
              {kind === 'staking' ? (
                <label>
                  Total earned (tokens) · optional
                  <input name="earned" type="number" min="0" step="any" defaultValue={p?.earned} />
                </label>
              ) : (
                <label>
                  Strategy
                  <input
                    name="category"
                    defaultValue={p?.category === 'Staking' ? '' : p?.category}
                    placeholder="Lending"
                  />
                </label>
              )}
            </div>
          )}
          {kind === 'defi' && (
            <div className="fields">
              <label>
                Vault or pool name · optional
                <input
                  name="poolName"
                  maxLength={100}
                  defaultValue={p?.poolName}
                  placeholder="e.g. USDC Prime"
                />
              </label>
              <label>
                Total earned (tokens) · optional
                <input name="earned" type="number" min="0" step="any" defaultValue={p?.earned} />
              </label>
            </div>
          )}
          <div className="fields">
            <label>
              Quantity
              <input type="number" step="any" name="quantity" defaultValue={p?.quantity ?? 1} required />
            </label>
            <label>
              Unit price (USD)
              <input type="number" step="any" min={0} name="price" defaultValue={p?.price ?? ''} required />
            </label>
          </div>
          {(kind === 'defi' || kind === 'staking') && (
            <label>
              APY (%) · optional
              <input type="number" step="any" name="apy" defaultValue={p?.apy} />
            </label>
          )}
          <p className="hint">
            {kind === 'staking'
              ? 'Enter current holdings including compounded rewards. Earnings are for reference only.'
              : 'Use a negative quantity for debt.'}
          </p>
        </>
      )}
      {button(remove ? 'Confirm removal' : 'Save position', remove)}
      {p && !remove && (
        <button className="bare down" type="button" onClick={() => confirm(true)}>
          Remove position
        </button>
      )}
    </form>
  )
}
function Finder() {
  const [q, set] = useState('')
  const { data, go, open, hidden } = useUI()
  const { scope } = useUI()
  const visible = filterAccounts(data.accounts, scope)
  const matches = (s: string) => s.toLowerCase().includes(q.toLowerCase().trim())
  const accounts = visible.filter((a) => matches(a.name + ' ' + (a.address ?? a.network)))
  const tokens = assets(visible, data.history).filter((a) => matches(a.name + ' ' + a.symbol))
  return (
    <div className="options">
      <label className="search-field">
        <Search />
        <input
          autoFocus
          value={q}
          onChange={(e) => set(e.target.value)}
          placeholder="Search assets and accounts"
        />
      </label>
      <div className="results">
        {accounts.map((a) => (
          <Row
            key={a.id}
            title={a.name}
            subtitle={a.address ? stripAddress(a.address) : a.exchange}
            icon={<AccountIcon a={a} />}
            onClick={() => go('account/' + a.id)}
          />
        ))}
        {tokens.map((a) => (
          <Row
            key={a.id}
            title={a.name}
            icon={<AssetLogo asset={a} />}
            subtitle={a.symbol + (hidden ? '' : ' · ' + money(a.value))}
            onClick={() => open({ kind: 'asset', asset: a })}
          />
        ))}
        {!accounts.length && !tokens.length && <p>No matches found.</p>}
      </div>
    </div>
  )
}
const repository = 'https://github.com/zamnzim/FolioDock'
export function ProjectLinks() {
  return (
    <div className="project-links">
      <a href={repository} rel="noopener noreferrer" target="_blank">
        <GitFork />
        GitHub
        <ArrowUpRight />
      </a>
      <a href={repository + '/issues'} rel="noopener noreferrer" target="_blank">
        <Bug />
        Report an issue
        <ArrowUpRight />
      </a>
    </div>
  )
}
export function LockScreen({
  invitation,
  loading,
  offline,
  retry,
}: {
  invitation?: string
  loading: boolean
  offline: boolean
  retry: () => void
}) {
  const { access } = useUI()
  return (
    <div className="lock-screen">
      <section className="lock-card panel" aria-labelledby="lock-title">
        <Wordmark />
        {(loading || offline) && (
          <h1 id="lock-title">{loading ? 'Opening FolioDock…' : 'Server unavailable'}</h1>
        )}
        {loading ? null : offline ? (
          <div className="options">
            <p>Check your connection and try again.</p>
            <button className="primary full" onClick={retry}>
              Reconnect
            </button>
          </div>
        ) : access.setupRequired ? (
          <SetupWizard />
        ) : (
          <AccessForm key={invitation} signup={invitation !== undefined} invitation={invitation} />
        )}
        <ProjectLinks />
      </section>
    </div>
  )
}

export function PortfolioAvatar({ id }: { id?: string }) {
  const { data } = useUI()
  const index = data.portfolios?.findIndex((p) => p.id === id) ?? 0
  const name = data.portfolios?.[index]?.name ?? 'My portfolio'
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => Array.from(w)[0])
    .join('')
    .toUpperCase()
  return (
    <span aria-hidden="true" className={'avatar portfolio-avatar tone-' + (index % 5)}>
      {initials}
    </span>
  )
}

function PortfolioSwitcher() {
  const { data, open, go } = useUI()
  const { submit, pending, error } = useForm()
  return (
    <div className="options portfolio-menu">
      <div className="portfolio-list">
        {data.portfolios?.map((p) => {
          const active = p.id === data.portfolioId
          return (
            <div key={p.id} className={'portfolio-item' + (active ? ' selected' : '')}>
              <button
                type="button"
                className="portfolio-select"
                aria-pressed={active}
                disabled={pending}
                onClick={() =>
                  active
                    ? open(null)
                    : submit('portfolios/switch', { id: p.id }, () => go('overview'), 'Switched to ' + p.name)
                }
              >
                <PortfolioAvatar id={p.id} />
                <span>
                  <b>{p.name}</b>
                  <small>
                    {p.accounts === 0
                      ? 'No accounts yet'
                      : p.accounts + (p.accounts === 1 ? ' account' : ' accounts')}
                  </small>
                </span>
                {active && <Check className="up" size={17} />}
              </button>
              {active && (
                <button
                  className="icon"
                  type="button"
                  aria-label="Manage portfolio"
                  title="Manage portfolio"
                  onClick={() => open({ kind: 'managePortfolio' })}
                >
                  <Pencil size={16} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      {error && (
        <p className="down" role="alert">
          {error}
        </p>
      )}
      <button
        className="primary full"
        type="button"
        disabled={pending}
        onClick={() => open({ kind: 'createPortfolio' })}
      >
        <FolderPlus />
        Create portfolio
      </button>
      <button
        className="bare lock-action"
        type="button"
        disabled={pending}
        onClick={() => open({ kind: 'logout' })}
      >
        <LogOut size={16} />
        Sign out
      </button>
    </div>
  )
}

function Content({ m }: { m: Modal }) {
  const { scope } = useUI()
  const { submit, form, button } = useForm()
  const { demo, open, data, go, hidden, access } = useUI()
  const active = data.portfolios?.find((p) => p.id === data.portfolioId)
  switch (m.kind) {
    case 'support':
      return <SupportFolioDock />
    case 'login':
      return <AccessForm next={m.next} signup={m.signup} modal />
    case 'proxy':
      return <ProxySettings />
    case 'server':
      return <ServerPanel />
    case 'profile':
      return <ProfileSettings />
    case 'security':
      return <SecuritySettings />
    case 'users':
      return <Users />
    case 'logout':
      return (
        <form onSubmit={form(() => submit('logout', {}, () => go('overview')))}>
          <p>Sign out of all portfolios in this browser. Enter your username and password to return.</p>
          {button('Sign out')}
        </form>
      )
    case 'settings':
      return (
        <form
          onSubmit={form((f) =>
            submit(
              'settings',
              {
                interval: Number(f.get('interval')),
                includeNfts: f.has('includeNfts'),
                showNftArtwork: f.has('showNftArtwork'),
                minimumUsd: Number(f.get('minimumUsd')),
                primaryPriceSource: f.get('primaryPriceSource'),
              },
              undefined,
              'Settings saved',
            ),
          )}
        >
          <ThemePicker />
          <label>
            Automatic refresh
            <select name="interval" defaultValue={data.interval}>
              {[0, 5, 15, 30, 60, 240].map((n) => (
                <option value={n} key={n}>
                  {n ? 'Every ' + n + ' minutes' : 'Manual only'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Primary price source
            <select name="primaryPriceSource" defaultValue={data.primaryPriceSource ?? 'Auto'}>
              {priceSources.map((source) => (
                <option key={source} value={source}>
                  {source === 'Auto'
                    ? 'Auto · Exchanges first'
                    : source === 'Jupiter'
                      ? 'Jupiter · Solana'
                      : source === 'CryptoCompare'
                        ? 'CryptoCompare · API key'
                        : source}
                </option>
              ))}
            </select>
          </label>
          <p className="hint">
            Applies to tokens and xStocks in this portfolio. Other sources fill in when the preferred market
            has no quote.
          </p>
          <label>
            Minimum asset value (USD)
            <input
              type="number"
              step="any"
              min="0"
              max="1000000000000000"
              inputMode="decimal"
              name="minimumUsd"
              defaultValue={data.minimumUsd ?? 0}
              placeholder="0.10"
            />
          </label>
          <p className="hint">
            Hide smaller or unpriced tokens and stocks across accounts. NFTs always stay visible. Enter 0 to
            restore all holdings and older chart history.
          </p>
          <label className="check">
            <input type="checkbox" name="includeNfts" defaultChecked={data.includeNfts} /> Include NFT values
            in portfolio totals
          </label>
          <p className="hint">
            Count available NFT estimates and manual prices in totals and history, regardless of the minimum.
          </p>
          <label className="check">
            <input type="checkbox" name="showNftArtwork" defaultChecked={data.showNftArtwork} /> Show NFT
            artwork
          </label>
          <p className="hint">
            Artwork hosts can see the requested file and the IP address of your server or configured proxy.
            Blocked or unavailable images use a placeholder.
          </p>
          <p>
            Automatic refresh runs while you're signed in. Shorter intervals may use more provider credits.
          </p>
          {demo ? (
            <button className="primary" type="button" onClick={() => open(m, true)}>
              Sign in to edit
            </button>
          ) : (
            button('Save settings')
          )}
          <a
            className="inline-link"
            href="https://github.com/zamnzim/FolioDock#readme"
            target="_blank"
            rel="noreferrer"
          >
            FolioDock setup guide <ArrowUpRight size={16} />
          </a>
        </form>
      )
    case 'workspace':
      return demo ? (
        <div className="options">
          <Row
            title="My portfolio"
            subtitle={access.registration === 'closed' ? 'Sign in' : 'Sign in or create an account'}
            icon={<LockKeyhole />}
            onClick={() => open({ kind: 'login' })}
          />
          <Row
            title="Demo portfolio"
            subtitle="Explore with sample data"
            icon={<UserRound />}
            active
            onClick={() => open(null)}
          />
        </div>
      ) : (
        <PortfolioSwitcher />
      )
    case 'createPortfolio':
      return (
        <form
          onSubmit={form((f) =>
            submit('portfolios', { name: f.get('name') }, () => go('overview'), 'Portfolio created'),
          )}
        >
          <p>
            Start with an empty portfolio. Wallets, exchanges, API keys, settings and history are separate for
            each portfolio.
          </p>
          <label>
            Portfolio name
            <input name="name" maxLength={60} required autoFocus placeholder="Long-term holdings" />
          </label>
          {button('Create portfolio')}
        </form>
      )
    case 'managePortfolio':
      return (
        active && (
          <form
            onSubmit={form((f) =>
              submit(
                'portfolios/rename',
                { id: active.id, name: f.get('name') },
                () => open({ kind: 'workspace' }),
                'Portfolio renamed',
              ),
            )}
          >
            <label>
              Portfolio name
              <input name="name" autoFocus required maxLength={60} defaultValue={active.name} />
            </label>
            {button('Save name')}
            {(data.portfolios?.length ?? 0) > 1 && (
              <button
                type="button"
                disabled={data.busy}
                className="bare remove-portfolio"
                onClick={() => open({ kind: 'removePortfolio' })}
              >
                <Trash2 size={16} />
                Delete portfolio
              </button>
            )}
          </form>
        )
      )
    case 'removePortfolio':
      return (
        active && (
          <form
            onSubmit={form((f) =>
              submit(
                'portfolios/remove',
                { id: active.id, name: f.get('name') },
                () => go('overview'),
                'Portfolio deleted',
              ),
            )}
          >
            <p>
              This permanently deletes <b>{active.name}</b> and its saved accounts, keys, settings and history
              from FolioDock. Your funds and other portfolios are unaffected.
            </p>
            <label>
              Type the portfolio name to confirm
              <input name="name" autoComplete="off" autoFocus required maxLength={60} />
            </label>
            {button('Delete portfolio', true)}
            <button type="button" className="secondary" onClick={() => open({ kind: 'workspace' })}>
              Cancel
            </button>
          </form>
        )
      )
    case 'add':
      return (
        <div className="options">
          <Row
            title="Add wallet"
            subtitle="Track a public address"
            icon={<Wallet />}
            onClick={() => open({ kind: 'wallet' }, true)}
          />
          <Row
            title="Connect exchange"
            subtitle="Coinbase or Kraken"
            icon={<Landmark />}
            onClick={() => open({ kind: 'exchange' }, true)}
          />
          <Row
            title="Manage API keys"
            subtitle="Set up your data providers"
            icon={<KeyRound />}
            onClick={() => go('keys')}
          />
        </div>
      )
    case 'wallet':
      return <AddWallet />
    case 'exchange':
      return <AddExchange initial={m.exchange} />
    case 'key':
      return <KeyForm provider={m.provider} connect={m.connect} />
    case 'removeKey':
      return (
        <form
          onSubmit={form(() => submit('keys/remove', { provider: m.provider }, undefined, 'Key removed'))}
        >
          <p>
            Remove your {m.provider} key from this server? Any accounts using this key may stop syncing. This
            doesn’t revoke the key at {m.provider}.
          </p>
          {button('Remove key', true)}
        </form>
      )
    case 'remove':
      return (
        <form
          onSubmit={form(() =>
            submit(
              'accounts/remove',
              { id: m.account.id },
              () => go(m.account.exchange ? 'exchanges' : 'wallets'),
              'Account removed',
            ),
          )}
        >
          <p>
            Remove {m.account.name}, its manual positions and balance history from FolioDock? Saved API keys
            and funds are unaffected.
          </p>
          {button('Remove account', true)}
        </form>
      )
    case 'rename':
      return (
        <form
          onSubmit={form((f) =>
            submit(
              'accounts/rename',
              {
                id: m.account.id,
                name: f.get('name'),
                validatorIds: validatorInput(f),
                enableSync: f.has('enableSync'),
              },
              undefined,
              'Account renamed',
            ),
          )}
        >
          <label>
            Account name
            <input name="name" required defaultValue={m.account.name} maxLength={60} />
          </label>
          {m.account.manualOnly && network(m.account.network)?.evm && (
            <label className="check">
              <input type="checkbox" name="enableSync" />
              Enable automatic sync and keep manual positions
            </label>
          )}
          {(network(m.account.network)?.chain === 1 || m.account.network === 'evm') && (
            <ValidatorField ids={m.account.validatorIds} />
          )}
          {button('Save changes')}
        </form>
      )
    case 'holding':
      return <Manual a={m.account} p={m.position} />
    case 'asset': {
      const ids = new Set([...m.asset.entries, ...m.asset.sources].map((entry) => entry.account.id))
      const a = assets(
        filterAccounts(
          data.accounts.filter((account) => ids.has(account.id)),
          scope,
        ),
        data.history,
      ).find((asset) => asset.id === m.asset.id)
      if (!a) return <p>This asset is no longer visible in your portfolio.</p>
      return (
        <div className="options">
          {a.assetClass === 'nft' ? (
            <>
              <div className="identity">
                <AssetLogo asset={a} size={46} />
                <div>
                  <h2>
                    <Quote amount={a.price} />
                  </h2>
                  <small>{a.symbol} · USD</small>
                </div>
              </div>
              {a.logo && (
                <div className="art-preview">
                  <Logo nft id={a.symbol} logo={a.logo} size={70} />
                </div>
              )}
            </>
          ) : (
            <AssetPerformance asset={a} />
          )}
          <div className="row-between">
            <span>
              {hidden ? '••••' : quantity(a.quantity)} {a.symbol}
            </span>
            <b>
              <Quote amount={a.value} hidden={hidden} />
            </b>
          </div>
          <div className="source-heading">
            {a.locations.length > 1 ? 'Held across ' + a.locations.length + ' locations' : 'Held on'}
          </div>
          {a.entries.map(({ p, account }, i) => (
            <Row
              key={i}
              title={
                locationOf(account, p).name +
                (account.exchange && account.name === account.exchange ? '' : ' · ' + account.name)
              }
              subtitle={
                (hidden
                  ? '••••'
                  : quantity(p.quantity) +
                    ' ' +
                    p.symbol +
                    ' · ' +
                    money(p.price == null ? null : value(p))) + (p.manual ? ' · Manual' : '')
              }
              icon={<LocationLogo item={locationOf(account, p)} size={32} />}
              onClick={() =>
                p.manual ? open({ kind: 'holding', account, position: p }) : go('account/' + account.id)
              }
            />
          ))}
          {a.assetClass === 'nft' && (
            <small>
              {a.collection || a.name} ·{' '}
              {a.entries.some((e) => e.p.nonTransferable)
                ? 'Non-transferable · No market price'
                : data.includeNfts
                  ? 'Included when priced'
                  : 'Excluded from portfolio totals'}
            </small>
          )}
          {a.partialChange && (
            <small>24h change is based on holdings with a reliable comparison price.</small>
          )}
          {a.priceSource && <small>Price from {a.priceSource}</small>}
          {a.stockBaseline && (
            <small>
              24h comparison · {new Date(a.stockBaseline.at).toLocaleString()} · {a.stockBaseline.source}
            </small>
          )}
          {a.entries[0]?.p.contract && a.locations.length === 1 && <code>{a.entries[0].p.contract}</code>}
          {a.locations.length > 1 &&
            a.entries
              .filter((e) => e.p.contract)
              .map(({ p, account }) => (
                <code key={account.id + p.id}>
                  {locationOf(account, p).name} · {p.contract}
                </code>
              ))}
        </div>
      )
    }
    case 'position': {
      const a = data.accounts.find((x) => x.id === m.account.id)
      const p = a?.positions.find((item) => item.id === m.position.id)
      if (!a || !p) return <p>This position is no longer visible in your portfolio.</p>
      const earn = isKrakenEarn(p)
      const pool = p.poolName ?? (earn ? krakenEarnProduct(p.id) : undefined)
      const rate = stakingRate(p)
      const entry = (p.liquidStaking || p.defiToken) && entrySummary([p])
      const vault = isVault(p)
      const details = positionKind(p) === 'staking' || vault || p.earned != null
      const { yearly } = yieldStats([p])
      return (
        <div className="options">
          <div className="identity">
            <Logo id={p.protocol ? providerIcon(p.protocol) : p.symbol} fallback={p.symbol} />
            <div>
              <h3>{p.symbol}</h3>
              <small>
                {earn ? 'Kraken Earn' : [p.protocol, p.category, p.chain].filter(Boolean).join(' · ')}
              </small>
            </div>
          </div>
          <h2>{hidden ? '••••' : money(p.price == null ? null : value(p))}</h2>
          {!earn && !vault && (
            <p>
              {p.name} {p.apy != null && !details ? ' · ' + p.apy.toFixed(2) + '% APY' : ''}
            </p>
          )}
          {vault && (
            <div>
              <small>Vault</small>
              <b>{pool || p.name}</b>
              {p.vaultId && <code>{p.vaultId}</code>}
            </div>
          )}
          {p.underlying && (
            <div>
              <small>Redeemable balance</small>
              <b>
                {hidden ? '••••' : quantity(p.quantity * p.underlying.perShare)} {p.underlying.symbol}
              </b>
              <small>
                1 {p.symbol} = {quantity(p.underlying.perShare)} {p.underlying.symbol}
              </small>
            </div>
          )}
          {(p.liquidStaking || p.defiToken) && (
            <>
              {p.liquidStaking && (
                <small>
                  Valued at the liquid staking token’s market price. Rewards may be reflected in the token
                  price or balance.
                </small>
              )}
              {entry && !hidden && (
                <div className="stake-detail">
                  <div>
                    <small>{entry.manual ? 'Manual entry' : 'Average entry'}</small>
                    <b>{money(entry.average)}</b>
                  </div>
                  <div>
                    <small>Unrealized P&L</small>
                    <b>{entry.percent == null ? '—' : entry.percent.toFixed(2) + '%'}</b>
                  </div>
                </div>
              )}
              <EntryEditor key={holdingKey(p)} id={holdingKey(p)} positions={[p]} />
            </>
          )}
          {details && (
            <>
              {positionKind(p) === 'staking' && (pool || p.validator) && (
                <div>
                  <small>{earn ? 'Earn strategy' : 'Staking pool or validator'}</small>
                  <b>{pool ?? 'Name unavailable'}</b>
                  {p.validator && <code>{p.validator}</code>}
                </div>
              )}
              <div className="stake-detail">
                <div>
                  <small>{p.earnedSource === 'tracked' ? 'Tracked earnings' : 'Total earned'}</small>
                  <Earned p={p} hidden={hidden} />
                  {p.earnedSource === 'history' && p.earnedSince && !hidden && (
                    <small>
                      Since{' '}
                      {new Date(p.earnedSince).toLocaleDateString('en-US', {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                        timeZone: 'UTC',
                      })}
                    </small>
                  )}
                </div>
                <div>
                  <small>{rate.label}</small>
                  <b>{rate.value ?? '—'}</b>
                  {yearly != null && <small>{hidden ? '••••' : money(yearly)} / year est.</small>}
                </div>
              </div>
              {p.pending != null && (
                <p>Unclaimed rewards · {hidden ? '••••' : quantity(p.pending) + ' ' + p.symbol}</p>
              )}
              <small>
                {p.earnedSource === 'history' && <strong>Wallet history. </strong>}
                {p.earnedSource === 'tracked' && <strong>Partial history. </strong>}
                {p.earnedNote ??
                  (p.earnedSource === 'tracked'
                    ? 'Includes observed rewards only. Claims and skipped epochs between syncs may be missing.'
                    : p.earnedSource === 'estimated'
                      ? 'Estimated from current pool balances minus net deposits. Incomplete history or transfers can affect earnings.'
                      : p.earnedSource === 'manual'
                        ? 'Manually entered earnings.'
                        : p.earned == null
                          ? 'Reward history unavailable for this position.'
                          : earn
                            ? 'Kraken reports these rewards for this strategy. They are already reflected in your balances when credited.'
                            : 'Earnings reported by the provider.')}
              </small>
              {earn && p.aprEstimate && (
                <small>Kraken estimates this annual rate before compounding. The rate can change.</small>
              )}
              {p.apySource && <small>{p.apySource}.</small>}
            </>
          )}
          {!p.aggregate && (p.coinId || details) && (
            <p>
              {hidden ? '••••' : quantity(p.quantity)} {p.symbol}
            </p>
          )}
          <Row
            icon={<AccountIcon a={a} />}
            title={a.name}
            subtitle={ago(a.updated)}
            onClick={() => go('account/' + a.id)}
          />
          {p.manual && (
            <button className="secondary" onClick={() => open({ kind: 'holding', account: a, position: p })}>
              Edit position
            </button>
          )}
        </div>
      )
    }
    case 'search':
      return <Finder />
    case 'notices':
      return (
        <div className="options">
          {Object.entries(data.health ?? {})
            .filter(([, state]) => state.error)
            .map(([name, state]) => (
              <Row
                key={name}
                title={name}
                subtitle={state.error!}
                icon={<TriangleAlert className="warning" />}
                onClick={() => go('keys')}
              />
            ))}
          {data.accounts
            .filter((a) => a.warnings.length)
            .map((a) => (
              <Row
                title={a.name}
                key={a.id}
                subtitle={a.warnings.join(' ')}
                icon={<TriangleAlert className="warning" />}
                onClick={() => go('account/' + a.id)}
              />
            ))}
        </div>
      )
  }
}
export function Dialog({ m }: { m: Modal }) {
  const { open } = useUI()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  const title = {
    support: 'Support FolioDock',
    login: <Wordmark />,
    proxy: 'Proxy Settings',
    server: 'Server Settings',
    profile: 'Profile Settings',
    security: 'Security Settings',
    users: 'Users',
    logout: 'Sign out',
    wallet: 'Add wallet',
    exchange: 'Connect exchange',
    key: m.kind === 'key' ? m.provider + ' API key' : '',
    removeKey: 'Remove API key',
    rename: 'Rename account',
    remove: 'Remove account',
    holding: m.kind === 'holding' && m.position ? 'Edit position' : 'Add manual position',
    asset: m.kind === 'asset' ? m.asset.name : '',
    position: m.kind === 'position' ? m.position.protocol || m.position.chain : '',
    add: 'Add account',
    workspace: 'Switch portfolio',
    createPortfolio: 'Create portfolio',
    managePortfolio: 'Manage portfolio',
    removePortfolio: 'Delete portfolio',
    search: 'Quick search',
    settings: 'Settings',
    notices: 'Sync details',
  }[m.kind]
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={() => open(null)}
      onClick={(e) => {
        if (e.target === e.currentTarget) open(null)
      }}
    >
      <div className="dialog-body">
        <div className="row-between">
          <h2 id="dialog-title">{title}</h2>
          <button aria-label="Close" className="icon" onClick={() => open(null)}>
            <X />
          </button>
        </div>
        <Content m={m} />
      </div>
    </dialog>
  )
}
