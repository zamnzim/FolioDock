import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { seededApp } from './fixture.ts'
import {
  type Account,
  type Health,
  type Position,
  providers,
  snapshot,
  historyValue,
  sum,
  assetKey,
} from '../shared/model.ts'
import { assets } from '../src/format.ts'
import { coin, prices } from '../server/providers.ts'
import { classify, supplement } from '../server/extra.ts'
import { monitor } from '../server/health.ts'
import { portfolioView, refresh, type State } from '../server/store.ts'
import { heliusItem, resolveSolanaMints, splPrograms } from '../server/solana-nfts.ts'
import { artwork } from '../server/tokens.ts'
import tokens from '../server/monerium.json' with { type: 'json' }
import equities from '../server/xstocks-evm.json' with { type: 'json' }

const address = '0x' + '2'.repeat(40)
const contract = '0x' + '3'.repeat(40)
const apple = 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'
const account = (network = 'ethereum', positions: Position[] = []): Account => ({
  network,
  positions,
  id: network,
  name: network,
  address,
  warnings: [],
})
function mock(t: TestContext, handler: (url: URL, body: any) => unknown) {
  const calls: { url: URL; headers: Headers; body: string }[] = []
  t.mock.method(globalThis, 'fetch', async (str: string, init: RequestInit) => {
    const url = new URL(str),
      body = String(init.body ?? '')
    calls.push({ url, headers: new Headers(init.headers), body })
    const r = handler(url, body.startsWith('{') ? JSON.parse(body) : body)
    return r instanceof Response ? r : Response.json(r)
  })
  return calls
}

test('Minimum compares portfolio asset value before rounding and masks dust across assets, movers and historical totals', () => {
  const amt = (symbol: string, price: number | null): Position => ({
    ...coin(symbol, 1, 'Ethereum'),
    price,
    change: 12,
  })
  const a = account('one', [
    amt('MICRO', 0.09999),
    amt('EDGE', 0.1),
    amt('SPLIT', 0.06),
    amt('NONE', null),
    { ...amt('PRINT', 2), assetClass: 'nft' },
    { ...amt('DEBT', 0.02), protocol: 'Aave', quantity: -1 },
  ])
  const b = account('two', [amt('SPLIT', 0.06), { ...amt('CASH', 0.01), manual: true }])
  const s: State = { accounts: [a, b], keys: {}, minimumUsd: 0.1, interval: 0, history: [snapshot([a, b])] }
  const view = portfolioView(s)
  assert.deepEqual(
    assets(view.accounts, view.history).map((x) => x.symbol),
    ['PRINT', 'SPLIT', 'EDGE'],
  )
  assert.equal(view.accounts[1].hiddenManual?.length, 1)
  assert.ok(!('components' in view.history[0]))
  assert.equal(historyValue(view.history[0], 'one', false), 0.14)
  assert.equal(historyValue(view.history[0], 'one', true), 2.14)
  assert.equal(historyValue(view.history[0], 'two', true), 0.06)
  s.minimumUsd = 0
  assert.equal(assets(portfolioView(s).accounts, []).length, 6)
  assert.equal(a.positions.length, 6)
})

