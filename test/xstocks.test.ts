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
import { stockChanges } from '../server/stock-history.ts'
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
const fiveMinutes = 300_000
function chart(symbol = 'VXUS', currency = 'USD', price = 75, at = Date.now() - day - 10_000) {
  const row = {
    meta: {
      symbol,
      currency,
      dataGranularity: '5m',
      instrumentType: symbol.endsWith('=X') ? 'CURRENCY' : 'ETF',
    },
    timestamp: [Math.floor((at - fiveMinutes) / 1000), Math.floor(at / 1000)],
    indicators: { quote: [{ close: [price, swap] }] },
  }
  return { chart: { result: [row] } }
}
function mock(t: TestContext, get: () => unknown) {
  const calls: URL[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const u = new URL(input)
    calls.push(u)
    if (u.hostname === 'query1.finance.yahoo.com') return Response.json(chart())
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
    [
      'https://api.jup.ag/price/v3?ids=' + vxus,
      'https://query1.finance.yahoo.com/v8/finance/chart/VXUS?range=5d&interval=5m&includePrePost=true&events=splits',
    ],
  )
  for (const p of [sol, raw, kraken, ethereum]) {
    assert.equal(p.price, price)
    assert.equal(p.priceSource, 'Jupiter stock reference')
    assert.equal(p.change, (price / 75 - 1) * 100)
    assert.equal(p.stockBaseline?.source, 'Yahoo Finance')
  }
  assert.equal(dailyPnL([sol, kraken, ethereum]).covered, 3)
  assert.ok(Math.abs(dailyPnL([sol, kraken, ethereum]).delta - 6 * (price - 75)) < 1e-9)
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
  assert.equal(calls.length, 2)
  const view = live.read(base)
  const item = view.accounts[0].positions[0]
  assert.equal(item.price, price)
  assert.equal(item.change, (price / 75 - 1) * 100)
  assert.equal(view.history.at(-1)!.values.account, 2 * price)
  assert.deepEqual(assets(view.accounts, view.history)[0].values, [price])
  assert.equal(view.history[0].values.account, 2 * swap)
  const old = structuredClone(view.accounts)
  old[0].positions[0].price = 70
  const withRef = { ...view, history: [snapshot(old, Date.now() - day + 1000)] }
  await live.refresh(withRef)
  assert.ok(Math.abs(live.read(withRef).accounts[0].positions[0].change! - (price / 70 - 1) * 100) < 1e-9)
  assert.equal(live.read(withRef).accounts[0].positions[0].stockBaseline?.source, 'Jupiter')
  assert.equal(calls.filter((u) => u.hostname === 'query1.finance.yahoo.com').length, 1)
  available = false
  await live.refresh(view)
  assert.equal(live.read(view).accounts[0].positions[0].priceSource, 'Previous Jupiter stock reference')
  await live.refresh(state)
  assert.equal(live.read(state).accounts[0].positions[0].price, null)
})
function reference(symbol = 'VXUSx', amount = price): Position {
  return { ...position('Kraken'), symbol, price: amount, priceSource: stockPriceSource }
}

test('Each xStock picks its nearest recorded reference, including losses and flat prices', async (t) => {
  const now = Date.now(),
    target = now - day
  const earlier = snapshot(portfolio(reference('VXUSx', 90)).accounts, target - 50_000)
  const other = snapshot(portfolio(reference('AAPLx', 200)).accounts, target + 10_000)
  const farther = snapshot(portfolio(reference('VXUSx', 60)).accounts, target + 60_000)
  const stale = snapshot(
    portfolio({ ...reference(), priceSource: 'Previous ' + stockPriceSource }).accounts,
    target,
  )
  const legacy = snapshot(portfolio(position('Kraken')).accounts, target)
  const calls = mock(t, () => row)
  const ps = [reference(), reference('AAPLx', 200)]
  await stockChanges(ps, [earlier, legacy, stale, other, farther], new Map(), now)
  assert.deepEqual(ps[0].stockBaseline, { price: 90, source: 'Jupiter', at: earlier.at })
  assert.equal(ps[0].change, (price / 90 - 1) * 100)
  assert.equal(ps[1].change, 0)
  assert.equal(dailyPnL(ps).covered, 2)
  assert.equal(calls.length, 0)
})
test('Chart fallback uses a completed pre-cutoff bar and shares cached histories and FX rates', async (t) => {
  const now = Date.now(),
    cutoff = now - day
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const ticker = decodeURIComponent(new URL(url).pathname.split('/').pop()!)
    calls.push(ticker)
    assert.equal(new Headers(init.headers).get('authorization'), null)
    const result =
      ticker === 'GBPUSD=X'
        ? chart(ticker, 'USD', 1.25, cutoff)
        : chart(ticker, 'GBp', 4000, cutoff - 2 * day)
    result.chart.result[0].timestamp[1] = Math.floor(cutoff / 1000)
    return Response.json(result)
  })
  const ps = [reference('ULVRx', 55), reference('ABFx', 45)]
  const cache = new Map()
  await stockChanges(ps, [], cache, now)
  await stockChanges(ps, [], cache, now + 15_000)
  assert.deepEqual(calls.sort(), ['ABF.L', 'GBPUSD=X', 'ULVR.L'])
  assert.equal(ps[0].stockBaseline?.price, 50)
  assert.equal(ps[1].stockBaseline?.price, 50)
  assert.equal(dailyPnL(ps).delta.toFixed(2), '0.00')
  assert.equal(assets(portfolio(...ps).accounts, [])[0].pnl24h?.toFixed(2), '10.00')
})
test('Invalid or stale history and splits cannot create a return or reintroduce a swap', async (t) => {
  const now = Date.now(),
    cutoff = now - day
  const split = chart()
  Object.assign(split.chart.result[0], {
    events: { splits: { today: { date: Math.floor((now - 1000) / 1000) } } },
  })
  let value: unknown
  t.mock.method(globalThis, 'fetch', async () => Response.json(value))
  for (value of [
    chart('SPOOF'),
    chart('VXUS', 'EUR'),
    chart('VXUS', 'USD', 0),
    chart('VXUS', 'USD', 75, cutoff - 5 * day),
    chart('VXUS', 'USD', 75, now),
    split,
    {},
    null,
  ]) {
    const p = reference()
    await stockChanges([p], [], new Map(), now)
    assert.equal(p.price, price)
    assert.equal(p.change, undefined)
    assert.equal(p.stockBaseline, undefined)
    assert.equal(dailyPnL([p]).covered, 0)
  }
})

test('A throttled chart feed backs off across the portfolio without hiding current references', async (t) => {
  const cache = new Map()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return new Response(null, { status: 429 })
  })
  const ps = [reference(), reference('AAPLx')]
  const base = portfolio(...ps)
  await monitor(base, () => stockChanges([ps[0]], [], cache))
  await stockChanges(ps, [], cache)
  assert.equal(calls, 1)
  assert.match(base.health?.['Yahoo Finance']?.error ?? '', /429/)
  assert.equal(sum(ps), 4 * price)
  assert.equal(dailyPnL(ps).covered, 0)
})
