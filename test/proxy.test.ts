import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import dns from 'node:dns/promises'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { client, seededApp } from './fixture.ts'
import { makeApp } from '../server/app.ts'
import { openStore } from '../server/store.ts'
import { normalizeProxy } from '../server/proxy.ts'
import { lifetime, portfolioFetch, portfolioSocket } from '../server/access.ts'
import { request, coin } from '../server/providers.ts'
import { tokenImage } from '../server/tokens.ts'
import { nftImage, artwork } from '../server/artwork.ts'

async function relay(t: TestContext) {
  const connections: { target?: string; authorization?: string }[] = []
  const proxy = createServer()
  proxy.on('connect', (req, socket) => {
    connections.push({ target: req.url, authorization: req.headers['proxy-authorization'] })
    socket.end('HTTP/1.1 502 Offline\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const addr = proxy.address()
  assert.ok(addr && typeof addr === 'object')
  const url = 'http://127.0.0.1:' + addr.port
  const before = process.env.FOLIODOCK_TRUSTED_PROXIES
  process.env.FOLIODOCK_TRUSTED_PROXIES = url
  t.after(() => {
    if (before === undefined) delete process.env.FOLIODOCK_TRUSTED_PROXIES
    else process.env.FOLIODOCK_TRUSTED_PROXIES = before
    proxy.close()
  })
  return { url, connections }
}

test('Proxy origins reject local addresses, credentials in URLs, redirects to paths and mixed DNS answers', async (t) => {
  for (const url of [
    'http://127.0.0.1:1080',
    'http://[::1]:8888',
    'http://localhost:8080',
    'http://internal',
    'ftp://example.org',
    'https://user:secret@host.example',
    'http://10.0.0.1:8888',
    'http://169.254.169.254',
    'https://example.org/search',
    'http://[::ffff:7f00:1]',
  ]) {
    assert.throws(() => normalizeProxy({ url }))
  }
  assert.equal(
    normalizeProxy({ url: 'https://proxy.example.com:9443/' }).url,
    'https://proxy.example.com:9443',
  )
  const scope = lifetime({ url: 'http://mixed.example.org:8888' })
  t.after(() => scope.close())
  const lookup = t.mock.method(dns, 'lookup', async () => [
    { address: '1.1.1.1', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ])
  await assert.rejects(
    scope.run(() => portfolioFetch('https://example.org', { signal: AbortSignal.timeout(2500) })),
  )
  assert.ok(lookup.mock.callCount() > 0)
})

test('One encrypted proxy covers every portfolio, survives restart and never routes another account through it', async (t) => {
  const { url, connections } = await relay(t)
  const dir = mkdtempSync(join(tmpdir(), 'fd-proxy-')),
    password = randomUUID()
  const seed = openStore(dir, password)
  seed.save({
    ...seed.read(),
    accounts: [
      {
        name: 'Offline BTC',
        network: 'bitcoin',
        id: randomUUID(),
        positions: [coin('BTC', 1, 'Bitcoin')],
        warnings: [],
      },
    ],
  })
  seed.close()
  const app = await seededApp(dir, password)
  t.after(() => app.close())
  const admin = client(app, 'admin', password),
    other = client(app, 'peer', randomUUID())
  await admin.login()
  await other.register()
  const proxy = { url, username: 'private-user', password: 'private-proxy-password' }
  assert.equal((await admin.send('account/proxy', { proxy, ticket: 'bad' })).statusCode, 400)
  const result = await admin.ok('account/proxy', { proxy, ticket: await admin.ticket() })
  assert.deepEqual(result.user.proxy, { url, authenticated: true })
  assert.ok(
    !JSON.stringify(result).includes(proxy.password) && !JSON.stringify(result).includes(proxy.username),
  )
  assert.ok(!readFileSync(join(dir, 'users.json'), 'utf8').includes(url))
  assert.ok(!readFileSync(join(dir, 'portfolio.enc')).includes(proxy.password))
  assert.equal((await other.ok('state')).user.proxy, undefined)
  assert.equal((await other.send('account/proxy/test', {})).statusCode, 400)
  assert.equal(connections.length, 0)
  const direct = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('unexpected direct request')
  })
  await admin.ok('prices', {})
  assert.equal(direct.mock.callCount(), 0)
  assert.ok(connections.some((c) => c.target?.includes('coinbase') || c.target?.includes('kraken')))
  const second = await admin.ok('portfolios', { name: 'Also private' })
  assert.equal(second.user.proxy.url, url)
  const count = connections.length
  assert.equal((await admin.send('account/proxy/test', {})).statusCode, 400)
  assert.ok(connections.length > count)
  await app.close()
  const reboot = await makeApp(dir)
  t.after(() => reboot.close())
  const user = client(reboot, 'admin', password)
  assert.equal((await user.login()).json().user.proxy.url, url)
  assert.equal((await user.send('account/proxy/test', {})).statusCode, 400)
  const expected = 'Basic ' + Buffer.from(proxy.username + ':' + proxy.password).toString('base64')
  assert.ok(connections.every((c) => c.authorization === expected))
  assert.equal(
    (await user.ok('account/proxy', { ticket: await user.ticket(), proxy: null })).user.proxy,
    undefined,
  )
  assert.equal(direct.mock.callCount(), 0)
})

test('Provider, icon, pinned artwork and WebSocket tunnels fail closed and are cancelled with the session', async (t) => {
  const { url, connections } = await relay(t)
  const life = lifetime({ url })
  t.after(() => life.close())
  const direct = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('unexpected direct request')
  })
  t.mock.method(dns, 'lookup', async () => [{ address: '1.1.1.1', family: 4 }])
  await life.run(async () => {
    await assert.rejects(request('https://api.kraken.com/0/public/Time'))
    await assert.rejects(tokenImage('kraken/eth'))
    const item = artwork('https://art.example.com/token.jpg')
    await nftImage(item.logo!, item.artUrl).catch(() => undefined)
    const socket = portfolioSocket('wss://ws.kraken.com/v2')
    await new Promise<void>((resolve, reject) => {
      const expired = setTimeout(() => reject(Error('socket timeout')), 3500)
      socket.onerror = () => {
        clearTimeout(expired)
        resolve()
      }
    })
    socket.close()
    life.close()
    assert.throws(() => portfolioFetch('https://example.com', {}))
  })
  assert.equal(direct.mock.callCount(), 0)
  const hosts = connections.map((c) => c.target)
  for (const expected of ['api.kraken.com:443', 'assets.kraken.com:443', '1.1.1.1:443', 'ws.kraken.com:443'])
    assert.ok(hosts.includes(expected), JSON.stringify(hosts))
})
