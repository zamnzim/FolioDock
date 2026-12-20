import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scryptSync,
  scrypt,
  timingSafeEqual,
} from 'node:crypto'
import type { Avatar, Method } from '../shared/identity.ts'
import { InputError } from './addresses.ts'
import {
  closeSync,
  openSync,
  readSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  renameSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  type Account,
  type Snapshot,
  day,
  snapshot,
  assetKey,
  holdingKey,
  canSetEntry,
  type PriceSource,
  type Provider,
  isStockReference,
  priceKey,
  stripAddress,
  assetTotals,
  positionKind,
  meetsMinimum,
} from '../shared/model.ts'
import { coinbase, kraken, prices, ProviderError, type Keys } from './providers.ts'
import type { MarketCache } from './markets.ts'
import { archive, reconcileTransfers, type Archive } from './transfers.ts'
import { eligible } from './receipts.ts'
import { importTrades, type HistoryCache } from './trades.ts'
import { nftLogo } from './artwork.ts'
import { monitor, checked } from './health.ts'
import type { Health, Position } from '../shared/model.ts'
import { supplement, classify } from './extra.ts'
import { wallet } from './wallets.ts'

export type State = {
  transfers?: Archive
  entryOverrides?: Record<string, number>
  primaryPriceSource?: PriceSource
  minimumUsd?: number
  includeNfts?: boolean
  showNftArtwork?: boolean
  pricesUpdated?: number
  health?: Health
  accounts: Account[]
  keys: Keys
  history: Snapshot[]
  interval: number
}
// Filtering is a view of the saved portfolio. It never deletes a holding or
// changes the balance used by the next sync or by reward tracking.
export function portfolioView(s: State) {
  const min = s.minimumUsd ?? 0
  const totals = assetTotals(s.accounts)
  const accounts = s.accounts.map((a) => {
    const positions: Position[] = [],
      hiddenManual: Position[] = []
    for (const p of a.positions) {
      if (p.assetClass === 'nft') {
        const { artUrl, artMetadata, logo, ...item } = p
        positions.push(s.showNftArtwork ? { ...item, logo: nftLogo(p) } : item)
      } else if (!min || positionKind(p) !== 'asset' || meetsMinimum(totals.get(holdingKey(p))!, min)) {
        const entry = s.entryOverrides?.[holdingKey(p)]
        positions.push(entry != null && canSetEntry(p) ? { ...p, entryOverride: entry } : p)
      } else if (p.manual) hiddenManual.push(p)
    }
    return { ...a, positions, hiddenManual }
  })
  const history = s.history.map(({ components, ...point }) => {
    if (!min) return point
    // Pre-upgrade points lack per-asset amounts. Keep their independent staking
    // and DeFi series without mixing unfiltered totals into the portfolio chart.
    const values: Record<string, number> = {},
      nfts: Record<string, number> = { ...point.nfts }
    const chains = point.chains ? structuredClone(point.chains) : undefined
    for (const [id, parts] of Object.entries(components ?? {})) {
      values[id] = (point.defi[id] ?? 0) + (point.staking?.[id] ?? 0)
      nfts[id] = 0
      for (const [amount, total, nft, chain] of parts) {
        if (!nft && !meetsMinimum(total, min)) {
          if (chain && chains?.[id]?.[chain]) chains[id][chain][0] -= amount
          continue
        }
        if (nft) nfts[id] += amount
        else values[id] += amount
      }
    }
    return { ...point, values, nfts, chains }
  })
  const { transfers, entryOverrides, ...visible } = s
  return {
    ...visible,
    accounts,
    history,
    keys: Object.keys(s.keys) as Provider[],
    minimumUsd: min,
    includeNfts: s.includeNfts ?? false,
    showNftArtwork: s.showNftArtwork ?? false,
  }
}
type SavedPortfolio = { id: string; name: string; state: State }
export type Factor = Method &
  (
    | { kind: 'totp'; secret: string; lastStep: number }
    | { kind: 'passkey'; credentialId: string; publicKey: string; counter: number; rpID: string }
  )