test('Authenticated settings and key tests persist, report every saved provider and never echo failures or credentials', async (t) => {
  const password = randomUUID(),
    dir = mkdtempSync(join(tmpdir(), 'fd-keys-')),
    secret = randomUUID()
  mock(t, () => new Response(secret, { status: 403 }))
  const app = await seededApp(dir, password)
  let cookie = ''
  const post = (path: string, payload: object) =>
    app.inject({ method: 'POST', url: '/api/' + path, headers: { 'x-foliodock': '1', cookie }, payload })
  assert.equal((await post('keys/check', {})).statusCode, 401)
  cookie = 'fd=' + (await post('login', { username: 'admin', password })).cookies[0].value
  assert.equal((await post('settings', { interval: 0, minimumUsd: -1 })).statusCode, 400)
  assert.equal((await post('settings', { interval: 0, minimumUsd: 0.1, includeNfts: true })).statusCode, 200)
  const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  })
  for (const provider of providers) {
    const credentials =
      provider === 'Coinbase'
        ? pem
        : provider === 'Kraken'
          ? Buffer.from(secret).toString('base64')
          : undefined
    const res = await post('keys', { provider, key: secret, secret: credentials })
    assert.equal(res.statusCode, 200)
    assert.ok(!res.body.includes(secret))
  }
  await post('keys/check', {})
  let data
  for (let i = 0; i < 50; i++) {
    const res = await app.inject({ url: '/api/state', headers: { cookie } })
    assert.ok(!res.body.includes(secret))
    data = res.json()
    if (!data.busy) break
    await new Promise((r) => setTimeout(r, 10))
  }
  assert.equal(data.busy, false)
  assert.deepEqual(data.keys, providers)
  for (const name of data.keys) assert.match(data.health[name].error, /403/)
  await app.close()
  const next = await seededApp(dir, password)
  const login = await next.inject({
    method: 'POST',
    url: '/api/login',
    headers: { 'x-foliodock': '1' },
    payload: { username: 'admin', password },
  })
  assert.equal(login.json().minimumUsd, 0.1)
  assert.equal(login.json().includeNfts, true)
  assert.match(login.json().health['DefiLlama Pro'].error, /403/)
  assert.ok(!login.body.includes(secret))
  await next.close()
})

test('OpenSea combines pages by token ID, converts each floor once and never values NFTs by ticker', async (t) => {
  const a = account()
  const seen = mock(t, (u) => {
    if (u.pathname.endsWith('/nfts')) {
      const next = u.searchParams.has('next')
      return {
        nfts: [
          {
            contract,
            identifier: next ? '3' : '2',
            name: 'Work',
            collection: 'eth',
            quantity_string: next ? '1' : '2',
            image_url: 'https://i.seadn.io/file.png?sig=ignored',
          },
          { contract, identifier: '7', is_disabled: true },
        ],
        next: next ? null : 'c',
      }
    }
    if (u.pathname.endsWith('/stats')) return { total: { floor_price: 0.5, floor_price_symbol: 'WETH' } }
    if (u.host === 'api.coingecko.com') return { ethereum: { usd: 2000 } }
    return {}
  })
  const ps = await supplement(a, { OpenSea: { key: 'example' } }, [], [])
  await prices(ps, {})
  assert.equal(ps.length, 2)
  assert.notEqual(assetKey(ps[0]), assetKey(ps[1]))
  assert.equal(sum(ps), 3000)
  assert.equal(ps[0].artUrl, 'https://i.seadn.io/file.png')
  assert.equal(seen.filter((c) => c.url.pathname.endsWith('/stats')).length, 1)
  assert.ok(seen.every((c) => c.headers.has('x-api-key') === (c.url.host === 'api.opensea.io')))
  assert.deepEqual(artwork('https://i.seadn.io.bad.invalid/test.png'), {})
  assert.deepEqual(artwork('http://127.0.0.1/file.png'), {})
  const odd: Position = { ...coin('BTC', 1, 'Kraken'), assetClass: 'nft' }
  await prices([odd], {})
  assert.equal(odd.price, null)
})

