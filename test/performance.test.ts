import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateKeyPairSync } from 'node:crypto'
import { costBasis, importTrades, type Fill } from '../server/trades.ts'
import { coin } from '../server/providers.ts'
import { monitor } from '../server/health.ts'
import { priceSeries } from '../server/price-series.ts'
import { type Account, type Position, type Health, day, priceKey, snapshot } from '../shared/model.ts'
import {
  entrySummary,
  performanceFor,
  tradingPositions,
  duration,
  windows,
  seriesKey,
  type Sample,
} from '../shared/performance.ts'
import { record, type State } from '../server/store.ts'

const now = Date.now()
const account = (exchange: 'Kraken' | 'Coinbase', positions: Position[] = []): Account => ({
  id: 'account',
  name: exchange,
  network: exchange,
  exchange,
  positions,
  warnings: [],
})
const fill = (days: number, qty: number, usd: number): Fill => ({
  symbol: 'ETH',
  at: now - day * days,
  qty,
  usd,
})
const key = { key: 'read-only-example', secret: 'c2VjcmV0' }
const coinbaseKey = () => ({
  key: 'view-only',
  secret: String(
    generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }),
  ),
})
const eth = (n: number, price: number): Position => ({
  ...coin('ETH', n, 'Kraken'),
  price,
  market: 'Kraken:ETH',
})

test('moving average processes fills chronologically, keeps the remaining unit cost on partial sells and resets on reentry', () => {
  const bought = fill(9, 2, 202),
    sold = fill(6, -1, 149)
  const b = costBasis([sold, bought], 1)!
  assert.equal(b.marks[1][2], 101)
  assert.equal(b.marks[1][3], 48)
  const reopened = costBasis([bought, sold, fill(4, -1, 118), fill(2, 3, 420)], 3)!
  const p = { ...eth(3, 150), basis: reopened }
  const summary = entrySummary([p])!
  assert.equal(summary.average, 140)
  assert.equal(summary.realized, 65)
  assert.equal(summary.gain, 30)
  assert.equal(costBasis([sold], 1), undefined)
  assert.equal(costBasis([bought], 1), undefined)
  assert.equal(costBasis([fill(1, 1, NaN)], 1), undefined)
  assert.equal(costBasis([fill(2, 0.1, 1), fill(1, 0.2, 2), fill(0.5, -0.3, 4)], 0)?.marks.at(-1)?.[1], 0)
})

test('market return, period P&L and entry return remain separate after deposits, purchases and sales', () => {
  const p = { ...eth(2, 180), basis: costBasis([fill(10, 2, 200), fill(4, 1, 135), fill(2, -1, 149)], 2) }
  const quotes: Sample[] = [
    [now - 7 * day, 120],
    [now - 4 * day, 130],
    [now - 2 * day, 150],
  ]
  const series = { [seriesKey(p)]: quotes }
  const market = performanceFor([p], [], series, '7d', 'price', now)
  const week = performanceFor([p], [], series, '7d', 'pnl', now)
  assert.equal(market.percent, 50)
  // 360 now + 149 proceeds - 240 at start - 135 spent = 134.
  assert.equal(week.delta, 134)
  assert.equal(week.percent, (134 / 375) * 100)
  assert.equal(week.points[0].balance, 0)
  assert.equal(week.points.at(-1)?.balance, 134)
  assert.equal(week.points.find((v) => v.at === now - 4 * day)?.balance, 15)
  assert.ok(Math.abs(week.points.find((v) => v.at === now - 2 * day)!.balance - 74) < 1e-10)
  const entry = performanceFor([p], [], series, '7d', 'entry', now)
  assert.equal(entry.percent, entrySummary([p])?.percent)
  const noBaseline = performanceFor([p], [], {}, '7d', 'pnl', now)
  assert.equal(noBaseline.percent, null)
  const fresh = { ...eth(1, 140), basis: costBasis([fill(3, 1, 135)], 1) }
  assert.equal(performanceFor([fresh], [], {}, '7d', 'pnl', now).delta, 5)
  const a = account('Kraken')
  a.closed = [{ symbol: 'ETH', basis: costBasis([fill(5, 1, 110), fill(1, -1, 127)], 0)! }]
  assert.equal(performanceFor(tradingPositions([a]), [], {}, '7d', 'pnl', now).delta, 17)
  assert.equal(performanceFor(tradingPositions([a]), [], {}, '1h', 'pnl', now).delta, null)
})

