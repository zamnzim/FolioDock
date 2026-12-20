import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { seededApp } from './fixture.ts'
import { classify } from '../server/extra.ts'
import { openStore, portfolioView, refresh, type State } from '../server/store.ts'
import { livePrices } from '../server/live.ts'
import { coin, prices } from '../server/providers.ts'
import { priceSeries } from '../server/price-series.ts'
import { entryPrice } from '../server/entry-prices.ts'
import { rpcTokens } from '../server/evm-balances.ts'
import { parseTicks } from '../server/ticker.ts'
import { marketOf, revalue } from '../shared/ticks.ts'
import {
  day,
  holdingKey,
  network,
  positionKind,
  snapshot,
  sum,
  type Position,
  type PriceSource,
} from '../shared/model.ts'
import { performanceFor, entrySummary, tradingPositions } from '../shared/performance.ts'
import { assets } from '../src/format.ts'

const apple = 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'
const jito = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn'
const steth = '0xae7ab96520de3a18e5e111b5eaab095312d7fe84'
const makeState = (...positions: Position[]): State => ({
  keys: {},
  interval: 0,
  history: [],
  accounts: [{ id: randomUUID(), name: 'Sample wallet', network: 'ethereum', warnings: [], positions }],
})

test('Manual entries are encrypted, portfolio scoped and independent of the trade ledger and market price', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-entry-')),
    password = randomUUID()
  const store = openStore(dir, password)
  const p = { ...coin('ETH', 2, 'Ethereum'), price: 120, manual: true }
  const state = makeState(p)
  state.accounts[0].manualOnly = true
  const first = store.active()
  store.save(state)
  const second = store.create('Another')
  store.save(structuredClone(state), second)
  const app = await seededApp(dir, password)
  t.after(() => app.close())
  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { 'x-foliodock': '1' },
    payload: { username: 'admin', password },
  })
  const post = (path: string, payload: object, portfolio = first) =>
    app.inject({
      method: 'POST',
      url: '/api/' + path,
      headers: {
        cookie: 'fd=' + login.cookies[0].value,
        'x-foliodock': '1',
        'x-foliodock-portfolio': portfolio,
      },
      payload,
    })
  const asset = holdingKey(p)
  for (const price of [-1, 0, 1e16, '1', ''])
    assert.equal((await post('entry', { asset, price })).statusCode, 400)
  assert.equal((await post('entry', { asset: 'cg:unknown', price: 5 })).statusCode, 400)
  assert.equal((await post('settings', { interval: 0, primaryPriceSource: 'unknown' })).statusCode, 400)
  const res = await post('entry', { asset, price: 75.25 })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().entryOverrides, undefined)
  assert.equal(res.json().accounts[0].positions[0].entryOverride, 75.25)
  await post('settings', { interval: 0, primaryPriceSource: 'Kraken' })
  const reboot = openStore(dir, password)
  const base = reboot.read(first)
  assert.equal(base.primaryPriceSource, 'Kraken')
  assert.equal(reboot.read(second).primaryPriceSource, undefined)
  assert.equal(reboot.read(second).entryOverrides, undefined)
  await refresh(base)
  assert.equal(base.accounts[0].positions[0].entryOverride, undefined)
  const view = portfolioView(base)
  const [item] = assets(view.accounts, view.history)
  assert.equal(item.average, 75.25)
  assert.equal(item.value, 240)
  assert.equal(entrySummary(tradingPositions(view.accounts))?.gain, 89.5)
  const reset = await post('entry', { asset, price: null })
  assert.equal(reset.json().accounts[0].positions[0].entryOverride, undefined)
  assert.equal(openStore(dir, password).read(first).entryOverrides?.[asset], undefined)
})

