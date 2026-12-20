import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { emojis, type UserView } from '../shared/identity.ts'
import { InputError } from './addresses.ts'
import { discardArtwork, nftImage, nftLogo } from './artwork.ts'
import { normalizeProxy, proxyField } from './proxy.ts'
import { lifetime, portfolioFetch, scopedSignal } from './access.ts'
import { directory, username, passwordField, settingsField } from './directory.ts'
import { derive, openStore, type Profile, type Store } from './store.ts'
import { portfolio } from './portfolio.ts'
import type { MarketCache } from './markets.ts'
import {
  begin,
  beginFields,
  challenge,
  checkProof,
  digestCode,
  expires,
  finish,
  finishFields,
  proofFields,
  recoveryCodes,
  token,
  type Challenge,
  type Setup,
} from './security.ts'

type Owner = {
  uid: string
  store: Store
  feeds: MarketCache
  life: ReturnType<typeof lifetime>
  runtimes: Map<string, ReturnType<typeof portfolio>>
  create: (id: string) => ReturnType<typeof portfolio>
}
type Session = {
  owner: Owner
  portfolioId: string
  expiry: number
  timer: NodeJS.Timeout
  disconnect: Set<() => void>
  ticket?: { id: string; until: number }
  setup?: Setup
  listedUsers?: Map<string, string>
}
export class MissingPortfolio extends InputError {}
// Use the operator's public origin when configured. Never infer an invitation
// destination from request headers, which may name an internal proxy.
function invitationOrigin() {
  const configured = process.env.FOLIODOCK_ORIGIN
  if (!configured) return
  try {
    const url = new URL(configured)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password)
      return url.origin
  } catch {
    /* The browser can use its own origin. */
  }
}
const ttl = 12 * 3600
const authRate = { config: { rateLimit: { max: 16, timeWindow: 60000 } } }
const ticket = z.string().max(96)
const avatar = z.union([
  z.object({ emoji: z.enum(emojis) }).strict(),
  z.object({ nft: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
])
function choices(store: Store) {
  return store.list().flatMap(({ id, name }) => {
    const state = store.read(id)
    if (!state.showNftArtwork) return []
    return state.accounts.flatMap((a) =>
      a.positions.flatMap((p) => {
        if (p.assetClass !== 'nft' || p.manual || !(p.quantity > 0)) return []
        const key = nftLogo(p)
        if (!key?.startsWith('nft/')) return []
        const nft = createHash('sha256')
          .update(JSON.stringify([id, a.id, p.chain, p.contract, p.tokenId ?? p.id]))
          .digest('hex')
        return [{ nft, name: p.name, portfolio: name, p, key }]
      }),
    )
  })
}
export function accounts(app: FastifyInstance, dir: string) {
  const users = directory(dir)
  const sessions = new Map<string, Session>()
  const active = new Map<string, Owner>()
  const challenges = new Map<string, Challenge>()
  const verifying = new Set<string>()

  function view(uid: string, store: Store): UserView {
    const member = users.get(uid),
      profile = store.profile()
    const pic = profile.avatar
    return {
      username: member.username,
      admin: uid === 'admin',
      proxy: profile.proxy && { url: profile.proxy.url, authenticated: !!profile.proxy.username },
      avatar:
        pic && ('emoji' in pic || choices(store).some((c) => c.nft === pic.nft)) ? pic : { emoji: emojis[0] },
      methods: profile.factors.map(({ id, name, kind }) => ({ id, name, kind })),
      backups: profile.recovery?.length ?? 0,
    }
  }
  function mount(uid: string, store: Store): Owner {
    const life = lifetime(store.profile().proxy),
      feeds: MarketCache = new Map()
    const create = (id: string) => portfolio(store, id, feeds, () => view(uid, store))
    const runtimes = new Map(store.list().map(({ id }) => [id, create(id)]))
    const owner = { uid, store, feeds, runtimes, life, create }
    active.set(uid, owner)
    return owner
  }
  function end(sid: string) {
    const s = sessions.get(sid)
    if (!s) return
    sessions.delete(sid)
    clearTimeout(s.timer)
    for (const stop of s.disconnect) stop()
    const owner = s.owner
    if ([...sessions.values()].some((other) => other.owner === owner)) return
    active.delete(owner.uid)
    owner.life.close()
    discardArtwork(owner.life.id)
    for (const p of owner.runtimes.values()) p.stream.close()
    owner.feeds.clear()
    owner.store.close()
  }
  function revoke(uid: string, except?: string) {
    for (const [sid, s] of sessions) if (s.owner.uid === uid && sid !== except) end(sid)
    for (const [id, c] of challenges) if (c.uid === uid) challenges.delete(id)
  }
  function session(req: FastifyRequest) {
    const sid = req.cookies.fd ?? ''
    const s = sessions.get(sid)
    if (s && s.expiry <= Date.now()) {
      end(sid)
      return
    }
    return s
  }
  const owner = (req: FastifyRequest) => {
    const s = session(req)
    if (!s) throw new InputError('Sign in again.')
    return s.owner
  }
  function current(req: FastifyRequest) {
    const s = session(req)
    const selected =
      req.headers['x-foliodock-portfolio'] ??
      (req.query as { portfolio?: unknown })?.portfolio ??
      s?.portfolioId
    const target = typeof selected === 'string' && s?.owner.runtimes.get(selected)
    if (!target) throw new MissingPortfolio('Portfolio unavailable. Reload to select another portfolio.')
    return target
  }
  function select(req: FastifyRequest, id: string) {
    session(req)!.portfolioId = id
    return owner(req).runtimes.get(id)!.view()
  }
  function issue(req: FastifyRequest, reply: FastifyReply, account: Owner, portfolioId: string) {
    const sid = token()
    const timer = setTimeout(() => end(sid), ttl * 1000)
    timer.unref()
    sessions.set(sid, {
      owner: account,
      expiry: Date.now() + ttl * 1000,
      timer,
      portfolioId,
      disconnect: new Set(),
    })
    if (req.cookies.fd) end(req.cookies.fd)
    reply.setCookie('fd', sid, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure:
        process.env.SECURE_COOKIE === 'true' ||
        req.protocol === 'https' ||
        process.env.FOLIODOCK_ORIGIN?.startsWith('https:') === true,
      maxAge: ttl,
    })
    return account.runtimes.get(portfolioId)!.view()
  }
  function signedIn(req: FastifyRequest, reply: FastifyReply, uid: string, store: Store) {
    const id = store.activate(store.active())
    return issue(req, reply, active.get(uid) ?? mount(uid, store), id)
  }
  function authorize(req: FastifyRequest, value: string) {
    const s = session(req)!
    const proof = s.ticket
    delete s.ticket
    if (!proof || proof.until <= Date.now() || proof.id !== value)
      throw new InputError('Verify your identity again.')
    return s
  }
  function secureChange(
    req: FastifyRequest,
    reply: FastifyReply,
    s: Session,
    profile: Profile,
    replacement?: Awaited<ReturnType<typeof derive>>,
  ) {
    const { owner: account } = s
    if (session(req) !== s || account.life.stopped) throw new InputError('Session expired.')
    account.store.updateProfile({ ...profile, revision: token() }, replacement)
    revoke(account.uid, req.cookies.fd)
    return issue(req, reply, account, current(req).id)
  }
  // No decrypted library is retained for a password-only MFA challenge.
  async function authenticate(req: FastifyRequest, reply: FastifyReply, reauth: boolean) {
    const proof = proofFields.extend({ username }).strict().parse(req.body)
    const original = reauth ? session(req) : undefined
    const member = users.byName(proof.username)
    const denied = () =>
      reply
        .code(reauth ? 400 : 401)
        .send({ error: 'Check your username and password. If using MFA, try a fresh code or passkey.' })
    if (reauth && (!original || original.owner.uid !== member?.id)) return denied()
    if (!member || proof.password.length < 12) {
      const dummy = await derive(proof.password)
      dummy.key.fill(0)
      return denied()
    }
    const uid = member.id
    if (verifying.has(uid)) throw new InputError('A sign-in is already in progress. Try again shortly.')
    verifying.add(uid)
    let temporary: Store | undefined
    try {
      const path = users.path(uid),
        unlock = await derive(proof.password, path)
      let store: Store
      try {
        if (users.byName(proof.username)?.id !== uid) return denied()
        const online = active.get(uid)
        if (online) {
          if (!online.store.accepts(unlock)) return denied()
          store = online.store
        } else {
          try {
            temporary = store = openStore(path, proof.password, unlock)
          } catch {
            return denied()
          }
        }
      } finally {
        if (!temporary) unlock.key.fill(0)
      }
      const profile = store.profile()
      if (profile.factors.length) {
        if (!proof.challenge) {
          const c = await challenge(req, uid, profile, reauth ? req.cookies.fd : undefined)
          if (challenges.size >= 512) challenges.delete(challenges.keys().next().value!)
          challenges.set(c.publicData.challenge, c.saved)
          return c.publicData
        }
        const c = challenges.get(proof.challenge)
        challenges.delete(proof.challenge)
        if (!c || c.uid !== uid || c.sid !== (reauth ? req.cookies.fd : undefined)) return denied()
        const next = await checkProof(req, profile, c, proof)
        if (
          !next ||
          store.profile() !== profile ||
          users.byName(proof.username)?.id !== uid ||
          (reauth && session(req) !== original)
        )
          return denied()
        store.updateProfile(next)
      } else if (proof.challenge || proof.code || proof.assertion) return denied()
      if (reauth) {
        if (!original || session(req) !== original) return denied()
        original.ticket = { id: token(), until: expires() }
        return { ticket: original.ticket.id }
      }
      const result = signedIn(req, reply, uid, store)
      temporary = undefined
      return result
    } finally {
      temporary?.close()
      verifying.delete(uid)
    }
  }
  const timer = setInterval(() => {
    for (const [sid, s] of sessions) {
      if (s.expiry <= Date.now()) end(sid)
      else if (s.setup && s.setup.until <= Date.now()) delete s.setup
    }
    for (const [id, c] of challenges) if (c.until <= Date.now()) challenges.delete(id)
    for (const account of active.values())
      account.life.run(() => {
        for (const p of account.runtimes.values()) p.autoSync()
      })
  }, 30000)
  timer.unref()
  app.addHook('preClose', async () => {
    clearInterval(timer)
    for (const sid of sessions.keys()) end(sid)
    challenges.clear()
  })
  app.post('/api/login', authRate, (req, reply) => authenticate(req, reply, false))
  app.post('/api/setup', { config: { rateLimit: { max: 8, timeWindow: 60000 } } }, async (req, reply) => {
    if (session(req) || !users.access().setupRequired)
      return reply.code(403).send({ error: 'Setup is already complete.' })
    const input = z
      .object({ username, password: passwordField, code: z.string().max(80), settings: settingsField })
      .strict()
      .parse(req.body)
    const { member, store } = await users.setup(input.username, input.password, input.code, input.settings)
    return signedIn(req, reply, member.id, store)
  })
  app.post('/api/register', { config: { rateLimit: { max: 5, timeWindow: 60000 } } }, async (req, reply) => {
    if (session(req)) return reply.code(403).send({ error: 'Sign out to create an account.' })
    const access = users.access()
    if (access.registration === 'closed')
      return reply
        .code(403)
        .send({ error: access.setupRequired ? 'Complete server setup first.' : 'Registration is closed.' })
    const input = z
      .object({ username, password: passwordField, invite: z.string().max(80).optional() })
      .strict()
      .parse(req.body)
    const { member, store } = await users.register(input.username, input.password, input.invite)
    return signedIn(req, reply, member.id, store)
  })
  function protect(api: FastifyInstance) {
    api.addHook('preHandler', (req, reply, done) => {
      const s = session(req)
      if (!s) {
        reply.code(401).send({ error: 'Sign in to continue.', ...users.access() })
        return
      }
      if (req.headers['x-foliodock-portfolio'] && req.url !== '/api/logout') current(req)
      s.owner.life.run(done)
    })
    api.post('/logout', async (req, reply) => {
      end(req.cookies.fd!)
      reply.clearCookie('fd', { path: '/' })
      return { ok: true, access: users.access() }
    })
    api.post('/account/verify', authRate, (req, reply) => authenticate(req, reply, true))
    api.get('/account/nfts', async (req) =>
      choices(owner(req).store).map(({ nft, name, portfolio }) => ({ nft, name, portfolio })),
    )
    api.get<{ Params: { id: string } }>('/account/art/:id', async (req, reply) => {
      const candidate = choices(owner(req).store).find((c) => c.nft === req.params.id)
      if (!candidate) return reply.code(404).send()
      const { key, p } = candidate
      const image = await nftImage(key, p.artUrl, p.artMetadata, p).catch(() => undefined)
      if (!image || !session(req)) return reply.code(404).send()
      return reply.type(image.type).send(image.bytes)
    })
    api.post('/account/profile', async (req, reply) => {
      const input = z.object({ username, avatar, ticket: ticket.optional() }).strict().parse(req.body)
      const account = owner(req)
      const { uid, store } = account
      const pic = input.avatar
      if ('nft' in pic && !choices(store).some((c) => c.nft === pic.nft))
        throw new InputError('Choose artwork from an NFT you own.')
      const rename = users.get(uid).username !== input.username
      if (rename) {
        authorize(req, input.ticket ?? '')
        users.check(input.username, uid)
        users.rename(uid, input.username)
        return secureChange(req, reply, session(req)!, { ...store.profile(), avatar: pic })
      }
      store.updateProfile({ ...store.profile(), avatar: pic })
      return current(req).view()
    })
    api.post('/account/proxy', authRate, async (req, reply) => {
      const input = z.object({ ticket, proxy: proxyField.nullable() }).strict().parse(req.body)
      const s = authorize(req, input.ticket)
      const account = s.owner
      if ([...account.runtimes.values()].some((p) => p.isBusy()))
        throw new InputError('Wait for the current sync to finish.')
      const proxy = input.proxy ? normalizeProxy(input.proxy) : undefined
      const state = secureChange(req, reply, s, { ...account.store.profile(), proxy })
      // Stop the old route across every portfolio. Previously queued jobs
      // keep the now-cancelled lifetime and cannot switch to a direct route.
      account.life.close()
      discardArtwork(account.life.id)
      for (const p of account.runtimes.values()) p.stream.close()
      account.feeds.clear()
      account.life = lifetime(proxy)
      return state
    })
    api.post('/account/proxy/test', authRate, async (req) => {
      if (!owner(req).store.profile().proxy) throw new InputError('Save a proxy before testing.')
      try {
        const r = await portfolioFetch('https://api.kraken.com/0/public/Time', {
          redirect: 'error',
          signal: scopedSignal(AbortSignal.timeout(9000)),
        })
        if (r.ok && (await r.json()).result?.unixtime) return { ok: true }
      } catch {
        /* Never expose upstream or proxy details. */
      }
      throw new InputError(
        'Could not reach Kraken through the proxy. Check its address, access and credentials.',
      )
    })
    api.post('/account/password', authRate, async (req, reply) => {
      const input = z.object({ ticket, password: passwordField }).strict().parse(req.body)
      const s = authorize(req, input.ticket)
      const replacement = await derive(input.password)
      return secureChange(req, reply, s, s.owner.store.profile(), replacement)
    })
    api.post('/account/methods/start', authRate, async (req) => {
      const input = beginFields.parse(req.body)
      const s = authorize(req, input.ticket)
      const result = await begin(req, users.get(s.owner.uid), s.owner.store.profile(), input)
      s.setup = result.saved
      return result.publicData
    })
    api.post('/account/methods/finish', authRate, async (req, reply) => {
      const input = finishFields.parse(req.body)
      const s = session(req)!
      const setup = s.setup
      if (!setup) throw new InputError('Start setup again.')
      if (setup.kind === 'passkey') delete s.setup
      const profile = s.owner.store.profile()
      const factor = await finish(req, profile, setup, input)
      if (profile !== s.owner.store.profile()) throw new InputError('Security settings changed. Try again.')
      delete s.setup
      return secureChange(req, reply, s, { ...profile, factors: [...profile.factors, factor] })
    })
    api.post('/account/methods/remove', async (req, reply) => {
      const input = z.object({ ticket, id: z.string().uuid() }).strict().parse(req.body)
      const s = authorize(req, input.ticket)
      const profile = s.owner.store.profile()
      const factors = profile.factors.filter((f) => f.id !== input.id)
      if (factors.length === profile.factors.length) throw new InputError('Method no longer available.')
      return secureChange(req, reply, s, {
        ...profile,
        factors,
        recovery: factors.length ? profile.recovery : undefined,
      })
    })
    api.post('/account/recovery', async (req, reply) => {
      const { ticket: value } = z.object({ ticket }).strict().parse(req.body)
      const s = authorize(req, value)
      const profile = s.owner.store.profile()
      if (!profile.factors.length) throw new InputError('Add a sign-in method first.')
      const codes = recoveryCodes()
      const state = secureChange(req, reply, s, { ...profile, recovery: codes.map(digestCode) })
      return { state, codes }
    })
    // Keep internal IDs off the wire and reject a stale delete confirmation
    // if someone else has since registered the displayed name.
    function usernames(s: Session) {
      s.listedUsers = users.names()
      return { users: [...s.listedUsers.keys()] }
    }
    api.get('/server', async (req, reply) => {
      if (owner(req).uid !== 'admin') return reply.code(403).send({ error: 'Administrator access required.' })
      return users.adminSettings()
    })
    api.post('/server', authRate, async (req, reply) => {
      if (owner(req).uid !== 'admin') return reply.code(403).send({ error: 'Administrator access required.' })
      const input = z
        .discriminatedUnion('action', [
          z.object({ action: z.literal('save'), ticket, settings: settingsField }).strict(),
          z.object({ action: z.literal('invite'), ticket }).strict(),
          z.object({ action: z.literal('revoke'), ticket, id: z.string().uuid() }).strict(),
        ])
        .parse(req.body)
      authorize(req, input.ticket)
      if (input.action === 'save') return users.configure(input.settings)
      if (input.action === 'invite') return { ...users.invite(), inviteOrigin: invitationOrigin() }
      return users.revoke(input.id)
    })
    api.get('/users', async (req, reply) => {
      if (owner(req).uid !== 'admin') return reply.code(403).send({ error: 'Administrator access required.' })
      return usernames(session(req)!)
    })
    api.post('/users/delete', async (req, reply) => {
      if (owner(req).uid !== 'admin') return reply.code(403).send({ error: 'Administrator access required.' })
      const input = z.object({ username, ticket }).strict().parse(req.body)
      const s = authorize(req, input.ticket)
      const target = users.byName(input.username)
      if (!target || target.username !== input.username || target.id === 'admin')
        throw new InputError('Choose a different account.')
      if (s.listedUsers?.get(input.username) !== target.id)
        throw new InputError('The list has changed. Reopen Users and try again.')
      revoke(target.id)
      users.remove(target.id)
      return usernames(session(req)!)
    })
  }
  return { owner, session, current, select, protect, sessions }
}
