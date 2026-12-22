import { classify, chainId } from './extra.ts'
import { heliusItem, heliusNonTransferable, resolveSolanaMints, splPrograms } from './solana-nfts.ts'
import { scout, scoutHoldings } from './scout.ts'
import { rpcTokens } from './evm-balances.ts'
import { checked } from './health.ts'
import { solanaYield, solanaNames } from './yields.ts'
import { combinePools, depositDetails, pair, poolValue, type Leg } from './pools.ts'
import { liquidContracts } from './liquid.ts'
import {
  indexedReceipt,
  isVote,
  jupiterStake,
  jupiterVaults,
  orcaStaking,
  solPoolRates,
} from './solana-protocols.ts'
import { enrichKamino } from './vaults.ts'
import { contracts, mints, stocks, stockLogo } from './tokens.ts'
import {
  network,
  evmNetworks,
  networks,
  publicEvm,
  stripAddress,
  type Account,
  type Network,
  type Position,
} from '../shared/model.ts'
import { coin, num, firstAvailable, ProviderError, request, rpc, type Keys } from './providers.ts'

import { normalizeAddress } from './addresses.ts'
import { discoverTokens } from './evm-discovery.ts'
import type { MarketCache } from './market-cache.ts'
import { keyedBalance, keyedSources } from './keyed-evm.ts'
import { blockscout, scoutChains, extraRpc } from '../shared/evm.ts'
import { nativeBalance } from './explorers.ts'
export { nativeBalance }
const enc = encodeURIComponent

