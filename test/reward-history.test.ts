import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { type Account, type Position, snapshot } from '../shared/model.ts'
import { coin } from '../server/providers.ts'
import { archive, reconcileTransfers } from '../server/transfers.ts'
import { kaminoHistory, rewardHistory } from '../server/reward-history.ts'
import { solanaReader, type SolanaReader } from '../server/solana-reader.ts'
import { solanaRewards } from '../server/solana-rewards.ts'
import { jupMint, xorca } from '../server/solana-protocols.ts'
import { earnedValue } from '../src/format.ts'

const owner = 'So11111111111111111111111111111111111111112'
const address = '5'.repeat(40)
const at = 1700000000
const signal = new AbortController().signal
function wallet(positions: Position[], network = 'solana', address = owner): Account {
  return { id: 'w', name: 'Example', address, network, warnings: [], positions }
}
function mock(t: TestContext, fn: (url: URL, body: any) => unknown) {
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const value = fn(new URL(url), opts?.body ? JSON.parse(String(opts.body)) : null)
    return value instanceof Response ? value : Response.json(value)
  })
}
function tx(slot: number, meta: object, instructions: object[] = [], authority = owner) {
  return {
    slot,
    blockTime: at + slot,
    transaction: { message: { accountKeys: [authority, address], instructions } },
    meta,
  }
}
function history(...rows: ReturnType<typeof tx>[]): SolanaReader {
  return {
    read: async () => rows.map(({ slot }) => ({ slot, signature: String(slot) })).reverse(),
    transaction: async (sig) => rows.find((r) => String(r.slot) === sig),
  }
}
function stake(): Position {
  return {
    ...coin('SOL', 10.75, 'Solana'),
    id: address,
    protocol: 'Solana',
    category: 'Staking',
    price: 100,
    earned: 0.08,
    earnedSource: 'tracked',
  }
}
const funding = (slot: number, pre: number, post: number) =>
  tx(slot, { preBalances: [0, pre * 1e9], postBalances: [0, post * 1e9] })
