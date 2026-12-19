import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenChanges } from '../server/token-history.ts'
import { prices, coin } from '../server/providers.ts'
import { day, priceKey, type Position } from '../shared/model.ts'
const now = Date.now(),
  cutoff = now - day
const token = (symbol: string, chain = 'Kraken', price = 110): Position => ({
  ...coin(symbol, 2, chain),
  price,
})
const noContract = () => undefined

test('missing daily changes for priced tokens use the nearest saved observation, not a random day or a ticker match', async (t) => {
  const p = token('ETH'),
    q = token('SOL')
  const history = [
    { at: cutoff - 1800000, values: {}, defi: {}, prices: { [priceKey(p)]: 100 } },
    { at: cutoff + 3300000, values: {}, defi: {}, prices: { [priceKey(p)]: 40 } },
    { at: cutoff - 7200000, values: {}, defi: {}, prices: { [priceKey(q)]: 50 } },
  ]
  const fetch = t.mock.method(globalThis, 'fetch')
  await tokenChanges([p, q], history, new Map(), true, noContract, now)
  assert.equal(p.change!.toFixed(2), '10.00')
  assert.equal(q.change, undefined)
  assert.equal(fetch.mock.callCount(), 0)
})
test('a single historical batch fills missing token changes, preserves the exchange price and reuses overlapping data', async (t) => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    if (url.endsWith('/Ticker'))
      return Response.json({ result: { XETHZUSD: { c: ['110'] }, NIGHTUSD: { c: ['2'] } } })
    if (url.includes('/historical/'))
      return Response.json({
        coins: {
          'coingecko:ethereum': { price: 100, timestamp: cutoff / 1000, confidence: 1 },
          'coingecko:midnight-3': { price: 2.5, timestamp: cutoff / 1000, confidence: 1 },
        },
      })
    return Response.json({})
  })
  const ps = [token('ETH'), token('NIGHT')]
  const cache = new Map()
  await prices(ps, {}, cache)
  assert.equal(ps[0].price, 110)
  assert.equal(ps[0].priceSource, 'Kraken')
  assert.equal(ps[0].change!.toFixed(2), '10.00')
  assert.equal(ps[1].change!.toFixed(2), '-20.00')
  await prices([token('ETH')], {}, cache)
  assert.equal(calls.filter((s) => s.includes('/historical/')).length, 1)
  assert.equal(calls.filter((s) => s.includes('/OHLC')).length, 0)
})
test('Kraken 24h history uses a matching five-minute candle and ignores stale prices, manual assets, NFTs and stocks', async (t) => {
  const p = { ...token('NIGHT'), market: 'Kraken:NIGHT' }
  const stock = { ...token('AAPLx'), assetClass: 'stock' as const },
    manual = { ...token('ETH'), manual: true },
    nft = { ...token('NFT'), assetClass: 'nft' as const }
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    if (url.includes('/OHLC'))
      return Response.json({
        result: {
          NIGHTUSD: [
            [Math.floor(cutoff / 300000) * 300, '100'],
            [Math.floor(now / 1000), '15'],
          ],
        },
      })
    return Response.json({
      coins: { 'coingecko:midnight-3': { price: 1, timestamp: (cutoff - day) / 1000 } },
    })
  })
  await tokenChanges([p, stock, manual, nft], [], new Map(), false, noContract, now)
  assert.equal(p.change!.toFixed(1), '10.0')
  assert.ok([stock, manual, nft].every((p) => p.change == null))
  assert.equal(calls.length, 2)
  assert.match(calls[1], /pair=NIGHTUSD&interval=5/)
})
test('Etho rejects retired or stale prices and accepts a fresh quote from its exact listing', async (t) => {
  let at = now - 2 * day
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.includes('api.coingecko.com'))
      return Response.json({
        'ether-1': { usd: 0.5, usd_24h_change: 1.2, last_updated_at: Math.floor(at / 1000) },
      })
    return Response.json({})
  })
  const p = { ...coin('ETHO', 3, 'Ether1 (Etho Protocol)'), coinId: 'ether-1' }
  await prices([p], {})
  assert.equal(p.price, null)
  at = now
  await prices([p], {})
  assert.equal(p.price, 0.5)
  assert.equal(p.change, 1.2)
})
test('when historical quotes are unavailable, preserve the real change or leave it blank', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }))
  const a = token('ETH'),
    b = token('BTC')
  b.change = 0
  await tokenChanges([a, b], [], new Map(), false, noContract, now)
  assert.equal(a.change, undefined)
  assert.equal(b.change, 0)
})