const zerionIds: Record<string, string> = {
  bsc: 'binance-smart-chain',
  avalanche_c_chain: 'avalanche',
  zero_gravity: '0g',
  hyperevm: 'hyperevm',
}
export async function zerion(n: Network, address: string, key: string) {
  const params = new URLSearchParams({ 'filter[positions]': 'no_filter', currency: 'usd' })
  if (n.id !== 'evm') params.set('filter[chain_ids]', zerionIds[n.id] || n.id)
  const data = await request('https://api.zerion.io/v1/wallets/' + enc(address) + '/positions/?' + params, {
    headers: { Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64') },
  })
  if (!Array.isArray(data.data)) throw new ProviderError('Incomplete Zerion response.')
  const legs: Leg[] = []
  for (const row of data.data) {
    const x = row.attributes,
      info = x.fungible_info
    if (x.flags?.is_trash || x.flags?.displayable === false || !info) continue
    const chain = row.relationships.chain.data.id
    const category = String(x.position_type || x.type || x.name || 'Asset')
    const protocol =
      x.application_metadata?.name ||
      x.protocol ||
      row.relationships.dapp?.data?.id ||
      (!/^(asset|wallet)$/i.test(category) ? 'DeFi' : undefined)
    const q = num(x.quantity.float ?? x.quantity.numeric)
    if (!q) continue
    const debt = /loan|borrow|debt/i.test(category) || Number(x.value) < 0
    const price =
      x.price > 0
        ? num(x.price)
        : x.value != null && Number(x.value) !== 0
          ? Math.abs(num(x.value) / q)
          : null
    const impl = info.implementations?.find((i: { chain_id: string }) => i.chain_id === chain)
    const nft = x.receipt?.nft_info
    const receipt =
      nft?.contract_address && nft.token_id != null ? nft.contract_address + ':' + nft.token_id : undefined
    const group = x.group_id || receipt || x.pool_id || row.relationships.pool?.data?.id
    legs.push({
      group: group ? String(group) : undefined,
      pool: x.protocol_module === 'liquidity_pool' || /liquidity/i.test(x.name ?? '') || !!nft,
      p: {
        id: row.id,
        chain: network(chain)?.name ?? chain,
        symbol: info.symbol || 'Token',
        name: info.name || info.symbol,
        quantity: debt ? -Math.abs(q) : q,
        price,
        change: x.changes?.percent_1d,
        protocol,
        category,
        staking: /^(nft_)?staked$/.test(x.protocol_module) || undefined,
        poolName: x.pool_name || x.validator_name || x.application_metadata?.name || x.protocol || undefined,
        apy: x.apy == null ? undefined : num(x.apy),
        contract: impl?.address || undefined,
      },
    })
  }
  return combinePools(legs)
}

async function evmCoin(n: Network, address: string, keys: Keys, warnings: string[], cache: MarketCache) {
  if (!n.chain) throw new ProviderError('No EVM chain ID configured.')
  let raw: number | undefined
  if (keys.Etherscan) {
    const q = new URLSearchParams({
      chainid: String(n.chain),
      module: 'account',
      action: 'balance',
      address,
      tag: 'latest',
      apikey: keys.Etherscan.key,
    })
    const r = await checked('Etherscan', async () => {
      const data = await request('https://api.etherscan.io/v2/api?' + q)
      if (typeof data.result !== 'string' || !/^\d+$/.test(data.result))
        throw new ProviderError('Invalid balance.')
      return data
    }).catch(() => null)
    if (r) raw = num(r.result)
    else warnings.push('Etherscan could not read ' + n.name + '. Check your plan and key.')
  }
  if (raw === undefined) {
    const readers = (publicEvm[n.chain] ?? []).map((host) => async () => {
      const result = await rpc(
        'https://' + host,
        'eth_getBalance',
        [address, 'latest'],
        AbortSignal.timeout(4500),
      )
      if (typeof result !== 'string' || !/^0x[0-9a-f]+$/i.test(result))
        throw new ProviderError('Invalid RPC balance.')
      return num(result)
    })
    if (keys.Blockscout && scoutChains.has(n.chain))
      readers.push(() => scout(n.chain!, enc(address), keys, (d) => num(d.coin_balance)))
    const explorer = !keys.Blockscout && blockscout[n.chain]
    if (explorer)
      readers.push(async () => {
        const data = await request('https://' + explorer + '/api/v2/addresses/' + enc(address))
        return num(data.coin_balance)
      })
    for (const provider of keyedSources(n.chain, keys))
      readers.push(() => keyedBalance(provider, n.chain!, keys[provider]!.key, address, cache))
    raw = await firstAvailable(n.name, readers)
  }
  const balance = coin(n.symbol, raw / 1e18, n.name)
  if (n.chain === 1514) balance.coinId = 'story-2'
  if (n.chain === 106) balance.coinId = 'velas'
  if (n.chain === 108) balance.coinId = 'thunder-token'
  if (n.chain === 1313114) balance.coinId = 'ether-1'
  return balance
}

// Blockscout reports contract-specific quotes. Never assign a price or identity
// from a ticker supplied by an arbitrary token contract.
async function explorerTokens(n: Network, address: string, keys: Keys): Promise<Position[]> {
  const original = () =>
    scout(n.chain!, enc(address) + '/token-balances', keys, (data) => {
      if (!Array.isArray(data)) throw new ProviderError('Incomplete explorer response.')
      return data
    })
  const pages = () => scoutHoldings(n.chain!, address, keys, 'ERC-20')
  const rows = await firstAvailable('Token balances', n.chain === 1 ? [pages, original] : [original, pages])
  const tokens = new Map<string, Position>()
  for (const row of rows) {
    const token = row?.token
    if (
      token?.type !== 'ERC-20' ||
      token.is_spam ||
      row.is_spam ||
      /spam|scam|blacklist/i.test(token.reputation)
    )
      continue
    const contract = String(token.address_hash ?? token.address ?? '').toLowerCase()
    if (!/^0x[0-9a-f]{40}$/.test(contract) || /^0x0{40}$/.test(contract)) continue
    const decimals = Number(token.decimals)
    const price = Number(token.exchange_rate)
    if (
      token.decimals == null ||
      token.decimals === '' ||
      !Number.isInteger(decimals) ||
      decimals < 0 ||
      decimals > 36
    )
      continue
    const quantity = Number(row.value) / 10 ** decimals
    if (!(quantity > 0) || !Number.isFinite(quantity)) continue
    const symbol = String(token.symbol || stripAddress(contract)).slice(0, 32)
    const candidate: Position = {
      id: n.id + '-erc20-' + contract,
      chain: n.name,
      symbol,
      name: String(token.name || symbol).slice(0, 100),
      tokenDecimals: decimals,
      contract,
      quantity,
      price: Number.isFinite(price) && price > 0 ? price : null,
    }
    classify(candidate)
    // A known issuer can quote an xStock even when the explorer has no price.
    if (
      n.chain === 4663 ||
      candidate.price != null ||
      candidate.assetClass === 'stock' ||
      candidate.liquidStaking ||
      contracts[n.chain!]?.some(([id]) => id === contract)
    )
      tokens.set(contract, candidate)
  }
  return [...tokens.values()]
}

// Limit concurrent requests across chains, and keep the resulting order
// stable even if slow networks finish last.
async function workers<T, R>(list: T[], fn: (item: T) => Promise<R>) {
  const results: R[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(8, list.length) }, async () => {
      while (next < list.length) {
        const i = next++
        results[i] = await fn(list[i])
      }
    }),
  )
  return results
}

