import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HDKey } from '@scure/bip32'
import { bitcoinAccount, bitcoinBalance } from '../server/bitcoin.ts'
import { normalizeAddress } from '../server/addresses.ts'
import { wallet } from '../server/wallets.ts'
import { coin, prices } from '../server/providers.ts'
import { refresh } from '../server/store.ts'
import { explorerUrl, sum, type Account } from '../shared/model.ts'

// Public account vectors from BIP84 and BIP86.
const zpub =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs'
const xpub =
  'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ'
function account(network: string, address: string): Account {
  return { name: network, id: network, network, address, positions: [], warnings: [] }
}
function mock(t: TestContext, fn: (url: URL, body: any) => unknown) {
  const calls: URL[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const uri = new URL(url)
    calls.push(uri)
    const body = fn(uri, init.body && JSON.parse(String(init.body)))
    return body instanceof Response ? body : Response.json(body)
  })
  return calls
}

test('Bitcoin rejects private, testnet and corrupt keys. Address type controls both branches', () => {
  const native = bitcoinAccount(zpub, 'legacy')
  assert.equal(native.branch(0)(0), 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')
  assert.equal(native.branch(1)(0), 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el')
  assert.equal(
    bitcoinAccount(xpub, 'taproot').branch(0)(0),
    'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
  )
  assert.match(bitcoinAccount(xpub, 'legacy').branch(0)(0), /^1/)
  assert.match(bitcoinAccount(xpub).branch(0)(0), /^bc1q/)
  const key = HDKey.fromExtendedKey(xpub)
  const ypub = new HDKey({
    publicKey: key.publicKey!,
    chainCode: key.chainCode!,
    versions: { public: 0x049d7cb2, private: 0x049d7878 },
  }).publicExtendedKey
  assert.match(ypub, /^ypub/)
  assert.match(bitcoinAccount(ypub).branch(1)(1), /^3/)
  assert.equal(normalizeAddress('bitcoin', xpub), xpub)
  assert.equal(normalizeAddress('bitcoin', native.branch(0)(0)), native.branch(0)(0))
  for (const input of [xpub.slice(0, -1) + 'G', 'xprv123', 'yprv123', 'zprv123', 'tpubABC', 'bc1bad'])
    assert.throws(() => normalizeAddress('bitcoin', input))
  assert.throws(() => normalizeAddress('other', xpub))
  assert.equal(explorerUrl('bitcoin', xpub), undefined)
  assert.match(explorerUrl('bitcoin', native.branch(1)(0))!, /blockstream/)
})

test('Bitcoin discovery follows spent history, scans change and never sends the extended key', async (t) => {
  const b = bitcoinAccount(xpub)
  const used = new Map([
    [b.branch(0)(19), 0],
    [b.branch(0)(35), 100000000],
    [b.branch(1)(0), 25000000],
  ])
  const scanned = new Set<string>()
  const calls = mock(t, (url) => {
    if (url.hostname === 'blockchain.info') {
      const addresses = url.searchParams.get('active')!.split('|')
      for (const address of addresses) scanned.add(address)
      return Object.fromEntries(
        addresses.map((a) => [
          a,
          { n_tx: used.has(a) ? 2 : 0, final_balance: used.get(a) ?? 0, total_received: 0 },
        ]),
      )
    }
    return {
      chain_stats: {
        funded_txo_sum: used.get(url.pathname.split('/').at(-1)!),
        spent_txo_sum: 0,
        tx_count: 2,
      },
    }
  })
  const positions = await wallet(account('bitcoin', xpub), {}, [])
  assert.equal(positions[0].quantity, 1.25)
  assert.equal(scanned.size, 56 + 21)
  assert.ok(calls.every((url) => !url.href.includes('xpub')))
})

test('Missing Bitcoin batch entries get individual lookups and failures never return a partial total', async (t) => {
  const calls = mock(t, (url) => {
    if (url.host === 'blockchain.info') return {}
    if (url.host === 'mempool.space')
      return { chain_stats: { tx_count: 0, funded_txo_sum: 0, spent_txo_sum: 0 } }
    return new Response(null, { status: 429 })
  })
  assert.equal(await bitcoinBalance(zpub), 0)
  assert.equal(calls.filter((c) => c.host === 'mempool.space').length, 40)
  t.mock.restoreAll()
  mock(t, () => ({}))
  await assert.rejects(bitcoinBalance(zpub), /Bitcoin address unavailable/)
})

test('Cardano stake address uses account totals with rewards counted once and payment addresses stay separate', async (t) => {
  const stake = normalizeAddress('cardano', '00'.repeat(28))
  assert.equal(stake, 'stake1uyqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq28lj8u')
  assert.equal(normalizeAddress('cardano', stake.toUpperCase()), stake)
  assert.throws(() => normalizeAddress('cardano', stake + 'x'))
  assert.match(explorerUrl('cardano', stake)!, /stakeKey/)
  const payloads: object[] = []
  const calls = mock(t, (url, body) => {
    payloads.push(body)
    return url.pathname.endsWith('/address_info')
      ? [{ balance: '8000000' }]
      : [{ total_balance: '12250000', utxo: '12000000', rewards_available: '250000' }]
  })
  assert.equal((await wallet(account('cardano', stake), {}, []))[0].quantity, 12.25)
  assert.equal((await wallet(account('cardano', 'addr1example'), {}, []))[0].quantity, 8)
  assert.deepEqual(
    calls.map((x) => x.pathname),
    ['/api/v1/account_info', '/api/v1/address_info'],
  )
  assert.deepEqual(payloads, [{ _stake_addresses: [stake] }, { _addresses: ['addr1example'] }])
})

test('NEAR implicit and named accounts are accepted only with the correct public format', async (t) => {
  const address = 'ab'.repeat(32)
  assert.equal(normalizeAddress('near', address.toUpperCase()), address)
  assert.equal(normalizeAddress('near', 'ed25519:' + '1'.repeat(32)), '0'.repeat(64))
  for (const id of ['alice.near', 'aa', 'alice-3.sub_account.near'])
    assert.equal(normalizeAddress('near', id), id)
  for (const id of ['alice..near', 'alice.', 'x', 'ed25519:' + '1'.repeat(64), 'a'.repeat(65)])
    assert.throws(() => normalizeAddress('near', id))
  assert.throws(() => normalizeAddress('other', address))
  const calls = mock(t, (url, body) =>
    url.host === 'rpc.mainnet.near.org'
      ? { error: {} }
      : body.params.account_id === address
        ? { result: { amount: '1500000000000000000000000' } }
        : {},
  )
  assert.equal((await wallet(account('near', address), {}, []))[0].quantity, 1.5)
  assert.ok(calls.some((u) => u.hostname === 'rpc.mainnet.fastnear.com'))
})

test('INJ bank balance, paged validator delegations, unbonding and pending rewards are distinct', async (t) => {
  const a = account('injective', normalizeAddress('injective', '0x' + '0'.repeat(40)))
  assert.match(a.address!, /^inj1/)
  const requests = mock(t, (u) => {
    if (u.pathname.includes('/bank/')) return { balance: { denom: 'inj', amount: '500000000000000000' } }
    if (u.pathname.endsWith('/rewards'))
      return {
        total: [
          { denom: 'other', amount: '9999999999999999999999' },
          { denom: 'inj', amount: '250000000000000000.00' },
        ],
      }
    if (u.pathname.endsWith('unbonding_delegations'))
      return {
        unbonding_responses: [
          {
            validator_address: 'validator1',
            entries: [{ balance: '500000000000000000' }, { balance: '500000000000000000' }],
          },
        ],
      }
    const second = u.searchParams.get('pagination.key') === 'page+/='
    return {
      delegation_responses: [
        {
          delegation: { validator_address: second ? 'validator2' : 'validator1' },
          balance: { amount: '2000000000000000000', denom: 'inj' },
        },
      ],
      pagination: { next_key: second ? null : 'page+/=' },
    }
  })
  const ps = await wallet(a, {}, [])
  assert.deepEqual(
    ps.map((x) => x.quantity),
    [0.5, 2, 2, 1, 0.25],
  )
  assert.deepEqual(
    ps.map((x) => x.category),
    [undefined, 'Staking', 'Staking', 'Unbonding', 'Rewards'],
  )
  assert.equal(new Set(ps.map((p) => p.id)).size, 5)
  assert.equal(requests.filter((r) => /delegations|rewards|balances/.test(r.pathname)).length, 5)
  t.mock.restoreAll()
  mock(t, (u) => (u.host === 'api.coinbase.com' ? { data: { rates: { INJ: '0.05' } } } : {}))
  await prices(ps, {})
  assert.equal(sum(ps), 115)
  assert.equal(sum(ps.filter((p) => p.protocol === 'Injective')), 105)
})

test('Staking failure preserves saved data. A successful empty delegation list clears a closed position', async (t) => {
  const a = account('injective', 'inj1example')
  const old = { ...coin('INJ', 7, 'Injective'), protocol: 'Injective', category: 'Staking', price: 10 }
  a.positions = [old]
  let recovered = false
  const calls = mock(t, (u) => {
    if (u.pathname.includes('/bank/')) return { balance: { amount: '0' } }
    if (u.pathname.endsWith('/rewards')) return { total: [] }
    if (u.pathname.endsWith('unbonding_delegations')) return { unbonding_responses: [] }
    if (u.pathname.includes('/delegations/'))
      return recovered ? { delegation_responses: [] } : new Response(null, { status: 503 })
    return {}
  })
  const state = { accounts: [a], keys: {}, interval: 0, history: [] }
  await refresh(state)
  assert.deepEqual(a.positions, [old])
  assert.match(a.warnings.join(' '), /staking.*previous/)
  assert.ok(calls.some((c) => c.host === 'rest.cosmos.directory'))
  recovered = true
  await refresh(state)
  assert.deepEqual(a.positions, [])
  assert.deepEqual(a.warnings, [])
})

test('Invalid RPC data triggers Blockscout without forwarding keys. A real zero stops fallback', async (t) => {
  const key = 'private-test-key'
  const calls = mock(t, (u) =>
    u.hostname.endsWith('blockscout.com') ? { coin_balance: '1000000000000000000' } : { result: 'invalid' },
  )
  const ps = await wallet(account('ethereum', '0x' + '1'.repeat(40)), { Etherscan: { key } }, [])
  assert.equal(ps[0].quantity, 1)
  assert.ok(calls.slice(1).every((u) => !u.href.includes(key)))
  t.mock.restoreAll()
  const zero = mock(t, (url) => (url.pathname.endsWith('/tokens') ? { items: [] } : { result: '0x0' }))
  assert.equal((await wallet(account('ethereum', 'address'), {}, []))[0].quantity, 0)
  assert.equal(zero.filter((u) => !u.pathname.endsWith('/tokens')).length, 1)
})

test('Failed Blockchair or missing stake data use alternate sources without assuming zero', async (t) => {
  const calls = mock(t, (u) =>
    u.hostname.endsWith('zelcore.io')
      ? { balance: '50000000' }
      : u.pathname.endsWith('_cached')
        ? [{ total_balance: '2340000' }]
        : [],
  )
  assert.equal(
    (await wallet(account('litecoin', 'example'), { Blockchair: { key: 'my-secret' } }, []))[0].quantity,
    0.5,
  )
  assert.ok(!calls[1].href.includes('my-secret'))
  assert.equal((await wallet(account('cardano', '00'.repeat(28)), {}, []))[0].quantity, 2.34)
})

test('Public ERC-20 discovery uses contract-specific prices, filters spam and retains data during outages', async (t) => {
  const ethereumAccount = account('ethereum', '0x' + '1'.repeat(40))
  let outage = false
  const contract = '0x' + 'a'.repeat(40)
  const token = { type: 'ERC-20', address_hash: contract, decimals: '6', symbol: 'ETH', exchange_rate: '2' }
  mock(t, (url) =>
    url.pathname.endsWith('/token-balances')
      ? outage
        ? {}
        : [
            { token, value: '1250000' },
            { token, value: '1250000' },
            {
              token: { ...token, reputation: 'blacklisted', address_hash: '0x' + 'b'.repeat(40) },
              value: '99999999',
            },
            {
              token: { ...token, exchange_rate: null, address_hash: '0x' + 'c'.repeat(40) },
              value: '99999999',
            },
            { token: { ...token, type: 'ERC-721', address_hash: '0x' + 'd'.repeat(40) }, value: '99999999' },
          ]
      : { result: '0x0' },
  )
  ethereumAccount.positions = await wallet(ethereumAccount, {}, [])
  assert.equal(ethereumAccount.positions.length, 2)
  assert.equal(ethereumAccount.positions[1].contract, contract)
  assert.equal(ethereumAccount.positions[1].coinId, undefined)
  assert.equal(sum(ethereumAccount.positions), 2.5)
  outage = true
  const w: string[] = []
  assert.equal(sum(await wallet(ethereumAccount, {}, w)), 2.5)
  assert.match(w[0], /previous token balances/)
})
