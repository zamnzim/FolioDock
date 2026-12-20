import { test } from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { artwork, nftImage, publicAddress, rasterType } from '../server/artwork.ts'
import { seededApp } from './fixture.ts'
import { openStore } from '../server/store.ts'
import { solItem } from '../server/solana-nfts.ts'

const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
const ip = '1.1.1.1'
const destination = { address: ip, family: 4 }

test('Artwork URLs and network answers are limited to public HTTPS destinations and raster files', () => {
  for (const url of [
    'file:///etc/hosts',
    'http://art.example.org/a.jpg',
    'https://127.0.0.1',
    'https://user:secret@public.example.org',
    'https://2130706433',
    'https://0x7f000001',
    'https://[::1]',
    'https://art.internal/a.png',
    'https://art.example.org:3000/private',
    'data:image/svg+xml,<svg/>',
    'javascript:alert(1)',
  ])
    assert.deepEqual(artwork(url), {}, url)
  for (const addr of [
    '0.0.0.0',
    '10.1.1.1',
    '127.0.0.1',
    '192.168.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '100.64.0.1',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
    '64:ff9b::7f00:1',
    '2001:db8::1',
    'ff02::1',
  ])
    assert.equal(publicAddress(addr), false, addr)
  assert.equal(publicAddress(ip), true)
  assert.equal(publicAddress('2606:4700:4700::1111'), true)
  assert.equal(artwork('ipfs://abc/file.png?key=secret#frag').artUrl, 'https://ipfs.io/ipfs/abc/file.png')
  assert.equal(artwork('ar://abc').artUrl, 'https://arweave.net/abc')
  assert.equal(rasterType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), undefined)
  const bomb = Buffer.from(gif)
  bomb.writeUInt32BE(0xffffffff, 6)
  assert.equal(rasterType(bomb), undefined)
  assert.equal(rasterType(gif), 'image/gif')
})

test('The artwork proxy rejects mixed DNS, redirects, excessive responses and private metadata targets', async (t) => {
  let calls = 0
  t.mock.method(dns, 'lookup', async (host: string) =>
    host.startsWith('mixed.') ? [destination, { address: '169.254.169.254', family: 4 }] : [destination],
  )
  t.mock.method(https, 'get', (options: https.RequestOptions, callback: (stream: Readable) => void) => {
    calls++
    const path = options.path
    callback(
      Object.assign(Readable.from([Buffer.from('{"image":"https://mixed.example.org/file"}')]), {
        statusCode: path === '/redirect' ? 302 : 200,
        headers: {
          'content-length': path === '/large' ? 26 * 1024 * 1024 : 42,
          location: 'https://untrusted.example.org/file',
        },
      }),
    )
    return new EventEmitter()
  })
  const get = (path: string, meta = false) => {
    const item = artwork('https://' + path, meta)
    return nftImage(item.logo!, item.artUrl, meta)
  }
  await assert.rejects(get('mixed.example.org/image'), /Blocked/)
  assert.equal(calls, 0)
  await assert.rejects(get('safe.example.org/metadata', true), /Blocked/)
  await assert.rejects(get('safe.example.org/redirect'), /Unavailable/)
  await assert.rejects(get('safe.example.org/large'), /Unavailable/)
  assert.equal(calls, 3)
})

