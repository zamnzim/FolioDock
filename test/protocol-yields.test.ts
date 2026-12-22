import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import bs58 from 'bs58'
import { type Account, type Position, day, positionKind, snapshot } from '../shared/model.ts'
import { classify } from '../server/extra.ts'
import { coin, prices } from '../server/providers.ts'
import { kamino, wallet } from '../server/wallets.ts'
import {
  jupiterStake,
  jupiterVaults,
  jupMint,
  observeShares,
  solPoolRates,
} from '../server/solana-protocols.ts'
import liquid from '../server/liquid-tokens.json' with { type: 'json' }
import pools from '../server/solana-pools.json' with { type: 'json' }
import { liquidYields } from '../server/yields.ts'
import { earnedValue, isVault, yieldStats } from '../src/format.ts'

const owner = 'So11111111111111111111111111111111111111112'
test('the liquid staking catalog resolves each SPL and EVM deployment, including indexed chain names', () => {
  for (const mint of Object.keys(pools)) assert.ok(Object.hasOwn(liquid.solana, mint))
  for (const [mint, [symbol]] of Object.entries(liquid.solana)) {
    const p = token(mint)
    assert.deepEqual([p.symbol, positionKind(p)], [symbol, 'staking'])
  }
  for (const [chain, entries] of Object.entries(liquid.evm))
    for (const [contract, [symbol]] of Object.entries(entries)) {
      const p = { ...coin('unknown', 2, chain), contract }
      classify(p)
      assert.deepEqual([p.symbol, positionKind(p)], [symbol, 'staking'])
    }
  for (const [chain, contract] of [
    ['HyperEVM', '0xfd739d4e423301ce9385c1fb8850539d657c296d'],
    ['Avalanche', '0xdf788ad40181894da035b827cdf55c523bf52f67'],
  ]) {
    const p = { ...coin('test', 1, chain), contract }
    classify(p)
    assert.equal(positionKind(p), 'staking')
  }
})
test('SPL stake pool accounting verifies each mint and prices earned SOL separately from its shares', async (t) => {
  const mint = 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v'
  const p = token(mint, 2)
  const data = Buffer.alloc(282)
  data[0] = 1
  data.set(bs58.decode(mint), 162)
  data.writeBigUInt64LE(1250000000n, 258)
  data.writeBigUInt64LE(1000000000n, 266)
  mock(t, (u) => {
    if (u.hostname === 'stake.test')
      return {
        result: {
          value: [
            {
              owner: 'SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn',
              data: [data.toString('base64'), 'base64'],
            },
          ],
        },
      }
    if (u.hostname === 'api.coinbase.com') return { data: { rates: { SOL: 0.005 } } }
    return {}
  })
  const old = token(mint, 2)
  observeShares(old, undefined, 'SOL', 1.125)
  await solPoolRates([p], [old], ['https://stake.test'])
  assert.equal(p.earned, 0.25)
  assert.equal(p.underlying?.perShare, 1.25)
  await prices([p], {}, new Map(), true)
  assert.equal(p.price, 250)
  p.price = 251
  assert.deepEqual(earnedValue(p), { tokens: '0.25 SOL', usd: 50 })
  const mismatched = token(mint)
  data.fill(0, 162, 194)
  await solPoolRates([mismatched], [], ['https://stake.test'])
  assert.equal(mismatched.underlying, undefined)
})
const xorca = 'xorcaYqbXUNz3474ubUMJAdu2xgPsew3rUCe5ughT3N'
const juiced = '7GxATsNMnaC88vdwd2t3mwrFuQwwGvmYPrUQ4D6FotXk'
const underlying = 'JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD'
const vault = '5'.repeat(40),
  receipt = '6'.repeat(40)
