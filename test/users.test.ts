import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { TOTP, Secret } from 'otpauth'
import { makeApp } from '../server/app.ts'
import { openStore } from '../server/store.ts'
import { artwork } from '../server/artwork.ts'
import { coin } from '../server/providers.ts'
type App = Awaited<ReturnType<typeof makeApp>>
const fresh = () => mkdtempSync(join(tmpdir(), 'fd-users-'))
async function server(t: TestContext, dir = fresh(), password = randomUUID()) {
  const app = await makeApp(dir, password)
  t.after(() => app.close())
  return app
}
function client(app: App, username: string, password: string) {
  let cookie = ''
  async function send(
    path: string,
    payload?: object,
    portfolio?: string,
    extra: Record<string, string> = {},
  ) {
    const r = await app.inject({
      method: payload ? 'POST' : 'GET',
      url: '/api/' + path,
      headers: {
        cookie,
        'x-foliodock': '1',
        ...(portfolio ? { 'x-foliodock-portfolio': portfolio } : {}),
        ...extra,
      },
      payload,
    })
    if (r.cookies[0]?.value) cookie = 'fd=' + r.cookies[0].value
    return r
  }
  async function ok(path: string, payload?: object, portfolio?: string) {
    const r = await send(path, payload, portfolio)
    assert.equal(r.statusCode, 200, path + ' returned ' + r.statusCode)
    return r.json()
  }
  const login = (proof = {}) => send('login', { username, password, ...proof })
  const verify = (proof = {}) => ok('account/verify', { username, password, ...proof })
  return {
    send,
    ok,
    login,
    verify,
    register: () => ok('register', { username, password }),
    ticket: async () => (await verify()).ticket,
  }
}

