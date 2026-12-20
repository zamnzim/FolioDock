import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeApp } from '../server/app.ts'
import { openStore } from '../server/store.ts'
import { client, seededApp } from './fixture.ts'
const fresh = () => mkdtempSync(join(tmpdir(), 'fd-new-'))
const code = (dir: string) => readFileSync(join(dir, 'setup-code'), 'utf8').trim()
const settings = { registration: 'invite', demo: true }

test('Server setup is owner-only, survives a restart, and can only be claimed once even with simultaneous submits', async (t) => {
  const dir = fresh(),
    password = randomUUID()
  const blank = await makeApp(dir)
  const secret = code(dir)
  await blank.close()
  const app = await makeApp(dir)
  t.after(() => app.close())
  assert.equal(code(dir), secret)
  const a = client(app, 'owner', password),
    b = client(app, 'other', password)
  const access = (await a.send('state')).json()
  assert.equal(access.setupRequired, true)
  assert.equal(access.demoAvailable, false)
  assert.ok(!JSON.stringify(access).includes(secret))
  assert.equal((await b.send('register', { username: 'other', password })).statusCode, 403)
  assert.equal((await b.login()).statusCode, 401)
  const data = { username: 'owner', password, settings, code: secret }
  assert.equal((await a.send('setup', { ...data, code: 'invalid' })).statusCode, 400)
  assert.equal((await a.send('setup', { ...data, password: 'short' })).statusCode, 400)
  assert.ok(!existsSync(join(dir, 'portfolio.enc')))
  const attempts = await Promise.all([a.send('setup', data), b.send('setup', { ...data, username: 'other' })])
  const winner = attempts.filter((r) => r.statusCode === 200)
  assert.equal(winner.length, 1)
  const owner = winner[0].json().user
  assert.equal(owner.admin, true)
  assert.ok(!existsSync(join(dir, 'setup-code')))
  assert.ok(!existsSync(join(dir, 'access-code')))
  await app.close()
  const again = await makeApp(dir)
  t.after(() => again.close())
  const next = client(again, owner.username, password)
  const view = (await next.send('state')).json()
  assert.equal(view.setupRequired, false)
  assert.equal(view.demoAvailable, true)
  assert.equal(view.registration, 'invite')
  assert.equal((await next.send('setup', data)).statusCode, 403)
  assert.equal((await next.login()).json().user.admin, true)
  assert.deepEqual((await next.ok('users')).users, [owner.username])
})

test('A renamed 0.10 admin skips setup with no environment password. Damaged data never exposes setup', async (t) => {
  const dir = fresh(),
    password = randomUUID()
  const store = openStore(dir, password)
  store.save({ ...store.read(), keys: { Helius: { key: 'example-only' } } })
  store.close()
  writeFileSync(
    join(dir, 'users.json'),
    JSON.stringify({ version: 1, configured: true, users: [{ id: 'admin', username: 'skipper' }] }),
  )
  const app = await makeApp(dir)
  t.after(() => app.close())
  const a = client(app, 'skipper', password)
  const access = (await a.send('state')).json()
  assert.deepEqual([access.registration, access.demoAvailable, access.setupRequired], ['open', false, false])
  assert.equal((await a.send('setup', {})).statusCode, 403)
  assert.deepEqual((await a.login()).json().keys, ['Helius'])
  assert.equal((await a.ok('server')).demo, false)
  assert.ok(!existsSync(join(dir, 'setup-code')))
  const damaged = fresh()
  writeFileSync(join(damaged, 'users.json'), JSON.stringify({ version: 1, users: [] }))
  await assert.rejects(makeApp(damaged), /administrator data/)
  assert.ok(!existsSync(join(damaged, 'setup-code')))
})