test('entry uses quantity weights and marks partial coverage across venues, including legitimate zero returns', () => {
  const ps = [
    { ...eth(1, 200), basis: costBasis([fill(1, 1, 100)], 1) },
    { ...eth(3, 200), chain: 'Coinbase', basis: costBasis([fill(2, 3, 600)], 3) },
    coin('ETH', 5, 'Base'),
  ]
  const result = entrySummary(ps)!
  assert.deepEqual([result.quantity, result.average, result.gain], [4, 175, 100])
  const comparison = performanceFor(ps, [], {}, '1h', 'entry', now)
  assert.equal(comparison.partial, true)
  assert.equal(comparison.percent, (100 / 700) * 100)
  assert.equal(performanceFor(ps.slice(1, 2), [], {}, '1y', 'entry', now).percent, 0)
})

test('Kraken deduplicates cursor pages and shared ledger references, joins instant buys and uses exact debits', async (t) => {
  const calls: string[] = []
  const trade = { pair: 'XXBTZUSD', time: 100, type: 'buy', cost: '100', vol: '1', fee: '2', margin: '0' }
  const leg = (refid: string, type: string, asset: string, amount: number, fee = 0) => ({
    refid,
    type,
    asset,
    amount,
    fee,
    time: 200,
  })
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    const { cursor, with_cursor } = JSON.parse(String(init.body))
    assert.equal(with_cursor, true)
    calls.push(path + (cursor ?? ''))
    const result = path.endsWith('/TradesHistory')
      ? cursor
        ? { trades: { T: trade, S: { ...trade, type: 'sell', fee: '1', cost: '75', vol: '0.5', time: 300 } } }
        : { trades: { T: trade }, cursor: { next: 'more' } }
      : {
          ledger: {
            A: leg('T', 'trade', 'XXBT', 1),
            B: leg('T', 'trade', 'ZUSD', -100, 2),
            C: leg('R', 'spend', 'ZUSD', -150, 3),
            D: leg('R', 'receive', 'XXBT', 1),
          },
        }
    return Response.json({ result })
  })
  const a = account('Kraken', [coin('BTC', 1.5, 'Kraken')])
  await importTrades(a, key, a.positions, a.warnings)
  assert.deepEqual(a.warnings, [])
  assert.equal(calls.length, 3)
  const s = entrySummary(a.positions)!
  assert.equal(s.average, 127.5)
  assert.equal(s.realized, 10.25)
  assert.equal(a.positions[0].basis!.marks.length, 3)
})

test('Kraken rechecks both permissions, filters ledger rows, and reuses only unchanged private history pages', async (t) => {
  const cache = new Map()
  let count = 0,
    cost = 120,
    denied = false
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    count++
    const { type, cursor } = JSON.parse(String(init.body))
    if (url.endsWith('/Ledgers')) {
      assert.equal(type, 'trade,sale,deposit,withdrawal')
      return Response.json({ result: { ledger: {} } })
    }
    if (denied) return new Response(null, { status: 403 })
    const item = { pair: 'ETHUSD', vol: '1', time: 100, type: 'buy' }
    const result = cursor
      ? { trades: { first: { ...item, cost: '100' } } }
      : { trades: { second: { ...item, cost: String(cost), time: 200 } }, cursor: { next: 'older' } }
    return Response.json({ result })
  })
  const a = account('Kraken', [eth(2, 165)])
  const run = (k = key) => importTrades(a, k, a.positions, a.warnings, cache)
  await run()
  assert.equal(count, 3)
  assert.equal(entrySummary(a.positions)?.average, 110)
  await run()
  assert.equal(count, 5)
  cost = 140
  await run()
  assert.equal(count, 8)
  assert.equal(entrySummary(a.positions)?.average, 120)
  await run({ ...key, key: 'separate' })
  assert.equal(count, 11)
  denied = true
  await run({ ...key, key: 'separate' })
  assert.equal(count, 13)
  assert.equal(entrySummary(a.positions), undefined)
  assert.equal(a.warnings.length, 1)
})

