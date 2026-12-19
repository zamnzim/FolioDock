import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, createHash } from 'node:crypto'
import { kraken } from '../server/providers.ts'
import { monitor } from '../server/health.ts'
import { refresh, portfolioView, type State } from '../server/store.ts'
import { positionKind, sum, type Health } from '../shared/model.ts'
import { assets, stakingRate } from '../src/format.ts'
import { revalue } from '../shared/ticks.ts'

const key = { key: 'example-read-only', secret: Buffer.from('example-secret').toString('base64') }
function mock(
  t: TestContext,
  balances: object,
  allocations: unknown[] | Response,
  strategies: unknown[] | Response = [],
) {
  const calls: { url: URL; init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    calls.push({ url, init })
    const page = (rows: unknown[] | Response) =>
      rows instanceof Response ? rows : Response.json({ error: [], result: { items: rows } })
    switch (url.pathname) {
      case '/0/private/TradesHistory':
        return Response.json({ result: { trades: {} } })
      case '/0/private/Ledgers':
        return Response.json({ result: { ledger: {} } })
      case '/0/private/Balance':
        return Response.json({ error: [], result: balances })
      case '/0/private/Earn/Allocations':
        return page(allocations)
      case '/0/private/Earn/Strategies':
        return page(strategies)
      case '/0/public/Ticker':
        return Response.json({ result: { DOTUSD: { c: ['7'] } } })
      case '/api/v3/brokerage/market/products':
        return Response.json({
          products: [{ product_id: 'DOT-USD', price: '6', price_percentage_change_24h: '1' }],
        })
      default:
        return Response.json({})
    }
  })
  return calls
}
const allocation = (strategy_id: string, native_asset: string, amount: string, earned?: string) => ({
  strategy_id,
  native_asset,
  amount_allocated: { total: { native: amount, converted: '9999' } },
  total_rewarded: { native: earned, converted: '9876' },
})

test('Kraken spot, bonded and Auto Earn balances reconcile once across Assets, Staking, history and live prices', async (t) => {
  const calls = mock(
    t,
    { DOT: '20', 'DOT.B': '90', 'DOT.F': '10' },
    [
      {
        ...allocation('bond', 'DOT', '90', '3.18'),
        amount_allocated: { total: { native: '90' }, bonding: { native: '5' }, unbonding: { native: '4' } },
      },
      allocation('auto', 'DOT', '10', '0'),
      allocation('closed', 'DOT', '0', '20'),
    ],
    [
      { id: 'auto', asset: 'DOT', lock_type: { type: 'flex' }, apr_estimate: { low: '2', high: '2' } },
      {
        id: 'bond',
        asset: 'DOT',
        lock_type: { type: 'bonded' },
        apr_estimate: { low: '8.0000', high: '12.0000' },
      },
    ],
  )
  const state: State = {
    keys: { Kraken: key },
    interval: 0,
    history: [],
    accounts: [
      {
        id: 'k',
        name: 'My exchange',
        exchange: 'Kraken',
        network: 'Kraken',
        positions: [],
        warnings: [],
      },
    ],
  }
  await refresh(state)
  const account = state.accounts[0]
  assert.deepEqual(account.warnings, [])
  const rows = account.positions
  assert.equal(rows.length, 3)
  assert.equal(sum(rows), 840)
  assert.deepEqual(
    assets(state.accounts, state.history).map((p) => [p.symbol, p.quantity]),
    [['DOT', 20]],
  )
  const stakes = rows.filter((p) => positionKind(p) === 'staking')
  assert.deepEqual(
    stakes.map((p) => [p.poolName, p.quantity, p.earned, p.earnedSource, stakingRate(p).value]),
    [
      ['Bonded', 90, 3.18, 'reported', '8.00–12.00%'],
      ['Auto Earn', 10, 0, 'reported', '2.00%'],
    ],
  )
  assert.ok(stakes.every((p) => p.apy == null && stakingRate(p).unit === 'APR'))
  assert.equal(state.history[0].values.k, 840)
  assert.equal(state.history[0].staking?.k, 700)
  assert.equal(state.history[0].defi.k, 0)
  const filtered = portfolioView({ ...state, minimumUsd: 150 })
  assert.equal(filtered.history[0].values.k, 700)
  assert.equal(sum(filtered.accounts[0].positions), 700)
  const now = Date.now()
  const live = revalue(
    { ...portfolioView(state), keys: ['Kraken'] },
    new Map([['Kraken:DOT', { market: 'Kraken:DOT', price: 8, at: now }]]),
    now,
  )
  assert.equal(live.history.at(-1)?.staking?.k, 800)
  assert.equal(live.history.at(-1)?.values.k, 960)
  assert.deepEqual(
    calls.filter((c) => c.url.pathname.includes('/private/')).map((c) => c.url.pathname),
    [
      '/0/private/Balance',
      '/0/private/Earn/Allocations',
      '/0/private/Earn/Strategies',
      '/0/private/TradesHistory',
      '/0/private/Ledgers',
    ],
  )
  let previous = 0
  for (const { url, init } of calls) {
    const h = new Headers(init.headers)
    if (!url.pathname.includes('/private/')) {
      assert.equal(h.has('API-Key') || h.has('API-Sign'), false)
      continue
    }
    assert.equal(url.origin, 'https://api.kraken.com')
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(h.get('API-Key'), key.key)
    const body = String(init.body)
    const nonce = url.pathname.endsWith('/Balance')
      ? Number(new URLSearchParams(body).get('nonce'))
      : JSON.parse(body).nonce
    assert.ok(nonce > previous)
    previous = nonce
    const digest = createHash('sha256')
      .update(nonce + body)
      .digest()
    assert.equal(
      h.get('API-Sign'),
      createHmac('sha512', Buffer.from(key.secret, 'base64'))
        .update(url.pathname)
        .update(digest)
        .digest('base64'),
    )
  }
})