export type Profile = { avatar?: Avatar; factors: Factor[]; recovery?: string[]; revision?: string }
type Library = {
  version: 2
  profile?: Profile
  configured: boolean
  active: string
  portfolios: SavedPortfolio[]
}
function blank(): State {
  return { accounts: [], keys: {}, history: [], interval: 30 }
}
function singlePortfolio(state: State, configured: boolean): Library {
  const id = randomUUID()
  return { version: 2, configured, active: id, portfolios: [{ id, name: 'My portfolio', state }] }
}

function prepare(state: State) {
  for (const a of state.accounts) {
    a.warnings = a.warnings.filter((w) => !w.includes('underlying xStock reference prices'))
    for (const p of a.positions) classify(p)
  }
}

const params = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }
type Unlock = { key: Buffer; salt: Buffer }
// Only the salt is needed to check an active session's password.
function readSalt(dir: string) {
  const file = openSync(join(dir, 'portfolio.enc'), 'r')
  try {
    const salt = Buffer.alloc(16)
    if (readSync(file, salt, 0, salt.length, 0) !== salt.length) throw new Error('Incomplete account file.')
    return salt
  } finally {
    closeSync(file)
  }
}
// Bound memory use and keep the HTTP event loop responsive during logins.
let deriving = 0
export async function derive(password: string, dir?: string): Promise<Unlock> {
  if (deriving >= 2) throw new InputError('Another sign-in is running. Please try again shortly.')
  const salt = dir ? readSalt(dir) : randomBytes(16)
  deriving++
  try {
    const key = await new Promise<Buffer>((resolve, reject) =>
      scrypt(password, salt, 32, params, (err, value) => (err ? reject(err) : resolve(value))),
    )
    return { key, salt }
  } finally {
    deriving--
  }
}

export function openStore(dir: string, password?: string, unlock?: Unlock) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'portfolio.enc'),
    codeFile = join(dir, 'access-code')
  let pass = password
  if (!pass) {
    if (!existsSync(codeFile)) {
      if (existsSync(file)) throw Error('Set the original FOLIODOCK_PASSWORD to unlock this portfolio.')
      writeFileSync(codeFile, randomBytes(24).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' })
    }
    pass = readFileSync(codeFile, 'utf8').trim()
  }
  if (pass.length < 12 || pass.length > 512) throw Error('FOLIODOCK_PASSWORD must be 12 to 512 characters.')
  const stored = existsSync(file) ? readFileSync(file) : undefined
  let salt = stored ? Buffer.from(stored.subarray(0, 16)) : (unlock?.salt ?? randomBytes(16))
  if (unlock && !salt.equals(unlock.salt)) throw new InputError('Please sign in again.')
  let key = unlock?.key ?? scryptSync(pass, salt, 32, params)
  let closed = false
  let library = singlePortfolio(blank(), false)
  let migrate = false
  if (stored) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, stored.subarray(16, 28))
      decipher.setAuthTag(stored.subarray(28, 44))
      const decoded: Library | State = JSON.parse(
        Buffer.concat([decipher.update(stored.subarray(44)), decipher.final()]).toString(),
      )
      if ('version' in decoded) {
        if (decoded.version !== 2 || !decoded.portfolios.some((p) => p.id === decoded.active))
          throw Error('Unknown portfolio format')
        library = decoded
      } else {
        // Previous releases wrote the single private state directly. The
        // browser's sample data was never part of that file.
        library = singlePortfolio(decoded, true)
        migrate = true
      }
    } catch {
      throw new Error('Failed to unlock portfolio. Check the original password and volume.')
    }
  }
  library.profile ??= { factors: [] }
  for (const item of library.portfolios) prepare(item.state)
  function write(next: Library, replacement?: Unlock) {
    if (closed) throw new InputError('This account is locked.')
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', replacement?.key ?? key, iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(next)), cipher.final()])
    writeFileSync(
      file + '.tmp',
      Buffer.concat([replacement?.salt ?? salt, iv, cipher.getAuthTag(), encrypted]),
      { mode: 0o600 },
    )
    renameSync(file + '.tmp', file)
    if (replacement) {
      key.fill(0)
      key = replacement.key
      salt = replacement.salt
    }
    library = next
  }
  if (!stored || migrate) write(library)
  function find(id: string) {
    const entry = library.portfolios.find((p) => p.id === id)
    if (!entry) throw new InputError('This portfolio no longer exists.')
    return entry
  }
  function unique(name: string, except?: string) {
    if (library.portfolios.some((p) => p.id !== except && p.name.toLowerCase() === name.toLowerCase()))
      throw new InputError('A portfolio with this name already exists.')
  }
  function activate(id: string) {
    find(id)
    if (!library.configured || id !== library.active) write({ ...library, configured: true, active: id })
    return id
  }
  function create(name: string) {
    unique(name)
    const entry: SavedPortfolio = { id: randomUUID(), name, state: blank() }
    write({ ...library, configured: true, active: entry.id, portfolios: [...library.portfolios, entry] })
    return entry.id
  }
  function rename(id: string, name: string) {
    find(id)
    unique(name, id)
    write({ ...library, portfolios: library.portfolios.map((p) => (p.id === id ? { ...p, name } : p)) })
  }
  function remove(id: string, confirmation: string) {
    if (library.portfolios.length === 1) throw new InputError('Keep at least one portfolio.')
    if (find(id).name !== confirmation) throw new InputError('Enter the exact portfolio name to confirm.')
    const portfolios = library.portfolios.filter((p) => p.id !== id)
    const active = library.active === id ? portfolios[0].id : library.active
    write({ ...library, portfolios, active })
    return active
  }
  function save(state: State, id = library.active) {
    find(id)
    // Merge this result into the latest library. A background sync may
    // finish after a switch, edit or sync in a different portfolio.
    write({
      ...library,
      configured: true,
      portfolios: library.portfolios.map((p) => (p.id === id ? { ...p, state } : p)),
    })
  }
  return {
    list: () =>
      library.portfolios.map(({ id, name, state }) => ({ id, name, accounts: state.accounts.length })),
    active: () => library.active,
    configured: () => library.configured,
    read: (id = library.active) => find(id).state,
    activate,
    create,
    rename,
    remove,
    save,
    verify: (input: string) => !closed && timingSafeEqual(key, scryptSync(input, salt, 32, params)),
    accepts: (unlock: Unlock) => !closed && timingSafeEqual(key, unlock.key),
    profile: (): Profile => library.profile ?? { factors: [] },
    updateProfile: (profile: Profile, replacement?: Unlock) => write({ ...library, profile }, replacement),
    isClosed: () => closed,
    close() {
      closed = true
      key.fill(0)
      library = singlePortfolio(blank(), false)
    },
  }
}
export type Store = ReturnType<typeof openStore>

