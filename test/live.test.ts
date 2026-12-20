import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { seededApp } from './fixture.ts'
import { livePrices } from '../server/live.ts'
import { openStore, record, type State } from '../server/store.ts'
import { coin, prices } from '../server/providers.ts'
import { historyValue } from '../shared/model.ts'

const portfolio = (): State => ({
  keys: { Coinbase: { key: 'private-key' }, Kraken: { key: 'private-key' } },
  interval: 0,
  minimumUsd: 0.1,
  history: [],
  accounts: [
    {
      id: 'example',
      network: 'Coinbase',
      exchange: 'Coinbase',
      name: 'Test',
      warnings: [],
      updated: Date.now(),
      positions: [
        { ...coin('BTC', 2, 'Coinbase'), price: 30 },
        { ...coin('BTC', 1, 'Coinbase'), price: 10, manual: true, id: 'manual' },
        { ...coin('ETH', 0.001, 'Coinbase'), price: 1 },
        { ...coin('USD', 0.02, 'Coinbase') },
        { ...coin('NFT', 1, 'Solana'), assetClass: 'nft', price: 0.02, id: 'nft' },
        { ...coin('BADGE', 1, 'Solana'), assetClass: 'nft', price: null },
      ],
    },
  ],
})
test('Live quotes share public requests and recalculate holdings, cutoffs and history without a balance sync', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-live-'))
  const password = randomUUID()
  const state = portfolio()
  record(state)
  const lastSync = state.accounts[0].updated
  openStore(dir, password).save(state)
  const app = await seededApp(dir, password)
  t.after(() => app.close())
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    calls.push(input + JSON.stringify(init.headers))
    if (input.includes('market/products'))
      return Response.json({
        products: [{ product_id: 'BTC-USD', price: '45', price_percentage_change_24h: '1.2' }],
      })
    if (input.endsWith('/Ticker'))
      return Response.json({ result: { XETHZUSD: { c: ['150'] }, XXBTZUSD: { c: ['46'] } } })
    return new Response(null, { status: 500 })
  })
  const post = (endpoint: string, payload = {}, cookie = '') =>
    app.inject({ url: '/api/' + endpoint, method: 'POST', payload, headers: { 'x-foliodock': '1', cookie } })
  assert.equal((await app.inject('/api/stream')).statusCode, 401)
  assert.equal((await post('prices')).statusCode, 401)
  assert.equal(calls.length, 0)
  const login = await post('login', { username: 'admin', password })
  const cookie = 'fd=' + login.cookies[0].value
  assert.equal(login.json().accounts[0].positions.length, 4)
  const results = await Promise.all([post('prices', {}, cookie), post('prices', {}, cookie)])
  for (const res of results) {
    assert.equal(res.statusCode, 200)
    const view = res.json()
    assert.ok(view.pricesUpdated)
    assert.equal(view.accounts[0].updated, lastSync)
    const [btc, manual, eth, art, pass] = view.accounts[0].positions
    assert.deepEqual([btc.price, btc.change, btc.priceSource], [45, 1.2, 'Coinbase'])
    assert.equal(btc.market, 'Coinbase:BTC')
    assert.equal(eth.market, 'Kraken:ETH')
    assert.equal(manual.market, undefined)
    assert.equal(manual.price, 10)
    assert.deepEqual([eth.price, eth.priceSource], [150, 'Kraken'])
    assert.equal(art.price, 0.02)
    assert.equal(pass.price, null)
    assert.equal(historyValue(view.history.at(-1), 'example', false), 100.15)
    assert.ok(Math.abs(historyValue(view.history.at(-1), 'example', true) - 100.17) < 1e-8)
    assert.ok(!res.body.includes('private-key'))
  }
  assert.equal((await post('prices', {}, cookie)).json().pricesUpdated, results[0].json().pricesUpdated)
  assert.equal(calls.length, 2)
  assert.ok(calls.every((s) => !s.includes('private-key') && !s.includes('accounts')))
  assert.equal(openStore(dir, password).read().accounts[0].positions[0].price, 30)
})
test('Live updates retain quotes during outages and cannot undo a portfolio edit', async (t) => {
  const state = portfolio()
  const live = livePrices(new Map())
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    return new Response(null, { status: 429 })
  })
  const edit = { ...state, accounts: [] }
  await Promise.all([live.refresh(state), live.refresh(state)])
  assert.equal(live.read(edit), edit)
  const view = live.read(state)
  assert.equal(view.pricesUpdated, undefined)
  assert.equal(view.accounts[0].positions[0].price, 30)
  assert.match(view.health!['Coinbase prices'].error!, /429/)
  assert.ok(calls.every((url) => /api\.(coinbase|kraken)\.com/.test(url)))
})
test('An exchange-covered token skips secondary providers and unmatched quotes fail over without retrying throttled keys', async (t) => {
  const calls: URL[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input)
    calls.push(url)
    if (url.pathname.endsWith('products'))
      return Response.json({ products: [{ product_id: 'SOL-USD', price: 180 }] })
    if (url.hostname === 'api.coingecko.com') return new Response(null, { status: 429 })
    if (url.hostname === 'coins.llama.fi') return Response.json({ coins: { 'coingecko:near': { price: 4 } } })
    return Response.json({})
  })
  const sol = coin('SOL', 1, 'Solana'),
    near = coin('NEAR', 1, 'Near')
  const cache = new Map()
  await prices([sol, near], { CoinGecko: { key: 'demo' } }, cache)
  assert.deepEqual([sol.price, near.price], [180, 4])
  assert.equal(calls.filter((u) => u.hostname === 'api.coingecko.com').length, 1)
  assert.equal(calls.find((u) => u.hostname === 'api.coingecko.com')?.searchParams.get('ids'), 'near')
  assert.equal(calls.find((u) => u.hostname === 'coins.llama.fi')?.pathname, '/prices/current/coingecko:near')
  const again = coin('SOL', 1, 'Solana')
  const before = calls.length
  await prices([again], {}, cache)
  assert.equal(again.price, 180)
  assert.equal(calls.length, before)
})
