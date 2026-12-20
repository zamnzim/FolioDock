import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { day, type Account, type Position, snapshot } from '../shared/model.ts'
import { entrySummary, performanceFor, tradingPositions } from '../shared/performance.ts'
import { coin, coinbase } from '../server/providers.ts'
import { fingerprint, importTrades, type Payout } from '../server/trades.ts'
import { reconcile, walletHistory } from '../server/receipts.ts'
import { archive, reconcileTransfers, clearExchangeLinks } from '../server/transfers.ts'
import { entryPrice } from '../server/entry-prices.ts'
import { portfolioView, refresh, type State } from '../server/store.ts'
import { assets } from '../src/format.ts'

const at = Math.floor(Date.now() / 60000) * 60000
const buy = at - 4 * day,
  sent = at - 2 * day
const own = '0x' + 'a'.repeat(40),
  other = '0x' + 'b'.repeat(40),
  hash = '0x' + 'e'.repeat(64)
const kraken = { key: 'example', secret: 'ZmFrZQ==' }
const eth = (q = 1, chain = 'Ethereum') => ({ ...coin('ETH', q, chain), price: 200 })
function account(id: string, positions: Position[] = [], address?: string): Account {
  const exchange = id === 'Kraken' || id === 'Coinbase' ? id : undefined
  return { id, exchange, positions, address, network: id, warnings: [], name: id }
}
const usd = (n: number) => assert.ok(Math.abs(n) < 1e-8)
const receive = (qty: number, when = sent, tx = hash) => ({
  timeStamp: when / 1000,
  hash: tx,
  from: other,
  to: own,
  value: BigInt(Math.round(qty * 1e6)) * 10n ** 12n + '',
})
function chart(rows: Position[], range: '7d' | '24h' = '7d') {
  return performanceFor(rows, [], {}, range, 'pnl', at)
}
function response(result: unknown) {
  return Response.json({ status: '1', result })
}
const transfer = (params: Partial<Payout> = {}): Payout => ({
  id: 'leg',
  at: sent,
  symbol: 'ETH',
  exchange: 'Kraken',
  qty: 1,
  usd: 102,
  tx: fingerprint(hash, true),
  destination: fingerprint(own),
  ...params,
})

test('Kraken partial withdrawal moves average entry, preserves earlier sales and accounts for the network fee only once', async (t) => {
  const a = account('Kraken', [eth(1, 'Kraken')])
  const w = account('ethereum', [eth(0.99)], own)
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const u = new URL(input)
    requests.push(u.pathname)
    if (u.hostname === 'api.kraken.com') {
      const trade = { type: 'buy', pair: 'XETHZUSD', vol: '3', cost: '299', fee: '1', time: buy / 1000 }
      if (u.pathname.endsWith('/TradesHistory'))
        return response({
          trades: { X: trade, S: { ...trade, time: buy / 1000 + 90, type: 'sell', vol: '1', cost: '121' } },
        })
      if (u.pathname.endsWith('/Ledgers'))
        return response({
          ledger: {
            W: {
              type: 'withdrawal',
              asset: 'XETH',
              amount: '-0.99',
              fee: '0.01',
              time: sent / 1000,
              refid: 'ref',
            },
          },
        })
      if (u.pathname.endsWith('/WithdrawStatus'))
        return response({
          withdrawals: [
            {
              refid: 'ref',
              asset: 'XETH',
              method: 'Ethereum',
              status: 'Success',
              txid: hash.slice(2).toUpperCase(),
              info: own,
            },
          ],
        })
    }
    assert.equal(new Headers(init.headers).get('API-Key'), null)
    if (u.hostname === 'api.etherscan.io') return response([receive(0.99)])
    if (u.pathname.endsWith('/candles')) return Response.json([[sent / 1000, 119, 121, 120, 121, 1]])
    return Response.json({})
  })
  const records = archive()
  records.payouts[a.id] = (await importTrades(a, kraken, a.positions, a.warnings))!
  assert.equal(a.warnings.length, 0)
  assert.equal(records.payouts[a.id].length, 1)
  assert.equal(entrySummary(a.positions)?.average, 100)
  assert.equal(entrySummary(a.positions)?.realized, 20)
  const settle = () =>
    reconcileTransfers([a, w], new Set([w]), records, { Etherscan: { key: 'scanner' } }, new Map(), [])
  await settle()
  const b = entrySummary(w.positions)!
  assert.equal(b.average, 100)
  assert.equal(b.gain, 99)
  assert.equal(w.positions[0].basis?.flows?.[0].match, 'transaction')
  assert.equal(w.positions[0].basis?.flows?.[0].price, 120)
  const perf = chart(tradingPositions([a, w]))
  // 398 ending value, plus 120 proceeds, less 300 paid.
  usd(perf.delta! - 218)
  usd(perf.percent! - (218 / 300) * 100)
  usd(chart(w.positions).delta! - 0.99 * 80)
  usd(chart(a.positions).delta! + chart(w.positions).delta! - 218)
  const count = requests.length
  await settle()
  assert.equal(requests.length, count)
  const view = portfolioView({ accounts: [a, w], history: [], keys: {}, interval: 0, transfers: records })
  assert.ok(!JSON.stringify(view).includes(fingerprint(hash, true)!))
  assert.ok(!JSON.stringify(view).includes(hash))
  assert.ok(!('transfers' in view))
  clearExchangeLinks([a, w], records, a)
  assert.equal(w.positions[0].basis, undefined)
})

