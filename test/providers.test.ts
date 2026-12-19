import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify, createHmac, createHash } from 'node:crypto'
import { coinbase, kraken, coin, prices } from '../server/providers.ts'
import { wallet, vybe, zerion, kamino, debank } from '../server/wallets.ts'
import { refresh, record, type State } from '../server/store.ts'
import { sum, network, dailyPnL, day, type Account } from '../shared/model.ts'

function mock(t: TestContext, fn: (url: string, init: RequestInit) => unknown) {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error')
    return Response.json(fn(url, init))
  })
}
test('Coinbase uses a short-lived signed token, paginates and counts held balances', async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const secret = privateKey.export({ format: 'pem', type: 'sec1' }).toString()
  let calls = 0
  mock(t, (url, init) => {
    const [header, payload, sig] = (init.headers as Record<string, string>).Authorization.slice(7).split('.')
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
    assert.equal(claims.uri, 'GET api.coinbase.com/api/v3/brokerage/accounts')
    assert.equal(claims.exp - claims.nbf, 120)
    assert.equal(claims.iss, 'cdp')
    assert.ok(
      verify(
        'sha256',
        Buffer.from(header + '.' + payload),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(sig, 'base64url'),
      ),
    )
    if (calls++) assert.match(url, /cursor=more/)
    return {
      accounts: [
        { uuid: String(calls), currency: 'BTC', available_balance: { value: '1.2' }, hold: { value: '0.3' } },
      ],
      cursor: 'more',
      has_next: calls === 1,
    }
  })
  const data = await coinbase({
    key: 'organizations/test/apiKeys/example',
    secret: secret.replaceAll('\n', '\\n'),
  })
  assert.equal(data.length, 2)
  assert.equal(data[1].quantity, 1.5)
})
test('Kraken signs the read-only balance call and normalizes asset codes', async (t) => {
  const secret = Buffer.from('illustrative value')
  mock(t, (url, init) => {
    if (url.endsWith('/Earn/Allocations')) return { error: [], result: { items: [] } }
    assert.equal(url, 'https://api.kraken.com/0/private/Balance')
    const body = String(init.body)
    const nonce = new URLSearchParams(body).get('nonce')!
    const signed = Buffer.concat([
      Buffer.from('/0/private/Balance'),
      createHash('sha256')
        .update(nonce + body)
        .digest(),
    ])
    assert.equal(
      (init.headers as Record<string, string>)['API-Sign'],
      createHmac('sha512', secret).update(signed).digest('base64'),
    )
    return { error: [], result: { XXBT: '1.5', 'ETH.S': '0.2', ZUSD: '3', USDC: '0' } }
  })
  const ps = await kraken({ key: 'sample', secret: secret.toString('base64') })
  assert.deepEqual(
    ps.map((p) => p.symbol),
    ['BTC', 'ETH', 'USD'],
  )
  assert.equal(ps[2].price, 1)
})
test('Zerion selects protocol holdings, excludes spam, and deducts loans', async (t) => {
  mock(t, (url) => {
    assert.equal(new URL(url).searchParams.get('filter[positions]'), 'no_filter')
    return {
      data: ['Asset', 'Loan', 'Spam'].map((name, i) => ({
        id: name,
        attributes: {
          quantity: { float: i === 0 ? 4 : 1 },
          name,
          protocol: i === 1 ? 'Aave' : null,
          price: 3000,
          fungible_info: { symbol: 'ETH' },
          flags: { is_trash: i === 2 },
        },
        relationships: { chain: { data: { id: 'ethereum' } } },
      })),
    }
  })
  const ps = await zerion(network('evm')!, 'example', 'test')
  assert.equal(ps.length, 2)
  assert.equal(ps[1].protocol, 'Aave')
  assert.equal(sum(ps), 9000)
})
test('DeBank token and protocol values do not count receipt tokens twice', async (t) => {
  mock(t, (url) =>
    url.includes('all_token_list')
      ? [
          { symbol: 'ETH', chain: 'eth', id: 'eth', price: 2000, amount: 2 },
          { id: 'receipt', is_wallet: false, amount: 1, price: 500 },
        ]
      : [
          {
            id: 'protocol',
            name: 'Aave',
            chain: 'eth',
            portfolio_item_list: [{ name: 'Lending', stats: { net_usd_value: 500 } }],
          },
        ],
  )
  assert.equal(sum(await debank('address', 'test')), 4500)
})
test('Helius and Vybe combine token, native and net Solana positions', async (t) => {
  mock(t, (url, init) => {
    if (url.includes('vybenetwork'))
      return {
        data: {
          portfolio: [
            {
              platformId: 'kamino',
              type: 'borrowlend',
              value: 97.21,
              label: 'Lending',
              netApy: 0.046,
              data: { suppliedAssets: [{ symbol: 'USDC' }] },
            },
          ],
        },
      }
    const body = JSON.parse(String(init.body))
    if (body.method === 'getBalance') return { result: { value: 3000000000 } }
    return {
      result: {
        items: [
          {
            interface: 'FungibleToken',
            id: 'unknown',
            token_info: { balance: 12340000, decimals: 6, symbol: 'SOL', price_info: { price_per_token: 2 } },
          },
        ],
      },
    }
  })
  const account = { network: 'solana', address: 'example' } as Account
  const ps = await wallet(account, { Helius: { key: 'test' }, Vybe: { key: 'test' } }, [])
  assert.equal(ps[0].quantity, 3)
  assert.equal(ps[1].quantity, 12.34)
  assert.equal(ps[1].coinId, undefined)
  assert.equal(ps[2].symbol, 'USDC')
  assert.equal(ps[2].price, 97.21)
  assert.equal((await vybe('address', 'test'))[0].apy, 4.6)
})
test('Kamino reports signed net amounts and identifies liquidity receipt mints', async (t) => {
  mock(t, () => ({
    sections: {},
    lending: [
      {
        obligation: 'one',
        netValue: '150',
        netApy: '0.05',
        deposits: [{ symbol: 'ETH' }],
        borrows: [{ symbol: 'USDC' }],
      },
    ],
    liquidity: [{ shareMint: 'mint', strategy: 'lp', netValue: '23' }],
  }))
  const result = await kamino('somewhere', [])
  assert.equal(sum(result.positions), 173)
  assert.ok(result.receipts.has('mint'))
  assert.equal(result.positions[0].symbol, 'ETH / USDC')
  assert.equal(result.positions[0].apy, 5)
})
test('Etherscan V2 native amounts, USD prices and 24h mark-to-market', async (t) => {
  mock(t, (url) =>
    url.includes('etherscan')
      ? { status: '1', result: '2000000000000000000' }
      : { ethereum: { usd: 110, usd_24h_change: 10 } },
  )
  const ps = await wallet(
    { network: 'ethereum', address: 'example' } as Account,
    { Etherscan: { key: 'abc' } },
    [],
  )
  await prices(ps, {})
  assert.equal(sum(ps), 220)
  assert.equal(dailyPnL(ps).delta, 20)
})
test('Failed provider calls preserve previous values and do not disclose credentials', async (t) => {
  mock(t, () => {
    throw Error('secret_url')
  })
  const account: Account = {
    id: 'one',
    name: 'Example',
    network: 'Kraken',
    exchange: 'Kraken',
    warnings: [],
    positions: [coin('USD', 42, 'Kraken')],
    updated: 1,
  }
  const state: State = {
    accounts: [account],
    keys: { Kraken: { key: 'test', secret: 'abc' } },
    history: [],
    interval: 0,
  }
  await refresh(state)
  assert.equal(sum(account.positions), 42)
  assert.equal(account.updated, 1)
  assert.equal(account.warnings.length, 1)
  assert.ok(!account.warnings[0].includes('secret_url'))
  record(state, day)
  record(state, day + 100)
  assert.equal(state.history.length, 1)
  record(state, day * 4)
  assert.equal(state.history.length, 2)
  assert.deepEqual(state.history[0].prices, {})
})
test('A network outage preserves the previous native balance for that chain', async (t) => {
  const account: Account = {
    id: 'one',
    name: 'EVM',
    network: 'evm',
    address: 'example',
    warnings: [],
    positions: [coin('POL', 12, 'Polygon')],
  }
  mock(t, (url) => {
    if (url.includes('polygon') || url.includes('137.rpc.thirdweb.com')) throw Error()
    return { result: '0x0' }
  })
  const w: string[] = []
  const ps = await wallet(account, {}, w)
  assert.equal(ps.find((p) => p.symbol === 'POL')?.quantity, 12)
  assert.match(w.join(' '), /Polygon.*previous balances/)
})
