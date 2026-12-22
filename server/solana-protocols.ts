import { address, getProgramDerivedAddress } from '@solana/addresses'
import bs58 from 'bs58'
import { type Position, day, isKrakenEarn } from '../shared/model.ts'
import { type Keys, coin, firstAvailable, num, ProviderError, request, rpc } from './providers.ts'
import { cachedFeed, type MarketCache } from './market-cache.ts'
import { report } from './health.ts'
import { portfolioFetch, scopedSignal } from './access.ts'
import catalog from './jupiter-lend.json' with { type: 'json' }
import solanaPools from './solana-pools.json' with { type: 'json' }

// Published receipt mints from /lend/v1/earn/tokens. Keep classification available offline.
const lend = new Map(Object.entries(catalog))
export const jupMint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const jlp = '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4'
export const xorca = 'xorcaYqbXUNz3474ubUMJAdu2xgPsew3rUCe5ughT3N'
export const orca = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE'

export function classifyJupiter(p: Position) {
  // Undo only the spot-token classification saved by 0.13.0. Jupiter Vote,
  // exchange Earn, protocol deposits and manually entered positions are distinct.
  if (
    !p.manual &&
    !p.staking &&
    p.defiToken &&
    p.category === 'Governance token' &&
    p.protocol === 'Jupiter' &&
    p.symbol === 'JUP' &&
    (p.contract === jupMint || (!p.contract && ['Coinbase', 'Kraken'].includes(p.chain)))
  ) {
    delete p.protocol
    delete p.category
    delete p.defiToken
  }
  if (
    p.manual ||
    p.staking ||
    isKrakenEarn(p) ||
    p.pool ||
    p.aggregate ||
    p.quantity <= 0 ||
    (p.assetClass && p.assetClass !== 'token') ||
    (p.protocol && !/^(asset|wallet)$/i.test(p.category ?? ''))
  )
    return
  if (!p.contract || p.chain.toLowerCase() !== 'solana') return
  if (p.contract === jupMint) {
    p.symbol = 'JUP'
    p.name = 'Jupiter'
    p.coinId = 'jupiter-exchange-solana'
    return
  }
  const t = lend.get(p.contract)
  if (t) {
    p.symbol = t.ticker
    p.protocol = 'Jupiter Lend'
    p.category = 'Vault'
    p.name = p.poolName = t.asset + ' Earn'
    p.vaultId = p.contract
    delete p.coinId
  } else if (p.contract === jlp) {
    p.symbol = 'JLP'
    p.protocol = 'Jupiter Perps'
    p.category = 'Vault'
    p.name = p.poolName = 'JLP liquidity pool'
    p.vaultId = jlp
    p.coinId = 'jupiter-perpetuals-liquidity-provider-token'
  } else return
  p.defiToken = true
}

export function isVote(p: Position) {
  return (
    /jupiter|^jup\b/i.test(p.protocol ?? '') &&
    (/governance|dao|vote/i.test(p.protocol ?? '') ||
      (p.symbol.toUpperCase() === 'JUP' && (p.staking || /stak|vote/i.test(p.category ?? ''))))
  )
}

// Vybe can return the same deposit as a line in the underlying token. Keep
// unrelated leveraged positions, even when they use that token as collateral.
export function indexedReceipt(p: Position, t: Position) {
  const type = p.category ?? ''
  const protocol = p.protocol ?? ''
  if (/borrow|collateral|leverage|multiply|debt/i.test(type)) return false
  if (t.liquidStaking) {
    if (t.contract === xorca && /orca/i.test(protocol) && /stak/i.test(type) && /^x?orca$/i.test(p.symbol))
      return true
    return p.symbol.toUpperCase() === t.symbol.toUpperCase() && /stak/i.test(type)
  }
  if (!t.vaultId || !t.defiToken || !/jupiter|^jup\b/i.test(protocol)) return false
  const receipt = lend.get(t.vaultId)
  const symbols = [t.symbol, receipt?.asset, receipt && 'jl' + receipt.asset]
  if (receipt?.asset === 'WSOL') symbols.push('SOL')
  return (
    /vault|earn|deposit|supply|liquidity|lend/i.test(type + ' ' + protocol) &&
    symbols.some((s) => s && p.symbol.toUpperCase() === s.toUpperCase())
  )
}

