import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID, randomBytes, scryptSync, createCipheriv } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeApp } from '../server/app.ts'
import { openStore, record, type State } from '../server/store.ts'
import { coin } from '../server/providers.ts'

const setup = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-multi-')),
    password = randomUUID()
  return { dir, password, app: await makeApp(dir, password) }
}
function client(app: Awaited<ReturnType<typeof makeApp>>) {
  let cookie = ''
  const request = (path: string, payload?: object, portfolio?: string) =>
    app.inject({
      method: payload ? 'POST' : 'GET',
      url: '/api/' + path,
      headers: { cookie, 'x-foliodock': '1', ...(portfolio ? { 'x-foliodock-portfolio': portfolio } : {}) },
      payload,
    })
  async function login(password: string) {
    const response = await request('login', { username: 'admin', password })
    assert.equal(response.statusCode, 200)
    cookie = 'fd=' + response.cookies[0].value
    return response.json()
  }
  return { request, login }
}
const sample = (): State => ({
  interval: 0,
  history: [],
  keys: { Helius: { key: 'private-credential' } },
  minimumUsd: 0.1,
  accounts: [
    {
      name: 'Retained wallet',
      id: randomUUID(),
      network: 'solana',
      manualOnly: true,
      warnings: [],
      positions: [{ ...coin('SOL', 3, 'Solana'), manual: true, price: 105 }],
    },
  ],
})

test('The first successful unlock retires the demo on every browser and after restart', async (t) => {
  const { app, dir, password } = await setup()
  const a = client(app),
    b = client(app)
  assert.equal((await a.request('state')).json().demoAvailable, true)
  assert.equal((await a.request('portfolios', { name: 'New' })).statusCode, 401)
  assert.equal((await a.request('login', { username: 'admin', password: 'invalid' })).statusCode, 401)
  assert.equal((await a.request('state')).json().demoAvailable, true)
  const view = await a.login(password)
  assert.equal(view.accounts.length, 0)
  assert.deepEqual(view.portfolios, [{ id: view.portfolioId, name: 'My portfolio', accounts: 0 }])
  assert.equal((await b.request('state')).json().demoAvailable, false)
  await a.request('logout', {})
  assert.equal((await a.request('state')).json().demoAvailable, false)
  await app.close()
  const restarted = await makeApp(dir, password)
  t.after(() => restarted.close())
  const locked = await restarted.inject('/api/state')
  assert.equal(locked.statusCode, 401)
  assert.equal(locked.json().demoAvailable, false)
  assert.ok(!locked.body.includes(view.portfolioId))
})

test('Encrypted single-portfolio upgrade preserves the original state and unique IDs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-old-')),
    password = randomUUID()
  const old = sample()
  record(old)
  // Write the on-disk representation from 0.4.x.
  const salt = randomBytes(16),
    iv = randomBytes(12)
  const key = scryptSync(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 })
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(old)), cipher.final()])
  writeFileSync(join(dir, 'portfolio.enc'), Buffer.concat([salt, iv, cipher.getAuthTag(), body]))
  const store = openStore(dir, password)
  assert.equal(store.configured(), true)
  const first = store.active()
  assert.equal(store.read().accounts[0].name, 'Retained wallet')
  assert.equal(store.read().history[0].values[old.accounts[0].id], 315)
  assert.equal(store.read().keys.Helius?.key, 'private-credential')
  const second = store.create('Trading')
  const after = openStore(dir, password)
  assert.equal(after.active(), second)
  assert.equal(after.list()[0].id, first)
  assert.equal(after.read(first).minimumUsd, 0.1)
  assert.equal(after.read(first).keys.Helius?.key, 'private-credential')
  assert.deepEqual(after.read().accounts, [])
  assert.deepEqual(after.read().keys, {})
  const bytes = readFileSync(join(dir, 'portfolio.enc'))
  for (const privateValue of ['Retained wallet', 'Trading', 'private-credential'])
    assert.ok(!bytes.includes(privateValue))
})