test('Coinbase emptied accounts retain retail purchases and fully transferred cost through wallet-only refresh', async (t) => {
  const key = {
    key: 'sample-cdp',
    secret: String(
      generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
        type: 'pkcs8',
        format: 'pem',
      }),
    ),
  }
  const a = account('Coinbase')
  const wallet = account('ethereum', [eth()], own)
  const paths: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const u = new URL(input)
    paths.push(u.pathname)
    if (u.pathname.endsWith('/brokerage/accounts'))
      return Response.json({
        accounts: [{ currency: 'ETH', uuid: 'wallet-id', available_balance: { value: '0' } }],
      })
    if (u.pathname.endsWith('/historical/fills')) return Response.json({ fills: [] })
    if (u.pathname === '/v2/accounts/wallet-id/transactions')
      return Response.json({
        data: [
          {
            id: 'debit',
            status: 'completed',
            type: 'send',
            amount: { currency: 'ETH', amount: '-1.01' },
            created_at: new Date(sent).toISOString(),
            network: {
              hash,
              transaction_amount: { amount: '1', currency: 'ETH' },
              transaction_fee: { amount: '0.01', currency: 'ETH' },
            },
            to: { address: own },
          },
          {
            id: 'buy',
            status: 'completed',
            type: 'buy',
            amount: { currency: 'ETH', amount: '1.01' },
            created_at: new Date(buy).toISOString(),
            buy: { total: { currency: 'USD', amount: '101' } },
          },
        ],
      })
    assert.ok(!new Headers(init.headers).get('authorization'))
    if (u.pathname.endsWith('/candles')) return Response.json([[sent / 1000, 116, 137, 130]])
    return Response.json({})
  })
  const empty: Position[] = []
  assert.deepEqual(await coinbase(key, empty), [])
  assert.equal(empty[0].symbol, 'ETH')
  const s: State = { accounts: [a, wallet], keys: { Coinbase: key }, history: [], interval: 0 }
  await refresh(s, a.id)
  assert.ok(paths.includes('/v2/accounts/wallet-id/transactions'))
  assert.equal(a.positions.length, 0)
  assert.equal(a.closed?.length, 1)
  assert.equal(entrySummary(wallet.positions)?.average, 100)
  assert.equal(wallet.positions[0].basis?.flows?.[0].match, 'destination')
  const asset = assets(s.accounts, [])[0]
  assert.equal(asset.sources.length, 1)
  assert.equal(asset.quantity, 1)
  const perf = chart(tradingPositions(s.accounts))
  assert.equal(perf.delta, 99)
  usd(perf.percent! - (99 / 101) * 100)
  assert.equal(a.closed![0].basis.marks.at(-1)![3], 0)
  const again = JSON.parse(JSON.stringify(s)) as State
  await reconcileTransfers(again.accounts, new Set([again.accounts[1]]), again.transfers!, {}, new Map(), [])
  assert.equal(entrySummary(again.accounts[1].positions)?.average, 100)
})