test('a fresh wallet sync reconstructs SOL inflation from the first funding, including rent, top-ups and withdrawals exactly once', async (t) => {
  const txs = [funding(0, 0, 10), funding(1, 10.25, 12.25), funding(2, 12.5, 10.5)]
  let calls = 0,
    version = 0
  mock(t, (url, { method, params }) => {
    calls++
    if (method === 'getSignaturesForAddress') {
      if (url.hostname === 'api.mainnet-beta.solana.com') return { result: [] }
      return {
        result: [
          { signature: 'failed', slot: 4, err: true },
          ...[2, 1, 1, 0].map((slot) => ({ signature: String(slot), slot })),
        ],
      }
    }
    version = params[1].maxSupportedTransactionVersion
    return { result: txs[params[0]] }
  })
  const p = stake(),
    a = wallet([p]),
    records = archive()
  const sync = () => reconcileTransfers([a], new Set([a]), records, {}, new Map(), [])
  await sync()
  assert.deepEqual(
    [p.earned, p.earnedSource, p.earnedSince, version, calls],
    [0.75, 'history', at * 1000, 1, 5],
  )
  assert.deepEqual(earnedValue(p), { tokens: '0.75 SOL', usd: 75 })
  assert.equal(snapshot([a]).staking?.w, 1075)
  assert.doesNotMatch(JSON.stringify(records), /preBalances|accountKeys|signature/)
  p.earned = 99
  await sync()
  assert.equal(p.earned, 0.75)
  assert.equal(calls, 5)
  p.quantity = 11
  await sync()
  assert.equal(p.earned, 1)
  assert.equal(calls, 10)
})
test('incomplete stake history, authority changes and missing transactions never become historical rewards', async () => {
  const p = stake()
  for (const reader of [
    history(funding(1, 9, 10)),
    history(funding(0, 0, 12)),
    history(
      tx(0, { preBalances: [0, 0], postBalances: [0, 1e9] }, [
        {
          program: 'stake',
          parsed: { type: 'authorize', info: { stakeAccount: address, authorityType: 'withdrawer' } },
        },
      ]),
    ),
    { ...history(funding(0, 0, 10)), transaction: async () => null },
  ]) {
    assert.deepEqual(await rewardHistory(wallet([p]), {}, {}, reader, signal), {})
    assert.deepEqual([p.earned, p.earnedSource, p.earnedSince], [0.08, 'tracked', undefined])
  }
})
test('manual, exchange and ordinary token holdings never request reward history', async (t) => {
  const reader = solanaReader({}, signal)
  let calls = 0
  mock(t, () => {
    calls++
    return {}
  })
  for (const a of [
    wallet([{ ...stake(), manual: true }, coin('JUP', 9, 'Solana')]),
    { ...wallet([stake()]), manualOnly: true },
    { ...wallet([stake()]), exchange: 'Kraken' as const },
  ]) {
    await rewardHistory(a, {}, {}, reader, signal)
  }
  assert.equal(calls, 0)
})
function balance(mint: string, qty: number, accountIndex = 1, authority = owner) {
  return { owner: authority, mint, accountIndex, uiTokenAmount: { amount: String(qty * 1e6), decimals: 6 } }
}
function orcaTx(slot: number, start: number, end: number, amount: number) {
  const stake = end > start
  const data = Buffer.alloc(stake ? 41 : 50)
  data[0] = stake ? 0 : 1
  data.writeBigUInt64LE(BigInt((stake ? amount : start - end) * 1e6), 1)
  data.writeBigUInt64LE(BigInt((stake ? end - start : amount) * 1e6), 33)
  const programId = 'StaKE6XNKVVhG8Qu9hDJBqCW3eRe7MDGLz17nJZetLT'
  return tx(
    slot,
    {
      preTokenBalances: [balance(xorca, start)],
      postTokenBalances: [balance(xorca, end)],
      logMessages: [
        'Program ' + programId + ' invoke [1]',
        'Program data: ' + data.toString('base64'),
        'Program ' + programId + ' success',
      ],
    },
    [{ programId }],
  )
}
test('xORCA stake and delayed unstake use ORCA amounts, ignore subsequent claim and revalue shares on a repeat refresh', async () => {
  const p: Position = {
    ...coin('xORCA', 8, 'Solana'),
    id: address,
    contract: xorca,
    liquidStaking: true,
    staking: true,
    underlying: { symbol: 'ORCA', perShare: 1.5 },
  }
  const a = wallet([p]),
    reader = history(
      orcaTx(0, 0, 10, 12),
      orcaTx(1, 10, 12, 2.5),
      orcaTx(2, 12, 8, 5),
      tx(3, { preTokenBalances: [balance(xorca, 8)], postTokenBalances: [balance(xorca, 8)] }),
    )
  const saved = await rewardHistory(a, {}, {}, reader, signal)
  assert.deepEqual([p.earned, p.earnedSince], [2.5, at * 1000])
  p.underlying!.perShare = 1.75
  await rewardHistory(a, {}, saved, history(), signal)
  assert.equal(p.earned, 4.5)
})
test('JUICED computes net JupUSD deposits and refuses unrelated transfers or missing share history', async () => {
  const mint = '7GxATsNMnaC88vdwd2t3mwrFuQwwGvmYPrUQ4D6FotXk',
    asset = 'JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD'
  const p: Position = {
    ...coin('JUICED', 7, 'Solana'),
    id: address,
    protocol: 'Jupiter Lend',
    contract: mint,
    vaultId: mint,
    underlying: { symbol: 'JupUSD', perShare: 1.5 },
    earned: 1,
    earnedSource: 'reported',
  }
  const programId = 'jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9'
  const deposit = tx(
    0,
    {
      preTokenBalances: [balance(asset, 15, 2)],
      postTokenBalances: [balance(mint, 10), balance(asset, 3, 2)],
    },
    [{ programId, accounts: [address] }],
  )
  const withdrawal = tx(
    1,
    { preTokenBalances: [balance(mint, 10)], postTokenBalances: [balance(mint, 7), balance(asset, 4, 2)] },
    [{ programId, accounts: [address] }],
  )
  const a = wallet([p])
  for (const reader of [
    history(withdrawal),
    history(deposit),
    history(tx(0, deposit.meta), withdrawal),
    history(tx(0, deposit.meta, [{ programId, accounts: [owner] }]), withdrawal),
  ]) {
    await rewardHistory(a, {}, {}, reader, signal)
    assert.deepEqual([p.earned, p.earnedSource], [1, 'reported'])
  }
  await rewardHistory(a, {}, {}, history(deposit, withdrawal), signal)
  assert.deepEqual([p.earned, p.earnedSource, p.earnedSince], [2.5, 'history', at * 1000])
})
test('Jupiter Vote credits only ASR payments into the escrow account, never the spendable JUP balance', async () => {
  const escrow = '6'.repeat(40)
  const p: Position = {
    ...coin('JUP', 12, 'Solana'),
    id: 'jupiter-vote-' + escrow,
    contract: jupMint,
    stakeAccount: address,
    staking: true,
    protocol: 'Jupiter DAO',
  }
  const stake = tx(
    0,
    { preTokenBalances: [], postTokenBalances: [balance(jupMint, 10, 1, escrow)] },
    [],
    escrow,
  )
  const payment = {
    preTokenBalances: [balance(jupMint, 10, 1, escrow)],
    postTokenBalances: [balance(jupMint, 12, 1, escrow)],
  }
  const programId = 'Dis2TfkFnXFkrtvAktEkw37sdb7qwJgY6H7YZJwk51wK'
  for (const accounts of [[], [owner], [address]]) {
    const value = await solanaRewards(
      p,
      owner,
      history(stake, tx(1, payment, [{ programId, accounts }], escrow)),
      signal,
    )
    assert.deepEqual(value, accounts.includes(address) ? { since: at * 1000, credited: 2 } : undefined)
  }
})
const vault: Position = {
  ...coin('USDC', 10.75, 'Solana'),
  protocol: 'Kamino',
  vaultShares: 8,
  vaultId: address,
  vaultAsset: owner,
}
const deposit = {
  kvault: address,
  transaction: 'fund',
  instruction: 'deposit',
  tokenMint: owner,
  tokenAmount: '12',
  numberOfShares: '10',
  createdOn: new Date(at * 1000).toISOString(),
}
const withdrawal = {
  ...deposit,
  transaction: 'exit',
  instruction: 'withdraw',
  numberOfShares: '2',
  tokenAmount: '2.5',
  createdOn: new Date((at + 100) * 1000).toISOString(),
}
test('Kamino reconciles vault-specific shares, ignores duplicates and declines unknown, partial and mismatched activity', async (t) => {
  const rows = [withdrawal, { ...deposit, kvault: owner }, deposit, deposit]
  assert.deepEqual(kaminoHistory(vault, rows), { since: at * 1000, principal: 9.5 })
  assert.equal(kaminoHistory({ ...vault, rewardsIncomplete: true }, rows), undefined)
  for (const list of [
    [deposit],
    [withdrawal, { ...deposit, tokenMint: address }],
    [{ ...withdrawal, instruction: 'queue' }, deposit],
    [],
  ])
    assert.equal(kaminoHistory(vault, list), undefined)
  let truncated = true
  const requested: string[] = []
  mock(t, (url) => {
    requested.push(url.href)
    return Response.json(rows, { headers: { 'X-Kamino-Truncated': String(truncated) } })
  })
  const p: Position = { ...vault, earned: 0.5, earnedSource: 'reported' }
  const sync = () => rewardHistory(wallet([p]), { Helius: { key: 'unused' } }, {}, history(), signal)
  await sync()
  assert.deepEqual([p.earnedSource, p.earned], ['reported', 0.5])
  truncated = false
  await sync()
  assert.deepEqual([p.earnedSource, p.earned], ['history', 1.25])
  assert.deepEqual(
    requested,
    Array(2).fill('https://api.kamino.finance/kvaults/users/' + owner + '/transactions'),
  )
})
test('SPL staking uses the reserve transfer, ignoring rent, fees and other transfers', async () => {
  const mint = 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v'
  const pool = '8VpRhuxa7sUUepdY3kQiTmX9rS5vx4WgaXiAnXq4KCtr'
  const p: Position = {
    ...coin('JupSOL', 4, 'Solana'),
    id: address,
    contract: mint,
    staking: true,
    liquidStaking: true,
    underlying: { symbol: 'SOL', perShare: 1.4 },
  }
  const programId = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy'
  const accounts = [pool, 'authority', 'reserve', owner, address, 'fee', 'referral', mint]
  const transfer = (destination: string, lamports: number) => ({
    program: 'system',
    parsed: { type: 'transfer', info: { source: owner, destination, lamports } },
  })
  const meta = { preTokenBalances: [], postTokenBalances: [balance(mint, 4)] }
  const deposit = tx(0, meta, [{ programId, accounts }, transfer('fee', 1234), transfer('reserve', 5e9)])
  assert.deepEqual(await solanaRewards(p, owner, history(deposit), signal), {
    since: at * 1000,
    principal: 5,
  })
  const unrelated = tx(0, meta, [{ programId, accounts }, transfer('fee', 1234)])
  assert.equal(await solanaRewards(p, owner, history(unrelated), signal), undefined)
})
const evmOwner = '0x' + '1'.repeat(40)
const other = '0x' + '2'.repeat(40)
const steth = '0xae7ab96520de3a18e5e111b5eaab095312d7fe84'
const savax = '0x2b2c81e08f1af8835a78bb2a90ae924ace0ea4be'
function evmStake(mint: string, quantity: number): Position {
  return {
    ...coin(mint === steth ? 'stETH' : 'sAVAX', quantity, mint === steth ? 'Ethereum' : 'Avalanche'),
    contract: mint,
    liquidStaking: true,
    staking: true,
  }
}
function transfer(contractAddress: string, block: number, amount: number) {
  return {
    contractAddress,
    blockNumber: String(block),
    hash: 'tx' + block,
    timeStamp: String(at + block),
    value: String(BigInt(Math.abs(amount)) * 10n ** 18n),
    tokenDecimal: '18',
    to: amount > 0 ? evmOwner : other,
    from: amount > 0 ? other : evmOwner,
  }
}
const rate = (units: number) => ({
  result: '0x' + (BigInt(units) * 10n ** 16n).toString(16).padStart(64, '0'),
})
const etherscan = { Etherscan: { key: 'test' } }
test('sAVAX uses historical AVAX redemption rates, then refreshes only the live rate for unchanged shares', async (t) => {
  const p = evmStake(savax, 3)
  const a = wallet([p], 'evm', evmOwner)
  let current = 150,
    queries = 0
  const blocks: string[] = []
  mock(t, (_url, body) => {
    if (!body) {
      queries++
      return {
        status: '1',
        result: [transfer(savax, 10, 4), transfer(savax, 11, -1), transfer(steth, 12, 42)],
      }
    }
    if (!current) return { error: { message: 'missing rate' } }
    const [call, block] = body.params
    if (call.to !== savax || !call.data.startsWith('0x4a36d6c1')) return {}
    blocks.push(block)
    return rate(block === 'latest' ? current : block === '0xa' ? 110 : 140)
  })
  const saved = await rewardHistory(a, etherscan, {}, undefined, signal)
  assert.deepEqual(
    [p.earnedSince, p.earnedSource, p.underlying?.symbol],
    [(at + 10) * 1000, 'history', 'AVAX'],
  )
  assert.ok(Math.abs(p.earned! - 1.5) < 1e-9)
  current = 160
  const again = await rewardHistory(a, etherscan, saved, undefined, signal)
  assert.ok(Math.abs(p.earned! - 1.8) < 1e-9)
  assert.equal(queries, 1)
  assert.deepEqual(blocks, ['latest', '0xa', '0xb', 'latest'])
  current = 0
  const fresh = evmStake(savax, 3)
  await rewardHistory({ ...a, positions: [fresh] }, etherscan, again, undefined, signal)
  assert.deepEqual([fresh.earnedSource, fresh.earned, fresh.underlying?.stale], ['tracked', p.earned, true])
  const changed = evmStake(savax, 8)
  await rewardHistory({ ...a, positions: [changed] }, etherscan, again, undefined, signal)
  assert.equal(changed.earned, undefined)
})
test('stETH counts rebases, rejects incomplete opening balances and skips contracts on the wrong network', async (t) => {
  let initial = 100,
    queries = 0
  mock(t, (_url, body) => {
    if (!body) {
      queries++
      return { status: '1', result: [transfer(steth, 20, 10), transfer(steth, 21, -2)] }
    }
    if (body.params[0].data !== '0x70a08231' + evmOwner.slice(2).padStart(64, '0')) return {}
    return rate(body.params[1] === '0x13' ? initial : 825)
  })
  const p = evmStake(steth, 8.25),
    wrong = { ...p, chain: 'Base' }
  const a = wallet([p, wrong], 'evm', evmOwner)
  await rewardHistory(a, etherscan, {}, undefined, signal)
  assert.equal(p.earned, undefined)
  initial = 0
  await rewardHistory(a, etherscan, {}, undefined, signal)
  assert.deepEqual([p.earned, p.earnedSource, wrong.earned, queries], [0.25, 'history', undefined, 2])
})
test('Injective counts successful confirmed claims once per delegator and validator plus current pending INJ', async (t) => {
  const address = 'inj1example'
  const p: Position = {
    ...coin('INJ', 5, 'Injective'),
    category: 'Staking',
    validator: 'validator',
    protocol: 'Injective',
    pending: 0.25,
    earned: 0.25,
    earnedSource: 'tracked',
  }
  const event = (type: string, validator = 'validator', delegator = address) => ({
    type,
    attributes: Object.entries({ validator, delegator, amount: '1500000000000000000inj,234other' }).map(
      ([key, value]) => ({ key, value }),
    ),
  })
  const entry = {
    timestamp: new Date(at * 1000).toISOString(),
    txhash: 'a',
    code: 0,
    events: [
      event('delegate'),
      event('withdraw_rewards'),
      event('withdraw_rewards', 'other'),
      event('withdraw_rewards', 'validator', 'other'),
    ],
  }
  let total = 3
  mock(t, () => ({ tx_responses: [entry, entry, { ...entry, txhash: 'b', code: 1 }], total }))
  const a = wallet([p], 'injective', address)
  await rewardHistory(a, {}, {}, undefined, signal)
  assert.equal(p.earnedSource, 'tracked')
  total = 2
  await rewardHistory(a, {}, {}, undefined, signal)
  assert.deepEqual([p.earned, p.earnedSource, p.earnedSince], [1.75, 'history', at * 1000])
})