test('Only authenticated owners can load opt-in artwork. Both requests are pinned and the browser sees no metadata URL', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-art-'))
  const password = randomUUID()
  const state = openStore(dir, password)
  const item = {
    ...solItem('B'.repeat(44), 'Badge'),
    ...artwork('https://meta.example.org/info?token=private', true),
  }
  const path = '/api/icons/' + item.logo
  state.save({
    ...state.read(),
    minimumUsd: 0.1,
    interval: 0,
    accounts: [{ id: 'one', network: 'solana', name: 'Solana', warnings: [], positions: [item] }],
  })
  const app = await seededApp(dir, password)
  t.after(() => app.close())
  const hosts: https.RequestOptions[] = []
  t.mock.method(dns, 'lookup', async () => [destination])
  t.mock.method(https, 'get', (options: https.RequestOptions, callback: (stream: Readable) => void) => {
    hosts.push(options)
    const data =
      options.path === '/info' ? Buffer.from('{"image":"https://art.example.org/card.gif?track=123"}') : gif
    callback(Object.assign(Readable.from([data]), { statusCode: 200, headers: {} }))
    return new EventEmitter()
  })
  const login = await app.inject({
    url: '/api/login',
    method: 'POST',
    headers: { 'x-foliodock': '1' },
    payload: { username: 'admin', password },
  })
  const headers = { 'x-foliodock': '1', cookie: 'fd=' + login.cookies[0].value }
  assert.equal(login.json().showNftArtwork, false)
  assert.equal(login.json().accounts[0].positions[0].logo, undefined)
  assert.equal((await app.inject(path)).statusCode, 401)
  const get = () => app.inject({ url: path, headers })
  assert.equal((await get()).statusCode, 404)
  const enable = (showNftArtwork: boolean) =>
    app.inject({ url: '/api/settings', method: 'POST', headers, payload: { interval: 0, showNftArtwork } })
  const enabled = await enable(true)
  assert.equal(enabled.json().accounts[0].positions[0].logo, item.logo)
  assert.ok(!enabled.body.includes('example.org'))
  assert.equal((await app.inject({ url: '/api/icons/nft/' + '0'.repeat(64), headers })).statusCode, 404)
  assert.equal(hosts.length, 0)
  const response = await get()
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['content-type'], 'image/gif')
  assert.match(String(response.headers['cache-control']), /no-store/)
  assert.equal(response.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(response.rawPayload, gif)
  assert.deepEqual(
    hosts.map((o) => [o.hostname, o.servername, o.path, o.agent]),
    [
      [ip, 'meta.example.org', '/info', false],
      [ip, 'art.example.org', '/card.gif', false],
    ],
  )
  assert.equal((await get()).statusCode, 200)
  assert.equal(hosts.length, 2)
  await enable(false)
  assert.equal((await get()).statusCode, 404)
})
test('Saved Robinhood ERC-721 and ERC-1155 items resolve opt-in metadata through a second gateway without exposing the owner', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-rh-art-'))
  const password = randomUUID()
  const state = openStore(dir, password)
  const contract = '0x' + 'a'.repeat(40)
  const cid = 'Qm' + 'B'.repeat(44)
  const nft = {
    id: 'example',
    name: 'Example',
    symbol: 'NFT',
    assetClass: 'nft' as const,
    contract,
    chain: 'Robinhood Chain',
    tokenId: '7',
    quantity: 1,
    price: null,
  }
  state.save({
    ...state.read(),
    interval: 0,
    accounts: [
      {
        id: 'one',
        name: 'My wallet',
        address: '0x' + '1'.repeat(40),
        network: 'evm',
        warnings: [],
        positions: [
          nft,
          { ...nft, tokenId: '8', id: 'multi', ...artwork('https://missing.example.org/file.png') },
        ],
      },
    ],
  })
  const app = await seededApp(dir, password)
  t.after(() => app.close())
  const rpc: string[] = [],
    hosts: string[] = []
  const word = (n: number) => n.toString(16).padStart(64, '0')
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    assert.equal(url, 'https://rpc.mainnet.chain.robinhood.com')
    assert.equal(init.redirect, 'error')
    assert.equal(body.method, 'eth_call')
    assert.equal(body.params[0].to, contract)
    assert.ok(!String(init.body).includes('0x' + '1'.repeat(40)))
    const arg = String(body.params[0].data)
    rpc.push(arg)
    if (arg === '0xc87b56dd' + word(8)) return Response.json({ error: { message: 'reverted' } })
    const uri = Buffer.from('ipfs://' + cid + '/' + (arg.endsWith(word(7)) ? '7' : '{id}'))
    return Response.json({ result: '0x' + word(32) + word(uri.length) + uri.toString('hex') })
  })
  t.mock.method(dns, 'lookup', async () => [destination])
  t.mock.method(https, 'get', (options: https.RequestOptions, callback: (r: Readable) => void) => {
    const host = String((options.headers as Record<string, string>).host)
    const path = String(options.path)
    hosts.push(host + path)
    const bytes = path.endsWith('.gif')
      ? gif
      : Buffer.from(JSON.stringify({ image: 'ipfs://' + cid + '/preview.gif' }))
    const res = Object.assign(Readable.from([bytes]), {
      statusCode: host === 'ipfs.io' ? 200 : 429,
      headers: {},
    })
    callback(res)
    return new EventEmitter()
  })
  const login = await app.inject({
    url: '/api/login',
    method: 'POST',
    headers: { 'x-foliodock': '1' },
    payload: { username: 'admin', password },
  })
  const headers = { 'x-foliodock': '1', cookie: 'fd=' + login.cookies[0].value }
  assert.equal(login.json().accounts[0].positions[0].logo, undefined)
  const enable = (showNftArtwork: boolean) =>
    app.inject({ url: '/api/settings', method: 'POST', headers, payload: { interval: 0, showNftArtwork } })
  const view = await enable(true)
  assert.ok(!view.body.includes('missing.example'))
  const [a, b] = view.json().accounts[0].positions
  assert.notEqual(a.logo, b.logo)
  assert.equal(rpc.length, 0)
  for (const p of [a, b]) {
    const response = await app.inject({ url: '/api/icons/' + p.logo, headers })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['content-type'], 'image/gif')
    assert.deepEqual(response.rawPayload, gif)
  }
  assert.deepEqual(rpc, ['0xc87b56dd' + word(7), '0xc87b56dd' + word(8), '0x0e89341c' + word(8)])
  assert.ok(hosts.includes('ipfs.io/ipfs/' + cid + '/' + word(8)))
  assert.ok(hosts.includes('gateway.pinata.cloud/ipfs/' + cid + '/7'))
  await enable(false)
  assert.equal((await app.inject({ url: '/api/icons/' + a.logo, headers })).statusCode, 404)
  assert.equal(rpc.length, 3)
})