test('time-of-receipt fallback weights separate confirmed deposits, removes outgoing cost and never sells a transfer', async (t) => {
  const w = account('ethereum', [eth(2)], own)
  const debit = {
    ...receive(1, sent + day, '0x' + 'd'.repeat(64)),
    from: own,
    to: other,
    gasPrice: '0',
    gasUsed: '1',
  }
  const seen: number[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const u = new URL(input)
    if (u.hostname === 'api.etherscan.io')
      return response([debit, receive(2, sent), receive(1, buy, '0x' + 'f'.repeat(64))])
    if (u.pathname.endsWith('/candles')) {
      const start = Date.parse(u.searchParams.get('start')!) + 120000
      seen.push(start)
      return Response.json([
        [(start + 60000) / 1000, 0, 0, 999],
        [start / 1000, 0, 0, start === buy ? 60 : start === sent ? 120 : 180],
      ])
    }
    return Response.json({})
  })
  const records = archive()
  // Identical amounts and dates with the wrong transaction hash or destination are unrelated.
  records.payouts.Kraken = [
    transfer({ qty: 2, tx: fingerprint('0x' + 'c'.repeat(64), true) }),
    transfer({ qty: 2, destination: fingerprint(other) }),
  ]
  await reconcileTransfers(
    [w, account('Kraken')],
    new Set([w]),
    records,
    { Etherscan: { key: 'public' } },
    new Map(),
    [],
  )
  assert.deepEqual(seen, [buy, sent, sent + day])
  const b = entrySummary(w.positions)!
  assert.equal(b.average, 100)
  assert.equal(b.estimated, true)
  assert.equal(b.realized, 0)
  assert.equal(b.gain, 200)
  assert.equal(w.positions[0].basis!.flows!.filter((f) => f.kind === 'receipt').length, 2)
  usd(chart(w.positions).delta! - 280)
})

test('a spoof ticker, an unexplained balance, unavailable quotes or ambiguous withdrawals cannot establish a purchase', async (t) => {
  assert.equal(reconcile([{ at, qty: 1 }], 2), undefined)
  assert.equal(reconcile([{ at, qty: 3 }], 2), undefined)
  const wallet = account('ethereum', [eth()], own)
  const exchange = account('Kraken')
  const records = archive()
  records.payouts.Kraken = [transfer(), transfer({ id: 'two' })]
  let quote = false
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    if (url.includes('etherscan.io')) return Response.json({ status: '1', result: [receive(1)] })
    if (quote && url.includes('/candles?')) return Response.json([[sent / 1000, 90, 130, 120]])
    return Response.json({})
  })
  const run = () =>
    reconcileTransfers(
      [wallet, exchange],
      new Set([wallet]),
      records,
      { Etherscan: { key: 'demo' } },
      new Map(),
      [],
    )
  await run()
  assert.equal(wallet.positions[0].basisIssue, 'quote')
  quote = true
  await run()
  assert.equal(entrySummary(wallet.positions)?.average, 120)
  assert.equal(wallet.positions[0].basis?.flows?.[0].kind, 'receipt')
  const fake = { ...eth(), coinId: undefined, contract: other }
  const index = calls.length
  assert.equal(await entryPrice(fake, sent, [], new Map(), AbortSignal.timeout(500)), undefined)
  assert.ok(!calls.slice(index).some((u) => u.includes('ETH-USD') || u.includes('coingecko:ethereum')))
  const v = account('ethereum', [eth()], own)
  const cached = snapshot([v], sent - 60000)
  const local = await entryPrice(eth(), sent, [cached], new Map(), AbortSignal.timeout(500))
  assert.equal(local?.price, 200)
  assert.equal(local?.source, 'Saved price')
})

test('ERC-20 history limits receipts to the right contract and falls back to Blockscout, excluding private keys', async (t) => {
  const contract = '0x' + '1'.repeat(40)
  const p = { ...coin('USDC', 1, 'Ethereum'), contract }
  const w = account('ethereum', [p], own)
  const hosts: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const u = new URL(input)
    hosts.push(u.host)
    if (u.host === 'api.etherscan.io') return new Response('', { status: 403 })
    assert.ok(!u.href.includes('test-scanner-key'))
    assert.ok(!new Headers(init.headers).has('Authorization'))
    return Response.json({
      items: [other, contract].map((c) => ({
        from: { hash: other },
        to: { hash: own },
        token: { address_hash: c },
        total: { value: '1000000', decimals: '6' },
        timestamp: new Date(sent).toISOString(),
        transaction_hash: hash,
      })),
    })
  })
  const rows = await walletHistory(w, [p], { Etherscan: { key: 'test-scanner-key' } })
  assert.equal(rows.get(p)?.length, 1)
  assert.equal(rows.get(p)?.[0].qty, 1)
  assert.deepEqual(hosts, ['api.etherscan.io', 'eth.blockscout.com'])
})

