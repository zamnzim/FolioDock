import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { coin, prices } from '../server/providers.ts'
import { monitor } from '../server/health.ts'
import { livePrices } from '../server/live.ts'
import { openStore, record, refresh, type State } from '../server/store.ts'
import { stocks } from '../server/tokens.ts'
import { stockMint } from '../server/xstocks.ts'
import deployments from '../server/xstocks-evm.json' with { type: 'json' }
import { dailyPnL, day, snapshot, stockPriceSource, sum, type Position } from '../shared/model.ts'
import { assets } from '../src/format.ts'

const vxus = 'XsLT5v4DAd1kwViPQh3SZiT5kzJfNLxzJxJN1dySZTe'
const evm = '0x91ea54a8a5426c0a0bea55968dd71abce7b92751'
const price = 77.139
const swap = 1629.6123910899628
const change = 1975.802574405438
const multiplier = 1.016810934720936
const row = {
  usdPrice: swap,
  priceChange24h: change,
  stockData: { id: 'xstocks', price },
  scaledUiConfig: {
    multiplier: 1.003137202554,
    newMultiplier: multiplier,
    newMultiplierEffectiveAt: '2020-01-01T00:00:00Z',
    usdPricePrescaled: 1657.007698617,
  },
}
function position(chain = 'Solana'): Position {
  return {
    ...coin('VXUSx', 2, chain),
    assetClass: 'stock',
    id: 'VXUSx.T',
    price: swap,
    change,
    priceSource: 'Jupiter',
    contract: chain === 'Solana' ? vxus : chain === 'Kraken' ? undefined : evm,
  }
}
function portfolio(...positions: Position[]): State {
  return {
    accounts: [
      {
        id: 'account',
        name: 'Stocks',
        network: 'Kraken',
        exchange: 'Kraken',
        positions,
        warnings: [],
        updated: Date.now(),
      },
    ],
    keys: { Kraken: { key: 'fake', secret: 'ZmFrZQ==' } },
    interval: 0,
    history: [],
  }
}
function mock(t: TestContext, get: () => unknown) {
  const calls: URL[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const u = new URL(input)
    calls.push(u)
    if (u.pathname.endsWith('/Balance')) return Response.json({ result: { 'VXUSx.T': '2' } })
    if (u.pathname === '/price/v3') {
      if (new Headers(init.headers).has('API-Key')) throw Error('Unexpected private credentials')
      const item = get()
      if (item instanceof Response) return item
      return Response.json({ [vxus]: item })
    }
    return Response.json({ result: { VXUSxUSD: { c: ['1500'] } } })
  })
  return calls
}

test('A single Jupiter reference values VXUSx across Solana, Kraken, EVM and pool components, without swap changes', async (t) => {
  const calls = mock(t, () => row)
  const sol = position()
  const raw = { ...sol, quantity: 1, rawQuantity: 1 }
  const kraken = position('Kraken')
  const ethereum = position('Ethereum')
  const manual = { ...kraken, price: 31, manual: true }
  const pool: Position = {
    ...coin('LP', 1, 'Ethereum'),
    price: swap,
    protocol: 'Uniswap',
    pool: [{ role: 'deposit', quantity: 1, symbol: 'VXUSx', contract: evm, price: swap }],
  }
  const ps = [sol, raw, kraken, ethereum, pool, manual]
  await prices(ps, {})
  assert.deepEqual(
    calls.map((u) => u.href),
    ['https://api.jup.ag/price/v3?ids=' + vxus],
  )
  for (const p of [sol, raw, kraken, ethereum]) {
    assert.equal(p.price, price)
    assert.equal(p.priceSource, 'Jupiter stock reference')
    assert.equal(p.change, undefined)
  }
  assert.equal(dailyPnL([sol, kraken, ethereum]).covered, 0)
  assert.equal(raw.quantity, multiplier)
  assert.equal(raw.rawQuantity, undefined)
  assert.equal(sol.quantity, 2)
  assert.equal(ethereum.quantity, 2)
  assert.equal(manual.price, 31)
  assert.equal(pool.pool![0].price, price)
  assert.equal(pool.price, price)
  assert.ok(Math.abs(sum(ps) - (price * (7 + multiplier) + 62)) < 1e-9)
})