test('Migrates every legacy portfolio to the initial admin. A renamed admin keeps authority and rotates the key without an environment backdoor', async (t) => {
  const dir = fresh(),
    password = randomUUID(),
    updated = randomUUID()
  const before = openStore(dir, password)
  const first = before.active()
  before.save({ ...before.read(), keys: { Jupiter: { key: 'secret-demo' } } })
  const second = before.create('Saved crypto')
  before.save({ ...before.read(), minimumUsd: 32 })
  const app = await server(t, dir, password)
  const admin = client(app, 'admin', password),
    other = client(app, 'admin', password)
  const view = (await admin.login()).json()
  assert.equal(view.portfolioId, second)
  assert.equal(view.user.admin, true)
  assert.deepEqual(
    view.portfolios.map((p: { id: string }) => p.id),
    [first, second],
  )
  assert.deepEqual((await admin.ok('state', undefined, first)).keys, ['Jupiter'])
  assert.equal((await other.login()).statusCode, 200)
  assert.equal(
    (await admin.send('account/profile', { username: 'Captain', avatar: { emoji: '🐳' } })).statusCode,
    400,
  )
  const ticket = await admin.ticket()
  const renamed = await admin.ok('account/profile', { username: 'Captain', avatar: { emoji: '🐳' }, ticket })
  assert.equal(renamed.user.username, 'Captain')
  assert.deepEqual((await admin.ok('users')).users, ['Captain'])
  assert.equal((await other.send('state')).statusCode, 401)
  assert.equal((await admin.send('account/password', { ticket, password: updated })).statusCode, 400)
  const proof = await admin.ok('account/verify', { username: 'Captain', password })
  await admin.ok('account/password', { ticket: proof.ticket, password: updated })
  assert.throws(() => openStore(dir, password), /unlock/)
  assert.equal(openStore(dir, updated).read(first).keys.Jupiter?.key, 'secret-demo')
  await app.close()
  const restart = await server(t, dir, password)
  assert.equal((await client(restart, 'admin', password).login()).statusCode, 401)
  assert.equal((await client(restart, 'Captain', password).login()).statusCode, 401)
  const again = client(restart, 'captain', updated)
  const data = (await again.login()).json()
  assert.equal(data.user.admin, true)
  assert.equal(data.user.avatar.emoji, '🐳')
  assert.equal(data.minimumUsd, 32)
  assert.equal(
    (await again.send('users/delete', { username: 'Captain', ticket: await again.ticket() })).statusCode,
    400,
  )
})
test('Self-registration isolates keys, avatars, accounts and portfolios. Admin sees only names and deletion immediately revokes every session', async (t) => {
  const dir = fresh(),
    password = randomUUID(),
    peerPass = randomUUID()
  const app = await server(t, dir, password)
  const admin = client(app, 'admin', password),
    peer = client(app, 'Trader', peerPass),
    second = client(app, 'trader', peerPass)
  const home = (await admin.login()).json()
  assert.equal((await admin.send('register', { username: 'tester', password })).statusCode, 403)
  assert.equal(
    (await peer.send('register', { username: 'Trader', password: peerPass, admin: true })).statusCode,
    400,
  )
  assert.equal((await peer.send('register', { username: '../bad', password: peerPass })).statusCode, 400)
  const guest = await peer.register()
  assert.equal(guest.user.admin, false)
  assert.notEqual(home.portfolioId, guest.portfolioId)
  assert.equal((await second.send('register', { username: 'trader', password: peerPass })).statusCode, 400)
  await peer.ok('keys', { provider: 'Helius', key: 'secret-key-value' })
  const trading = await peer.ok('portfolios', { name: 'Trading fund' })
  assert.deepEqual(trading.keys, [])
  assert.equal((await second.login()).statusCode, 200)
  assert.equal((await peer.send('users')).statusCode, 403)
  assert.equal((await peer.send('users/delete', { username: 'admin', ticket: 'none' })).statusCode, 403)
  assert.equal((await peer.send('state', undefined, home.portfolioId)).statusCode, 409)
  assert.equal((await admin.send('state?portfolio=' + guest.portfolioId)).statusCode, 409)
  assert.equal((await admin.send('keys/remove', { provider: 'Helius' }, guest.portfolioId)).statusCode, 409)
  assert.equal((await admin.send('portfolios/switch', { id: guest.portfolioId })).statusCode, 400)
  assert.deepEqual((await peer.ok('state', undefined, guest.portfolioId)).keys, ['Helius'])
  assert.equal(
    (await admin.send('account/password', { username: 'Trader', password, ticket: await admin.ticket() }))
      .statusCode,
    400,
  )
  assert.deepEqual(await admin.ok('users'), { users: ['admin', 'Trader'] })
  const metadata = readFileSync(join(dir, 'users.json'), 'utf8')
  for (const value of [peerPass, 'secret-key-value', 'Trading fund', guest.portfolioId])
    assert.ok(!metadata.includes(value))
  const userPath = join(dir, 'users', JSON.parse(metadata).users[1].id)
  assert.throws(() => openStore(userPath, password), /unlock/)
  assert.equal(openStore(userPath, peerPass).read(guest.portfolioId).keys.Helius?.key, 'secret-key-value')
  assert.ok(!readFileSync(join(userPath, 'portfolio.enc')).includes('secret-key-value'))
  assert.equal((await admin.send('users/delete', { username: 'Trader', ticket: 'invalid' })).statusCode, 400)
  assert.deepEqual(await admin.ok('users/delete', { username: 'Trader', ticket: await admin.ticket() }), {
    users: ['admin'],
  })
  assert.ok(!existsSync(userPath))
  for (const user of [peer, second]) {
    assert.equal((await user.send('state')).statusCode, 401)
    assert.equal((await user.login()).statusCode, 401)
  }
  assert.equal((await second.send('register', { username: 'Trader', password: peerPass })).statusCode, 429)
  await app.close()
  const restarted = await server(t, dir, password)
  const replacement = await client(restarted, 'trader', peerPass).register()
  assert.notEqual(replacement.portfolioId, guest.portfolioId)
  assert.deepEqual(replacement.keys, [])
  assert.equal(replacement.portfolios.length, 1)
})

test('A reused username does not let an old admin confirmation delete its new owner', async (t) => {
  const password = randomUUID()
  const app = await server(t, fresh(), password)
  const admin = client(app, 'admin', password)
  const initial = client(app, 'Wallet', randomUUID())
  await admin.login()
  await initial.register()
  await admin.ok('users')
  await initial.ok('account/profile', {
    username: 'Renamed',
    ticket: await initial.ticket(),
    avatar: { emoji: '🌊' },
  })
  const next = client(app, 'Wallet', randomUUID())
  await next.register()
  assert.equal(
    (await admin.send('users/delete', { username: 'Wallet', ticket: await admin.ticket() })).statusCode,
    400,
  )
  assert.equal((await next.send('state')).statusCode, 200)
  assert.deepEqual((await admin.ok('users')).users, ['admin', 'Renamed', 'Wallet'])
})