export async function evm(
  n: Network,
  address: string,
  keys: Keys,
  warnings: string[],
  previous: Position[] = [],
  cache: MarketCache = new Map(),
) {
  const all = n.id === 'evm'
  let indexed: Position[] | undefined
  if (all && keys.DeBank)
    try {
      indexed = await checked('DeBank', () => debank(address, keys.DeBank!.key))
    } catch {
      warnings.push('DeBank failed. Trying ' + (keys.Zerion ? 'Zerion.' : 'public explorers.'))
    }
  if (!indexed && keys.Zerion)
    try {
      indexed = await checked('Zerion', () => zerion(n, address, keys.Zerion!.key))
    } catch {
      warnings.push('Zerion failed. Trying chain explorers and RPCs.')
    }
  if (indexed?.length && !all && n.chain !== 4663) return indexed
  const stale =
    !indexed && (keys.Zerion || (all && keys.DeBank))
      ? previous.filter((p) => !p.manual && p.protocol && p.protocol !== 'Beaconcha.in')
      : []
  if (stale.length) warnings.push('Showing previous protocol positions until the indexer recovers.')
  const optional = all
    ? networks.filter((c) => c.evm && c.chain && !publicEvm[c.chain] && extraRpc(c.chain, Object.keys(keys)))
    : []
  const chains = all ? [...evmNetworks, ...optional] : [n]
  const unavailable: string[] = []
  const positions = [...(indexed ?? stale)]
  // An indexer can succeed without supporting every requested chain.
  // Merge on numeric network + contract, never on a token's symbol.
  const onChain = (p: Position, c: Network) =>
    !p.manual && !p.protocol && p.assetClass !== 'nft' && chainId(p.chain) === c.chain
  const native = (p: Position, c: Network) =>
    onChain(p, c) &&
    (!p.contract || /^0x(0{40}|e{40})$/i.test(p.contract)) &&
    (p.symbol.toUpperCase() === c.symbol.toUpperCase() ||
      (c.chain === 1514 && p.symbol.toUpperCase() === 'IP') ||
      (c.chain === 137 && p.symbol.toUpperCase() === 'MATIC'))
  const unresolved = chains.filter((c) => !positions.some((p) => native(p, c)))
  let loaded = 0
  const results = await workers(unresolved, async (c) => {
    // Use the chain's RPC first in a broad scan. A single Etherscan plan
    // may not serve every chain and cannot handle a burst of 48 calls.
    const direct = all ? { ...keys, Etherscan: undefined } : keys
    try {
      const balance = await evmCoin(c, address, direct, warnings, cache).catch((e) => {
        if (all && keys.Etherscan && publicEvm[c.chain!]) return evmCoin(c, address, keys, warnings, cache)
        throw e
      })
      loaded++
      return [balance]
    } catch {
      const old = previous.filter((p) => native(p, c))
      if (!old.length && optional.includes(c)) unavailable.push(c.name)
      else warnings.push(c.name + ' could not be loaded.' + (old.length ? ' Showing previous balances.' : ''))
      return old
    }
  })
  positions.push(...results.flat())
  if (unavailable.length)
    warnings.push('No current native balance route for ' + unavailable.sort().join(', ') + '.')

  const tokens = await workers(chains, async (c) => {
    const chain = c.chain!
    const saved = previous.filter((p) => p.contract && onChain(p, c))
    if (!publicEvm[chain] && all)
      return saved.filter(
        (p) =>
          !positions.some((t) => onChain(t, c) && t.contract?.toLowerCase() === p.contract?.toLowerCase()),
      )
    const held = positions.filter((p) => onChain(p, c))
    const active = held.some((p) => p.quantity !== 0) || saved.length > 0
    const existing = new Set(held.map((p) => p.contract?.toLowerCase()).filter(Boolean))
    const missing = (p: Position) => !existing.has(p.contract?.toLowerCase())
    let discovered: Position[] = []
    const pro = !!keys.Blockscout && scoutChains.has(chain)
    if ((pro && (!indexed || !existing.size)) || (blockscout[chain] && (!all || chain === 1) && !indexed)) {
      const list = await explorerTokens(c, address, keys).catch(() => null)
      if (
        list &&
        (!all || list.length) &&
        chain !== 4663 &&
        saved.every((p) => list.some((t) => t.contract?.toLowerCase() === p.contract!.toLowerCase()))
      )
        return list.filter(missing)
      if (list) discovered = list.filter(missing)
    }
    // Robinhood stock tokens can be held without gas or indexer coverage.
    // Other networks use the directory in addition to the small built-in
    // set of widely used contracts and any previously discovered balances.
    const extra =
      all || chain === 4663 || !contracts[chain]
        ? await discoverTokens(c, address, keys, cache, active, warnings)
        : []
    const previousContracts = new Set(saved.map((p) => p.contract!.toLowerCase()))
    const candidates = [
      ...saved.filter(missing),
      ...extra.filter((p) => missing(p) && !previousContracts.has(p.contract!)),
    ]
    if (!contracts[chain] && !candidates.length && !(liquidContracts(chain) && (active || !all)))
      return discovered
    const checkedTokens = await rpcTokens(c, address, candidates, warnings).catch(() => {
      warnings.push(
        c.name + ' contract checks unavailable.' + (saved.length ? ' Showing previous token balances.' : ''),
      )
      return saved
    })
    const combined = new Map<string, Position>()
    for (const p of [...discovered, ...checkedTokens]) {
      if (!p.contract || !missing(p) || p.quantity <= 0) continue
      const key = p.contract.toLowerCase()
      if (!combined.has(key)) combined.set(key, p)
    }
    return [...combined.values()]
  })
  positions.push(...tokens.flat())
  if (!loaded && !indexed && !positions.some((p) => !p.protocol && p.contract))
    throw new ProviderError('Cannot load balances. Check the network or add a provider key.')
  return positions
}

