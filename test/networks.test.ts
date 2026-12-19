import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  type Account,
  type Position,
  day,
  network,
  evmNetworks,
  snapshot,
  historyValue,
  holdingKey,
} from '../shared/model.ts'
import { extraRpc } from '../shared/evm.ts'
import { locationOf } from '../shared/locations.ts'
import { filterAccounts, networksIn, filterHistory } from '../src/networks.ts'
import { assets } from '../src/format.ts'
import { coin } from '../server/providers.ts'
import { contracts } from '../server/tokens.ts'
import { portfolioView } from '../server/store.ts'
import { demo } from '../src/demo.ts'
import { evm } from '../server/wallets.ts'
import { keyedBalance } from '../server/keyed-evm.ts'
import { monitor } from '../server/health.ts'

const owner = '0x' + 'a'.repeat(40)
const wallet = (...positions: Position[]): Account => ({
  network: 'evm',
  name: 'Wallet',
  id: 'wallet',
  warnings: [],
  address: owner,
  positions,
})
const eth = (chain: string, quantity = 1): Position => ({ ...coin('ETH', quantity, chain), price: 100 })
const hour = 3600_000

test('asset badges combine native, custody and verified contract holdings without trusting ticker collisions', () => {
  const data = demo()
  const holdings = assets(data.accounts, data.history)
  const rows = holdings.filter((p) => p.symbol === 'ETH')
  assert.equal(rows.length, 1)
  assert.equal(holdings.filter((p) => p.symbol === 'BTC').length, 1)
  assert.deepEqual(
    rows[0].locations.map((l) => l.id),
    ['ethereum', 'base', 'Coinbase', 'Kraken'],
  )
  const z = { ...eth('eth'), coinId: undefined }
  const base = { ...eth('8453', 2), coinId: undefined }
  const fake = { ...base, contract: '0x' + 'b'.repeat(40) }
  const account = wallet(z, base, { ...base, chain: 'base' }, fake)
  const grouped = assets([account], [])
  assert.equal(grouped.length, 2)
  assert.equal(grouped[0].quantity, 5)
  assert.deepEqual(
    grouped[0].locations.map((l) => l.name),
    ['Ethereum', 'Base'],
  )
  assert.equal(locationOf(account, { chain: 'arb' }).id, 'arbitrum')
  assert.equal(locationOf(account, { chain: 'robinhood-chain' }).id, 'robinhood')
  const usdc = (chain: string, address: string) => ({
    ...coin('USDC', 1, chain),
    coinId: undefined,
    contract: address,
  })
  const ethereum = usdc('Ethereum', contracts[1][0][0]),
    other = usdc('Base', contracts[8453][0][0].toUpperCase())
  assert.equal(holdingKey(ethereum), holdingKey(other))
  assert.notEqual(holdingKey(ethereum), holdingKey(usdc('Base', ethereum.contract)))
  assert.notEqual(holdingKey(ethereum), holdingKey(usdc('Ethereum', fake.contract)))
})

test('filtered balance, NFT value, DeFi, history and minimums stay scoped across an aggregate wallet', () => {
  const a = wallet(
    eth('Ethereum', 3),
    eth('Base'),
    { ...eth('Base', 2), protocol: 'Lend' },
    { ...eth('Base', 4), assetClass: 'nft', id: 'art' },
    { ...coin('DUST', 1, 'Base'), price: 0.005 },
  )
  const point = snapshot([a])
  const view = portfolioView({ accounts: [a], history: [point], interval: 15, minimumUsd: 0.1, keys: {} })
  assert.deepEqual(
    networksIn(view.accounts).map((c) => c.id),
    ['base', 'ethereum'],
  )
  const scoped = filterAccounts(view.accounts, 'base')
  assert.equal(scoped[0].positions.length, 3)
  const [history] = filterHistory(view.history, scoped, 'base')
  assert.equal(historyValue(history, 'wallet'), 300)
  assert.equal(historyValue(history, 'wallet', true), 700)
  assert.equal(historyValue(view.history[0], 'wallet'), 600)
  assert.equal(filterHistory([{ ...point, chains: undefined }], scoped, 'base').length, 0)
  assert.equal(filterAccounts(view.accounts, 'solana').length, 0)
  assert.equal(a.positions.length, 5)
  assert.equal(filterAccounts(view.accounts, ''), view.accounts)
})

test('Expanse and Etho are part of the keyless scan, unverified routes require a key and retired networks stay excluded', () => {
  assert.equal(evmNetworks.length, 50)
  assert.equal(network('expanse')!.chain, 2)
  assert.equal(network('ether1')!.chain, 1313114)
  for (const n of ['expanse', 'ether1']) assert.ok(evmNetworks.includes(network(n)!))
  assert.equal(extraRpc(106, []), false)
  assert.equal(extraRpc(106, ['RouteMesh']), true)
  assert.equal(extraRpc(64, ['RouteMesh']), false)
  assert.equal(extraRpc(64, ['thirdweb']), true)
  for (const id of [99, 820, 1101, 1284, 1285, 81457])
    assert.equal(extraRpc(id, ['RouteMesh', 'thirdweb']), false)
})

test('a stale keyed RPC is rejected before the address is sent, then a fresh alternative succeeds', async (t) => {
  const seen: { host: string; path: string; method: string; params: unknown[] }[] = []
  const now = Date.now()
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input),
      { method, params } = JSON.parse(String(init.body))
    seen.push({ host: url.hostname, path: url.pathname, method, params })
    const old = url.hostname === 'lb.routeme.sh'
    const result =
      method === 'eth_chainId'
        ? '0x6a'
        : method === 'eth_getBlockByNumber'
          ? { timestamp: Math.trunc((now - (old ? 2 * day : 10000)) / 1000) }
          : '0xde0b6b3a7640000'
    return Response.json({ result })
  })
  const state = {}
  const ps = await monitor(state, () =>
    evm(
      network('velas_evm')!,
      owner,
      { RouteMesh: { key: 'first-key' }, thirdweb: { key: 'second-key' } },
      [],
    ),
  )
  assert.equal(ps[0].quantity, 1)
  assert.deepEqual(
    seen.filter((r) => r.method === 'eth_getBalance').map((r) => r.host),
    ['106.rpc.thirdweb.com'],
  )
  assert.ok(
    seen
      .filter((r) => r.host === 'lb.routeme.sh')
      .every((r) => r.path === '/rpc/106/first-key' && !JSON.stringify(r.params).includes(owner)),
  )
  assert.ok(seen.filter((r) => r.host === '106.rpc.thirdweb.com').every((r) => r.path === '/second-key'))
  assert.doesNotMatch(JSON.stringify(state), /first-key|second-key|0xaaaa/)
  assert.match(JSON.stringify(state), /No recent block/)
  await assert.rejects(keyedBalance('thirdweb', 108, 'another-key', owner, new Map()))
  assert.equal(seen.at(-1)!.method, 'eth_chainId')
})

test('new per-chain snapshots preserve a genuine zero when ETH is moved off Base', () => {
  const a = wallet(eth('Ethereum'), eth('Base'))
  const before = snapshot([a], Date.now() - hour)
  const after = snapshot([wallet(eth('Ethereum'))])
  const history = filterHistory([before, after], [a], 'base')
  assert.deepEqual(
    history.map((p) => p.values.wallet),
    [100, 0],
  )
})
