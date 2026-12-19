import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ticker, parseTicks } from '../server/ticker.ts'
import { coin, prices } from '../server/providers.ts'
import { marketOf, revalue, type TickFrame } from '../shared/ticks.ts'
import { historyValue, dailyPnL, type Portfolio, type Position } from '../shared/model.ts'

const btc: Position = {
  ...coin('BTC', 2, 'Kraken'),
  price: 50,
  market: 'Kraken:BTC',
  priceSource: 'Kraken',
  change: 1,
}
const eth: Position = {
  ...coin('ETH', 1, 'Coinbase'),
  price: 20,
  market: 'Coinbase:ETH',
  priceSource: 'Coinbase',
}
function state(positions: Position[]): Portfolio {
  return {
    accounts: [{ id: 'sample', name: 'Example', network: 'ethereum', warnings: [], positions }],
    history: [],
    interval: 0,
    keys: [],
  }
}
const kraken = (at: number, last = 52) =>
  JSON.stringify({
    channel: 'ticker',
    type: 'update',
    data: [{ symbol: 'BTC/USD', last, change_pct: 4, timestamp: new Date(at).toISOString() }],
  })
const coinbase = (at: number, price = '19') =>
  JSON.stringify({
    type: 'ticker',
    product_id: 'ETH-USD',
    price,
    open_24h: '20',
    time: new Date(at).toISOString(),
  })

test('Both public trade feeds update P&L and live chart values without mutating account state', () => {
  const at = Date.now()
  const a = parseTicks('Kraken', kraken(at), at)[0]
  const b = parseTicks('Coinbase', coinbase(at), at)[0]
  const ticks = new Map([
    [a.market, a],
    [b.market, b],
  ])
  const base = state([btc, eth])
  const view = revalue(base, ticks, at)
  assert.deepEqual(
    view.accounts[0].positions.map((p) => p.price),
    [52, 19],
  )
  assert.equal(base.accounts[0].positions[0].price, 50)
  assert.equal(historyValue(view.history[0], 'sample', false), 123)
  assert.equal(dailyPnL(view.accounts[0].positions).delta.toFixed(2), '3.00')
  assert.equal(revalue(base, ticks, at + 16_000), base)
  for (const bad of [
    '{}',
    'malformed',
    kraken(at, -2),
    kraken(at - 90_000),
    kraken(at).replace('/USD', '/EUR'),
  ])
    assert.deepEqual(parseTicks('Kraken', bad, at), [])
  for (const bad of [
    'null',
    coinbase(at, 'Infinity'),
    coinbase(at, '0'),
    coinbase(at + 90_000),
    coinbase(at).replace('-USD', '-BTC'),
  ])
    assert.deepEqual(parseTicks('Coinbase', bad, at), [])
})
test('Only matched markets move. Thresholds and NFT visibility apply on every tick', () => {
  const fixed: Position[] = [
    { ...btc, manual: true },
    { ...btc, priceSource: 'Coinbase' },
    { ...btc, market: undefined },
    { ...btc, assetClass: 'stock' },
    { ...btc, assetClass: 'nft' },
    { ...btc, aggregate: true },
    { ...btc, pool: [] },
  ]
  assert.ok(fixed.every((p) => !marketOf(p)))
  const base = state([btc, { ...eth, assetClass: 'nft', price: 0 }])
  base.minimumUsd = 100
  const at = Date.now()
  const from = (price: number) =>
    revalue(base, new Map([['Kraken:BTC', { market: 'Kraken:BTC', price, at }]]), at)
  assert.equal(from(49).accounts[0].positions.length, 1)
  assert.equal(from(49).accounts[0].positions[0].assetClass, 'nft')
  assert.equal(from(50).accounts[0].positions.length, 2)
  assert.equal(from(51).history[0].values.sample, 102)
})
test('Sockets are shared between tabs, coalesce trades, retry on disconnect and stop when idle', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  const sockets: Socket[] = []
  class Socket {
    readyState = 1
    onmessage?: (event: { data: string }) => void
    onopen?: () => void
    onclose?: () => void
    url: string
    sent = ''
    constructor(url: string) {
      this.url = url
      sockets.push(this)
    }
    close() {
      this.readyState = 3
      this.onclose?.()
    }
    send(data: string) {
      this.sent = data
    }
  }
  const original = globalThis.WebSocket
  globalThis.WebSocket = Socket as unknown as typeof WebSocket
  t.after(() => {
    globalThis.WebSocket = original
  })
  const data = state([btc, btc, eth, { ...eth, manual: true, market: 'Coinbase:SOL' }])
  const stream = ticker(() => data.accounts)
  const first: TickFrame[] = [],
    second: TickFrame[] = []
  const stop = stream.subscribe((frame) => {
    if (frame) first.push(frame)
  })
  const stop2 = stream.subscribe((frame) => {
    if (frame) second.push(frame)
  })
  t.mock.timers.tick(500)
  assert.equal(sockets.length, 2)
  for (const socket of sockets) socket.onopen?.()
  assert.deepEqual(JSON.parse(sockets[0].sent).product_ids, ['ETH-USD'])
  assert.deepEqual(JSON.parse(sockets[1].sent).params.symbol, ['BTC/USD'])
  sockets[0].onmessage?.({ data: coinbase(Date.now()) })
  sockets[1].onmessage?.({ data: kraken(Date.now(), 51) })
  sockets[1].onmessage?.({ data: kraken(Date.now(), 53) })
  sockets[1].onmessage?.({ data: kraken(Date.now(), 54).replace('BTC/USD', 'SOL/USD') })
  t.mock.timers.tick(500)
  assert.deepEqual(
    first.at(-1)!.ticks.map((t) => t.price),
    [19, 53],
  )
  assert.deepEqual(first, second)
  stop()
  sockets[0].close()
  t.mock.timers.tick(500)
  assert.equal(sockets.length, 2)
  t.mock.timers.tick(2500)
  assert.equal(sockets.length, 3)
  stop2()
  assert.ok(sockets.every((ws) => ws.readyState === 3))
  t.mock.timers.tick(60_000)
  assert.equal(sockets.length, 3)
})
test('Confirm an online Coinbase Exchange market if brokerage trading is disabled, skip offline pairs', async (t) => {
  const symbols = ['BTC', 'ETH']
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('market/products'))
      return Response.json({
        products: symbols.map((s) => ({ product_id: s + '-USD', trading_disabled: true, price: '20' })),
      })
    if (url.endsWith('exchange.coinbase.com/products'))
      return Response.json(
        symbols.map((s) => ({
          id: s + '-USD',
          quote_currency: 'USD',
          status: s === 'BTC' ? 'online' : 'offline',
        })),
      )
    if (url.endsWith('/Ticker'))
      return Response.json({ result: { XETHZUSD: { c: ['21'] }, XXBTZUSD: { c: ['22'] } } })
    return Response.json({})
  })
  const ps = symbols.map((s) => coin(s, 1, 'Coinbase'))
  await prices(ps, {})
  assert.deepEqual(
    ps.map((p) => p.market),
    ['Coinbase:BTC', 'Kraken:ETH'],
  )
})