test('One override covers all matched units, preserves real sales and restores the latest automatic basis', () => {
  const now = Date.now()
  const wallet = { ...coin('ETH', 2, 'Ethereum'), price: 120, change: 20 }
  const exchange: Position = {
    ...coin('ETH', 1, 'Kraken'),
    price: 120,
    change: 20,
    basis: { marks: [[now - day * 2, 1, 90, 7, 90, 90]], estimated: true },
  }
  const state = makeState(wallet, exchange)
  state.entryOverrides = { [holdingKey(wallet)]: 80 }
  const ps = portfolioView(state).accounts[0].positions
  const entry = entrySummary(ps)!
  assert.equal(entry.manual, true)
  assert.equal(entry.estimated, false)
  assert.equal(entry.realized, 7)
  assert.equal(entry.gain, 120)
  assert.equal(entry.percent, 50)
  const chart = performanceFor(ps, [], {}, '24h', 'entry', now)
  assert.equal(chart.delta, 120)
  assert.equal(chart.percent, 50)
  assert.deepEqual(
    chart.points.map((x) => x.balance),
    [60, 120],
  )
  const period = performanceFor(ps, [], {}, '24h', 'pnl', now)
  assert.equal(period.delta, 60)
  assert.equal(period.estimated, true)
  assert.equal(performanceFor(ps, [], {}, '24h', 'price', now).percent, 20)
  delete state.entryOverrides
  assert.equal(entrySummary(portfolioView(state).accounts[0].positions)!.average, 90)
  assert.equal(entrySummary([wallet]), undefined)
})

test('Settings reprice immediately, survive reopening and never let a stale ticker replace a preferred feed', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-preferred-')),
    password = randomUUID()
  const store = openStore(dir, password)
  const btc = { ...coin('BTC', 1, 'Bitcoin'), price: 103, market: 'Kraken:BTC', priceSource: 'Kraken' }
  const state = makeState(btc)
  state.accounts[0].updated = Date.now()
  store.save(state)
  const app = await seededApp(dir, password)
  t.after(() => app.close())
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.match(url, /api.coingecko.com/)
    return Response.json({ bitcoin: { usd: 94, usd_24h_change: -3 } })
  })
  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { 'x-foliodock': '1' },
    payload: { username: 'admin', password },
  })
  const response = await app.inject({
    method: 'POST',
    url: '/api/settings',
    headers: { cookie: 'fd=' + login.cookies[0].value, 'x-foliodock': '1' },
    payload: { interval: 0, primaryPriceSource: 'CoinGecko' },
  })
  assert.equal(response.statusCode, 200)
  const data = response.json()
  const [p] = data.accounts[0].positions
  assert.deepEqual([p.price, p.change, p.priceSource, p.market], [94, -3, 'CoinGecko', undefined])
  assert.equal(openStore(dir, password).read().accounts[0].positions[0].price, 94)
  assert.equal(
    revalue(
      data,
      new Map([['Kraken:BTC', { market: 'Kraken:BTC', price: 190, at: Date.now() }]]),
      Date.now(),
    ),
    data,
  )
})

test('Preferred feeds win per token on full and fast quotes, remaining holdings fail over', async (t) => {
  let offline = false
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const u = new URL(url)
    if (u.hostname === 'api.coingecko.com')
      return offline
        ? new Response(null, { status: 429 })
        : Response.json({ bitcoin: { usd: 91, usd_24h_change: 2 } })
    if (u.hostname === 'api.jup.ag')
      return Response.json({ [apple]: { usdPrice: 212, priceChange24h: -1, stockData: { price: 209 } } })
    if (u.hostname === 'api.kraken.com' && u.pathname.endsWith('Ticker'))
      return Response.json({ result: { XXBTZUSD: { c: ['99'] }, AAPLxUSD: { c: ['211'] } } })
    if (u.hostname === 'api.coinbase.com')
      return Response.json({
        products: [{ product_id: 'BTC-USD', price: '101', price_percentage_change_24h: '1' }],
      })
    if (u.hostname === 'min-api.cryptocompare.com') return Response.json({ BTC: { USD: 86 } })
    if (u.pathname.includes('prices/current'))
      return Response.json({ coins: { 'coingecko:bitcoin': { price: 81 } } })
    if (u.hostname === 'api.dexscreener.com')
      return Response.json([
        { baseToken: { address: apple }, priceUsd: 218, liquidity: { usd: 100000 }, chainId: 'solana' },
      ])
    return Response.json({})
  })
  for (const [preference, expected, stock] of [
    ['Auto', 101, 211],
    ['Kraken', 99, 211],
    ['Coinbase', 101, 211],
    ['CoinGecko', 91, 211],
    ['DefiLlama', 81, 211],
    ['CryptoCompare', 86, 211],
    ['Jupiter', 101, 212],
    ['DEX Screener', 101, 218],
  ] as [PriceSource, number, number][]) {
    const btc = { ...coin('BTC', 1, preference === 'Coinbase' ? 'Kraken' : 'Bitcoin'), price: 1 }
    const a = { ...coin('AAPLx', 1, 'Kraken'), price: 2 }
    const manual = { ...btc, price: 42, manual: true }
    const state = makeState(btc, a, manual)
    state.primaryPriceSource = preference
    state.keys = { CryptoCompare: { key: 'demo' } }
    state.accounts[0].updated = Date.now()
    await prices([btc, a, manual], state.keys, new Map(), false, [], preference)
    assert.deepEqual([btc.price, a.price, manual.price], [expected, stock, 42], preference)
    const live = livePrices(new Map())
    await live.refresh(state)
    assert.deepEqual(
      live.read(state).accounts[0].positions.map((p) => p.price),
      [expected, stock, 42],
      preference,
    )
  }
  offline = true
  const btc = coin('BTC', 1, 'Bitcoin')
  await prices([btc], {}, new Map(), false, [], 'CoinGecko')
  assert.equal(btc.priceSource, 'Coinbase')
  assert.equal(btc.price, 101)
})