test('Solana resolves vote keys through a second directory and replaces an SPL mint with one priced NFT', async (t) => {
  const mint = 'N'.repeat(40),
    vote = 'V'.repeat(44)
  const calls = mock(t, (u, b) => {
    if (b.method === 'getBalance') return { result: { value: 0 } }
    if (b.method === 'getTokenAccountsByOwner')
      return {
        result: {
          value: [
            {
              pubkey: 'acc',
              account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: '1' } } } } },
            },
          ],
        },
      }
    if (b.method === 'getProgramAccounts')
      return {
        result: [
          {
            pubkey: 'stake1',
            account: {
              lamports: 3e9,
              data: { parsed: { info: { stake: { delegation: { voter: vote } } } } },
            },
          },
        ],
      }
    if (b.method === 'getInflationReward') return { result: [null] }
    if (u.host === 'api.stakewiz.com') return new Response(null, { status: 429 })
    if (u.host === 'validators-api.marinade.finance')
      return { validators: [{ vote_account: vote, info_name: 'Example Node' }] }
    if (u.host === 'api.kamino.finance') return { sections: {}, lending: [] }
    if (u.pathname.includes('wallets/'))
      return [
        { mintAddress: mint, supply: 1, collection: 'collect', collectionName: 'Collect', name: 'Collect 1' },
      ]
    if (u.pathname.endsWith('/stats')) return { floorPrice: 5e8 }
    if (u.host === 'api.coingecko.com') return { solana: { usd: 100 } }
    return {}
  })
  const a = account('solana')
  const s: State = { keys: {}, accounts: [a], interval: 0, history: [] }
  await refresh(s)
  const p = a.positions.find((p) => p.protocol === 'Solana')!
  assert.equal(p.poolName, 'Example Node')
  assert.equal(p.validator, vote)
  assert.match(s.health!.Stakewiz.error!, /429/)
  assert.equal(a.positions.filter((p) => p.contract === mint).length, 1)
  assert.equal(s.history[0].values.solana, 300)
  assert.equal(s.history[0].nfts!.solana, 50)
  assert.ok(!calls.some((c) => c.url.host.includes('marinade') && c.url.href.includes(address)))
})

