import type { MarketCache } from './markets.ts'
import { ticker } from './ticker.ts'
import { livePrices } from './live.ts'
import { testKeys } from './checks.ts'
import { tokenImage } from './tokens.ts'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import serve from '@fastify/static'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import { InputError, normalizeAddress } from './addresses.ts'
import { bitcoinTypes, nativeNetworks, network, providers, type Account } from '../shared/model.ts'
import { coinbaseJWT } from './providers.ts'
import { openStore, refresh, record, portfolioView, type State } from './store.ts'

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
    const overlap = n.evm && network(a.network)?.evm && (a.network === 'evm' || n.id === 'evm')
    if (
      (a.network === n.id || overlap) &&
      (n.evm ? a.address?.toLowerCase() === address.toLowerCase() : a.address === input.address)
    )
      throw new InputError('This address is already included on this network.')
  }
  return (
    !!input.manualOnly || (!n.chain && !nativeNetworks.includes(n.id) && !['evm', 'solana'].includes(n.id))
  )
}

export async function makeApp(dir: string, password?: string) {
  const app = Fastify({ logger: false, bodyLimit: 16384 })
  const store = openStore(dir, password)
  const sessions = new Map<string, number>()
  const ttl = 12 * 3600
  let busy = false
  let lastAttempt = Date.now()
  const feeds: MarketCache = new Map()
  const live = livePrices(feeds)
  const latest = () => live.read(store.read())
  const stream = ticker(() => latest().accounts)
  app.addHook('preClose', async () => stream.close())
  const view = () => ({ ...portfolioView(latest()), busy })
  function edit(action: (s: State) => void) {
    if (busy) throw new InputError('A sync is in progress. Try again shortly.')
    const s = structuredClone(latest())
    action(s)
    store.save(s)
  }
  async function sync(only?: string) {
    if (busy) return
    busy = true
    try {
      const next = structuredClone(latest())
      await refresh(next, only, feeds)
      store.save(next)
      if (!only) lastAttempt = Date.now()
    } finally {
      busy = false
    }
  }
  function startSync(only?: string) {
    void sync(only).catch(() => console.error('Refresh failed. Check disk space and volume permissions.'))
  }
  const timer = setInterval(() => {
    const { interval, accounts } = store.read()
    if (interval && accounts.length && Date.now() - lastAttempt >= interval * 60000) startSync()
    for (const [sid, expiry] of sessions) if (expiry <= Date.now()) sessions.delete(sid)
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
    sessions.set(sid, Date.now() + ttl * 1000)
    reply.setCookie('fd', sid, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.SECURE_COOKIE === 'true' || req.protocol === 'https',
      maxAge: ttl,
    })
    return view()
  })
  await app.register(
    async (api) => {
      api.addHook('preHandler', async (req, reply) => {
        if ((sessions.get(req.cookies.fd ?? '') ?? 0) <= Date.now())
          return reply.code(401).send({ error: 'Unlock your portfolio to continue.' })
      })
      api.post('/logout', async (req, reply) => {
        sessions.delete(req.cookies.fd!)
        reply.clearCookie('fd', { path: '/' })
        return { ok: true }
      })
      api.get<{ Params: { source: string; id: string } }>('/icons/:source/:id', async (req, reply) => {
        const key = req.params.source + '/' + req.params.id
        const owned = store
          .read()
          .accounts.flatMap((a) => a.positions)
          .find((p) => p.logo === key)
        if (
          !owned ||
          (req.params.source === 'nft' && (!store.read().showNftArtwork || owned.assetClass !== 'nft'))
        )
          return reply.code(404).send()
        const image = await tokenImage(key, owned.artUrl, owned.artMetadata).catch(() => null)
        if (!image) return reply.code(404).send()
        return reply
          .header(
            'cache-control',
            req.params.source === 'nft' ? 'private, no-store' : 'private, max-age=86400',
          )
          .type(image.type)
          .send(image.bytes)
      })
      api.get('/state', async () => view())
      api.get('/stream', { config: { rateLimit: { max: 30, timeWindow: 60000 } } }, async (req, reply) => {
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
          if (!frame || (sessions.get(sid) ?? 0) <= Date.now()) {
            unsubscribe()
            response.end()
          } else if (!response.writableNeedDrain) response.write('data: ' + JSON.stringify(frame) + '\n\n')
        })
        response.once('close', unsubscribe)
      })
      api.post('/prices', { config: { rateLimit: { max: 60, timeWindow: 60000 } } }, async () => {
        if (!busy) await live.refresh(store.read())
        return view()
      })
      api.post('/sync', { config: { rateLimit: { max: 10, timeWindow: 60000 } } }, async (req) => {
        const input = z.object({ id: id.optional() }).parse(req.body)
        startSync(input.id)
        return view()
      })
      api.post('/settings', async (req) => {
        const { interval, includeNfts, minimumUsd, showNftArtwork } = z
          .object({
            includeNfts: z.boolean().optional(),
            showNftArtwork: z.boolean().optional(),
            minimumUsd: z.number().finite().min(0).max(1e15).optional(),
            interval: z
              .number()
              .int()
              .refine((v) => [0, 5, 15, 30, 60, 240].includes(v)),
          })
          .parse(req.body)
        edit((s) => {
          s.interval = interval
          if (includeNfts != null) s.includeNfts = includeNfts
          if (showNftArtwork != null) s.showNftArtwork = showNftArtwork
          if (minimumUsd != null) s.minimumUsd = minimumUsd
        })
        return view()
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
        edit((s) => {
          if (s.health) delete s.health[provider]
          s.keys[provider] = { key: k, secret }
        })
        const accounts = store.read().accounts
        const isExchange = provider === 'Kraken' || provider === 'Coinbase'
        const connected = accounts.find((a) => a.exchange === provider)
        if (connected) startSync(connected.id)
        else if (!isExchange && accounts.some((a) => !a.manualOnly)) startSync()
        return view()
      })
      api.post('/keys/check', { config: { rateLimit: { max: 3, timeWindow: 60000 } } }, async () => {
        if (busy) throw new InputError('Wait for the current sync to finish.')
        busy = true
        const next = structuredClone(latest())
        void testKeys(next)
          .then(() => store.save(next))
          .catch(() => console.error('Unable to save API status.'))
          .finally(() => {
            busy = false
          })
        return view()
      })
      api.post('/keys/remove', async (req) => {
        const { provider } = z.object({ provider: z.enum(providers) }).parse(req.body)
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
        const input = z.object({ id, name, validatorIds }).parse(req.body)
        edit((s) => {
          const a = find(s, input.id)
          a.name = input.name
          if (input.validatorIds) a.validatorIds = input.validatorIds
        })
        if (input.validatorIds && !store.read().accounts.find((a) => a.id === input.id)?.manualOnly)
          startSync(input.id)
        return view()
      })
      api.post('/accounts/remove', async (req) => {
        const { id: uuid } = z.object({ id }).parse(req.body)
        edit((s) => {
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