test('Solana discovers token account receipts, filters owner and mint, and reads native balance changes', async (t) => {
  const owner = '1'.repeat(32),
    id = 'B'.repeat(44)
  const sol = coin('SOL', 1, 'Solana')
  const usdc = { ...coin('USDC', 12, 'Solana'), contract: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', id }
  const w = account('solana', [sol, usdc], owner)
  const looked: string[] = []
  const balance = {
    owner,
    mint: usdc.contract,
    accountIndex: 1,
    uiTokenAmount: { amount: '12000000', decimals: 6 },
  }
  t.mock.method(globalThis, 'fetch', async (_input: string, init: RequestInit) => {
    const x = JSON.parse(String(init.body))
    if (x.method === 'getSignaturesForAddress') {
      looked.push(x.params[0])
      return response([{ slot: 9, signature: 'transaction-sig' }])
    }
    return response({
      transaction: { message: { accountKeys: [owner, { pubkey: id }] } },
      blockTime: sent / 1000,
      meta: {
        preBalances: [0, 0],
        postBalances: [1e9, 0],
        postTokenBalances: [balance, { ...balance, owner: 'another-owner' }, { ...balance, mint: 'other' }],
      },
    })
  })
  const rows = await walletHistory(w, w.positions, {})
  assert.equal(rows.get(usdc)?.[0].qty, 12)
  assert.equal(rows.get(sol)?.[0].qty, 1)
  assert.deepEqual(looked, [owner, id])
})

test('Bitcoin extended wallet receipt history nets change and does not disclose the extended key', async (t) => {
  const address = 'bc1qexample',
    change = 'bc1change'
  const p = coin('BTC', 0.8, 'Bitcoin')
  const w = account('bitcoin', [p], 'xpub-never-send')
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (u: string) => {
    calls.push(u)
    const row = (n: number, dest: string) => ({ scriptpubkey_address: dest, value: n * 1e8 })
    return Response.json([
      {
        status: { confirmed: true, block_time: sent / 1000 },
        txid: 'c'.repeat(64),
        vin: [{ prevout: row(1, address) }],
        vout: [row(0.8, change), row(0.19, other)],
      },
      {
        status: { confirmed: true, block_time: buy / 1000 },
        txid: 'd'.repeat(64),
        vin: [],
        vout: [row(1, address)],
      },
    ])
  })
  const rows = await walletHistory(w, [p], {}, [address, change])
  assert.deepEqual(
    reconcile(rows.get(p)!, 0.8)?.map((v) => v.qty),
    [1, -0.2],
  )
  assert.ok(calls.length === 2 && calls.every((c) => !c.includes('xpub')))
})

test('ledger-only transfers require a verified destination, and manual wallets never generate history lookups', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json({})
  })
  const a = account('Kraken')
  const p = coin('NEAR', 1, 'NEAR')
  const manual = { ...account('near', [p], 'example.near'), manualOnly: true }
  const records = archive()
  records.payouts.Kraken = [transfer({ symbol: 'NEAR', destination: undefined })]
  await reconcileTransfers([a, manual], new Set([manual]), records, {}, new Map(), [])
  assert.equal(calls, 0)
  assert.equal(p.basis, undefined)
  const w = account('near', [p], 'example.near')
  await reconcileTransfers([a, w], new Set([w]), records, {}, new Map(), [])
  assert.equal(p.basisIssue, 'receipts')
  records.payouts.Kraken = [transfer({ symbol: 'NEAR', tx: undefined, destination: fingerprint(w.address) })]
  await reconcileTransfers([a, w], new Set([w]), records, {}, new Map(), [])
  assert.equal(entrySummary([p])?.average, 102)
})