function spl(
  id: string,
  mint: string,
  amount: unknown,
  decimals: number,
  symbol?: string,
  name?: string,
  price?: number,
): Position {
  const stock = stocks.get(mint)
  const known = stock ?? mints[mint]
  const token = coin(
    known?.[0] || symbol || stripAddress(mint),
    amount,
    'Solana',
    known?.[1] || name || stripAddress(mint),
  )
  if (!known || stock) delete token.coinId
  if (stock) {
    token.logo = stockLogo(stock[0])
    token.assetClass = 'stock'
  }
  return {
    ...token,
    id,
    tokenDecimals: decimals,
    price: price != null && num(price) > 0 ? num(price) : null,
    contract: mint,
  }
}
async function solTokens(address: string, url: string, helius: boolean) {
  const positions: Position[] = []
  const balance = await rpc(url, 'getBalance', [address])
  positions.push(coin('SOL', num(balance.value) / 1e9, 'Solana', 'Solana'))
  if (helius) {
    for (let page = 1; page <= 25; page++) {
      const r = await rpc(url, 'getAssetsByOwner', {
        ownerAddress: address,
        page,
        limit: 1000,
        displayOptions: { showFungible: true },
      })
      for (const item of r.items) {
        if (item.burnt || item.ownership?.burnt) continue
        const nft = heliusItem(item)
        if (nft) {
          positions.push(nft)
          continue
        }
        const t = item.token_info
        if (!t?.balance || !['FungibleToken', 'FungibleAsset'].includes(item.interface)) continue
        const asset = spl(
          item.id,
          item.id,
          num(t.balance) / 10 ** num(t.decimals),
          num(t.decimals),
          t.symbol || item.content?.metadata?.symbol,
          item.content?.metadata?.name,
          t.price_info?.price_per_token,
        )
        if (heliusNonTransferable(item)) asset.nonTransferable = true
        if (stocks.has(item.id)) asset.rawQuantity = asset.quantity
        positions.push(asset)
      }
      if (r.items.length < 1000) return positions
    }
    throw new ProviderError('Incomplete token list. Helius pagination limit reached.')
  }
  for (const programId of splPrograms) {
    const r = await rpc(url, 'getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed' }])
    for (const item of r.value) {
      const t = item.account.data.parsed.info
      if (!num(t.tokenAmount.uiAmountString)) continue
      const asset = spl(item.pubkey, t.mint, t.tokenAmount.uiAmountString, t.tokenAmount.decimals)
      if (t.extensions?.some((e: { extension: string }) => e.extension === 'nonTransferableAccount'))
        asset.nonTransferable = true
      positions.push(asset)
    }
  }
  return positions
}