test('Verified xStocks use matching Kraken USD trades, ticker updates, candle history and deposit prices', async (t) => {
  const now = Date.now(),
    start = Math.floor((now - day) / 300000) * 300
  const requests: URL[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const u = new URL(url)
    requests.push(u)
    if (u.pathname.endsWith('/Ticker'))
      return Response.json({ result: { AAPLxUSD: { c: ['210'], t: [10, 21] }, AAPLSPVUSD: { c: ['999'] } } })
    if (u.pathname.endsWith('/OHLC'))
      return Response.json({
        result: {
          AAPLxUSD: [
            [start, '200'],
            [Math.floor(now / 60000) * 60, '208'],
          ],
        },
      })
    return Response.json({})
  })
  const p: Position = { ...coin('AAPLx', 1, 'Solana'), contract: apple }
  await prices([p], {})
  assert.equal(p.price, 210)
  assert.ok(Math.abs(p.change! - 5) < 1e-6)
  const market = marketOf(p)!
  assert.equal(market, 'Kraken:AAPLx')
  assert.equal(marketOf({ ...p, xStockMint: undefined }), undefined)
  const base = portfolioView(makeState(p))
  const [tick] = parseTicks(
    'Kraken',
    JSON.stringify({
      channel: 'ticker',
      data: [{ symbol: 'AAPLx/USD', timestamp: new Date(now).toISOString(), last: 214 }],
    }),
    now,
  )
  assert.equal(revalue(base, new Map([[market, tick]]), now).accounts[0].positions[0].price, 214)
  const chart = await priceSeries(base.accounts, [market], '24h', new Map(), now)
  assert.equal(chart[market][0][1], 200)
  const quote = await entryPrice(p, now, [], new Map(), AbortSignal.timeout(2000))
  assert.equal(quote?.price, 208)
  assert.ok(
    requests
      .filter((u) => u.host === 'api.kraken.com')
      .every((u) => u.searchParams.get('asset_class') === 'tokenized_asset'),
  )
  assert.ok(!requests.some((u) => u.hostname.includes('coinbase')))
})