export function record(s: State, now = Date.now()) {
  const point = snapshot(s.accounts, now)
  // Keep dense recent history and compact older samples into hourly and daily buckets.
  const entries = new Map<string, Snapshot>()
  for (const p of [...s.history, point]) {
    const age = now - p.at
    const bucket = age < day * 2 ? 300000 : age < day * 32 ? 3600000 : day
    if (age > day * 730) continue
    // Retain sampled token prices along with hourly/daily balances for longer comparisons.
    const key = bucket + '-' + Math.floor(p.at / bucket)
    if (age > day * 2 && Object.hasOwn(p.prices, 'ticker:USD')) {
      const { 'ticker:USD': usd, ...prices } = p.prices
      entries.set(key, { ...p, prices })
    } else entries.set(key, p)
  }
  s.history = [...entries.values()]
}

export async function refresh(s: State, only?: string, cache?: MarketCache, historyCache?: HistoryCache) {
  return monitor(s, () => syncAccounts(s, only, cache, historyCache))
}
async function syncAccounts(s: State, only?: string, cache?: MarketCache, historyCache?: HistoryCache) {
  const selected = s.accounts.filter((a) => !only || a.id === only)
  const previous = new Map(selected.map((a) => [a.id, a.positions]))
  const fresh = new Set<Account>()
  const empty: Position[] = []
  const derived = new Map<string, string[]>()
  for (const a of selected) {
    a.attempted = Date.now()
    const warnings: string[] = []
    const used: string[] = []
    derived.set(a.id, used)
    try {
      const key = a.exchange && s.keys[a.exchange]
      if (a.exchange && !key) throw new ProviderError('Add a ' + a.exchange + ' key to resume syncing.')
      let positions = a.manualOnly
        ? []
        : a.exchange === 'Coinbase'
          ? await checked('Coinbase', () => coinbase(key!, empty))
          : a.exchange === 'Kraken'
            ? await checked('Kraken', () => kraken(key!, warnings))
            : await wallet(a, s.keys, warnings, cache, used)
      if (!a.exchange && !a.manualOnly) positions = await supplement(a, s.keys, positions, warnings)
      a.positions = [...positions.filter((p) => p.quantity !== 0), ...a.positions.filter((p) => p.manual)]
      a.warnings = warnings
      a.updated = Date.now()
      fresh.add(a)
    } catch (e) {
      a.warnings = [
        (e instanceof ProviderError ? e.message : 'Could not load balances.') +
          (a.updated ? ' Showing the last saved balances.' : ''),
      ]
    }
  }
  for (const a of fresh) for (const p of a.positions) classify(p)
  await prices(
    [...fresh].flatMap((a) => a.positions),
    s.keys,
    cache,
    false,
    s.history,
    s.primaryPriceSource,
  )
  for (const a of fresh) {
    const old = new Map(previous.get(a.id)?.map((p) => [p.id, p]))
    let stale = 0
    for (const p of a.positions) {
      const saved = old.get(p.id)
      if (saved && p.contract && p.contract === saved.contract && p.chain === saved.chain) {
        if (!p.logo) {
          p.logo = saved.logo
          p.artUrl = saved.artUrl
          p.artMetadata = saved.artMetadata
        }
        if (p.symbol === stripAddress(p.contract)) p.symbol = saved.symbol
        if (p.name === stripAddress(p.contract)) p.name = saved.name
      }
      if (
        p.price === null &&
        p.assetClass !== 'nft' &&
        p.rawQuantity == null &&
        (!p.protocol || p.coinId) &&
        saved?.price != null &&
        assetKey(saved) === assetKey(p)
      ) {
        p.price = saved.price
        p.priceSource = saved.priceSource
          ? 'Previous ' + saved.priceSource.replace(/^Previous /, '')
          : 'Previous sync'
        stale++
      }
    }
    if (stale) a.warnings.push('Using previous prices for ' + stale + ' holdings.')
    if (a.positions.some((p) => p.rawQuantity != null))
      a.warnings.push(
        'Some xStock share multipliers were unavailable. Check raw quantities before using these balances.',
      )
    if (a.positions.some((p) => p.partialPool))
      a.warnings.push('Some pool values include only the tokens with available prices.')
    const unknown = a.positions.filter((p) => p.price == null && p.assetClass !== 'nft').length
    if (unknown)
      a.warnings.push(unknown + ' unpriced holding' + (unknown > 1 ? 's' : '') + ' excluded from totals.')
    const yesterday = s.history.find((p) => p.at >= Date.now() - day && p.at < Date.now() - day + 3600000)
    for (const p of a.positions) {
      const before = yesterday?.prices[priceKey(p)]
      if (
        !isStockReference(p) &&
        !p.protocol &&
        !p.manual &&
        p.price != null &&
        p.change == null &&
        before &&
        before > 0
      )
        p.change = (p.price / before - 1) * 100
    }
  }
  if (fresh.size) {
    const records = (s.transfers ??= archive())
    // A transfer can empty a Coinbase account. Keep zero-balance account IDs
    // only for this import and restrict retail lookups to tracked wallet assets.
    const tracked = new Set(
      s.accounts
        .filter((a) => !a.exchange && !a.manualOnly)
        .flatMap((a) => a.positions.filter(eligible).map((p) => p.symbol)),
    )
    for (const a of fresh)
      if (a.exchange && s.keys[a.exchange] && !a.manualOnly) {
        delete a.closed
        const paid = await importTrades(
          a,
          s.keys[a.exchange]!,
          a.positions,
          a.warnings,
          historyCache,
          a.exchange === 'Coinbase' ? empty.filter((p) => tracked.has(p.symbol)) : [],
          records.payouts[a.id],
        ).catch(() => {
          a.warnings.push('Trade history incomplete. Balances are still available.')
          return undefined
        })
        if (paid) records.payouts[a.id] = paid
      }
    await reconcileTransfers(
      s.accounts,
      fresh,
      records,
      s.keys,
      cache ?? new Map(),
      s.history,
      derived,
    ).catch(() => {
      for (const a of fresh)
        if (!a.exchange && !a.manualOnly)
          a.warnings.push('Wallet entry history unavailable. Balances are still available.')
    })
    delete s.pricesUpdated
    record(s)
  }
}
