import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  evmNetworks,
  networks,
  publicEvm,
  network,
  robinhoodPriceSource,
  type Position,
} from '../shared/model.ts'
import { evm } from '../server/wallets.ts'
import { prices } from '../server/markets.ts'
import { chainId } from '../server/xstocks.ts'
import { balanceQuery, positiveBalances } from '../server/evm-discovery.ts'
import { robinhoodStocks } from '../server/robinhood.ts'
import { contracts } from '../server/tokens.ts'

const wallet = '0x' + '1'.repeat(40)
const apple = '0x' + 'a'.repeat(40)
const wrapped = contracts[4663][0][0]
const token = '0x' + 'b'.repeat(40)
const unit = 10n ** 18n
const word = (n: number | bigint) => n.toString(16).padStart(64, '0')
const batch = (balances: (bigint | null)[]) =>
  '0x' +
  word(32) +
  word(balances.length) +
  balances.map((_, i) => word(32 * balances.length + 128 * i)).join('') +
  balances.map((n) => word(n == null ? 0 : 1) + word(64) + word(32) + word(n ?? 0)).join('')
const main = network('evm')!
function providers(
  t: TestContext,
  options: { broken?: number; noMulticall?: boolean; badQuote?: boolean } = {},
) {
  const nodes = new Map(
    evmNetworks.flatMap((n) =>
      publicEvm[n.chain!].map((host) => [new URL('https://' + host).href, n.chain!] as const),
    ),
  )
  const contacted = new Set<number>()
  const deployments = [{ chainId: 4663, contractAddress: apple }]
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const u = new URL(url)
    calls.push(u.host)
    if (u.hostname === 'api.robinhood.com') {
      if (u.pathname === '/rhj/assets')
        return Response.json({
          assets: [{ tokenName: 'Apple', tokenSymbol: 'AAPL', currentMultiplier: '1.25', deployments }],
        })
      if (u.pathname === '/rhj/prices/AAPL')
        return Response.json({
          quotes: [
            {
              tokenSymbol: 'AAPL',
              currency: 'USD',
              bid: '79',
              ask: '81',
              deployments: options.badQuote ? [{ chainId: 1, contractAddress: apple }] : deployments,
            },
          ],
        })
    }
    if (u.hostname === 'api.coingecko.com')
      return Response.json([
        { id: 'asset', symbol: 'coin', name: 'Coin', platforms: { 'optimistic-ethereum': token } },
      ])
    if (u.hostname === 'eth.blockscout.com') return Response.json({ items: [] })
    if (u.hostname === 'api.zerion.io') return Response.json({ data: [] })
    if (u.hostname === 'pro-openapi.debank.com')
      return Response.json(
        u.pathname.endsWith('all_token_list')
          ? [
              { chain: 'eth', id: 'eth', symbol: 'ETH', amount: 3 },
              { chain: 'robinhood-chain', id: wrapped, symbol: 'WETH', amount: 2 },
              { chain: 'op', id: token, symbol: 'COIN', amount: 3 },
            ]
          : [],
      )
    const chain = nodes.get(u.href)
    if (!chain) return new Response(null, { status: 404 })
    const body = JSON.parse(String(init.body))
    if (body.method === 'eth_getBalance') contacted.add(chain)
    if (options.broken === chain) return new Response(null, { status: 503 })
    if (body.method === 'eth_getBalance')
      return Response.json({ result: '0x' + word(chain === 4663 ? 0n : unit) })
    if (body.method === 'eth_call') {
      if (options.noMulticall) return Response.json({ result: '0x' })
      if (body.params[0].data !== balanceQuery([chain === 4663 ? apple : token], wallet))
        return Response.json({ error: { code: 3 } })
      return Response.json({ result: batch([unit]) })
    }
    return Response.json(
      body
        .map(({ id, params: [{ to, data }] }: { id: number; params: [{ to: string; data: string }] }) => {
          const held = (chain === 4663 && [apple, wrapped].includes(to)) || (chain === 10 && to === token)
          return { id, result: '0x' + word(data === '0x313ce567' ? 18 : held ? unit * 2n : 0) }
        })
        .reverse(),
    )
  })
  return { contacted, calls }
}

test('the scan reaches every configured mainnet and finds Robinhood stock without gas or API keys', async (t) => {
  const { contacted, calls } = providers(t)
  assert.equal(evmNetworks.length, Object.keys(publicEvm).length)
  assert.ok(evmNetworks.length >= 48)
  for (const n of networks.filter((n) => n.evm && n.chain)) {
    assert.equal(chainId(n.name), n.chain, n.name)
    assert.equal(chainId(n.id), n.chain, n.id)
  }
  const warnings: string[] = []
  const cache = new Map()
  const ps = await evm(main, wallet, {}, warnings, [], cache)
  assert.deepEqual(warnings, [])
  assert.deepEqual(contacted, new Set(evmNetworks.map((n) => n.chain)))
  assert.equal(ps.filter((p) => !p.contract).length, evmNetworks.length)
  assert.equal(ps.find((p) => p.chain === 'Robinhood Chain' && !p.contract)?.quantity, 0)
  assert.equal(ps.find((p) => p.contract === token)?.quantity, 2)
  const issue = ps.find((p) => p.contract === apple)!
  assert.equal(issue.quantity, 2)
  await robinhoodStocks(ps, cache)
  assert.equal(issue.price, 100)
  assert.equal(issue.priceSource, robinhoodPriceSource)
  assert.equal(issue.assetClass, 'stock')
  assert.equal(calls.filter((c) => c === 'api.coingecko.com').length, 1)
  assert.equal(calls.filter((c) => c === 'api.robinhood.com').length, 2)
})