test('XRP, Cardano, NEAR, Cosmos and Blockbook only admit confirmed native deltas', async (t) => {
  const setups = [
    ['ripple', 'XRP', 'rOwner'],
    ['cardano', 'ADA', 'addr1owner'],
    ['near', 'NEAR', 'account.near'],
    ['cosmos', 'ATOM', 'cosmos1owner'],
    ['dogecoin', 'DOGE', 'DogeOwner'],
  ]
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.includes('ripple.com'))
      return response({
        transactions: [
          {
            validated: true,
            tx: { hash, date: sent / 1000 - 946684800 },
            meta: {
              AffectedNodes: [
                {
                  CreatedNode: {
                    LedgerEntryType: 'AccountRoot',
                    NewFields: { Account: 'rOwner', Balance: '1000000' },
                  },
                },
              ],
            },
          },
        ],
      })
    if (input.includes('/address_txs')) return Response.json([{ tx_hash: 'e'.repeat(64) }])
    if (input.includes('/tx_info'))
      return Response.json([
        {
          tx_hash: hash,
          tx_timestamp: sent / 1000,
          inputs: [],
          outputs: [{ payment_addr: { bech32: 'addr1owner' }, value: '1000000' }],
        },
      ])
    if (input.includes('nearblocks'))
      return Response.json({
        data: [
          {
            receiver_account_id: 'account.near',
            block_timestamp: String(sent * 1e6),
            actions: [{ action: 'TRANSFER' }],
            outcomes: { status: true },
            actions_agg: { deposit: '1' + '0'.repeat(24) },
            transaction_hash: hash,
          },
        ],
      })
    if (input.includes('cosmos'))
      return Response.json({
        tx_responses: [
          {
            txhash: hash,
            timestamp: new Date(sent).toISOString(),
            events: [
              {
                type: 'coin_received',
                attributes: [
                  { key: 'receiver', value: 'cosmos1owner' },
                  { key: 'amount', value: '1000000uatom' },
                ],
              },
            ],
          },
        ],
      })
    return Response.json({
      transactions: [
        {
          blockTime: sent / 1000,
          confirmations: 8,
          txid: hash,
          vin: [],
          vout: [{ addresses: ['DogeOwner'], value: '100000000' }],
        },
      ],
    })
  })
  for (const [id, symbol, address] of setups) {
    const p = coin(symbol, 1, id)
    const w = account(id, [p], address)
    const rows = await walletHistory(w, [p], {})
    assert.equal(rows.get(p)?.[0].qty, 1, symbol)
    usd(rows.get(p)![0].at - sent)
  }
})

test('Kraken can reuse an expired destination only for the same reconciled debit and recover paired spot ledger legs', async (t) => {
  const a = account('Kraken')
  let refid = 'payout-reference-1'
  let first = true
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.endsWith('TradesHistory')) return response({ trades: {} })
    if (input.endsWith('Ledgers'))
      return response({
        ledger: {
          A: { refid: 'order', time: buy / 1000, type: 'trade', asset: 'XETH', amount: '1', fee: 0 },
          B: { refid: 'order', time: buy / 1000, type: 'trade', asset: 'ZUSD', amount: '-108', fee: 1 },
          C: { refid, time: sent / 1000, type: 'withdrawal', asset: 'XETH', amount: '-1', fee: 0 },
        },
      })
    return response(first ? [{ refid, asset: 'XETH', txid: hash, info: own, status: 'Success' }] : [])
  })
  const firstImport = await importTrades(a, kraken, [], [])
  assert.equal(firstImport?.[0].usd, 109)
  first = false
  const repeat = await importTrades(a, kraken, [], [], undefined, [], firstImport)
  assert.equal(repeat?.[0].tx, fingerprint(hash, true))
  refid = 'payout-reference-2'
  assert.deepEqual(await importTrades(a, kraken, [], [], undefined, [], firstImport), [])
})

test('an unavailable receipt price never loses a matched cost or turns an incoming transfer into profit', async (t) => {
  const w = account('ethereum', [eth()], own)
  const a = account('Kraken')
  const records = archive()
  records.payouts.Kraken = [transfer()]
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429 }))
  await reconcileTransfers([a, w], new Set([w]), records, {}, new Map(), [])
  const summary = entrySummary(w.positions)!
  assert.equal(summary.average, 102)
  assert.equal(summary.gain, 98)
  assert.equal(chart(w.positions).percent, null)
  assert.equal(performanceFor(w.positions, [], {}, '7d', 'entry', at).delta, 98)
})

test('only a historical quote inside the receipt window can supply an estimate after market data fails', async (t) => {
  let priceAt = sent - 300000
  const asset = eth()
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('coins.llama.fi'))
      return Response.json({
        coins: { 'coingecko:ethereum': { price: 130, confidence: 0.95, timestamp: priceAt / 1000 } },
      })
    return Response.json({})
  })
  assert.deepEqual(await entryPrice(asset, sent, [], new Map(), AbortSignal.timeout(1000)), {
    price: 130,
    source: 'DefiLlama',
    quotedAt: priceAt,
  })
  priceAt = sent - day
  assert.equal(await entryPrice(asset, sent, [], new Map(), AbortSignal.timeout(1000)), undefined)
})
