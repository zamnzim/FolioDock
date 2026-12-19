import { test } from 'node:test'
import assert from 'node:assert/strict'
import { network, type Account, type Health } from '../shared/model.ts'
import { contracts } from '../server/tokens.ts'
import { wallet } from '../server/wallets.ts'
import { nftPositions } from '../server/nfts.ts'
import { monitor } from '../server/health.ts'
import { scoutPro } from '../server/scout.ts'

const address = '0x' + 'a'.repeat(40)
const contract = '0x' + 'b'.repeat(40)
const word = (n: number | bigint) => '0x' + n.toString(16).padStart(64, '0')
const account = (id: string): Account => ({ address, id, name: id, network: id, warnings: [], positions: [] })

test('Base and Polygon use public RPC to check tokens and saved NFTs without querying blocked public hosts', async (t) => {
  const hosts: string[] = []
  const batchSizes: number[] = []
  let chain = 8453
  t.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    hosts.push(new URL(input).hostname)
    const body = JSON.parse(String(options.body))
    if (body.method === 'eth_getBalance') return Response.json({ result: word(10n ** 18n) })
    batchSizes.push(body.length)
    return Response.json(
      body
        .map(({ id, params: [{ to, data }] }: any) => {
          let result: string | undefined
          if (data.startsWith('0x70a08231')) result = word(to === contracts[chain][0][0] ? 1234567 : 0)
          if (data.startsWith('0x6352211e') && data.endsWith('01')) result = word(BigInt(address))
          if (data.startsWith('0x6352211e') && data.endsWith('02')) result = word(BigInt(contract))
          if (data.startsWith('0x00fdd58e')) result = word(data.endsWith('03') ? 4 : 0)
          return result ? { id, result } : { id, error: { code: 3 } }
        })
        .reverse(),
    )
  })
  for (const id of ['base', 'polygon']) {
    const a = account(id)
    const net = network(id)!
    chain = net.chain!
    a.positions = ['1', '2', '3', '4', '5', '6'].map((tokenId) => ({
      chain: net.name,
      contract,
      tokenId,
      assetClass: 'nft',
      id: tokenId,
      name: 'Item',
      quantity: 1,
      price: null,
      symbol: 'NFT',
    }))
    const tokens = await wallet(a, {}, a.warnings)
    assert.equal(tokens[0].quantity, 1)
    assert.equal(tokens[1].symbol, 'USDC')
    assert.equal(tokens[1].quantity, 1.234567)
    const items = await nftPositions(a, {}, tokens, a.warnings)
    assert.deepEqual(
      items.map((p) => [p.tokenId, p.quantity]),
      [
        ['1', 1],
        ['3', 4],
      ],
    )
    assert.match(a.warnings.join(' '), /previously saved/)
  }
  assert.equal(Math.max(...batchSizes), 10)
  assert.ok(hosts.every((host) => !host.endsWith('blockscout.com')))
})

test('Ethereum paginates token holdings for NFT metadata. A 500 uses the independent route', async (t) => {
  const a = account('ethereum')
  const paths: string[] = []
  let failure = false
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input)
    paths.push(url.pathname)
    if (url.pathname.endsWith('/tokens')) {
      if (failure) return new Response(null, { status: 500 })
      if (url.searchParams.has('items_count')) return Response.json({ items: [] })
      return Response.json({
        items: [
          {
            token_id: '123',
            token: { address_hash: contract, name: 'Art' },
            token_instance: { metadata: { name: 'Ocean', image: 'ipfs://abc/art.png' } },
            value: '1',
          },
        ],
        next_page_params: { items_count: 1 },
      })
    }
    if (url.pathname.endsWith('/nft'))
      return Response.json({
        items: [{ id: '456', token: { address_hash: contract, name: 'Other' }, value: 1 }],
      })
    return new Response(null, { status: 500 })
  })
  const [first] = await nftPositions(a, {}, [], a.warnings)
  assert.equal(first.tokenId, '123')
  assert.equal(first.name, 'Ocean')
  assert.equal(first.artUrl, 'https://ipfs.io/ipfs/abc/art.png')
  assert.equal(paths.length, 2)
  assert.ok(paths.every((path) => path.endsWith('/tokens')))
  failure = true
  const [second] = await nftPositions(a, {}, [], a.warnings)
  assert.equal(second.tokenId, '456')
  assert.ok(paths.at(-1)?.endsWith('/nft'))
  assert.deepEqual(a.warnings, [])
})

test('Blockscout PRO 402 pauses repeat requests, reports the key issue and falls through without leaking credentials', async (t) => {
  const key = 'proapi_example'
  const requests: { url: URL; auth: string | null }[] = []
  const state: { health: Health } = {
    health: {
      'base.blockscout.com': { error: '403', checked: 1 },
      'polygon.blockscout.com': { error: '403', checked: 1 },
    },
  }
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    requests.push({ url, auth: new Headers(init.headers).get('authorization') })
    if (url.host === 'api.blockscout.com') return new Response(null, { status: 402 })
    return Response.json({
      items: [{ token_id: '7', token: { address_hash: contract, name: 'Art' }, value: '1' }],
    })
  })
  const read = () => nftPositions(account('ethereum'), { Blockscout: { key } }, [], [])
  await monitor(state, async () => {
    const lists = await Promise.all([read(), read()])
    assert.ok(lists.every((rows) => rows[0].tokenId === '7'))
  })
  assert.equal(requests.filter((r) => r.auth).length, 1)
  for (const r of requests) {
    assert.equal(r.auth, r.url.hostname === 'api.blockscout.com' ? 'Bearer ' + key : null)
    assert.ok(!r.url.href.includes(key))
  }
  assert.match(state.health.Blockscout.error!, /HTTP 402.*PRO.*credits/)
  assert.ok(!JSON.stringify(state.health).includes(key))
  assert.equal(state.health['base.blockscout.com'], undefined)
  assert.equal(state.health['polygon.blockscout.com'], undefined)
  await assert.rejects(scoutPro('1/api/v2/addresses/' + address, key, true))
  assert.equal(requests.filter((r) => r.auth).length, 2)
})