test('partial DeBank results and empty Zerion results do not short-circuit or duplicate chains and contracts', async (t) => {
  const { contacted } = providers(t)
  const ps = await evm(main, wallet, { DeBank: { key: 'test' } }, [])
  assert.equal(contacted.size, evmNetworks.length - 1)
  assert.equal(contacted.has(1), false)
  assert.deepEqual(
    ps.filter((p) => chainId(p.chain) === 1 && !p.contract).map((p) => p.quantity),
    [3],
  )
  assert.deepEqual(
    ps.filter((p) => p.contract === token).map((p) => p.quantity),
    [3],
  )
  assert.deepEqual(
    ps.filter((p) => p.contract === wrapped).map((p) => p.quantity),
    [2],
  )
  assert.equal(ps.filter((p) => p.contract === apple).length, 1)
  const again = await evm(main, wallet, { Zerion: { key: 'test' } }, [], ps)
  assert.equal(again.filter((p) => p.contract === apple).length, 1)
  assert.equal(again.filter((p) => p.contract === token).length, 1)
  assert.equal(contacted.size, evmNetworks.length)
})

test('an unavailable network retains its last native and contract balances without blocking other networks', async (t) => {
  providers(t, { broken: 4663 })
  const old: Position = {
    id: 'old',
    symbol: 'ETH',
    quantity: 7,
    price: 100,
    chain: 'Robinhood Chain',
    name: 'ETH',
  }
  const saved = { ...old, id: 'saved', contract: apple, symbol: 'AAPL' }
  const warnings: string[] = []
  const ps = await evm(main, wallet, {}, warnings, [old, saved])
  assert.deepEqual(
    ps.filter((p) => chainId(p.chain) === 4663),
    [old, saved],
  )
  assert.equal(ps.find((p) => p.chain === 'Base')?.quantity, 1)
  assert.match(warnings.join(' '), /Robinhood Chain.*previous balances/)
})

test('Robinhood falls back to issuer contract reads and rejects mismatched quotes or lookalike tickers', async (t) => {
  providers(t, { noMulticall: true, badQuote: true })
  const cache = new Map()
  const ps = await evm(network('robinhood')!, wallet, {}, [], [], cache)
  const issue = ps.find((p) => p.contract === apple)!
  assert.equal(issue.quantity, 2)
  const other = { ...issue, chain: 'Base' },
    fake = { ...issue, contract: token }
  assert.deepEqual([...(await robinhoodStocks([issue, other, fake], cache))], [issue])
  assert.equal(issue.price, null)
  assert.equal(fake.assetClass, undefined)
  assert.equal(other.assetClass, undefined)
})

test('native fallbacks require the asset ID, chain, matching symbol and a current quote', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const id = new URL(input).pathname.split('/').at(-1)
    if (id === 'ip-story' || id === 'go-gochain')
      return Response.json({
        id,
        symbol: id === 'ip-story' ? 'DATA' : 'GO',
        last_updated: new Date(id === 'ip-story' ? 0 : Date.now()).toISOString(),
        quotes: { USD: { price: 0.5, percent_change_24h: 5 } },
      })
    return Response.json({ products: [{ product_id: 'DATA-USD', price: 777 }] })
  })
  const go: Position = { id: 'go', name: 'GoChain', chain: 'GoChain', symbol: 'GO', quantity: 1, price: null }
  const story = { ...go, chain: 'Story', symbol: 'DATA', coinId: 'story-2' }
  const imposter = { ...go, chain: 'Other' }
  await prices([go, story, imposter], {})
  assert.equal(go.price, 0.5)
  assert.equal(go.priceSource, 'CoinPaprika')
  assert.equal(story.price, null)
  assert.equal(imposter.price, null)
})

test('Multicall skips reverted and zero balances and rejects invalid offsets and truncated data', () => {
  const addresses = [token, apple, wrapped]
  const raw = batch([0n, unit, null])
  assert.deepEqual(positiveBalances(raw, addresses), [apple])
  for (const bad of [
    raw.slice(0, 130),
    raw.slice(0, 130) + word(0) + raw.slice(194),
    '0x',
    null,
    batch([0n]),
  ])
    assert.throws(() => positiveBalances(bad, addresses), /Invalid Multicall/)
})
