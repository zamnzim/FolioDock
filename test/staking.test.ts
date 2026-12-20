import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { type Position, network, positionKind, snapshot, sum } from '../shared/model.ts'
import { coin, prices } from '../server/providers.ts'
import { wallet, debank, zerion } from '../server/wallets.ts'
import { nearWallet } from '../server/near.ts'
import { cosmosYield, solanaYield } from '../server/yields.ts'
import { assets } from '../src/format.ts'

function mock(t: TestContext, handler: (url: URL, body: any) => unknown) {
  const calls: { url: URL; headers: Headers }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url: new URL(url), headers: new Headers(init.headers) })
    const data = handler(new URL(url), init.body && JSON.parse(String(init.body)))
    return data instanceof Response ? data : Response.json(data)
  })
  return calls
}

test('NEAR splits liquid, delegated and unbonding balances. Earnings and APY never add to NAV', async (t) => {
  const near = (n: number) => String(BigInt(n) * 10n ** 24n)
  const calls = mock(t, (url, body) => {
    if (url.hostname === 'api.fastnear.com')
      return { pools: [{ pool_id: 'pool.near' }, { pool_id: 'closed.near' }] }
    if (url.pathname.includes('staking-deposits')) return [{ validator_id: 'pool.near', deposit: near(9) }]
    if (url.pathname.endsWith('/validators/info')) return { data: { last_epoch_apy: 5 } }
    if (url.pathname.endsWith('/validators/pool.near'))
      return { data: { staking_status: 'active', fee_numerator: 1, fee_denominator: 10 } }
    if (body.params.request_type === 'view_account') return { result: { amount: near(2) } }
    const active = body.params.account_id === 'pool.near'
    const result = {
      staked_balance: near(active ? 10 : 0),
      unstaked_balance: near(active ? 1 : 0),
      can_withdraw: false,
    }
    return { result: { result: [...Buffer.from(JSON.stringify(result))] } }
  })
  const a = { id: 'a', network: 'near', name: 'N', address: 'alice.near', positions: [], warnings: [] }
  const ps = await wallet(a, { NearBlocks: { key: 'blocks' } }, [])
  for (const { url, headers } of calls)
    assert.equal(headers.get('Authorization'), url.host === 'api.nearblocks.io' ? 'Bearer blocks' : null)
  assert.deepEqual(
    ps.map((p) => p.quantity),
    [2, 10, 1],
  )
  assert.equal(ps[1].apy, 4.5)
  assert.equal(ps[1].earned, 2)
  assert.equal(ps[1].earnedSource, 'estimated')
  assert.equal(ps[2].category, 'Unbonding')
  assert.equal(ps[2].earned, undefined)
  for (const p of ps) p.price = 3
  const account = { ...a, positions: [...ps, { ...coin('NEAR', 1, 'NEAR'), protocol: 'Lending', price: 3 }] }
  const point = snapshot([account])
  assert.equal(point.values.a, 42)
  assert.equal(point.staking?.a, 33)
  assert.equal(point.defi.a, 3)
  assert.equal(assets([account], [])[0].quantity, 2)
  t.mock.restoreAll()
  mock(t, (_url, body) =>
    body?.params.request_type === 'view_account'
      ? { result: { amount: near(3) } }
      : new Response(null, { status: 429 }),
  )
  const warnings: string[] = []
  const partial = await nearWallet('alice.near', {}, ps, warnings)
  assert.deepEqual(
    partial.map((p) => p.quantity),
    [3, 10, 1],
  )
  assert.match(warnings[0], /staking unavailable/)
})
test('A NEAR contract balance works without a deposit ledger, liquid RPC or validator APY', async (t) => {
  mock(t, (url, body) => {
    if (url.host === 'api.fastnear.com') return { pools: [{ pool_id: 'validator.near' }] }
    if (body?.params.method_name === 'get_account')
      return {
        result: {
          result: [
            ...Buffer.from(
              JSON.stringify({
                staked_balance: '0',
                unstaked_balance: '1000000000000000000000000',
                can_withdraw: true,
              }),
            ),
          ],
        },
      }
    return new Response(null, { status: 503 })
  })
  const warnings: string[] = []
  const ps = await nearWallet('alice.near', {}, [], warnings)
  assert.match(warnings[0], /Liquid NEAR/)
  assert.deepEqual(
    ps.map((p) => [p.quantity, p.category, p.earned, p.apy, positionKind(p)]),
    [[1, 'Withdrawable', undefined, undefined, 'staking']],
  )
})
test('NEAR liquid staking reads exact 24-decimal balances and retains failed shares once alongside native balances', async (t) => {
  let unavailable = false
  mock(t, (url, body) => {
    if (url.host === 'api.fastnear.com') return { pools: [] }
    if (url.pathname.includes('staking-deposits')) return []
    const params = body?.params
    if (params?.request_type === 'view_account' && !unavailable)
      return { result: { amount: '3000000000000000000000000' } }
    if (params?.method_name === 'ft_balance_of') {
      const isMeta = params.account_id === 'meta-pool.near'
      if (isMeta && unavailable) return new Response(null, { status: 503 })
      assert.deepEqual(JSON.parse(Buffer.from(params.args_base64, 'base64').toString()), {
        account_id: 'alice.near',
      })
      const raw = isMeta ? '1500000000000000000000000' : unavailable ? '0' : '2000000000000000000000000'
      return { result: { result: [...Buffer.from(JSON.stringify(raw))] } }
    }
    return new Response(null, { status: 503 })
  })
  const ps = await nearWallet('alice.near', {}, [], [])
  assert.deepEqual(
    ps.map((p) => [p.symbol, p.quantity, positionKind(p)]),
    [
      ['NEAR', 3, 'asset'],
      ['stNEAR', 1.5, 'staking'],
      ['LiNEAR', 2, 'staking'],
    ],
  )
  unavailable = true
  const warnings: string[] = []
  const next = await nearWallet('alice.near', {}, ps, warnings)
  assert.deepEqual(
    next.map((p) => p.quantity),
    [3, 1.5],
  )
  assert.ok(warnings.some((w) => w.includes('liquid staking')))
})
test('Delegated Cardano stays spendable and appears once with lifetime rewards and recent pool return', async (t) => {
  mock(t, (u) =>
    u.pathname.endsWith('pool_history')
      ? [{ epoch_ros: 2 }, { epoch_ros: 4 }, { epoch_ros: null }]
      : [
          {
            delegated_pool: 'pool1example',
            total_balance: '10000000',
            rewards: '1500000',
            rewards_available: '400000',
          },
        ],
  )
  const [p] = await wallet(
    { name: 'Cardano', network: 'cardano', id: 'a', address: '00'.repeat(28), positions: [], warnings: [] },
    {},
    [],
  )
  assert.deepEqual([positionKind(p), p.quantity, p.earned, p.pending, p.apy], ['staking', 10, 1.5, 0.4, 3])
})
test('Solana accrual counts each epoch once and uses measured epoch duration', async (t) => {
  let epoch = 6
  mock(t, (_url, body) => {
    if (body.method === 'getInflationReward')
      return { result: [{ epoch, effectiveSlot: 2000, amount: 400000, postBalance: 1000400000 }] }
    if (body.method === 'getEpochInfo') return { result: { slotsInEpoch: 1000 } }
    return { result: body.params[0] === 2000 ? 172801 : 1 }
  })
  let previous: Position[] = []
  for (epoch of [6, 6, 7]) {
    const p = coin('SOL', 1, 'Solana')
    await solanaYield([p], previous, ['https://example.invalid'])
    assert.equal(p.earned, epoch === 6 ? 0.0004 : 0.0008)
    assert.ok(p.apy! > 7 && p.apy! < 8)
    previous = [p]
  }
})
test('Cosmos earned is observed increases plus rewards since a claim, net of commission for APY', async (t) => {
  mock(t, (u) => {
    if (u.pathname.endsWith('annual_provisions')) return { annual_provisions: 100 }
    if (u.pathname.endsWith('pool')) return { pool: { bonded_tokens: 1000 } }
    if (u.pathname.endsWith('params')) return { params: { community_tax: '.02' } }
    return { validator: { status: 'BOND_STATUS_BONDED', commission: { commission_rates: { rate: '.10' } } } }
  })
  let previous: Position[] = []
  for (const [amount, total] of [
    [2, 2],
    [3, 3],
    [3, 3],
    [0.5, 3.5],
  ]) {
    const p: Position = { ...coin('INJ', 50, 'Injective'), protocol: 'Injective', category: 'Staking' }
    await cosmosYield([p], previous, new Map([[p.id, 'val']]), new Map([['val', amount]]), 'example.invalid')
    assert.equal(p.earned, total)
    assert.ok(p.apy! > 9 && p.apy! < 10)
    previous = [p]
  }
})

