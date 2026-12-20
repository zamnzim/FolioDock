import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { readFileSync } from 'node:fs'
import { coin, kraken, prices } from '../server/providers.ts'
import { wallet } from '../server/wallets.ts'
import { stocks, stockSymbols, stockLogo, tokenImage } from '../server/tokens.ts'
import { type Position, positionKind, sum } from '../shared/model.ts'

function mock(t: TestContext, handler: (url: URL, init: RequestInit) => unknown) {
  const calls: { url: URL; headers: Headers }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url: new URL(url), headers: new Headers(init.headers) })
    const row = handler(new URL(url), init)
    return row instanceof Response ? row : Response.json(row)
  })
  return calls
}
const apple = 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'
const vvv = 'VVV4UdRywr7SLafPHzqXwRCw7myXkmgCtitXUvj8g8c'
const applePosition = (): Position => ({ ...coin('AAPLx', 2, 'Solana'), contract: apple })

test('Solana matches exact mints, scales Helius xStocks once and scopes each provider key', async (t) => {
  const fake = 'F'.repeat(35)
  const calls = mock(t, (u, i) => {
    if (u.hostname === 'mainnet.helius-rpc.com') {
      const { method } = JSON.parse(String(i.body))
      if (method === 'getBalance') return { result: { value: 0 } }
      return {
        result: {
          items: [apple, vvv, fake].map((id) => ({
            id,
            interface: 'FungibleToken',
            token_info: { symbol: 'VVV', decimals: 2, balance: 200, price_info: { price_per_token: 0 } },
          })),
        },
      }
    }
    if (u.hostname === 'api.vybenetwork.xyz') return { portfolio: [] }
    if (u.pathname === '/price/v3')
      return {
        [apple]: {
          usdPrice: 242,
          priceChange24h: 1.7,
          stockData: { id: 'xstocks', price: 240 },
          scaledUiConfig: {
            multiplier: 1,
            newMultiplier: 1.25,
            newMultiplierEffectiveAt: '2025-01-01T00:00:00Z',
          },
        },
        [vvv]: { usdPrice: 12, priceChange24h: 5 },
      }
    if (u.pathname.includes('tokens/v2'))
      return [{ id: fake, symbol: 'VVV', icon: 'https://attacker.invalid/icon' }]
    if (u.hostname === 'api.coingecko.com') return { 'venice-token': { usd: 99 } }
    if (u.hostname === 'api.coinbase.com') return { data: { rates: { VVV: 0.01 } } }
    return {}
  })
  const keys = {
    Helius: { key: 'helius-private' },
    Vybe: { key: 'vybe-private' },
    Jupiter: { key: 'jupiter-private' },
    CoinGecko: { key: 'cg-private' },
  }
  const ps = await wallet(
    { id: 'a', name: 'A', network: 'solana', address: 'wallet-sample', positions: [], warnings: [] },
    keys,
    [],
  )
  await prices(ps, keys)
  const [, stock, venice, spoof] = ps
  assert.deepEqual(
    [stock.symbol, stock.quantity, stock.price, stock.priceSource],
    ['AAPLx', 2.5, 242, 'Jupiter'],
  )
  assert.equal(stock.change, 1.7)
  assert.equal(stock.rawQuantity, undefined)
  assert.deepEqual([venice.symbol, venice.name, venice.price], ['VVV', 'Venice Token', 100])
  assert.equal(venice.priceSource, 'Coinbase')
  assert.equal(
    calls.some((c) => c.url.hostname === 'api.jup.ag' && c.url.href.includes(vvv)),
    false,
  )
  assert.equal(spoof.price, null)
  assert.equal(spoof.coinId, undefined)
  assert.equal(spoof.logo, undefined)
  for (const { url, headers } of calls) {
    assert.equal(headers.get('x-cg-demo-api-key'), url.host === 'api.coingecko.com' ? 'cg-private' : null)
    if (url.host === 'api.jup.ag') assert.equal(headers.get('x-api-key'), 'jupiter-private')
    if (!['mainnet.helius-rpc.com', 'api.vybenetwork.xyz'].includes(url.host)) {
      assert.ok(!url.href.includes('wallet-sample'))
      assert.ok(!url.href.includes('private'))
      if (url.host !== 'api.jup.ag') assert.equal(headers.get('x-api-key'), null)
    }
  }
})
test('Kraken spot covers Midnight and Earn while xStocks use tokenized pairs without forwarding account keys', async (t) => {
  const calls = mock(t, (u) => {
    if (u.pathname.endsWith('/Balance')) return { result: { MIDNIGHT: '10', 'AAPLx.T': 2, 'ETH.S': '0.1' } }
    if (u.pathname.endsWith('/Earn/Allocations')) return { result: { items: [] } }
    if (u.pathname === '/price/v3') return { [apple]: { usdPrice: 2000, stockData: { price: 210 } } }
    if (u.pathname.endsWith('Ticker'))
      return {
        result: u.searchParams.has('asset_class')
          ? { AAPLxUSD: { c: ['211'] }, AAPLSPVUSD: { c: ['999'] } }
          : { NIGHTUSD: { c: ['0.05'] }, XETHZUSD: { c: ['3000'] } },
      }
    if (u.pathname.endsWith('/products'))
      return { products: [{ product_id: 'NIGHT-USD', price: '0.04', price_percentage_change_24h: '3' }] }
    return {}
  })
  const ps = await kraken({ key: 'private', secret: 'c2VjcmV0' })
  await prices(ps, {})
  assert.deepEqual(
    [ps[0].symbol, ps[0].name, ps[0].coinId, ps[0].price, ps[0].change],
    ['NIGHT', 'Midnight', 'midnight-3', 0.05, undefined],
  )
  assert.equal(
    calls.some((c) => c.url.hostname === 'api.coingecko.com'),
    false,
  )
  assert.equal(positionKind(ps[2]), 'staking')
  assert.equal(sum(ps), 722.5)
  assert.equal(ps[1].priceSource, 'Kraken')
  assert.equal(ps[1].market, 'Kraken:AAPLx')
  assert.ok(calls.some((c) => c.url.searchParams.get('asset_class') === 'tokenized_asset'))
  assert.ok(!calls.some((c) => c.url.host === 'api.jup.ag'))
  for (const header of ['API-Key', 'API-Sign']) {
    assert.deepEqual(
      calls.filter((c) => c.headers.has(header)).map((c) => c.url.href),
      ['https://api.kraken.com/0/private/Balance', 'https://api.kraken.com/0/private/Earn/Allocations'],
    )
  }
})
test('Helius uses the issuer multiplier when Jupiter supplies only the stock reference. Public RPC shares stay unchanged', async (t) => {
  mock(t, (u) =>
    u.hostname === 'api.jup.ag'
      ? { [apple]: { stockData: { price: 204 } } }
      : u.pathname.endsWith('multiplier')
        ? { currentMultiplier: 1.5 }
        : new Response(null, { status: 429 }),
  )
  const raw = { ...applePosition(), rawQuantity: 2 }
  const ui = applePosition()
  await prices([raw, ui], {})
  assert.equal(raw.quantity, 3)
  assert.equal(raw.price, 204)
  assert.equal(ui.quantity, 2)
  assert.equal(sum([raw, ui]), 1020)
})
test('Market fallbacks preserve manual prices and use CoinGecko mints, DefiLlama IDs and liquid DEX pairs', async (t) => {
  const mint = 'F'.repeat(40)
  const token = (): Position => ({ ...coin('TEST', 1, 'Solana'), contract: mint })
  let dex = false
  mock(t, (u) => {
    if (u.hostname === 'api.jup.ag') return new Response(null, { status: 429 })
    if (u.pathname.includes('/token_price/')) return dex ? {} : { [mint]: { usd: 300 } }
    if (u.hostname === 'coins.llama.fi')
      return {
        coins: {
          'coingecko:near': { price: 7, confidence: 0.92 },
          ['solana:' + mint]: { price: 2, confidence: 0.01 },
        },
      }
    if (u.hostname === 'api.dexscreener.com')
      return [vvv, mint, mint, mint].map((mint, i) => ({
        baseToken: { address: mint },
        chainId: 'solana',
        liquidity: { usd: [90000, 100, 30000, 20000][i] },
        priceUsd: [5, 6, 302, 300][i],
      }))
    return {}
  })
  const near = coin('NEAR', 1, 'NEAR')
  const manual = { ...near, price: 4, manual: true }
  const first = token()
  await prices([first, near, manual], {})
  assert.equal(manual.price, 4)
  assert.deepEqual([near.price, near.priceSource], [7, 'DefiLlama'])
  assert.deepEqual([first.price, first.priceSource], [300, 'CoinGecko'])
  dex = true
  const second = token()
  await prices([second], {})
  assert.deepEqual([second.price, second.priceSource], [302, 'DEX Screener'])
})
test('Stock catalog maps to local PNGs or allowlisted raster images only', async (t) => {
  assert.ok(stocks.size >= 1500)
  assert.equal(stocks.get(apple)?.[0], 'AAPLx')
  const locals = [...stockSymbols.keys()].filter((s) => !stockLogo(s))
  for (const symbol of ['night', 'vvv', ...locals]) {
    const file = readFileSync('public/coins/' + symbol.toLowerCase() + '.png')
    assert.equal(file.subarray(1, 4).toString(), 'PNG')
  }
  const calls = mock(t, () => new Response('<svg></svg>'))
  assert.equal(await tokenImage('stock/not-a-stock'), undefined)
  assert.equal(await tokenImage('kraken/../../path'), undefined)
  assert.equal(await tokenImage('stock/AAFx'), undefined)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url.host, 'xstocks-metadata.backed.fi')
})