test('Passkey enrollment rejects insecure or mismatched origins and consumes verification only once', async (t) => {
  const password = randomUUID()
  const app = await server(t, fresh(), password)
  const user = client(app, 'admin', password)
  await user.login()
  for (const origin of ['http://wallet.example.com', 'https://unrelated.example.com', 'https://127.0.0.1']) {
    const opts = { kind: 'passkey', name: 'Laptop', ticket: await user.ticket() }
    const start = (origin: string) =>
      user.send('account/methods/start', opts, undefined, { origin, host: 'wallet.example.com' })
    assert.equal((await start(origin)).statusCode, 400)
    assert.equal((await start('https://wallet.example.com')).statusCode, 400)
  }
  const result = await user.send(
    'account/methods/start',
    { kind: 'passkey', name: 'Laptop', ticket: await user.ticket() },
    undefined,
    { origin: 'https://wallet.example.com', host: 'wallet.example.com' },
  )
  assert.equal(result.json().options.rp.id, 'wallet.example.com')
  assert.equal(
    (await user.send('account/methods/finish', { setup: result.json().setup, credential: {} })).statusCode,
    400,
  )
  assert.equal((await user.ok('state')).user.methods.length, 0)
})

test('TOTP setup needs a valid code, login challenges never expose data, recovery codes are single-use and multi-factor removal requires step-up', async (t) => {
  const dir = fresh(),
    password = randomUUID()
  const app = await server(t, dir, password)
  const user = client(app, 'admin', password)
  await user.login()
  const setup = await user.ok('account/methods/start', {
    ticket: await user.ticket(),
    kind: 'totp',
    name: 'Personal phone',
  })
  assert.match(setup.qr, /^data:image\/png;base64,/)
  const otp = new TOTP({ secret: Secret.fromBase32(setup.secret) })
  const now = Math.floor(Date.now() / 30000) * 30000 + 5000
  const at = (i: number) => otp.generate({ timestamp: now + i * 30000 })
  const bad = Array.from({ length: 10 }, (_, i) => String(i).padStart(6, '0')).find(
    (c) => ![-1, 0, 1].map(at).includes(c),
  )
  assert.equal((await user.send('account/methods/finish', { setup: setup.setup, code: bad })).statusCode, 400)
  assert.equal((await user.ok('state')).user.methods.length, 0)
  const registered = await user.ok('account/methods/finish', { setup: setup.setup, code: at(0) })
  assert.equal(registered.user.methods.length, 1)
  assert.ok(!JSON.stringify(registered).includes(setup.secret))
  assert.ok(!readFileSync(join(dir, 'portfolio.enc')).includes(setup.secret))
  const other = client(app, 'admin', password)
  const challenge = (await other.login()).json()
  assert.equal(challenge.mfa, true)
  assert.equal(challenge.accounts, undefined)
  assert.equal((await other.send('state')).statusCode, 401)
  assert.equal((await other.login({ challenge: challenge.challenge, code: at(0) })).statusCode, 401)
  assert.equal((await other.login({ challenge: challenge.challenge, code: at(1) })).statusCode, 401)
  const proof = await user.verify()
  const { ticket } = await user.verify({ challenge: proof.challenge, code: at(1) })
  const { codes } = await user.ok('account/recovery', { ticket })
  assert.equal(new Set(codes).size, 8)
  assert.ok(!(await user.send('state')).body.includes(codes[0]))
  await app.close()
  const next = await server(t, dir, password)
  const login = client(next, 'admin', password)
  const mfa = (await login.login()).json()
  assert.equal(mfa.backup, true)
  const accepted = await login.login({ challenge: mfa.challenge, code: codes[0] })
  assert.equal(accepted.json().user.backups, 7)
  const again = client(next, 'admin', password)
  assert.equal(
    (await again.login({ challenge: (await again.login()).json().challenge, code: codes[0] })).statusCode,
    401,
  )
  const elevated = await login.verify({ challenge: (await login.verify()).challenge, code: codes[1] })
  const result = await login.ok('account/methods/remove', {
    ticket: elevated.ticket,
    id: registered.user.methods[0].id,
  })
  assert.equal(result.user.backups, 0)
  assert.equal((await again.login()).json().user.methods.length, 0)
})