test('Zerion combines only matching pool IDs on the same chain and links staking rewards separately', async (t) => {
  let i = 0
  function row(
    group: string,
    symbol: string,
    quantity: number,
    price: number | null,
    category = 'deposit',
    chain = 'ethereum',
    protocol = 'Uniswap V3',
  ) {
    return {
      id: String(i++),
      attributes: {
        group_id: group,
        position_type: category,
        protocol,
        quantity: { float: quantity },
        price,
        protocol_module: protocol === 'Lido' ? 'staked' : 'liquidity_pool',
        fungible_info: { symbol, implementations: [{ chain_id: chain, address: '0x' + 'a'.repeat(40) }] },
      },
      relationships: { chain: { data: { id: chain } } },
    }
  }
  const data = [
    row('id', 'ETH', 1, 1000),
    row('id', 'USDC', 500, 1),
    row('id', 'USDC', 7, 1, 'reward'),
    row('other', 'ETH', 2, 1000),
    row('other', 'USDC', 200, 1),
    row('id', 'ETH', 1, null, 'deposit', 'base'),
    row('s', 'ETH', 1, 1000, 'deposit', 'ethereum', 'Lido'),
    row('s', 'ETH', 0.02, 1000, 'reward', 'ethereum', 'Lido'),
  ]
  mock(t, (u) =>
    u.host === 'api.zerion.io'
      ? { data }
      : { coins: { ['base:0x' + 'a'.repeat(40)]: { price: 1000, confidence: 0.99 } } },
  )
  const ps = await zerion(network('evm')!, 'sample', 'fake-key')
  await prices(ps, {})
  const pools = ps.filter((p) => p.pool)
  assert.equal(pools.length, 3)
  assert.deepEqual(
    pools.map((p) => p.price),
    [1507, 2200, 1000],
  )
  assert.equal(pools[0].symbol, 'ETH / USDC')
  assert.deepEqual(
    pools[0].pool?.map((t) => t.role),
    ['deposit', 'deposit', 'reward'],
  )
  assert.equal(ps.filter((p) => positionKind(p) === 'staking').length, 2)
  assert.equal(sum(ps), 5727)
})
test('DeBank keeps the net value even when token components differ from it', async (t) => {
  const token = { symbol: 'UNI', amount: 10, price: 5, id: 'uni' }
  mock(t, (u) =>
    u.pathname.includes('all_token_list')
      ? []
      : [
          {
            id: 'uni',
            name: 'Uniswap V4',
            chain: 'eth',
            portfolio_item_list: [
              {
                name: 'Liquidity Pool',
                stats: { net_usd_value: 97 },
                detail: {
                  supply_token_list: [token, { symbol: 'USDC', amount: 45, price: 1 }],
                  reward_token_list: [{ ...token, amount: 1 }],
                },
              },
            ],
          },
        ],
  )
  const ps = await debank('address', 'test')
  await prices(ps, {})
  assert.equal(ps[0].pool?.length, 3)
  assert.equal(ps[0].symbol, 'UNI / USDC')
  assert.equal(sum(ps), 97)
})

test('Unknown pool reward quotes do not erase priced deposits or inflate net value', async (t) => {
  mock(t, () => ({}))
  const p: Position = {
    ...coin('ETH / USDC', 1, 'Base'),
    protocol: 'Uniswap',
    pool: [
      { role: 'deposit', symbol: 'ETH', quantity: 2, price: 1000 },
      { role: 'deposit', symbol: 'USDC', quantity: 500, price: 1 },
      { role: 'reward', symbol: 'OTHER', quantity: 8, price: null },
    ],
  }
  await prices([p], {})
  assert.equal(p.price, 2500)
  assert.equal(p.partialPool, true)
})