// The Jupiter Vote escrow PDA is independent of both SPL balances and delegated SOL.
// https://github.com/jup-ag/platform-list/blob/main/src/platforms/jupiter-governance.ts
const voter = address('voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj')
const locker = bs58.decode('CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN')
export async function jupiterStake(owner: string, urls: string[]): Promise<Position[]> {
  const key = bs58.decode(owner)
  const [escrow] = await getProgramDerivedAddress({ programAddress: voter, seeds: ['Escrow', locker, key] })
  return firstAvailable(
    'Jupiter DAO',
    urls.map((url) => async () => {
      const { value } = await rpc(
        url,
        'getAccountInfo',
        [escrow, { encoding: 'base64', commitment: 'confirmed' }],
        AbortSignal.timeout(4500),
      )
      if (value === null) return []
      if (value?.owner !== voter || value.data?.[1] !== 'base64')
        throw new ProviderError('Invalid Jupiter vote account.')
      const data = Buffer.from(value.data[0], 'base64')
      // Anchor Escrow discriminator, locker, owner, bump, token account, amount, start and end.
      if (
        data.length < 129 ||
        data.subarray(0, 8).toString('hex') !== '1fd57bbbba16da9b' ||
        !data.subarray(8, 40).equals(locker) ||
        !data.subarray(40, 72).equals(key)
      )
        throw new ProviderError('Unexpected Jupiter escrow data.')
      const quantity = Number(data.readBigUInt64LE(105)) / 1e6
      if (!quantity) return []
      return [
        {
          ...coin('JUP', quantity, 'Solana', 'Jupiter governance stake'),
          contract: jupMint,
          tokenDecimals: 6,
          id: 'jupiter-vote-' + escrow,
          protocol: 'Jupiter DAO',
          staking: true,
          category: data.readBigInt64LE(121) > 0n ? 'Unstaking' : 'Staking',
          poolName: 'Jupiter Vote',
          stakeAccount: bs58.encode(data.subarray(73, 105)),
        },
      ]
    }),
  )
}

// Use changes in redeemable units on the overlapping share balance. Never treat a
// deposit, the market price change or the entire lifetime return of a vault as earnings.
export function observeShares(
  p: Position,
  old: Position | undefined,
  symbol: string,
  perShare: number,
  now = Date.now(),
) {
  if (!Number.isFinite(perShare) || perShare <= 0) return
  p.underlying = { symbol, perShare }
  p.yieldStart = { at: now, rate: perShare }
  if (
    !old?.underlying ||
    old.underlying.symbol !== symbol ||
    old.contract !== p.contract ||
    old.vaultId !== p.vaultId
  )
    return
  const delta = (perShare - old.underlying.perShare) * Math.min(p.quantity, old.quantity)
  p.earned = (old.earned ?? 0) + delta
  p.earnedSource = 'tracked'
  p.earnedNote =
    'Observed change in redeemable tokens on the overlapping share balance. Transfers between syncs can affect this estimate.'
  const start = old.yieldStart
  if (start) {
    p.yieldStart = start
    const days = (now - start.at) / day
    if (days >= 7 && p.apy == null && !p.aprEstimate) {
      const annual = 100 * Math.expm1((Math.log(perShare / start.rate) * 365) / days)
      if (Number.isFinite(annual) && annual >= -100 && annual < 1000) {
        p.apy = annual
        p.apySource = 'Estimated from the change in tokens per share since tracking began'
      }
    }
  }
}
function keepObservation(p: Position, old?: Position) {
  if (!old?.underlying) return
  p.underlying = { ...old.underlying, stale: true }
  p.yieldStart = old.yieldStart
  p.earned = old.earned
  p.earnedSource = old.earned == null ? undefined : 'tracked'
  p.earnedNote = 'Last observation. Current redemption rate unavailable.'
}