test('Multi-edition Token-2022 soulbound badges stay NFTs across ownership, pricing and marketplace changes', async (t) => {
  const mint = 'B'.repeat(44)
  const a = account('solana', [{ ...coin('OLD', 1, 'Solana'), contract: mint, id: 'spl-address', price: 80 }])
  const state: State = { interval: 0, history: [], accounts: [a], keys: {}, includeNfts: true }
  let owned = true,
    market = false
  const calls = mock(t, (u, b) => {
    if (b.method === 'getBalance') return { result: { value: 0 } }
    if (b.method === 'getTokenAccountsByOwner')
      return {
        result: {
          value:
            owned && b.params[1].programId === splPrograms[1]
              ? [
                  {
                    pubkey: 'spl-address',
                    account: {
                      data: {
                        parsed: {
                          info: {
                            mint,
                            tokenAmount: { decimals: 0, uiAmountString: '1' },
                            extensions: [{ extension: 'nonTransferableAccount' }],
                          },
                        },
                      },
                    },
                  },
                ]
              : [],
        },
      }
    if (b.method === 'getMultipleAccounts') {
      if (u.hostname === 'api.mainnet-beta.solana.com') return new Response(null, { status: 429 })
      return {
        result: {
          value: [
            {
              owner: splPrograms[1],
              data: {
                parsed: {
                  type: 'mint',
                  info: {
                    decimals: 0,
                    supply: '800',
                    mintAuthority: 'E'.repeat(44),
                    extensions: [
                      { extension: 'nonTransferable' },
                      {
                        extension: 'tokenMetadata',
                        state: {
                          mint,
                          name: 'Member badge',
                          symbol: 'BADGE',
                          additionalMetadata: [
                            ['soulbound', 'true'],
                            ['collection', 'Members'],
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      }
    }
    if (b.method === 'getProgramAccounts') return { result: [] }
    if (u.hostname === 'api.kamino.finance') return { sections: {}, lending: [] }
    if (u.hostname === 'api-mainnet.magiceden.dev')
      return market ? [{ mintAddress: mint, supply: 1, name: 'Member', collection: 'members' }] : []
    return {}
  })
  await refresh(state)
  assert.match(state.health!['api.mainnet-beta.solana.com'].error!, /429/)
  assert.equal(state.health!['solana-rpc.publicnode.com'].success, true)
  assert.equal(a.positions[0].name, 'Member badge')
  assert.equal(a.positions[0].collection, 'Members')
  market = true
  await refresh(state)
  assert.equal(a.positions[0].name, 'Member')
  assert.equal(a.positions[0].nonTransferable, true)
  assert.deepEqual(
    assets([a], state.history).map((p) => [p.assetClass, p.quantity, p.value]),
    [['nft', 1, null]],
  )
  assert.equal(state.history.at(-1)?.values.solana, 0)
  assert.equal(state.history.at(-1)?.nfts?.solana, 0)
  assert.equal(
    calls.filter((c) => c.url.pathname.endsWith('/stats') || c.url.hostname === 'api.jup.ag').length,
    0,
  )
  assert.equal(portfolioView({ ...state, minimumUsd: 0.1 }).accounts[0].positions.length, 1)
  assert.equal(portfolioView({ ...state, minimumUsd: 0 }).accounts[0].positions.length, 1)
  market = false
  owned = false
  await refresh(state)
  assert.equal(a.positions.length, 0)
})

test('Magic Eden can identify a collectionless NFT even if Helius listed an SPL balance', async (t) => {
  const mint = 'N'.repeat(44),
    decimal = 'D'.repeat(44)
  const a = account('solana')
  const keys = { Helius: { key: 'key' } }
  let indexed = true
  const calls = mock(t, (u) =>
    indexed && u.pathname.includes('wallets/')
      ? [
          { mintAddress: mint, supply: 1, name: 'Stand-alone' },
          { mintAddress: decimal, supply: 1, name: 'Ordinary coin' },
          { mintAddress: apple, supply: 1, name: 'Stock' },
          { mintAddress: 'T'.repeat(44), supply: 1, name: 'Unowned' },
          { mintAddress: 'H'.repeat(44), isSpam: true, name: 'Spam', supply: 1 },
        ]
      : [],
  )
  const token = { ...coin('SPL', 1, 'Solana'), contract: mint, tokenDecimals: 0 }
  const ps = await supplement(
    a,
    keys,
    [
      token,
      { ...token, contract: decimal, tokenDecimals: 6 },
      { ...token, contract: apple, assetClass: 'stock' },
    ],
    [],
  )
  assert.deepEqual(
    ps.map((p) => p.assetClass ?? 'token'),
    ['token', 'stock', 'nft'],
  )
  const p = ps.find((p) => p.contract === mint)!
  assert.equal(p.name, 'Stand-alone')
  assert.equal(p.slug, undefined)
  assert.equal(calls.length, 1)
  // The same NFT should no longer be treated as a coin if indexing lags on a later refresh.
  a.positions = ps
  indexed = false
  const withoutMarket = await supplement(a, keys, [token], [])
  assert.deepEqual(
    withoutMarket.map((p) => p.assetClass),
    ['nft'],
  )
})

test('Solana mint checks distinguish fixed singletons and Metaplex editions from fungible balances of one', async (t) => {
  const [fixed, edition, normal, mintable, decimal, wrongProgram] = ['A', 'B', 'C', 'D', 'E', 'F'].map((c) =>
    c.repeat(44),
  )
  const positions = [fixed, edition, normal, mintable, decimal, wrongProgram].map((mint) => ({
    ...coin('UNIT', 1, 'Solana'),
    id: mint,
    contract: mint,
    tokenDecimals: mint === decimal ? 6 : 0,
  }))
  const calls = mock(t, (_u, b) => {
    const [keys, config] = b.params
    return {
      result: {
        value: keys.map((key: string) =>
          config.encoding === 'base64'
            ? key === 'Y'.repeat(44)
              ? { owner: 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s', data: ['Bg==', 'base64'] }
              : null
            : {
                owner: key === wrongProgram ? 'not-token' : key === normal ? splPrograms[1] : splPrograms[0],
                data: {
                  parsed: {
                    type: 'mint',
                    info: {
                      decimals: 0,
                      supply: key === normal ? '100000' : '1',
                      extensions:
                        key === normal
                          ? [
                              { extension: 'nonTransferable' },
                              { extension: 'tokenMetadata', state: { mint: key, name: 'Loyalty points' } },
                            ]
                          : [],
                      mintAuthority:
                        key === edition ? 'Y'.repeat(44) : key === mintable ? 'Z'.repeat(44) : null,
                    },
                  },
                },
              },
        ),
      },
    }
  })
  const ps = await resolveSolanaMints(positions, ['https://api.mainnet-beta.solana.com'], [])
  assert.equal(calls.length, 2)
  assert.ok(!calls[0].body.includes(decimal))
  assert.deepEqual(
    ps.filter((p) => p.assetClass === 'nft').map((p) => p.contract),
    [fixed, edition],
  )
  assert.deepEqual(
    ps.filter((p) => !p.assetClass).map((p) => p.contract),
    [normal, mintable, decimal, wrongProgram],
  )
})

test('Solana DAS honors explicit NFT standards and ignores burnt items and ordinary FungibleAsset entries', () => {
  const item = { interface: 'FungibleAsset', id: 'P'.repeat(44), token_info: { balance: 1, decimals: 0 } }
  assert.equal(heliusItem(item), undefined)
  assert.equal(heliusItem({ ...item, interface: 'ProgrammableNFT', burnt: true }), undefined)
  assert.equal(
    heliusItem({ ...item, content: { metadata: { token_standard: 'NonFungibleEdition' } } })?.assetClass,
    'nft',
  )
  assert.equal(
    heliusItem({ ...item, interface: 'V1_NFT', compression: { compressed: true } })?.assetClass,
    'nft',
  )
  const locked = { ...item, mint_extensions: { non_transferable: {} } }
  assert.equal(heliusItem(locked), undefined)
  assert.equal(heliusItem({ ...locked, content: { metadata: { soulbound: true } } })?.nonTransferable, true)
})

test('OpenSea fails over to Blockscout public while indexers fail over independently, including HTTP 200 provider errors', async (t) => {
  const state: State = {
    accounts: [account('ethereum')],
    keys: {
      Zerion: { key: 'hidden' },
      Blockscout: { key: 'hidden' },
      OpenSea: { key: 'hidden' },
      Etherscan: { key: 'hidden' },
    },
    interval: 0,
    history: [],
  }
  const calls = mock(t, (u) => {
    if (u.hostname === 'api.etherscan.io') return { status: '0', result: 'Invalid API Key hidden' }
    if (u.hostname === 'eth.blockscout.com') {
      if (u.pathname.endsWith('/nft') && u.searchParams.get('type') === 'ERC-721,ERC-1155')
        return { items: [{ id: '72', token: { address_hash: contract, name: 'Sketch' }, value: '1' }] }
      if (u.pathname.endsWith('/token-balances')) return []
      return { coin_balance: '1000000000000000000' }
    }
    if (u.hostname === 'api.coingecko.com') return { ethereum: { usd: 123 } }
    return new Response(null, { status: 401 })
  })
  await refresh(state)
  for (const name of Object.keys(state.keys)) assert.ok(state.health![name]?.error, name)
  assert.ok(!JSON.stringify(state.health).includes('hidden'))
  assert.equal(state.accounts[0].positions.find((p) => p.assetClass === 'nft')?.tokenId, '72')
  assert.equal(sum(state.accounts[0].positions), 123)
  for (const c of calls.filter((c) => c.url.host === 'eth.blockscout.com')) {
    assert.ok(!c.url.href.includes('hidden'))
    assert.ok(!c.headers.has('authorization'))
    assert.ok(!c.headers.has('x-api-key'))
  }
})

test('Failed Pro and CryptoCompare requests fall through to public DefiLlama and keep separate status', async (t) => {
  const state: { health?: Health } = {}
  const calls = mock(t, (u) => {
    if (u.host === 'pro-api.llama.fi') return new Response(null, { status: 429 })
    if (u.host === 'min-api.cryptocompare.com')
      return { Response: 'Error', Message: 'invalid api key secret' }
    if (u.host === 'coins.llama.fi') return { coins: { 'coingecko:bitcoin': { price: 50123 } } }
    return {}
  })
  const p = coin('BTC', 1, 'Bitcoin')
  await monitor(state, () =>
    prices([p], { 'DefiLlama Pro': { key: 'pro-key' }, CryptoCompare: { key: 'cc-key' } }),
  )
  assert.equal(p.price, 50123)
  assert.equal(p.priceSource, 'DefiLlama')
  assert.equal(state.health!.DefiLlama.success, true)
  assert.match(state.health!['DefiLlama Pro'].error!, /429/)
  assert.match(state.health!.CryptoCompare.error!, /Access denied/)
  assert.ok(!JSON.stringify(state.health).includes('secret'))
  for (const c of calls) {
    assert.equal(c.headers.get('x-api-key'), c.url.host === 'pro-api.llama.fi' ? 'pro-key' : null)
    assert.equal(
      c.headers.get('authorization'),
      c.url.host === 'min-api.cryptocompare.com' ? 'Apikey cc-key' : null,
    )
  }
})

test('Monerium matches on-chain contracts once and verifies the issuer response for the right address', async (t) => {
  const existing = tokens.find((t) => t.chain === 'ethereum' && t.symbol === 'EURe')!
  const calls = mock(t, (u) => {
    if (u.pathname === '/auth/token') return { access_token: 'bearer' }
    if (u.pathname.includes('/balances/'))
      return {
        address,
        chain: 'ethereum',
        balances: [
          { currency: 'eur', amount: '15.12' },
          { currency: 'gbp', amount: '1.23' },
        ],
      }
    return { items: [] }
  })
  const ps = await supplement(
    account(),
    { Monerium: { key: 'client', secret: 'secret' } },
    [{ ...coin('EURe', 15.12, 'eth'), contract: existing.address.toLowerCase() }],
    [],
  )
  assert.equal(ps.length, 2)
  assert.equal(ps.find((p) => p.symbol === 'GBPe')!.quantity, 1.23)
  assert.equal(
    calls.find((c) => c.url.pathname.startsWith('/balances/'))?.headers.get('authorization'),
    'Bearer bearer',
  )
  assert.ok(
    !calls.some(
      (c) =>
        c.url.host !== 'api.monerium.app' && (c.headers.has('authorization') || c.body.includes('secret')),
    ),
  )
})

test('Beacon uses the available epoch and checks withdrawal ownership. Failed access can use public Gwei balances', async (t) => {
  const a = account()
  a.validatorIds = [1, 2]
  let publicMode = false
  const calls = mock(t, (u) => {
    if (u.host === 'beaconcha.in') {
      if (publicMode) return new Response(null, { status: 403 })
      if (u.pathname.endsWith('state')) return { data: { data_freshness: { validator_data_epoch: 12345 } } }
      return {
        data: [1, 2].map((index) => ({
          validator: { index },
          balance: { current: '32000000000000000000' },
          withdrawal_credentials: { address: index === 1 ? address : contract },
          name: 'Pool ' + index,
        })),
      }
    }
    if (u.hostname.includes('beacon-api'))
      return {
        data: [1, 2].map((index) => ({
          index: String(index),
          balance: 32000000000,
          validator: {
            withdrawal_credentials: '0x01' + '0'.repeat(22) + (index === 1 ? address : contract).slice(2),
          },
        })),
      }
    return { items: [] }
  })
  const keys = { 'Beaconcha.in': { key: 'api-key' } }
  const ps = await supplement(a, keys, [], [])
  assert.equal(ps.length, 1)
  assert.equal(ps[0].quantity, 32)
  assert.equal(ps[0].poolName, 'Pool 1')
  assert.equal(
    JSON.parse(calls.find((c) => c.url.pathname.endsWith('validators/balances'))!.body).epoch,
    12345,
  )
  publicMode = true
  const second = await supplement(a, keys, [], [])
  assert.equal(second.length, 1)
  assert.equal(second[0].quantity, 32)
  assert.ok(!calls.some((c) => c.url.hostname !== 'beaconcha.in' && c.headers.has('authorization')))
})

test('New quotes use Pro and CryptoCompare when available and skip public fallbacks for priced assets', async (t) => {
  const calls = mock(t, (u) => {
    if (u.host === 'pro-api.llama.fi') return { coins: { 'coingecko:bitcoin': { price: 51000 } } }
    if (u.host === 'min-api.cryptocompare.com') return { ETH: { USD: 2100 } }
    return {}
  })
  const rows = [coin('BTC', 1, 'Bitcoin'), coin('ETH', 1, 'Ethereum')]
  await prices(rows, { 'DefiLlama Pro': { key: 'pro' }, CryptoCompare: { key: 'cc' } })
  assert.deepEqual(
    rows.map((p) => p.priceSource),
    ['DefiLlama Pro', 'CryptoCompare'],
  )
  assert.equal(sum(rows), 53100)
  assert.ok(
    !calls.some((c) => c.url.host === 'coins.llama.fi' && c.url.pathname.startsWith('/prices/current/')),
  )
  assert.ok(
    calls.some((c) => c.url.host === 'coins.llama.fi' && c.url.pathname.startsWith('/prices/historical/')),
  )
  assert.equal(
    calls.find((c) => c.url.host === 'min-api.cryptocompare.com')?.url.searchParams.get('fsyms'),
    'ETH',
  )
})

test('Failed floor estimates use only matching NFT identifiers from the fallback', async (t) => {
  const state: { health?: Health } = {}
  mock(t, (u) => {
    if (u.pathname.endsWith('/nfts'))
      return { nfts: [{ contract, identifier: '12', collection: 'prism', quantity_string: '2' }] }
    if (u.pathname.endsWith('/stats')) return new Response(null, { status: 503 })
    if (u.hostname === 'api.zerion.io')
      return {
        data: ['13', '12'].map((token_id) => ({
          attributes: {
            amount: 1,
            price: token_id === '12' ? 35 : 200,
            nft_info: { token_id, contract_address: contract, name: 'Prism' },
            collection_info: { name: 'Prism' },
          },
        })),
      }
    return {}
  })
  const rows = await monitor(state, () =>
    supplement(account(), { OpenSea: { key: 'sea' }, Zerion: { key: 'index' } }, [], []),
  )
  assert.equal(rows.length, 1)
  assert.equal(sum(rows), 70)
  assert.equal(rows[0].priceSource, 'Zerion collection floor')
  assert.match(state.health!.OpenSea.error!, /503/)
  assert.equal(state.health!.Zerion.success, true)
})

test('Only recognized xStock deployments classify as stocks', () => {
  const [contract] = Object.entries(equities).find(
    ([, v]) => v[0] === 'AAPLx' && (v[1] as number[]).includes(1),
  )!
  const rows = [
    { ...coin('AAPLx', 1, 'Solana'), contract: apple },
    { ...coin('AAPLx', 1, 'Solana'), contract: 'F'.repeat(33) },
    { ...coin('AAPLx', 1, 'Ethereum'), contract },
  ]
  for (const p of rows) classify(p)
  assert.deepEqual(
    assets([account('ethereum', rows)], []).map((a) => a.assetClass),
    ['stock', 'token'],
  )
  assert.equal(assets([account('ethereum', rows)], [])[0].quantity, 2)
})