test('Admin-only settings and invitation digests persist. Multiple people cannot redeem one invitation', async (t) => {
  const dir = fresh(),
    password = randomUUID()
  const first = await seededApp(dir, password)
  const admin = client(first, 'admin', password),
    peer = client(first, 'guest', randomUUID())
  await admin.login()
  await peer.register()
  assert.equal((await peer.send('server')).statusCode, 403)
  assert.equal((await peer.send('server', { action: 'invite', ticket: await peer.ticket() })).statusCode, 403)
  assert.equal(
    (await admin.send('server', { action: 'save', settings, ticket: 'incorrect' })).statusCode,
    400,
  )
  await admin.ok('server', { action: 'save', settings, ticket: await admin.ticket() })
  const originalOrigin = process.env.FOLIODOCK_ORIGIN
  process.env.FOLIODOCK_ORIGIN = 'https://public.example.org:8443/'
  let invitation
  try {
    invitation = await admin.ok('server', { action: 'invite', ticket: await admin.ticket() })
    assert.equal(invitation.inviteOrigin, 'https://public.example.org:8443')
  } finally {
    if (originalOrigin === undefined) delete process.env.FOLIODOCK_ORIGIN
    else process.env.FOLIODOCK_ORIGIN = originalOrigin
  }
  const code = invitation.code
  assert.ok(code.length >= 32)
  assert.ok(!readFileSync(join(dir, 'users.json'), 'utf8').includes(code))
  assert.ok(!(await admin.send('server')).body.includes(code))
  await first.close()
  const app = await makeApp(dir)
  t.after(() => app.close())
  const a = client(app, 'alpha', password),
    b = client(app, 'beta', password)
  assert.equal((await a.send('register', { username: 'alpha', password })).statusCode, 400)
  assert.equal((await a.send('register', { username: 'admin', password, invite: code })).statusCode, 400)
  const result = await Promise.all([
    a.send('register', { username: 'alpha', password, invite: code }),
    b.send('register', { username: 'beta', password, invite: code }),
  ])
  assert.deepEqual(result.map((r) => r.statusCode).sort(), [200, 400])
  assert.equal(result.find((r) => r.statusCode === 200)!.json().user.admin, false)
  const owner = client(app, 'admin', password)
  await owner.login()
  assert.equal((await owner.ok('server')).invites.length, 0)
  assert.equal((await owner.ok('users')).users.length, 3)
  await owner.ok('server', {
    action: 'save',
    settings: { registration: 'closed', demo: false },
    ticket: await owner.ticket(),
  })
  const unauth = client(app, 'anon', randomUUID())
  assert.equal((await unauth.send('register', { username: 'anon', password, invite: code })).statusCode, 403)
  assert.equal((await unauth.send('state')).json().demoAvailable, false)
})

test('Revoked, expired and disabled invites stay invalid. Closed registration still permits existing logins', async (t) => {
  const password = randomUUID(),
    app = await seededApp(fresh(), password)
  t.after(() => app.close())
  const a = client(app, 'admin', password),
    guest = client(app, 'guest', password)
  const save = async (registration: string) =>
    a.ok('server', { action: 'save', settings: { ...settings, registration }, ticket: await a.ticket() })
  const issue = async () => a.ok('server', { action: 'invite', ticket: await a.ticket() })
  const redeem = (invite: string) => guest.send('register', { username: 'guest', password, invite })
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await a.login()
  await save('invite')
  const first = await issue()
  await a.ok('server', { action: 'revoke', id: first.id, ticket: await a.ticket() })
  assert.equal((await redeem(first.code)).statusCode, 400)
  const second = await issue()
  await save('closed')
  assert.equal((await redeem(second.code)).statusCode, 403)
  await save('invite')
  assert.equal((await redeem(second.code)).statusCode, 400)
  const last = await issue()
  t.mock.timers.tick(8 * 86400000)
  assert.equal((await redeem(last.code)).statusCode, 400)
  await a.login()
  assert.equal((await a.ok('server')).invites.length, 0)
  await save('open')
  assert.equal((await guest.register()).user.admin, false)
  await save('closed')
  assert.equal((await client(app, 'guest', password).login()).statusCode, 200)
})
