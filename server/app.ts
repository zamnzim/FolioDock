import { clearExchangeLinks } from './transfers.ts'
import { windows } from '../shared/performance.ts'
import { priceSeries } from './price-series.ts'
import { nftLogo, nftImage } from './artwork.ts'
import type { MarketCache } from './markets.ts'
import { extraRpc } from '../shared/evm.ts'
import { portfolio } from './portfolio.ts'
import { tokenImage } from './tokens.ts'
import Fastify, { type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import serve from '@fastify/static'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import { InputError, normalizeAddress } from './addresses.ts'
import {
  bitcoinTypes,
  priceSources,
  canSetEntry,
  holdingKey,
  evmNetworks,
  nativeNetworks,
  network,
  providers,
  type Account,
} from '../shared/model.ts'
import { coinbaseJWT } from './providers.ts'
import { openStore, record, type State } from './store.ts'

class MissingPortfolio extends InputError {}
const id = z.string().uuid()
const name = z.string().trim().min(1).max(60)
const validatorIds = z
  .array(z.number().int().min(0).max(1e9))
  .max(50)
  .transform((ids) => [...new Set(ids)])
  .optional()
const wallet = z.object({
  validatorIds,
  network: z.string().max(64),
  name,
  address: z
    .string()
    .trim()
    .min(2)
    .max(256)
    .regex(/^[a-zA-Z0-9_:@.\-+%/=]+$/),
  manualOnly: z.boolean().optional(),
  bitcoinType: z.enum(bitcoinTypes).optional(),
})
const exchange = z.object({ name, exchange: z.enum(['Coinbase', 'Kraken']) })
const key = z.object({
  provider: z.enum(providers),
  key: z.string().trim().min(4).max(8192).regex(/^\S+$/),
  secret: z.string().trim().max(8192).optional(),
})
const manual = z.object({
  account: id,
  id: id.optional(),
  symbol: z.string().trim().min(1).max(32),
  quantity: z
    .number()
    .finite()
    .min(-1e25)
    .max(1e25)
    .refine((n) => n !== 0),
  price: z.number().min(0).max(1e16),
  protocol: z.string().trim().max(40).optional(),
  category: z.string().trim().max(40).optional(),
  assetClass: z.enum(['token', 'stock', 'nft']).optional(),
  poolName: z.string().trim().max(100).optional(),
  earned: z.number().finite().min(0).max(1e25).optional(),
  apy: z.number().min(-100).max(1e6).optional(),
})

function checkWallet(input: z.infer<typeof wallet>, state: State) {
  const n = network(input.network)
  if (!n) throw new InputError('Choose a network.')
  const address = input.address
  if (n.evm && !/^0x[0-9a-fA-F]{40}$/.test(address))
    throw new InputError('Enter a 42-character EVM address starting with 0x.')
  input.address = normalizeAddress(n.id, address, input.bitcoinType)
  for (const a of state.accounts) {
    if (a.exchange) continue
    const included = (id: string) => {
      const candidate = network(id)
      return (
        !!candidate?.evm &&
        !!candidate.chain &&
        (evmNetworks.includes(candidate) || extraRpc(candidate.chain, Object.keys(state.keys)))
      )
    }
    const overlap = (a.network === 'evm' && included(n.id)) || (n.id === 'evm' && included(a.network))
    if (
      (a.network === n.id || overlap) &&
      (n.evm ? a.address?.toLowerCase() === address.toLowerCase() : a.address === input.address)
    )
      throw new InputError('This address is already included on this network.')
  }
  return (
    !!input.manualOnly ||
    (n.evm &&
      n.id !== 'evm' &&
      !evmNetworks.includes(n) &&
      !(n.chain && extraRpc(n.chain, Object.keys(state.keys))) &&
      !state.keys.Zerion &&
      !state.keys.Etherscan) ||
    (!n.chain && !nativeNetworks.includes(n.id) && !['evm', 'solana'].includes(n.id))
  )
}

export async function makeApp(dir: string, password?: string) {
  const app = Fastify({ logger: false, bodyLimit: 16384 })
  const store = openStore(dir, password)
  const sessions = new Map<string, { expiry: number; portfolioId: string }>()
  const ttl = 12 * 3600
  const feeds: MarketCache = new Map()
  const runtimes = new Map(store.list().map(({ id }) => [id, portfolio(store, id, feeds)]))
  const session = (req: FastifyRequest) => sessions.get(req.cookies.fd ?? '')
  function current(req: FastifyRequest) {
    const selected =
      req.headers['x-foliodock-portfolio'] ??
      (req.query as { portfolio?: unknown })?.portfolio ??
      session(req)?.portfolioId
    const target = typeof selected === 'string' && runtimes.get(selected)
    if (!target) throw new MissingPortfolio('Portfolio unavailable. Reload to select another portfolio.')
    return target
  }
  function select(req: FastifyRequest, id: string) {
    session(req)!.portfolioId = id
    return runtimes.get(id)!.view()
  }
  app.addHook('preClose', async () => {
    for (const p of runtimes.values()) p.stream.close()
  })
  const timer = setInterval(() => {
    for (const p of runtimes.values()) p.autoSync()
    for (const [sid, s] of sessions) if (s.expiry <= Date.now()) sessions.delete(sid)
  }, 30000)
  timer.unref()
  app.addHook('onClose', async () => clearInterval(timer))
  await app.register(cookie)
  await app.register(rateLimit, { global: false })
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy':
        "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
    })
    if (!req.url.startsWith('/api/')) return
    reply.header('cache-control', 'no-store')
    if (req.method !== 'GET' && req.headers['x-foliodock'] !== '1')
      return reply.code(403).send({ error: 'Use the FolioDock app.' })
  })
  app.setErrorHandler((e, _req, reply) => {
    if (e instanceof MissingPortfolio) return reply.code(409).send({ error: e.message })
    if (e instanceof InputError) return reply.code(400).send({ error: e.message })
    if (e instanceof z.ZodError)
      return reply
        .code(400)
        .send({ error: 'Check the ' + (e.issues[0]?.path.join('.') || 'form') + ' field.' })
    if (e instanceof Error && 'statusCode' in e && e.statusCode === 429)
      return reply.code(429).send({ error: 'Too many attempts. Please wait a minute.' })
    reply.code(500).send({ error: 'Request failed. Please try again.' })
  })
  app.get('/api/health', async () => ({ ok: true }))
  app.post('/api/login', { config: { rateLimit: { max: 8, timeWindow: 60000 } } }, async (req, reply) => {
    const { password } = z.object({ password: z.string().max(512) }).parse(req.body)
    if (!store.verify(password)) return reply.code(401).send({ error: 'Incorrect password.' })
    const sid = randomBytes(32).toString('hex')
    const portfolioId = store.activate(store.active())
    sessions.set(sid, { expiry: Date.now() + ttl * 1000, portfolioId })
    reply.setCookie('fd', sid, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.SECURE_COOKIE === 'true' || req.protocol === 'https',
      maxAge: ttl,
    })
    return runtimes.get(portfolioId)!.view()
  })
  await app.register(
    async (api) => {
      api.addHook('preHandler', async (req, reply) => {
        if ((session(req)?.expiry ?? 0) <= Date.now())
          return reply
            .code(401)
            .send({ error: 'Unlock your portfolio to continue.', demoAvailable: !store.configured() })
      })
      api.post('/logout', async (req, reply) => {
        sessions.delete(req.cookies.fd!)
        reply.clearCookie('fd', { path: '/' })
        return { ok: true }
      })
      api.get<{ Params: { source: string; id: string } }>('/icons/:source/:id', async (req, reply) => {
        const key = req.params.source + '/' + req.params.id
        const state = current(req).read()
        const isNft = req.params.source === 'nft'
        const owned = state.accounts
          .flatMap((a) => a.positions)
          .find((p) => (isNft ? p.assetClass === 'nft' && nftLogo(p) === key : p.logo === key))
        if (!owned || (req.params.source === 'nft' && (!state.showNftArtwork || owned.assetClass !== 'nft')))
          return reply.code(404).send()
        const image = await (
          isNft ? nftImage(key, owned.artUrl, owned.artMetadata, owned) : tokenImage(key)
        ).catch(() => null)
        if (!image) return reply.code(404).send()
        return reply
          .header(
            'cache-control',
            req.params.source === 'nft' ? 'private, no-store' : 'private, max-age=86400',
          )
          .type(image.type)
          .send(image.bytes)
      })
      api.get('/state', async (req) => current(req).view())
      api.post('/portfolios', async (req) => {
        const input = z.object({ name }).parse(req.body)
        const id = store.create(input.name)
        runtimes.set(id, portfolio(store, id, feeds))
        return select(req, id)
      })
      api.post('/portfolios/switch', async (req) => {
        const input = z.object({ id }).parse(req.body)
        return select(req, store.activate(input.id))
      })
      api.post('/portfolios/rename', async (req) => {
        const input = z.object({ id, name }).parse(req.body)
        const target = current(req)
        if (target.id !== input.id) throw new InputError('Select this portfolio before renaming it.')
        store.rename(target.id, input.name)
        return target.view()
      })
      api.post('/portfolios/remove', async (req) => {
        const input = z.object({ id, name }).parse(req.body)
        const target = current(req)
        if (target.id !== input.id) throw new InputError('Select this portfolio before removing it.')
        if (target.isBusy()) throw new InputError('Wait for the current sync to finish.')
        const next = store.remove(target.id, input.name)
        runtimes.delete(target.id)
        target.stream.close()
        for (const s of sessions.values()) if (s.portfolioId === target.id) s.portfolioId = next
        return select(req, next)
      })
      api.get('/stream', { config: { rateLimit: { max: 30, timeWindow: 60000 } } }, async (req, reply) => {
        const { stream } = current(req)
        const sid = req.cookies.fd!
        reply.hijack()
        const response = reply.raw
        response.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-store, no-transform',
          'X-Accel-Buffering': 'no',
          'X-Content-Type-Options': 'nosniff',
        })
        response.write('retry: 5000\n\n')
        const unsubscribe = stream.subscribe((frame) => {
          if (!frame || (sessions.get(sid)?.expiry ?? 0) <= Date.now()) {
            unsubscribe()
            response.end()
          } else if (!response.writableNeedDrain) response.write('data: ' + JSON.stringify(frame) + '\n\n')
        })
        response.once('close', unsubscribe)
      })
      api.post('/history', { config: { rateLimit: { max: 45, timeWindow: 60000 } } }, async (req) => {
        const { range, keys } = z
          .object({ range: z.enum(windows), keys: z.array(z.string().min(1).max(240)).max(36) })
          .parse(req.body)
        return priceSeries(current(req).view().accounts, keys, range, feeds)
      })
      api.post('/prices', { config: { rateLimit: { max: 60, timeWindow: 60000 } } }, async (req) =>
        current(req).quotes(),
      )
      api.post('/sync', { config: { rateLimit: { max: 10, timeWindow: 60000 } } }, async (req) => {
        const { view, startSync } = current(req)
        const input = z.object({ id: id.optional() }).parse(req.body)
        startSync(input.id)
        return view()
      })
      api.post('/entry', async (req) => {
        const { asset, price } = z
          .object({
            asset: z.string().min(1).max(512),
            price: z.number().finite().positive().max(1e15).nullable(),
          })
          .strict()
          .parse(req.body)
        const { edit, view } = current(req)
        edit((s) => {
          const matches = s.accounts
            .flatMap((a) => a.positions)
            .filter((p) => canSetEntry(p) && holdingKey(p) === asset)
          if (!matches.length) throw new InputError('This asset is no longer in the portfolio.')
          if (price === null) delete s.entryOverrides?.[asset]
          else (s.entryOverrides ??= {})[asset] = price
        })
        return view()
      })
      api.post('/settings', async (req) => {
        const { interval, includeNfts, minimumUsd, showNftArtwork, primaryPriceSource } = z
          .object({
            primaryPriceSource: z.enum(priceSources).optional(),
            includeNfts: z.boolean().optional(),
            showNftArtwork: z.boolean().optional(),
            minimumUsd: z.number().finite().min(0).max(1e15).optional(),
            interval: z
              .number()
              .int()
              .refine((v) => [0, 5, 15, 30, 60, 240].includes(v)),
          })
          .parse(req.body)
        const target = current(req)
        const reprice =
          primaryPriceSource && primaryPriceSource !== (target.read().primaryPriceSource ?? 'Auto')
        target.edit((s) => {
          s.interval = interval
          if (primaryPriceSource) s.primaryPriceSource = primaryPriceSource
          if (includeNfts != null) s.includeNfts = includeNfts
          if (showNftArtwork != null) s.showNftArtwork = showNftArtwork
          if (minimumUsd != null) s.minimumUsd = minimumUsd
        })
        return reprice ? target.quotes(true) : target.view()
      })
      api.post('/keys', async (req) => {
        const { provider, key: k, secret } = key.parse(req.body)
        if (provider === 'Coinbase') {
          try {
            coinbaseJWT({ key: k, secret }, '/api/v3/brokerage/accounts')
          } catch {
            throw new InputError('Use a Coinbase ECDSA API private key in PEM format.')
          }
        }
        if (provider === 'Kraken' && (!secret || !/^[A-Za-z0-9+/]+={0,2}$/.test(secret)))
          throw new InputError('Enter the Kraken API secret in base64 format.')
        const { edit, view, startSync, read } = current(req)
        edit((s) => {
          if (s.health) delete s.health[provider]
          s.keys[provider] = { key: k, secret }
          for (const account of s.accounts)
            if (account.exchange === provider) {
              clearExchangeLinks(s.accounts, s.transfers, account)
              delete account.closed
              for (const p of account.positions) {
                delete p.basis
                delete p.basisIssue
              }
            }
        })
        const accounts = read().accounts
        const isExchange = provider === 'Kraken' || provider === 'Coinbase'
        const connected = accounts.find((a) => a.exchange === provider)
        if (connected) startSync(connected.id)
        else if (!isExchange && accounts.some((a) => !a.manualOnly)) startSync()
        return view()
      })
      api.post('/keys/check', { config: { rateLimit: { max: 3, timeWindow: 60000 } } }, async (req) =>
        current(req).checkKeys(),
      )
      api.post('/keys/remove', async (req) => {
        const { provider } = z.object({ provider: z.enum(providers) }).parse(req.body)
        const { edit, view } = current(req)
        edit((s) => {
          delete s.keys[provider]
          if (s.health) delete s.health[provider]
          for (const a of s.accounts)
            if (a.exchange === provider) a.warnings = ['Key removed. Showing last saved balances.']
        })
        return view()
      })
      api.post('/wallets', async (req) => {
        const input = wallet.parse(req.body)
        const uuid = randomUUID()
        const { edit, view, startSync } = current(req)
        edit((s) => {
          const manualOnly = checkWallet(input, s)
          s.accounts.push({ ...input, id: uuid, manualOnly, positions: [], warnings: [] })
        })
        startSync(uuid)
        return view()
      })
      api.post('/exchanges', async (req) => {
        const input = exchange.parse(req.body)
        const uuid = randomUUID()
        const { edit, view, startSync } = current(req)
        edit((s) => {
          if (!s.keys[input.exchange]) throw new InputError('Save a read-only key first.')
          if (s.accounts.some((a) => a.exchange === input.exchange))
            throw new InputError('This exchange is already connected.')
          s.accounts.push({ ...input, network: input.exchange, id: uuid, positions: [], warnings: [] })
        })
        startSync(uuid)
        return view()
      })
      const find = (s: State, uuid: string): Account => {
        const a = s.accounts.find((a) => a.id === uuid)
        if (!a) throw new InputError('Account no longer exists.')
        return a
      }
      api.post('/accounts/rename', async (req) => {
        const input = z.object({ id, name, validatorIds, enableSync: z.boolean().optional() }).parse(req.body)
        const { edit, view, startSync, read } = current(req)
        edit((s) => {
          const a = find(s, input.id)
          if (input.enableSync && a.manualOnly && a.address && network(a.network)?.evm) {
            const stillManual = checkWallet(
              { network: a.network, address: a.address, name: input.name },
              { ...s, accounts: s.accounts.filter((x) => x.id !== a.id) },
            )
            if (stillManual) throw new InputError('Add a supported RPC key first.')
            a.manualOnly = false
          }
          a.name = input.name
          if (input.validatorIds) a.validatorIds = input.validatorIds
        })
        if (
          (input.validatorIds || input.enableSync) &&
          !read().accounts.find((a) => a.id === input.id)?.manualOnly
        )
          startSync(input.id)
        return view()
      })
      api.post('/accounts/remove', async (req) => {
        const { id: uuid } = z.object({ id }).parse(req.body)
        const { edit, view } = current(req)
        edit((s) => {
          const removed = s.accounts.find((a) => a.id === uuid)
          if (removed) clearExchangeLinks(s.accounts, s.transfers, removed)
          if (s.transfers) delete s.transfers.wallets[uuid]
          s.accounts = s.accounts.filter((a) => a.id !== uuid)
          for (const p of s.history) {
            delete p.values[uuid]
            delete p.defi[uuid]
            if (p.staking) delete p.staking[uuid]
            if (p.nfts) delete p.nfts[uuid]
            if (p.components) delete p.components[uuid]
          }
          if (!s.accounts.length) s.history = []
        })
        return view()
      })
      api.post('/positions', async (req) => {
        const { account, ...p } = manual.parse(req.body)
        if (p.assetClass === 'nft' && (!Number.isSafeInteger(p.quantity) || p.quantity < 1 || p.protocol))
          throw new InputError('Enter a positive whole number of NFTs.')
        const { edit, view } = current(req)
        edit((s) => {
          const a = find(s, account)
          if (p.id && !a.positions.some((x) => x.manual && x.id === p.id))
            throw new InputError('Manual position not found.')
          a.positions = a.positions.filter((x) => x.id !== p.id || !x.manual)
          a.positions.push({
            ...p,
            earnedSource: p.earned != null ? 'manual' : undefined,
            id: p.id || randomUUID(),
            manual: true,
            name: p.symbol,
            chain: network(a.network)?.name ?? a.network,
          })
          record(s)
        })
        return view()
      })
      api.post('/positions/remove', async (req) => {
        const input = z.object({ account: id, id }).parse(req.body)
        const { edit, view } = current(req)
        edit((s) => {
          const a = find(s, input.account)
          a.positions = a.positions.filter((p) => !p.manual || p.id !== input.id)
          record(s)
        })
        return view()
      })
    },
    { prefix: '/api' },
  )
  const root = resolve('dist')
  if (existsSync(root)) await app.register(serve, { root })
  return app
}
