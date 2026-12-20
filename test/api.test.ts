import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeApp } from '../server/app.ts'
import { seededApp } from './fixture.ts'
import { openStore } from '../server/store.ts'

test('Private workspace, address validation, manual DeFi, encryption and persistence', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-api-')),
    password = randomUUID()
  const app = await seededApp(dir, password)
  t.after(() => app.close())
  const headers = { 'x-foliodock': '1' }
  const post = (endpoint: string, payload: object, cookie = '') =>
    app.inject({ url: '/api/' + endpoint, method: 'POST', headers: { ...headers, cookie }, payload })
  assert.equal((await app.inject('/api/health')).statusCode, 200)
  assert.equal((await app.inject('/api/state')).statusCode, 401)
  assert.equal((await post('sync', {})).statusCode, 401)
  assert.equal(
    (await app.inject({ url: '/api/login', method: 'POST', payload: { username: 'admin', password } }))
      .statusCode,
    403,
  )
  assert.equal((await post('login', { username: 'admin', password: 'invalid' })).statusCode, 401)
  const login = await post('login', { username: 'admin', password })
  assert.equal(login.statusCode, 200)
  assert.match(login.headers['set-cookie'] as string, /HttpOnly/)
  assert.match(login.headers['set-cookie'] as string, /SameSite=Strict/)
  const cookie = 'fd=' + login.cookies[0].value
  const state = () => app.inject({ url: '/api/state', headers: { cookie } })
  assert.equal((await state()).headers['cache-control'], 'no-store')
  const save = (path: string, body: object) => post(path, body, cookie)
  const secret = randomUUID()
  const key = await save('keys', { provider: 'Helius', key: secret })
  assert.ok(!key.body.includes(secret))
  assert.deepEqual(key.json().keys, ['Helius'])
  assert.equal((await save('keys', { provider: '__proto__', key: 'malformed' })).statusCode, 400)
  assert.equal((await save('exchanges', { name: 'exchange', exchange: 'Kraken' })).statusCode, 400)
  const w = { name: 'test wallet', network: 'evm', address: '0x' + 'a'.repeat(40), manualOnly: true }
  for (const address of ['bad', '0x123', '../something', 'a b c'])
    assert.equal((await save('wallets', { ...w, address })).statusCode, 400)
  assert.equal((await save('wallets', { ...w, network: 'solana', address: 'ABCD' })).statusCode, 400)
  const add = await save('wallets', w)
  assert.equal(add.statusCode, 200)
  const account = add.json().accounts[0].id
  await new Promise((r) => setImmediate(r))
  assert.equal((await save('wallets', { ...w, network: 'ethereum' })).statusCode, 400)
  const body = { account, quantity: 2, price: 100, symbol: 'SOL', protocol: 'Example', category: 'Liquidity' }
  const position = (await save('positions', body)).json()
  assert.equal(position.history.at(-1).values[account], 200)
  assert.equal(position.history.at(-1).defi[account], 200)
  const id = position.accounts[0].positions[0].id
  const changed = (await save('positions', { ...body, id, quantity: -1 })).json()
  assert.equal(changed.history.at(-1).values[account], -100)
  const encrypted = readFileSync(join(dir, 'portfolio.enc'))
  assert.ok(!encrypted.includes(secret) && !encrypted.includes(w.address))
  assert.throws(() => openStore(dir, 'wrong password here'), /unlock/)
  const saved = openStore(dir, password).read()
  assert.equal(saved.keys.Helius?.key, secret)
  assert.equal(saved.accounts[0].positions[0].quantity, -1)
  assert.equal((await save('positions/remove', { account, id })).json().accounts[0].positions.length, 0)
  assert.equal((await save('accounts/rename', { id: account, name: 'New' })).json().accounts[0].name, 'New')
  assert.deepEqual((await save('accounts/remove', { id: account })).json().history, [])
  assert.deepEqual((await save('keys/remove', { provider: 'Helius' })).json().keys, [])
  const xpub =
    'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ'
  const watch = { ...w, network: 'bitcoin', address: xpub, bitcoinType: 'taproot' }
  assert.equal((await save('wallets', { ...watch, address: 'xprv' + xpub.slice(4) })).statusCode, 400)
  assert.equal((await save('wallets', watch)).json().accounts[0].bitcoinType, 'taproot')
  await new Promise((r) => setImmediate(r))
  assert.equal((await save('wallets', watch)).statusCode, 400)
  for (const [network, address] of [
    ['near', 'AB'.repeat(32)],
    ['near', 'my-account.near'],
    ['cardano', '00'.repeat(28)],
    ['sui', '0x' + 'a'.repeat(64)],
    ['aptos', '0x' + '1'.repeat(64)],
  ]) {
    assert.equal((await save('wallets', { ...w, network, address })).statusCode, 200)
    await new Promise((r) => setImmediate(r))
  }
  assert.equal((await save('wallets', { ...w, network: 'near', address: 'ab'.repeat(32) })).statusCode, 400)
  assert.equal((await save('wallets', { ...w, network: 'other', address: 'ab'.repeat(32) })).statusCode, 400)
  assert.ok(!readFileSync(join(dir, 'portfolio.enc')).includes(xpub))
  assert.equal((await save('logout', {})).statusCode, 200)
  assert.equal((await state()).statusCode, 401)
})

test('A fresh volume starts setup without generating an administrator password', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-init-'))
  const app = await makeApp(dir)
  t.after(() => app.close())
  assert.equal((await app.inject('/api/state')).json().setupRequired, true)
  assert.throws(() => readFileSync(join(dir, 'access-code')))
  assert.throws(() => readFileSync(join(dir, 'portfolio.enc')))
})