test('Coinbase paginates, signs only approved paths, handles size in quote and combines retail purchases once', async (t) => {
  const hosts: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    hosts.push(url.host)
    const jwt = new Headers(init.headers).get('authorization')!.split('.')[1]
    assert.equal(
      JSON.parse(Buffer.from(jwt, 'base64url').toString()).uri,
      'GET api.coinbase.com' + url.pathname,
    )
    const row = {
      entry_id: 'id1',
      side: 'BUY',
      price: '50',
      size: '100',
      size_in_quote: true,
      commission: '2',
      product_id: 'SOL-USD',
      trade_time: '2025-01-01T00:00:00Z',
    }
    if (url.pathname.endsWith('/fills'))
      return Response.json(
        url.searchParams.has('cursor')
          ? {
              fills: [
                row,
                {
                  ...row,
                  entry_id: 'id2',
                  side: 'SELL',
                  size_in_quote: false,
                  size: '1',
                  price: '70',
                  commission: '1',
                  trade_time: '2025-01-03T00:00:00Z',
                },
              ],
            }
          : { fills: [row], cursor: 'page-2' },
      )
    const retail = {
      id: 'retail',
      type: 'buy',
      status: 'completed',
      amount: { currency: 'SOL', amount: '3' },
      buy: { total: { currency: 'USD', amount: '120' } },
      created_at: '2025-01-02T00:00:00Z',
    }
    return Response.json(
      url.searchParams.has('starting_after')
        ? { data: [] }
        : {
            data: [{ ...retail, id: 'advanced', type: 'advanced_trade_fill' }, retail],
            pagination: { next_uri: 'https://untrusted.invalid' },
          },
    )
  })
  const a = account('Coinbase', [{ ...coin('SOL', 4, 'Coinbase'), id: 'wallet-7' }])
  await importTrades(a, coinbaseKey(), a.positions, a.warnings)
  assert.deepEqual(a.warnings, [])
  assert.equal(hosts.length, 4)
  assert.ok(hosts.every((h) => h === 'api.coinbase.com'))
  const s = entrySummary(a.positions)!
  assert.equal(s.average, 44.4)
  assert.equal(s.realized, 24.6)
})

test('missing permissions and truncated pages preserve holdings and suppress estimates', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: string) =>
    input.endsWith('Ledgers')
      ? new Response(null, { status: 403 })
      : Response.json({
          result: {
            trades: { a: { pair: 'ETHUSD', type: 'buy', time: 100, vol: '1', cost: 40 } },
            cursor: { next: 'repeat' },
          },
        }),
  )
  const a = account('Kraken', [eth(1, 77)])
  const state: { health?: Health } = {}
  await monitor(state, () => importTrades(a, key, a.positions, a.warnings))
  assert.equal(a.positions[0].price, 77)
  assert.equal(a.positions[0].basis, undefined)
  assert.equal(a.warnings.length, 2)
  assert.match(state.health?.['Kraken ledger'].error ?? '', /403/)
  assert.ok(!JSON.stringify(state).includes(key.key))
})

test('every time frame uses the right opening price, rejects stale comparisons and restricts public requests to the portfolio', async (t) => {
  const p = eth(1, 150)
  const a = account('Kraken', [p])
  const cache = new Map()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    calls++
    assert.equal(url.hostname, 'api.kraken.com')
    assert.equal(url.searchParams.get('pair'), 'ETHUSD')
    assert.equal(new Headers(init.headers).has('API-Key'), false)
    return Response.json({
      result: {
        ETHUSD: [
          [
            Number(url.searchParams.get('since')) + 60 * Number(url.searchParams.get('interval')),
            '100',
            0,
            0,
            '999',
          ],
        ],
      },
    })
  })
  for (const r of windows) {
    const keys = ['Kraken:OTHER', seriesKey(p)]
    const bars = await priceSeries([a], keys, r, cache, now)
    await priceSeries([a], keys, r, cache, now)
    assert.deepEqual(Object.keys(bars), [seriesKey(p)])
    assert.equal(performanceFor([p], [], bars, r, 'price', now).percent, 50)
    assert.equal(
      performanceFor([p], [], { [seriesKey(p)]: [[now - duration[r] * 2, 90]] }, r, 'price', now).percent,
      null,
    )
  }
  assert.equal(calls, windows.length)
  const state: State = { accounts: [a], interval: 0, keys: {}, history: [snapshot([a], now - day * 365)] }
  record(state, now)
  assert.equal(state.history[0].prices[priceKey(p)], 150)
})
