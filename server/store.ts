import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  createHash,
  timingSafeEqual,
} from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import {
  type Account,
  type Snapshot,
  day,
  snapshot,
  assetKey,
  isStockReference,
  priceKey,
  stripAddress,
  assetTotals,
  positionKind,
  meetsMinimum,
} from '../shared/model.ts'
import { coinbase, kraken, prices, ProviderError, type Keys } from './providers.ts'
import type { MarketCache } from './markets.ts'
import { monitor, checked } from './health.ts'
import type { Health, Position } from '../shared/model.ts'
import { supplement, classify } from './extra.ts'
import { stockMint, clearSwapQuote } from './xstocks.ts'
import { wallet } from './wallets.ts'

export type State = {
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
        positions.push(s.showNftArtwork ? { ...item, logo } : item)
      } else if (!min || positionKind(p) !== 'asset' || meetsMinimum(totals.get(assetKey(p))!, min))
        positions.push(p)
      else if (p.manual) hiddenManual.push(p)
    }
    return { ...a, positions, hiddenManual }
  })
  const history = s.history.map(({ components, ...point }) => {
    if (!min) return point
    // Pre-upgrade points lack per-asset amounts. Keep their independent staking
    // and DeFi series without mixing unfiltered totals into the portfolio chart.
    const values: Record<string, number> = {},
      nfts: Record<string, number> = { ...point.nfts }
    for (const [id, parts] of Object.entries(components ?? {})) {
      values[id] = (point.defi[id] ?? 0) + (point.staking?.[id] ?? 0)
      nfts[id] = 0
      for (const [amount, total, nft] of parts) {
        if (!nft && !meetsMinimum(total, min)) continue
        if (nft) nfts[id] += amount
        else values[id] += amount
      }
    }
    return { ...point, values, nfts }
  })
  return {
    ...s,
    accounts,
    history,
    keys: Object.keys(s.keys),
    minimumUsd: min,
    includeNfts: s.includeNfts ?? false,
    showNftArtwork: s.showNftArtwork ?? false,
  }
}
export function openStore(dir: string, password?: string) {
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
  const digest = (s: string) => createHash('sha256').update(s).digest()
  const expected = digest(pass)
  const stored = existsSync(file) ? readFileSync(file) : undefined
  const salt = stored?.subarray(0, 16) ?? randomBytes(16)
  const key = scryptSync(pass, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 })
  let state: State = { accounts: [], keys: {}, history: [], interval: 30 }
  if (stored) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, stored.subarray(16, 28))
      decipher.setAuthTag(stored.subarray(28, 44))
      state = JSON.parse(Buffer.concat([decipher.update(stored.subarray(44)), decipher.final()]).toString())
    } catch {
      throw new Error('Failed to unlock portfolio. Check the original password and volume.')
    }
  }
  for (const a of state.accounts) {
    let refreshStocks = false
    for (const p of a.positions) {
      classify(p)
      if (p.manual || p.assetClass === 'nft' || !stockMint(p)) continue
      if (p.price != null && !isStockReference(p)) refreshStocks = true
      clearSwapQuote(p)
    }
    if (refreshStocks) a.warnings.push('Refresh balances to load underlying xStock reference prices.')
  }
  function save(next: State) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(next)), cipher.final()])
    writeFileSync(file + '.tmp', Buffer.concat([salt, iv, cipher.getAuthTag(), encrypted]), { mode: 0o600 })
    renameSync(file + '.tmp', file)
    state = next
  }
  if (!stored) save(state)
  return { read: () => state, save, verify: (input: string) => timingSafeEqual(expected, digest(input)) }
}

export function record(s: State, now = Date.now()) {
  const point = snapshot(s.accounts, now)
  // Keep dense recent history and compact older samples into hourly and daily buckets.
  const entries = new Map<string, Snapshot>()
  for (const p of [...s.history, point]) {
    const age = now - p.at
    const bucket = age < day * 2 ? 300000 : age < day * 32 ? 3600000 : day
    if (age > day * 730) continue
    if (age > day * 2) p.prices = {}
    entries.set(bucket + '-' + Math.floor(p.at / bucket), p)
  }
  s.history = [...entries.values()]
}

export async function refresh(s: State, only?: string, cache?: MarketCache) {
  return monitor(s, () => syncAccounts(s, only, cache))
}
async function syncAccounts(s: State, only?: string, cache?: MarketCache) {
  const selected = s.accounts.filter((a) => !only || a.id === only)
  const previous = new Map(selected.map((a) => [a.id, a.positions]))
  const fresh = new Set<Account>()
  for (const a of selected) {
    a.attempted = Date.now()
    const warnings: string[] = []
    try {
      const key = a.exchange && s.keys[a.exchange]
      if (a.exchange && !key) throw new ProviderError('Add a ' + a.exchange + ' key to resume syncing.')
      let positions = a.manualOnly
        ? []
        : a.exchange === 'Coinbase'
          ? await checked('Coinbase', () => coinbase(key!))
          : a.exchange === 'Kraken'
            ? await checked('Kraken', () => kraken(key!))
            : await wallet(a, s.keys, warnings)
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
  await prices(
    [...fresh].flatMap((a) => a.positions),
    s.keys,
    cache,
    false,
    s.history,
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
        (!stockMint(p) || isStockReference(saved)) &&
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
    delete s.pricesUpdated
    record(s)
  }
}