export async function vybe(address: string, key: string) {
  const r = await request('https://api.vybenetwork.xyz/v4/wallets/' + enc(address) + '/defi-positions', {
    headers: { 'X-API-Key': key },
  })
  const portfolio = r.data?.portfolio ?? r.portfolio
  if (!Array.isArray(portfolio)) throw new ProviderError('Incomplete Vybe response.')
  const ps: Position[] = []
  for (const [i, p] of portfolio.entries()) {
    const label = p.label || p.type
    const protocol = String(p.platformId)
    const assets = [
      p.data?.suppliedAssets,
      p.data?.borrowedAssets,
      p.data?.assets,
      p.data?.liquidities?.[0]?.assets,
    ]
      .filter(Array.isArray)
      .flat()
    const symbols = [...new Set(assets.map((a) => a.symbol || a.data?.symbol).filter(Boolean))]
    ps.push({
      id: 'vybe-' + i,
      protocol,
      category: label,
      staking: /^(stake|staking|staked)$/i.test(p.type) || undefined,
      poolName: p.data?.validator?.name || p.data?.poolName || p.name || undefined,
      aggregate: true,
      chain: 'Solana',
      name: p.name || label,
      symbol: symbols.join(' / ') || label,
      quantity: 1,
      price: p.value == null ? null : num(p.value),
      apy: p.netApy != null ? num(p.netApy) * 100 : undefined,
    })
  }
  return ps
}

async function solana(
  address: string,
  keys: Keys,
  warnings: string[],
  previous: Position[],
  cache: MarketCache = new Map(),
) {
  const urls = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com']
  const helius = keys.Helius && 'https://mainnet.helius-rpc.com/?api-key=' + enc(keys.Helius.key)
  if (helius) urls.unshift(helius)
  const balances = await firstAvailable(
    'Solana tokens',
    urls.map((url) => async () => {
      const rows = await (url === helius
        ? checked('Helius', () => solTokens(address, url, true))
        : solTokens(address, url, false))
      if (helius && url !== helius) warnings.push('Helius unavailable. Using public Solana RPC.')
      return rows
    }),
  )
  const positions: Position[] = []
  // Multiple SPL accounts can hold shares in the same vault. Its earnings are wallet-wide.
  for (const p of await resolveSolanaMints(balances, urls, warnings)) {
    classify(p)
    const first = (p.defiToken || p.liquidStaking) && positions.find((t) => t.contract === p.contract)
    if (first) {
      first.quantity += p.quantity
      // A mint ID tells the transaction readers to resolve all token accounts.
      first.id = p.contract!
    } else positions.push(p)
  }
  let indexed: Position[] | undefined
  if (keys.Vybe)
    try {
      indexed = await checked('Vybe', () => vybe(address, keys.Vybe!.key))
    } catch {
      warnings.push('Vybe failed. Retrying with Solana stake accounts and Kamino.')
    }
  const native = (p: Position) =>
    /^solana([ _-]?(stake|staking))?$/i.test(p.protocol ?? '') &&
    (p.staking || /stak/i.test(p.category ?? ''))
  // The stake program stores the withdrawal authority at offset 44.
  try {
    const staked = await firstAvailable(
      'Stake accounts',
      urls.map((url) => async () => {
        const rows = await rpc(url, 'getProgramAccounts', [
          'Stake11111111111111111111111111111111111111',
          {
            encoding: 'jsonParsed',
            filters: [{ dataSize: 200 }, { memcmp: { offset: 44, bytes: address } }],
          },
        ])
        if (!Array.isArray(rows)) throw new ProviderError('Incomplete stake account list.')
        return rows
      }),
    )
    const stakes: Position[] = []
    for (const r of staked) {
      const p = coin('SOL', num(r.account.lamports) / 1e9, 'Solana', 'Solana stake account')
      const vote = r.account.data?.parsed?.info?.stake?.delegation?.voter
      stakes.push({
        ...p,
        id: r.pubkey,
        protocol: 'Solana',
        category: 'Staking',
        validator: typeof vote === 'string' ? vote : undefined,
      })
    }
    await solanaYield(stakes, previous, urls).catch(() => {})
    await solanaNames(stakes, previous)
    if (indexed && stakes.length) indexed = indexed.filter((p) => !native(p))
    positions.push(...stakes)
  } catch {
    if (!indexed?.some(native))
      positions.push(...previous.filter((p) => !p.manual && p.protocol === 'Solana'))
    warnings.push('Stake accounts unavailable. Any previous stake balances are stale.')
  }
  const [vote] = await Promise.all([
    jupiterStake(address, urls).catch(() => null),
    jupiterVaults(positions, address, keys, previous, cache, warnings),
    orcaStaking(positions, previous, urls, cache),
    solPoolRates(positions, previous, urls),
  ])
  if (vote) {
    if (vote.length) indexed = indexed?.filter((p) => !isVote(p))
    positions.push(...vote)
  } else if (!indexed?.some(isVote)) {
    positions.push(...previous.filter((p) => !p.manual && isVote(p)))
    warnings.push('Jupiter DAO stake unavailable. Any saved balance is stale.')
  }
  // Prefer the exact receipt over a second, aggregate copy of the same deposit.
  indexed = indexed?.filter((p) => !positions.some((t) => indexedReceipt(p, t)))
  if (indexed && !indexed.some((p) => /kamino/i.test(p.protocol ?? ''))) return [...positions, ...indexed]
  try {
    const k = await kamino(address, warnings, cache, previous)
    const other =
      indexed?.filter(
        (p) =>
          !(
            /kamino/i.test(p.protocol ?? '') &&
            k.positions.some(
              (t) =>
                t.category === p.category ||
                (t.category === 'Vault' && /vault|earn/i.test((p.category ?? '') + ' ' + p.protocol)) ||
                (t.symbol === p.symbol &&
                  t.category === 'Lending' &&
                  /lend|supply|borrow/i.test(p.category ?? '')),
            )
          ),
      ) ?? []
    return [...positions.filter((p) => !p.contract || !k.receipts.has(p.contract)), ...k.positions, ...other]
  } catch {
    if (indexed) return [...positions, ...indexed]
    const saved = previous.filter((p) => !p.manual && p.protocol === 'Kamino')
    warnings.push('Kamino unavailable. Any previous Kamino balances are stale.')
    return [
      ...positions.filter((p) => !p.contract || !saved.some((s) => s.receiptMint === p.contract)),
      ...saved,
    ]
  }
}