const account: Account = {
  id: 'one',
  name: 'Wallet',
  network: 'solana',
  address: owner,
  positions: [],
  warnings: [],
}
function mock(t: TestContext, read: (u: URL, init: RequestInit) => unknown) {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const r = read(new URL(url), init)
    return r instanceof Response ? r : Response.json(r)
  })
}
function token(contract: string, quantity = 1): Position {
  const p = { ...coin('unknown', quantity, 'Solana'), contract }
  classify(p)
  return p
}
function escrow(amount: bigint, end = 0n) {
  const data = Buffer.alloc(161)
  data.set(Buffer.from('1fd57bbbba16da9b', 'hex'))
  data.set(bs58.decode('CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN'), 8)
  data.set(bs58.decode(owner), 40)
  data.writeBigUInt64LE(amount, 105)
  data.writeBigInt64LE(end, 121)
  return { owner: 'voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj', data: [data.toString('base64'), 'base64'] }
}
test('staking and Jupiter receipts require verified deployments, protect manual and Kraken Earn balances', () => {
  for (const [mint, ticker] of [
    [xorca, 'xORCA'],
    ['jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v', 'JupSOL'],
    ['ezSoL6fY1PVdJcJsUpe5CM3xkfmy3zoVCABybm5WtiC', 'ezSOL'],
  ]) {
    const p = token(mint)
    assert.deepEqual([p.symbol, positionKind(p), p.liquidStaking], [ticker, 'staking', true])
  }
  for (const symbol of ['xORCA', 'JUP', 'JUICED']) {
    for (const p of [
      { ...coin(symbol, 4, 'Solana'), contract: owner },
      { ...coin(symbol, 1, 'Ethereum'), contract: juiced },
      { ...coin(symbol, 1, 'Solana'), contract: xorca, manual: true },
    ]) {
      classify(p)
      assert.equal(positionKind(p), 'asset')
    }
  }
  const spot = coin('JUP', 2, 'Kraken'),
    earn = { ...spot, category: 'Kraken Earn' }
  classify(spot)
  classify(earn)
  assert.equal(positionKind(spot), 'asset')
  assert.equal(positionKind(earn), 'staking')
  const liquidJup = token(jupMint)
  assert.deepEqual(
    [positionKind(liquidJup), liquidJup.symbol, liquidJup.coinId],
    ['asset', 'JUP', 'jupiter-exchange-solana'],
  )
  for (const chain of ['Coinbase', 'Kraken', 'Solana']) {
    const saved: Position = {
      ...coin('JUP', 5, chain),
      contract: chain === 'Solana' ? jupMint : undefined,
      defiToken: true,
      protocol: 'Jupiter',
      category: 'Governance token',
      price: 4,
    }
    classify(saved)
    assert.deepEqual(
      [positionKind(saved), saved.protocol, saved.category, saved.defiToken, saved.price],
      ['asset', undefined, undefined, undefined, 4],
    )
  }
  assert.equal(isVault(token(jupMint)), false)
  assert.equal(isVault(token(juiced)), true)
})
test('Jupiter escrow uses the owner PDA and validates the locker, program and account before accepting a balance', async (t) => {
  const replies = [
    { ...escrow(500n), owner: 'wrong' },
    escrow(1234567n, 1000n),
    null,
    escrow(0n),
    { ...escrow(0n), data: ['', 'base64'] },
  ]
  const calls: string[] = []
  mock(t, (_u, i) => {
    calls.push(JSON.parse(String(i.body)).params[0])
    return { result: { value: replies.shift() } }
  })
  const urls = ['https://rpc.test', 'https://other.test']
  const [p] = await jupiterStake(owner, urls)
  assert.deepEqual(calls, Array(2).fill('4ncgxdchzQd5M8vceqjF3WcgK58pC4vco2QYKT3Pg9aZ'))
  assert.deepEqual(
    [p.symbol, p.quantity, p.category, positionKind(p)],
    ['JUP', 1.234567, 'Unstaking', 'staking'],
  )
  assert.deepEqual(await jupiterStake(owner, urls), [])
  assert.deepEqual(await jupiterStake(owner, urls), [])
  await assert.rejects(jupiterStake(owner, urls.slice(0, 1)), /unavailable/)
})
const lendData = {
  address: juiced,
  assetAddress: underlying,
  asset: { price: '1' },
  convertToAssets: '1050000',
  totalRate: '673',
}
test('wallet sync counts locked JUP, spot JUP, xORCA and JUICED once each across SPL, RPC and Vybe', async (t) => {
  const state = 'CSqKhyW1cpdyjheAx5HXx4ibcnYrzpL5JywEMAkZixBK'
  const orca = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE'
  const called: string[] = []
  mock(t, (u, i) => {
    called.push(u.pathname)
    if (u.host === 'www.orca.so') return new Response('{"initialProtocolStats":{"aprValue":"4.25%"}}')
    if (u.host === 'api.jup.ag') {
      if (u.pathname.endsWith('/tokens')) return [lendData]
      return [{ address: juiced, ownerAddress: owner, earnings: '2500000', slot: 44 }]
    }
    if (u.host === 'api.vybenetwork.xyz')
      return {
        portfolio: [
          { platformId: 'jupiter-governance', type: 'stake', label: 'Locked', value: 50 },
          { platformId: 'jupiter-lend', type: 'earn', data: { assets: [{ symbol: 'JupUSD' }] }, value: 105 },
          { platformId: 'orca', type: 'staking', data: { assets: [{ symbol: 'ORCA' }] }, value: 20 },
        ],
      }
    const { method } = JSON.parse(String(i.body))
    if (method === 'getBalance') return { result: { value: 0 } }
    if (method === 'getProgramAccounts') return { result: [] }
    if (method === 'getAccountInfo') return { result: { value: escrow(50000000n) } }
    if (method === 'getMultipleAccounts')
      return {
        result: {
          value: [
            {
              owner: 'StaKE6XNKVVhG8Qu9hDJBqCW3eRe7MDGLz17nJZetLT',
              data: [Buffer.alloc(16).toString('base64'), 'base64'],
            },
            { data: { parsed: { info: { owner: state, mint: orca, tokenAmount: { amount: '1499900' } } } } },
            { data: { parsed: { info: { supply: '999900', decimals: 6 } } } },
          ],
        },
      }
    return {
      result: {
        items: [
          [jupMint, 4],
          [juiced, 70],
          [juiced, 30],
          [xorca, 10],
        ].map(([id, q]) => ({
          id,
          interface: 'FungibleToken',
          token_info: {
            symbol: 'other',
            balance: Number(q) * 1e6,
            decimals: 6,
            price_info: { price_per_token: id === xorca ? 2 : 1 },
          },
        })),
      },
    }
  })
  const warnings: string[] = []
  const ps = await wallet(account, { Helius: { key: 'test' }, Vybe: { key: 'test' } }, warnings)
  assert.deepEqual(warnings, [])
  assert.equal(ps.length, 5)
  const locked = ps.find((p) => p.protocol === 'Jupiter DAO')!
  assert.equal(locked.quantity, 50)
  locked.price = 1
  const v = ps.find(isVault)!
  assert.deepEqual([v.quantity, v.symbol, v.price, v.apy, v.earned], [100, 'JUICED', 1.05, 6.73, 2.5])
  assert.deepEqual(earnedValue(v), { tokens: '2.5 JupUSD', usd: 2.5 })
  const orcaStake = ps.find((p) => p.contract === xorca)!
  assert.deepEqual(orcaStake.underlying, { symbol: 'ORCA', perShare: 1.5 })
  assert.equal(orcaStake.aprEstimate?.low, 4.25)
  assert.equal(orcaStake.earned, undefined)
  const result = snapshot([{ ...account, positions: ps }])
  assert.deepEqual([result.staking?.one, result.defi?.one, result.values.one], [70, 105, 179])
  assert.equal(ps.find((p) => p.symbol === 'JUP' && positionKind(p) === 'asset')?.quantity, 4)
  assert.equal(called.filter((path) => path.endsWith('/earnings')).length, 1)
})
test('Jupiter earnings are private per owner and public rates are cached, with receipts retained during outages', async (t) => {
  const cache = new Map(),
    warnings: string[] = []
  let loads = 0
  mock(t, (u) => {
    if (u.pathname.endsWith('tokens')) {
      loads++
      if (loads > 1) return new Response(null, { status: 503 })
      return [{ ...lendData, convertToAssets: '1.05', totalRate: '0.06' }]
    }
    return [{ address: juiced, ownerAddress: owner, earnings: '5000000', slot: 8 }]
  })
  const first = token(juiced),
    second = token(juiced)
  await jupiterVaults([first], owner, {}, [], cache, warnings)
  await jupiterVaults([second], underlying, {}, [], cache, warnings)
  assert.deepEqual([first.earned, second.earned, loads, first.price, first.apy], [5, undefined, 1, 1.05, 6])
  const fallback = token(juiced)
  await jupiterVaults([fallback], owner, {}, [first], new Map(), warnings)
  assert.equal(fallback.underlying?.perShare, 1.05)
  assert.equal(positionKind(fallback), 'defi')
  assert.ok(warnings.length)
})
test('only overlapping shares earn observed rewards, deposits and withdrawals are excluded', () => {
  const start = token(xorca, 10),
    more = token(xorca, 15),
    less = token(xorca, 2)
  observeShares(start, undefined, 'ORCA', 2, 0)
  observeShares(more, start, 'ORCA', 2.01, day)
  assert.ok(Math.abs(more.earned! - 0.1) < 1e-9)
  assert.equal(more.apy, undefined)
  observeShares(less, more, 'ORCA', 2.02, 365 * day)
  assert.ok(Math.abs(less.earned! - 0.12) < 1e-9)
  assert.ok(Math.abs(less.apy! - 1) < 1e-9)
  assert.equal(less.earnedSource, 'tracked')
})
test('Kamino links share mints and prices individual vault PnL without counting protocol earnings', async (t) => {
  let shares = 100,
    amount = 104
  mock(t, (u) => {
    if (u.pathname.includes('/portfolio/'))
      return {
        sections: {},
        lending: [],
        earn: [{ vault, amount, shares, symbol: 'SOL', netValue: amount * 150 }],
      }
    if (u.pathname.endsWith('metrics')) return { apyActual: '0.052', apy: '0.07', totalInterest: 99999 }
    if (u.pathname.endsWith('/pnl'))
      return {
        totalCostBasis: { token: 100 },
        totalPnl: { token: '4' },
        queuedValue: { token: shares === 100 ? 0 : 5 },
      }
    return { address: vault, state: { name: 'SOL Prime', sharesMint: receipt } }
  })
  const cache = new Map(),
    warnings: string[] = []
  const k = await kamino(owner, warnings, cache)
  const p = k.positions[0]
  assert.deepEqual([p.poolName, p.apy, p.earned, k.receipts.has(receipt)], ['SOL Prime', 5.2, 4, true])
  assert.deepEqual(earnedValue(p), { tokens: '4 SOL', usd: 600 })
  shares = 200
  amount = 210
  const tracked = (await kamino(owner, warnings, cache, k.positions)).positions[0]
  assert.ok(Math.abs(tracked.earned! - 5) < 1e-9)
  assert.equal(tracked.earnedSource, 'tracked')
  assert.equal(tracked.rewardsIncomplete, true)
  assert.deepEqual(warnings, [])
})
test('liquid rates use fresh, verified pool mappings, sharing feeds only for matching issuers', async (t) => {
  let reads = 0
  mock(t, () => ({
    data: [{ timestamp: new Date(Date.now() - (reads++ ? 10 : 0) * day).toISOString(), apy: 4.38 }],
  }))
  const ps = ['stETH', 'wstETH', 'sAVAX', 'other'].map((symbol) => ({
    ...coin(symbol, 1, 'Ethereum'),
    liquidStaking: true,
  }))
  const spoof = coin('stETH', 5, 'Solana')
  await liquidYields([...ps, spoof])
  assert.deepEqual(
    [...ps, spoof].map((p) => p.apy),
    [undefined, undefined, 4.38, undefined, undefined],
  )
  assert.equal(reads, 2)
})
test('weighted APY and yearly estimates separate APR, unpriced positions and unrewarded debt', () => {
  const p = { ...coin('ETH', 3, 'Ethereum'), apy: 4, price: 100 }
  const apr = { ...p, apy: undefined, price: 50, aprEstimate: { low: 4, high: 8 } }
  const ps = [
    p,
    { ...p, quantity: 1, apy: 8 },
    apr,
    { ...p, price: null },
    { ...p, quantity: -1 },
    { ...p, partialPool: true },
    { ...p, apy: undefined },
  ]
  assert.deepEqual(yieldStats(ps), { apy: 5, yearly: 29, covered: 3, aprCount: 1 })
  assert.equal(yieldStats([apr]).apy, undefined)
  assert.equal(yieldStats([]).yearly, undefined)
  assert.equal(yieldStats([{ ...p, apy: 0 }]).yearly, 0)
  assert.equal(earnedValue({ ...p, earned: 1, price: null })?.usd, undefined)
  assert.equal(earnedValue(p), undefined)
})