test('Liquid staking uses exact custody, mint and chain identity and counts each holding once', () => {
  const positions: Position[] = [
    { ...coin('unknown', 2, 'Solana'), contract: jito },
    { ...coin('SOL', 1, 'Solana'), contract: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So' },
    { ...coin('ETH', 1, 'Ethereum'), contract: steth.toUpperCase() },
    { ...coin('ETH', 1, 'Base'), contract: '0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22' },
    coin('CBETH', 1, 'Coinbase'),
    coin('JITOSOL', 1, 'Kraken'),
  ]
  for (const p of positions) {
    p.price = 100
    classify(p)
    classify(p)
  }
  assert.deepEqual(
    positions.map((p) => p.poolName),
    ['Jito Staked SOL', 'Marinade staked SOL', 'Lido', 'Coinbase', 'Coinbase', 'Jito Staked SOL'],
  )
  assert.ok(positions.every((p) => positionKind(p) === 'staking' && p.earned == null && p.apy == null))
  const state = makeState(...positions)
  const { values, staking, defi } = snapshot(state.accounts)
  assert.equal(values[state.accounts[0].id], 700)
  assert.equal(staking![state.accounts[0].id], 700)
  assert.equal(defi[state.accounts[0].id], 0)
  assert.equal(assets(state.accounts, []).length, 0)
  assert.equal(sum(positions), 700)
  const rejected: Position[] = [
    { ...coin('JitoSOL', 1, 'Solana'), contract: jito.toLowerCase() },
    { ...coin('stETH', 1, 'Base'), contract: steth },
    { ...coin('JitoSOL', 1, 'Solana'), contract: jito, manual: true },
    { ...coin('JitoSOL', 1, 'Solana'), contract: jito, assetClass: 'nft' },
    { ...coin('SOL', 1, 'Solana'), contract: 'So11111111111111111111111111111111111111112' },
    { ...coin('stETH', -1, 'Ethereum'), contract: steth },
    { ...coin('stETH', 1, 'Ethereum'), contract: steth, protocol: 'Aave', category: 'Lending' },
    { ...coin('JITOSOL', 1, 'Kraken'), category: 'Kraken Earn', id: 'JITOSOL.S' },
  ]
  for (const p of rejected) {
    classify(p)
    assert.equal(p.liquidStaking, undefined)
  }
})

test('Preferred EVM price feeds separate the same address on different chains and ignore lookalike pairs', async (t) => {
  const addr = '0x' + '1a'.repeat(20)
  const ps = ['Base', 'Ethereum'].map((chain) => ({ ...coin('ALT', 1, chain), contract: addr, price: 2 }))
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const u = new URL(url)
    if (u.hostname === 'api.coingecko.com')
      return Response.json({ [addr]: { usd: u.pathname.endsWith('/base') ? 5 : 8 } })
    if (u.hostname === 'api.dexscreener.com')
      return Response.json([
        { baseToken: { address: addr }, chainId: 'solana', liquidity: { usd: 2000000 }, priceUsd: 100000 },
        {
          baseToken: { address: addr.toUpperCase() },
          chainId: 'base',
          liquidity: { usd: 12000 },
          priceUsd: 4,
        },
        { baseToken: { address: addr }, chainId: 'ethereum', liquidity: { usd: 85000 }, priceUsd: 9 },
      ])
    return Response.json({})
  })
  await prices(ps, {}, new Map(), false, [], 'CoinGecko')
  assert.deepEqual(
    ps.map((p) => p.price),
    [5, 8],
  )
  await prices(ps, {}, new Map(), false, [], 'DEX Screener')
  assert.deepEqual(
    ps.map((p) => p.price),
    [4, 9],
  )
})

test('Fast xStock checks keep a recent token market quote until all fallbacks have been checked', async (t) => {
  const p: Position = {
    ...coin('AAPLx', 1, 'Kraken'),
    assetClass: 'stock',
    xStockMint: apple,
    price: 213,
    priceSource: 'CoinGecko',
  }
  const state = makeState(p)
  state.accounts[0].updated = Date.now()
  state.entryOverrides = { [holdingKey(p)]: 200 }
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    Response.json(
      url.includes('price/v3')
        ? { [apple]: { stockData: { price: 202 } } }
        : url.includes('token_price/solana')
          ? { [apple]: { usd: 210 } }
          : {},
    ),
  )
  const live = livePrices(new Map())
  await live.refresh(state)
  assert.equal(live.read(state).accounts[0].positions[0].price, 213)
  await live.refresh(state, true)
  const view = portfolioView(live.read(state))
  const q = view.accounts[0].positions[0]
  assert.equal(q.priceSource, 'CoinGecko')
  assert.equal(q.price, 210)
  assert.equal(entrySummary([q])?.gain, 10)
})

test('Public EVM fallback discovers staking contracts with no balance indexer', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const batch = JSON.parse(String(init.body))
    return Response.json(
      batch.map(({ id, params }: { id: number; params: [{ to: string; data: string }] }) => ({
        id,
        result:
          '0x' +
          (params[0].data === '0x313ce567' ? 18n : params[0].to === steth ? 2000000000000000000n : 0n)
            .toString(16)
            .padStart(64, '0'),
      })),
    )
  })
  const ps = await rpcTokens(network('ethereum')!, '0x' + '9'.repeat(40), [], [])
  assert.equal(ps.length, 1)
  classify(ps[0])
  assert.equal(ps[0].symbol, 'stETH')
  assert.equal(ps[0].quantity, 2)
  assert.equal(positionKind(ps[0]), 'staking')
})