export async function wallet(
  a: Account,
  keys: Keys,
  warnings: string[],
  cache?: MarketCache,
  used?: string[],
) {
  const n = network(a.network)!
  if (n.evm) return evm(n, a.address!, keys, warnings, a.positions, cache)
  if (n.id === 'solana') return solana(a.address!, keys, warnings, a.positions ?? [], cache)
  // Older workspaces can contain unnormalized stake hashes or NEAR public keys.
  const address = ['cardano', 'injective', 'near'].includes(n.id)
    ? normalizeAddress(n.id, a.address!)
    : a.address!
  return nativeBalance(n, address, keys, warnings, a.positions, a.bitcoinType, used)
}

// The Kamino portfolio endpoint reports net USD value after borrowing.
// One record per position keeps collateral and debt from being counted twice.
export async function kamino(
  address: string,
  warnings: string[],
  cache: MarketCache = new Map(),
  previous: Position[] = [],
) {
  const r = await request('https://api.kamino.finance/portfolio/' + enc(address))
  if (!r.sections || !Array.isArray(r.lending)) throw new ProviderError('Incomplete Kamino response.')
  const positions: Position[] = [],
    receipts = new Set<string>()
  const labels = {
    lending: 'Lending',
    multiply: 'Multiply',
    leverage: 'Leverage',
    liquidity: 'Liquidity',
    earn: 'Vault',
    privateCredit: 'Private credit',
    staking: 'Staking',
    withdrawTickets: 'Withdrawing',
  }
  for (const [key, category] of Object.entries(labels)) {
    if (r.sections[key]?.errors?.length) warnings.push('Some Kamino ' + category + ' data is unavailable.')
    for (const p of r[key] ?? []) {
      if (p.invalid) continue
      const receiptMint = p.shareMint || p.sharesMint
      if (receiptMint) receipts.add(receiptMint)
      const usd = p.netValue ?? p.value
      const tokens = [
        ...new Set(
          [...(p.deposits ?? []), ...(p.borrows ?? []), p.tokenA, p.tokenB]
            .map((t) => t?.symbol)
            .filter(Boolean),
        ),
      ]
      const symbol = p.symbol || tokens.join(' / ') || category
      const quantity = Number(p.amount) > 0 ? num(p.amount) : 1
      positions.push({
        id: 'kamino-' + (p.obligation || p.farm || p.ticket || p.strategy || p.vault),
        chain: 'Solana',
        name: p.name || p.vaultName || symbol,
        symbol,
        protocol: 'Kamino',
        poolName: p.vaultName || p.name || p.marketName,
        vaultId: key === 'earn' || key === 'privateCredit' ? p.vault : undefined,
        vaultAsset: key === 'earn' ? p.tokenMint : undefined,
        vaultShares: Number(p.shares) > 0 ? num(p.shares) : undefined,
        receiptMint,
        category,
        price: usd == null ? null : num(usd) / quantity,
        aggregate: !(Number(p.amount) > 0),
        quantity,
        apy: (p.netApy ?? p.apy) == null ? undefined : num(p.netApy ?? p.apy) * 100,
      })
    }
  }
  const vaults = positions.filter((p) => p.vaultId)
  await workers(vaults.slice(0, 24), (p) =>
    enrichKamino(
      p,
      address,
      cache,
      previous.find((old) => old.id === p.id),
    ),
  )
  for (const p of vaults) if (p.receiptMint) receipts.add(p.receiptMint)
  if (vaults.some((p) => p.apy == null || !p.receiptMint))
    warnings.push('Some Kamino vault rates or share details are unavailable.')
  return { positions, receipts }
}