test('Only opted-in owned artwork is selectable and old URLs stop resolving when ownership or visibility changes', async (t) => {
  const dir = fresh(),
    password = randomUUID()
  const store = openStore(dir, password)
  const p = {
    ...coin('Badge', 1, 'Solana'),
    assetClass: 'nft' as const,
    contract: 'B'.repeat(44),
    ...artwork('https://images.example.com/nft.png'),
  }
  store.save({
    ...store.read(),
    showNftArtwork: true,
    interval: 0,
    accounts: [
      {
        id: randomUUID(),
        network: 'solana',
        name: 'Private',
        warnings: [],
        positions: [p, { ...p, manual: true }, { ...p, quantity: 0 }],
      },
    ],
  })
  const app = await server(t, dir, password)
  const user = client(app, 'admin', password)
  await user.login()
  const list = await user.ok('account/nfts')
  assert.equal(list.length, 1)
  assert.ok(!JSON.stringify(list).includes('example.com'))
  const avatar = { nft: list[0].nft }
  const profile = await user.ok('account/profile', { username: 'admin', avatar })
  assert.deepEqual(profile.user.avatar, avatar)
  const peer = client(app, 'second', randomUUID())
  await peer.register()
  assert.equal((await peer.send('account/profile', { username: 'second', avatar })).statusCode, 400)
  assert.equal((await peer.send('account/art/' + avatar.nft)).statusCode, 404)
  for (const invalid of [
    { url: 'https://images.example.com' },
    { emoji: 'text' },
    { emoji: '🐙', url: 'data:test' },
  ])
    assert.equal((await user.send('account/profile', { username: 'admin', avatar: invalid })).statusCode, 400)
  await user.ok('settings', { interval: 0, showNftArtwork: false })
  assert.equal((await user.send('account/art/' + avatar.nft)).statusCode, 404)
  assert.equal((await user.ok('state')).user.avatar.emoji, '🌊')
})

test('A fresh or expired session cannot trigger automatic refresh. A signed-in account can', async (t) => {
  const dir = fresh(),
    password = randomUUID()
  const store = openStore(dir, password)
  store.save({
    ...store.read(),
    interval: 5,
    accounts: [
      {
        id: randomUUID(),
        network: 'bitcoin',
        name: 'Watch',
        address: 'bc1qsample',
        positions: [],
        warnings: [],
      },
    ],
  })
  store.close()
  const calls: AbortSignal[] = []
  t.mock.method(globalThis, 'fetch', (_url: string, opts: RequestInit) => {
    calls.push(opts.signal!)
    return new Promise((_, reject) =>
      opts.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
    )
  })
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  const app = await server(t, dir, password)
  const admin = client(app, 'admin', password)
  t.mock.timers.tick(330000)
  assert.equal(calls.length, 0)
  assert.equal((await admin.login()).statusCode, 200)
  t.mock.timers.tick(330000)
  await new Promise<void>((done) => setImmediate(done))
  assert.ok(calls.length > 0)
  const count = calls.length
  t.mock.timers.tick(12 * 3600_000)
  assert.equal((await admin.send('state')).statusCode, 401)
  assert.ok(calls.every((signal) => signal.aborted))
  t.mock.timers.tick(330000)
  assert.equal(calls.length, count)
})

test('Last logout cancels in-flight quote requests and stops fallback calls while another user stays connected', async (t) => {
  const dir = fresh(),
    password = randomUUID()
  const store = openStore(dir, password)
  store.save({
    ...store.read(),
    accounts: [
      {
        id: randomUUID(),
        network: 'bitcoin',
        warnings: [],
        name: 'Account',
        positions: [coin('BTC', 1, 'Bitcoin')],
      },
    ],
  })
  const requests: AbortSignal[] = []
  let resolve!: () => void
  const started = new Promise<void>((done) => {
    resolve = done
  })
  t.mock.method(globalThis, 'fetch', (_url: string, opts: RequestInit) => {
    const signal = opts.signal!
    requests.push(signal)
    resolve()
    return new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
    )
  })
  const app = await server(t, dir, password)
  const a = client(app, 'admin', password),
    b = client(app, 'admin', password),
    c = client(app, 'friend', randomUUID())
  assert.equal((await a.send('prices', {})).statusCode, 401)
  await a.login()
  await b.login()
  await c.register()
  assert.equal(requests.length, 0)
  const pending = a.send('prices', {})
  await started
  await b.ok('logout', {})
  assert.ok(!requests[0].aborted)
  const count = requests.length
  await a.ok('logout', {})
  assert.ok(requests.every((r) => r.aborted))
  await pending
  assert.equal(requests.length, count)
  assert.equal((await c.send('state')).statusCode, 200)
})