// Map of mints to pools from the Sanctum LST list. Only these three programs
// use the supported SPL StakePool layout. Verify the mint inside every account.
// https://github.com/solana-program/stake-pool/blob/main/program/src/state.rs
const poolAccounts = new Map(Object.entries(solanaPools))
export const poolPrograms = new Set([
  'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy',
  'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY',
  'SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn',
])
export async function solPoolRates(positions: Position[], previous: Position[], urls: string[]) {
  const stakes = positions.filter((p) => p.liquidStaking && p.contract && poolAccounts.has(p.contract))
  for (let i = 0; i < stakes.length; i += 100) {
    const group = stakes.slice(i, i + 100)
    const addresses = group.map((p) => poolAccounts.get(p.contract!)!)
    const rows = await firstAvailable(
      'SOL stake pools',
      urls.map((url) => async () => {
        const { value } = await rpc(
          url,
          'getMultipleAccounts',
          [addresses, { encoding: 'base64', dataSlice: { offset: 0, length: 282 } }],
          AbortSignal.timeout(4500),
        )
        if (!Array.isArray(value) || value.length !== group.length)
          throw new ProviderError('Incomplete stake pool response.')
        return value
      }),
    ).catch(() => [])
    group.forEach((p, j) => {
      const old = previous.find((x) => x.liquidStaking && x.contract === p.contract)
      const row = rows[j]
      if (poolPrograms.has(row?.owner) && row.data?.[1] === 'base64' && typeof row.data[0] === 'string') {
        const b = Buffer.from(row.data[0], 'base64')
        if (b.length >= 282 && b[0] === 1 && bs58.encode(b.subarray(162, 194)) === p.contract) {
          const ratio = Number(b.readBigUInt64LE(258)) / Number(b.readBigUInt64LE(266))
          if (ratio > 0 && Number.isFinite(ratio)) return observeShares(p, old, 'SOL', ratio)
        }
      }
      keepObservation(p, old)
    })
  }
}

export async function jupiterVaults(
  ps: Position[],
  owner: string,
  keys: Keys,
  previous: Position[],
  cache: MarketCache,
  warnings: string[],
) {
  const vaults = ps.filter((p) => p.defiToken && p.contract && lend.has(p.contract))
  if (!vaults.length) return
  const base = 'https://api.jup.ag/lend/v1/earn/'
  const read = async (path: string) => {
    const options = { signal: AbortSignal.timeout(5000) }
    const rows = await (keys.Jupiter
      ? request(base + path, { ...options, headers: { 'x-api-key': keys.Jupiter.key } }).catch(() =>
          request(base + path, { signal: AbortSignal.timeout(5000) }),
        )
      : request(base + path, options))
    if (!Array.isArray(rows)) throw new ProviderError('Invalid Jupiter Lend response.')
    return rows
  }
  const [tokens, earnings] = await Promise.all([
    cachedFeed(cache, 'jupiter-lend-tokens', () => read('tokens'), 300_000).catch(() => []),
    read(
      'earnings?user=' + encodeURIComponent(owner) + '&positions=' + vaults.map((p) => p.contract).join(','),
    ).catch(() => []),
  ])
  let incomplete = false
  for (const p of vaults) {
    const t = lend.get(p.contract!)!
    const token = tokens.find((v) => v?.address === p.contract && v.assetAddress === t.mint)
    const old = previous.find((v) => !v.manual && v.contract === p.contract)
    const scale = 10 ** t.decimals
    // Live responses use base units and basis points. Jupiter's documented
    // decimal representation instead supplies whole tokens and fractional rates.
    const units = Number(token?.convertToAssets)
    const decimal = units >= 0.5 && units < 100
    const ratio = decimal ? units : units / scale
    if (ratio >= 0.5 && ratio < 100) {
      const rate = Number(token.totalRate)
      const percent = decimal ? rate * 100 : rate / 100
      if (token.totalRate != null && token.totalRate !== '' && percent >= 0 && percent < 1000) {
        p.apy = percent
        p.apySource = 'Jupiter Lend total annual supply and reward rate'
      }
      observeShares(p, old, t.asset, ratio)
      const price = Number(token.asset?.price) * ratio
      if (price > 0 && Number.isFinite(price)) {
        p.price = price
        p.priceSource = 'Jupiter Lend redemption value'
      }
    } else {
      incomplete = true
      if (old?.underlying) {
        p.underlying = { ...old.underlying, stale: true }
        p.yieldStart = old.yieldStart
      }
    }
    const row = earnings.find(
      (e) => e?.ownerAddress === owner && (e.address === p.contract || e.address === t.mint),
    )
    if (
      row?.earnings != null &&
      row.earnings !== '' &&
      Number.isFinite(Number(row.earnings)) &&
      p.underlying &&
      (Number(row.slot) > 0 || Number(row.earnings) !== 0)
    ) {
      p.earned = Number(row.earnings) / scale
      p.earnedSource = 'reported'
      p.earnedNote = 'Jupiter Lend earnings in ' + t.asset + ', valued at the current underlying price.'
    } else if (!row) incomplete = true
    if (p.earned == null && old?.earned != null) {
      p.earned = old.earned
      p.earnedSource = 'tracked'
      p.earnedNote = 'Last available Jupiter Lend earnings.'
    }
  }
  if (incomplete)
    warnings.push('Some Jupiter Lend rates or earnings are unavailable. Vault shares are still included.')
}