export async function debank(address: string, key: string) {
  const init = { headers: { AccessKey: key } }
  const base = 'https://pro-openapi.debank.com/v1/user/'
  const [tokens, protocols] = await Promise.all([
    request(base + 'all_token_list?id=' + enc(address) + '&is_all=false', init),
    request(base + 'all_complex_protocol_list?id=' + enc(address), init),
  ])
  if (!Array.isArray(tokens) || !Array.isArray(protocols))
    throw new ProviderError('Incomplete DeBank response.')
  const positions: Position[] = []
  for (const t of tokens) {
    if (t.is_wallet === false || t.is_scam || !t.amount) continue
    const symbol = t.display_symbol || t.symbol || stripAddress(t.id)
    const native = t.id === t.chain
    const p = coin(symbol, t.amount, t.chain, t.name || symbol)
    if (!native) delete p.coinId
    positions.push({
      ...p,
      id: t.chain + '-' + t.id,
      contract: native ? undefined : t.id,
      price: t.price > 0 ? num(t.price) : null,
      change: t.price_24h_change == null ? undefined : num(t.price_24h_change) * 100,
    })
  }
  for (const protocol of protocols) {
    for (const [i, p] of protocol.portfolio_item_list.entries()) {
      const rewards = p.detail?.reward_token_list ?? []
      const tokens =
        p.detail?.supply_token_list ??
        (p.asset_token_list ?? []).filter(
          (t: { id?: string }) => !rewards.some((r: { id?: string }) => r.id && r.id === t.id),
        )
      const isPool =
        /liquidity pool/i.test(p.name) ||
        /liquidity_pool/.test(p.detail_types?.join?.(',')) ||
        /uniswap/i.test(protocol.name || protocol.id)
      const parts = isPool ? depositDetails(tokens, rewards) : []
      const pool = parts.some((t) => t.role === 'deposit') ? parts : undefined
      const staking = /^(stake|staking|staked|delegated)$/i.test(p.name) && !pool
      const amount =
        staking && tokens.length === 1 && Number(tokens[0].amount) > 0 ? num(tokens[0].amount) : undefined
      const net = p.stats?.net_usd_value == null ? poolValue(parts) : num(p.stats.net_usd_value)
      const symbol = pair(parts) || tokens.map((t: { symbol: string }) => t.symbol).join(' / ') || p.name
      positions.push({
        id: protocol.id + '-' + i,
        name: p.detail?.description || symbol,
        chain: protocol.chain,
        protocol: protocol.name || protocol.id,
        symbol,
        category: p.name,
        poolName: p.pool?.name || p.detail?.pool_name || p.detail?.description || protocol.name,
        quantity: amount ?? 1,
        aggregate: amount == null,
        pool,
        price: net == null ? null : net / (amount ?? 1),
      })
    }
  }
  return positions
}