test('Kraken keeps all four Earn balance types in Staking when allocations are denied, including saved balances', async (t) => {
  const calls = mock(
    t,
    { 'XETH.S': '2', 'USDC.M': '50', 'XXBT.F': '1', 'DOT.B': '3', DOT: '6', 'AAPLx.T': 2, 'ETH2.S': '0.1' },
    Response.json({ error: ['EGeneral:Permission denied', key.key] }),
  )
  const state: { health?: Health } = {}
  const warnings: string[] = []
  const rows = await monitor(state, () => kraken(key, warnings))
  assert.equal(calls.length, 2)
  assert.equal(state.health?.Kraken.success, true)
  assert.match(state.health?.['Kraken Earn allocations'].error ?? '', /Access denied/)
  assert.equal(warnings.length, 1)
  assert.ok(!JSON.stringify([state, warnings]).includes(key.key))
  assert.deepEqual(
    rows.filter((p) => positionKind(p) === 'staking').map((p) => [p.symbol, p.poolName]),
    [
      ['ETH', 'Staking'],
      ['USDC', 'Opt-in rewards'],
      ['BTC', 'Auto Earn'],
      ['DOT', 'Earn balance'],
      ['ETH', 'Staking'],
    ],
  )
  assert.deepEqual(
    rows.filter((p) => positionKind(p) === 'asset').map((p) => p.symbol),
    ['DOT', 'AAPLx'],
  )
  assert.equal(rows[5].assetClass, 'stock')
  for (const id of ['DOT.B', 'DOT.F', 'DOT.S', 'DOT.M']) {
    const saved = { ...rows[4], id }
    assert.equal(positionKind(saved), 'staking')
    assert.equal(positionKind({ ...saved, chain: 'Coinbase' }), 'asset')
    assert.equal(positionKind({ ...saved, manual: true }), 'asset')
  }
})

test('Kraken splits Auto Earn out of an unsuffixed holding and preserves Earn-only assets without strategy rates', async (t) => {
  mock(
    t,
    { XXBT: '2' },
    [allocation('a', 'XBT', '0.6', '0.01'), allocation('b', 'SOL', '4')],
    new Response(null, { status: 429 }),
  )
  const state: { health?: Health } = {}
  const warnings: string[] = []
  const rows = await monitor(state, () => kraken(key, warnings))
  assert.deepEqual(
    rows.map((p) => [p.symbol, p.quantity, positionKind(p)]),
    [
      ['BTC', 1.4, 'asset'],
      ['BTC', 0.6, 'staking'],
      ['SOL', 4, 'staking'],
    ],
  )
  assert.equal(rows[1].earned, 0.01)
  assert.equal(rows[2].earned, undefined)
  assert.equal(stakingRate(rows[2]).value, undefined)
  assert.match(state.health?.['Kraken Earn strategies'].error ?? '', /429/)
  assert.match(warnings[0], /strategies/)
})

test('Kraken never adds conflicting allocation totals to balances or invents rewards and APR', async (t) => {
  mock(
    t,
    { 'DOT.B': '1', DOT: '3', 'SOL.F': '5' },
    [allocation('a', 'DOT', '6', '1'), allocation('b', 'SOL', '5', 'bad')],
    [{ id: 'b', asset: 'SOL', lock_type: { type: 'instant' }, apr_estimate: { low: '5', high: '2' } }],
  )
  const warnings: string[] = []
  const rows = await kraken(key, warnings)
  assert.equal(rows.length, 3)
  assert.deepEqual(
    rows.filter((p) => p.symbol === 'DOT').map((p) => p.quantity),
    [1, 3],
  )
  assert.match(warnings[0], /differ for DOT/)
  const sol = rows.find((p) => p.symbol === 'SOL')!
  assert.equal(sol.poolName, 'Flexible')
  assert.equal(sol.aprEstimate, undefined)
  assert.equal(sol.earned, undefined)
})

test('Kraken rejects duplicate allocation IDs without discarding spot or explicitly marked Earn balances', async (t) => {
  const row = allocation('a', 'ETH', '2')
  const calls = mock(t, { 'ETH.B': '2', XETH: '7' }, [row, row])
  const warnings: string[] = []
  const rows = await kraken(key, warnings)
  assert.deepEqual(
    rows.map((p) => [p.quantity, positionKind(p)]),
    [
      [2, 'staking'],
      [7, 'asset'],
    ],
  )
  assert.equal(calls.length, 2)
  assert.match(warnings[0], /allocations unavailable/)
})