test('Portfolio selection isolates keys, wallets, history, settings and edits across sessions and tabs', async (t) => {
  const { app, dir, password } = await setup()
  t.after(() => app.close())
  const a = client(app),
    b = client(app)
  const first = (await a.login(password)).portfolioId
  await b.login(password)
  const wallet = { name: 'Long term', network: 'evm', address: '0x' + 'f'.repeat(40), manualOnly: true }
  const account = (await a.request('wallets', wallet)).json().accounts[0].id
  await new Promise((r) => setImmediate(r))
  await a.request('positions', { account, symbol: 'ETH', quantity: 2, price: 100 })
  await a.request('keys', { provider: 'Helius', key: 'private-credential' })
  await a.request('settings', { interval: 0, minimumUsd: 0.1, includeNfts: true })
  const created = await a.request('portfolios', { name: ' Trading ' })
  assert.equal(created.statusCode, 200)
  assert.ok(!created.body.includes('private-credential') && !created.body.includes('Long term'))
  const view = created.json(),
    second = view.portfolioId
  assert.notEqual(first, second)
  assert.equal(view.portfolios[1].name, 'Trading')
  assert.deepEqual(
    [view.accounts, view.keys, view.history, view.minimumUsd, view.includeNfts],
    [[], [], [], 0, false],
  )
  assert.equal((await a.request('portfolios', { name: 'TRADING' })).statusCode, 400)
  assert.equal((await a.request('portfolios', { name: '  ' })).statusCode, 400)
  assert.equal((await a.request('portfolios/switch', { id: randomUUID() })).statusCode, 400)
  assert.equal(
    (await a.request('positions', { account, symbol: 'ETH', quantity: 1, price: 500 })).statusCode,
    400,
  )
  assert.equal((await a.request('wallets', wallet)).statusCode, 200)
  await new Promise((r) => setImmediate(r))
  assert.equal((await a.request('wallets', wallet)).statusCode, 400)
  assert.equal((await a.request('wallets', { ...wallet, network: 'robinhood' })).statusCode, 400)
  const manual = await a.request('wallets', { ...wallet, network: 'velas_evm', manualOnly: false })
  assert.equal(manual.statusCode, 200)
  assert.equal(manual.json().accounts.at(-1).manualOnly, true)
  await new Promise((r) => setImmediate(r))
  assert.equal((await b.request('state')).json().portfolioId, first)
  const otherTab = await a.request('settings', { interval: 15, minimumUsd: 10 }, first)
  assert.equal(otherTab.json().portfolioId, first)
  assert.equal((await a.request('state')).json().minimumUsd, 0)
  const restored = (await a.request('portfolios/switch', { id: first })).json()
  assert.deepEqual(restored.keys, ['Helius'])
  assert.equal(restored.minimumUsd, 10)
  assert.equal(restored.history.at(-1).values[account], 200)
  assert.equal((await a.request('portfolios/rename', { id: first, name: 'Savings' })).statusCode, 200)
  assert.equal((await a.request('portfolios/remove', { id: second, name: 'Trading' })).statusCode, 400)
  assert.equal((await a.request('portfolios/remove', { id: second, name: 'Wrong' }, second)).statusCode, 400)
  assert.equal(
    (await a.request('portfolios/remove', { id: second, name: 'Trading' }, second)).json().portfolioId,
    first,
  )
  assert.equal((await a.request('settings', { interval: 5 }, second)).statusCode, 409)
  assert.equal((await a.request('portfolios/remove', { id: first, name: 'Savings' })).statusCode, 400)
  const disk = openStore(dir, password)
  assert.equal(disk.read().interval, 15)
  assert.equal(disk.list()[0].name, 'Savings')
})

test('A slow quote refresh cannot move between portfolios or replace newly saved settings', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-quotes-')),
    password = randomUUID()
  const store = openStore(dir, password)
  const data = sample()
  data.accounts[0].positions = [coin('BTC', 2, 'Coinbase')]
  data.accounts[0].updated = Date.now()
  store.save(data)
  const app = await makeApp(dir, password)
  t.after(() => app.close())
  const a = client(app)
  const first = (await a.login(password)).portfolioId
  let start!: () => void, release!: () => void
  const pending = new Promise<void>((resolve) => {
      release = resolve
    }),
    started = new Promise<void>((resolve) => {
      start = resolve
    })
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    start()
    await pending
    return Response.json(
      url.includes('market/products')
        ? { products: [{ product_id: 'BTC-USD', price: '50' }] }
        : { result: {} },
    )
  })
  const old = a.request('prices', {}, first).then((r) => r.json())
  await started
  const second = (await a.request('portfolios', { name: 'Secondary' })).json().portfolioId
  await a.request('settings', { interval: 0, minimumUsd: 7 }, second)
  release()
  const finished = await old
  assert.equal(finished.portfolioId, first)
  assert.equal(finished.accounts[0].positions[0].price, 50)
  const latest = (await a.request('state')).json()
  assert.equal(latest.portfolioId, second)
  assert.equal(latest.minimumUsd, 7)
  assert.deepEqual(latest.history, [])
  assert.equal((await a.request('state', undefined, first)).json().accounts[0].positions[0].price, 50)
})