test('Every catalogued xStock resolves to a canonical mint. On-chain symbols alone are insufficient', () => {
  const bySymbol = new Map([...stocks].map(([mint, [symbol]]) => [symbol, mint]))
  for (const [mint, [symbol]] of stocks) {
    assert.equal(stockMint({ chain: 'Solana', contract: mint, symbol: 'spoof' }), mint)
    assert.equal(stockMint({ chain: 'Kraken', symbol }), mint)
  }
  for (const [contract, [symbol, ids]] of Object.entries(deployments) as [string, [string, number[]]][]) {
    if (!bySymbol.has(symbol)) continue
    for (const id of ids)
      assert.equal(stockMint({ contract, chain: String(id), symbol: 'spoof' }), bySymbol.get(symbol))
  }
  for (const chain of ['eth', 'Ink', 'X Layer', 'OP Mainnet'])
    assert.equal(stockMint({ contract: evm, chain, symbol: '' }), vxus)
  assert.equal(stockMint({ contract: evm, chain: 'Polygon', symbol: 'VXUSx' }), undefined)
  assert.equal(stockMint({ contract: vxus.toLowerCase(), chain: 'Solana', symbol: 'VXUSx' }), undefined)
})

test('Missing, malformed or rate-limited references never fall back to token or indexer prices', async (t) => {
  let value: unknown
  const calls = mock(t, () => value)
  for (const bad of [undefined, null, 0, -1, 'Infinity', 'not a price', true]) {
    value = { ...row, stockData: { price: bad } }
    const p = position()
    const state = portfolio(p)
    await monitor(state, () => prices([p], { 'DefiLlama Pro': { key: 'demo' } }))
    assert.equal(p.price, null)
    assert.equal(p.change, undefined)
    assert.equal(p.priceSource, undefined)
    assert.match(state.health?.Jupiter.error ?? '', /Underlying price/)
  }
  for (const bad of [
    { usdPrice: swap },
    null,
    { stockData: { id: 'other', price: swap } },
    new Response(null, { status: 429 }),
  ]) {
    value = bad
    const p = position('Ethereum')
    await prices([p], {})
    assert.equal(p.price, null)
  }
  assert.ok(calls.every((u) => u.host === 'api.jup.ag' && u.pathname === '/price/v3'))
})

test('A balance sync can reuse a verified reference on outage, never a saved swap price', async (t) => {
  let available = false
  mock(t, () => (available ? row : { usdPrice: swap, priceChange24h: change }))
  const state = portfolio(position('Kraken'))
  const account = state.accounts[0]
  await refresh(state)
  assert.equal(account.positions[0].price, null)
  available = true
  await refresh(state)
  assert.equal(account.positions[0].price, price)
  assert.equal(account.positions[0].priceSource, stockPriceSource)
  available = false
  await refresh(state)
  assert.equal(account.positions[0].price, price)
  assert.equal(account.positions[0].priceSource, 'Previous Jupiter stock reference')
  assert.ok(account.warnings.some((text) => text.includes('previous prices')))
})

test('Upgrade rejects old swap quotes and 24h baselines. Live mode polls Jupiter even just after sync', async (t) => {
  let available = true
  const calls = mock(t, () => (available ? row : { usdPrice: swap }))
  const state = portfolio(position('Kraken'))
  record(state, Date.now() - day + 1000)
  const dir = mkdtempSync(join(tmpdir(), 'fd-ref-')),
    password = randomUUID()
  const store = openStore(dir, password)
  store.save(state)
  const base = openStore(dir, password).read()
  assert.equal(base.accounts[0].positions[0].price, null)
  assert.equal(base.accounts[0].positions[0].change, undefined)
  assert.deepEqual(assets(base.accounts, base.history)[0].values, [])
  const live = livePrices(new Map())
  await Promise.all([live.refresh(base), live.refresh(base)])
  assert.equal(calls.length, 1)
  const view = live.read(base)
  const item = view.accounts[0].positions[0]
  assert.equal(item.price, price)
  assert.equal(item.change, undefined)
  assert.equal(view.history.at(-1)!.values.account, 2 * price)
  assert.deepEqual(assets(view.accounts, view.history)[0].values, [price])
  assert.equal(view.history[0].values.account, 2 * swap)
  const old = structuredClone(view.accounts)
  old[0].positions[0].price = 70
  const withRef = { ...view, history: [snapshot(old, Date.now() - day + 1000)] }
  await live.refresh(withRef)
  assert.ok(Math.abs(live.read(withRef).accounts[0].positions[0].change! - (price / 70 - 1) * 100) < 1e-9)
  available = false
  await live.refresh(view)
  assert.equal(live.read(view).accounts[0].positions[0].priceSource, 'Previous Jupiter stock reference')
  await live.refresh(state)
  assert.equal(live.read(state).accounts[0].positions[0].price, null)
})