// https://github.com/orca-so/xorca/blob/main/ts-scripts/status.ts
async function orcaRate(urls: string[]) {
  const programAddress = address('StaKE6XNKVVhG8Qu9hDJBqCW3eRe7MDGLz17nJZetLT')
  const [state] = await getProgramDerivedAddress({ programAddress, seeds: ['state'] })
  const [vault] = await getProgramDerivedAddress({
    programAddress: address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
    seeds: [state, 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', orca].map((k) => bs58.decode(k)),
  })
  return firstAvailable(
    'Orca staking',
    urls.map((url) => async () => {
      const r = await rpc(
        url,
        'getMultipleAccounts',
        [[state, vault, xorca], { encoding: 'jsonParsed' }],
        AbortSignal.timeout(4500),
      )
      const [s, v, m] = r.value
      const balance = v.data.parsed.info
      if (
        s.owner !== programAddress ||
        s.data[1] !== 'base64' ||
        balance.mint !== orca ||
        balance.owner !== state ||
        m.data.parsed.info.decimals !== 6
      )
        throw new ProviderError('Invalid Orca vault.')
      const escrow = Buffer.from(s.data[0], 'base64').readBigUInt64LE(8)
      return (
        Number(BigInt(balance.tokenAmount.amount) - escrow + 100n) /
        Number(BigInt(m.data.parsed.info.supply) + 100n)
      )
    }),
  )
}

async function orcaApr() {
  // Orca publishes the current APR in its public staking page's initial stats.
  const res = await portfolioFetch('https://www.orca.so/stake', {
    redirect: 'error',
    signal: scopedSignal(AbortSignal.timeout(4500)),
  })
  if (!res.ok) throw new ProviderError('Orca staking stats unavailable.')
  const page = (await res.text()).replaceAll('\\"', '"')
  const match = /"initialProtocolStats":\{[^}]{0,400}?"aprValue":"(\d+(?:\.\d+)?)%"/.exec(page)
  return num(match?.[1])
}
export async function orcaStaking(ps: Position[], previous: Position[], urls: string[], cache: MarketCache) {
  const stakes = ps.filter((p) => p.contract === xorca && p.liquidStaking)
  if (!stakes.length) return
  const [rate, apr] = await Promise.all([
    cachedFeed(cache, 'xorca-rate', () => orcaRate(urls), 300_000).catch(() => null),
    cachedFeed(cache, 'xorca-apr', orcaApr, 3600_000)
      .then((r) => {
        report('Orca staking')
        return r
      })
      .catch(() => {
        report('Orca staking', 'Current APR unavailable')
        return null
      }),
  ])
  for (const p of stakes) {
    const old = previous.find((x) => x.contract === xorca && x.liquidStaking)
    if (apr != null) {
      p.aprEstimate = { low: apr, high: apr }
      p.apySource = 'Orca published staking APR'
    }
    if (rate != null) observeShares(p, old, 'ORCA', rate)
    else keepObservation(p, old)
  }
}
