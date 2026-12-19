import { solanaYield } from './yields.ts'
import { combinePools, depositDetails, pair, poolValue, type Leg } from './pools.ts'
import { stocks, stockLogo } from './tokens.ts'
import {
  network,
  networks,
  publicEvm,
  stripAddress,
  type Account,
  type Network,
  type Position,
} from '../shared/model.ts'
import { coin, num, firstAvailable, ProviderError, request, rpc, type Keys } from './providers.ts'

import { normalizeAddress } from './addresses.ts'
import { blockscout } from '../shared/evm.ts'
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
        apy: x.apy == null ? undefined : num(x.apy),
        contract: impl?.address || undefined,
      },
    })
  }
  return combinePools(legs)
}

async function evmCoin(n: Network, address: string, keys: Keys, warnings: string[]) {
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
    const r = await request('https://api.etherscan.io/v2/api?' + q).catch(() => null)
    if (r?.status === '1' && typeof r.result === 'string' && /^\d+$/.test(r.result)) raw = num(r.result)
    else warnings.push('Etherscan could not read ' + n.name + '. Check your plan and key.')
  }
  if (raw === undefined) {
    const readers = (publicEvm[n.chain] ?? []).map((host) => async () => {
      const result = await rpc('https://' + host, 'eth_getBalance', [address, 'latest'])
      if (typeof result !== 'string' || !/^0x[0-9a-f]+$/i.test(result))
        throw new ProviderError('Invalid RPC balance.')
      return num(result)
    })
    const explorer = blockscout[n.chain]
    if (explorer)
      readers.push(async () => {
        const data = await request('https://' + explorer + '/api/v2/addresses/' + enc(address))
        return num(data.coin_balance)
      })
    raw = await firstAvailable(n.name, readers)
  }
  return coin(n.symbol, raw / 1e18, n.name)
}

// Blockscout reports contract-specific quotes. Never assign a price or identity
// from a ticker supplied by an arbitrary token contract.
async function explorerTokens(n: Network, address: string, host: string): Promise<Position[]> {
  const rows = await request('https://' + host + '/api/v2/addresses/' + enc(address) + '/token-balances', {
    signal: AbortSignal.timeout(4500),
  })
  if (!Array.isArray(rows)) throw new ProviderError('Incomplete explorer response.')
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
      decimals > 36 ||
      !(price > 0)
    )
      continue
    const quantity = Number(row.value) / 10 ** decimals
    if (!(quantity > 0) || !Number.isFinite(quantity * price)) continue
    const symbol = String(token.symbol || stripAddress(contract)).slice(0, 32)
    tokens.set(contract, {
      id: n.id + '-erc20-' + contract,
      chain: n.name,
      symbol,
      name: String(token.name || symbol).slice(0, 100),
      contract,
      quantity,
      price,
    })
  }
  return [...tokens.values()]
}

export async function evm(
  n: Network,
  address: string,
  keys: Keys,
  warnings: string[],
  previous: Position[] = [],
) {
  if (n.id === 'evm' && keys.DeBank) return debank(address, keys.DeBank.key)
  if (keys.Zerion) return zerion(n, address, keys.Zerion.key)
  const chains =
    n.id === 'evm'
      ? [1, 8453, 42161, 10, 137, 56, 43114].map((chain) => networks.find((x) => x.chain === chain)!)
      : [n]
  const positions: Position[] = []
  // Collect independently so a temporary network outage does not erase balances.
  const results = await Promise.allSettled(
    chains.map(async (c, i) => {
      if (keys.Etherscan && i) await new Promise((r) => setTimeout(r, 400 * i))
      return evmCoin(c, address, keys, warnings)
    }),
  )
  if (results.every((r) => r.status === 'rejected'))
    throw new ProviderError('Cannot load native balances. Check the network or add a provider key.')
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') positions.push(result.value)
    else {
      const old = previous.filter((p) => !p.manual && p.chain === chains[i].name)
      positions.push(...old)
      warnings.push(
        chains[i].name + ' could not be loaded.' + (old.length ? ' Showing previous balances.' : ''),
      )
    }
  })
  // Keep the aggregate wallet at seven native lookups. Per-chain wallets can
  // additionally use a public token index without querying every chain's index.
  const host = n.chain && blockscout[n.chain]
  if (host) {
    try {
      positions.push(...(await explorerTokens(n, address, host)))
    } catch {
      const saved = previous.filter((p) => !p.manual && p.contract && p.id.startsWith(n.id + '-erc20-'))
      positions.push(...saved)
      warnings.push(
        n.name +
          ' token explorer unavailable. ' +
          (saved.length ? 'Showing previous token balances.' : 'Only the native balance was checked.'),
      )
    }
  }
  return positions
}

const mints: Record<string, [string, string]> = {
  VVV4UdRywr7SLafPHzqXwRCw7myXkmgCtitXUvj8g8c: ['VVV', 'Venice Token'],
  So11111111111111111111111111111111111111112: ['SOL', 'Wrapped SOL'],
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: ['USDC', 'USD Coin'],
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: ['USDT', 'Tether'],
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: ['JUP', 'Jupiter'],
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: ['JITOSOL', 'Jito Staked SOL'],
}
function spl(id: string, mint: string, amount: unknown, symbol?: string, name?: string, price?: number) {
  const stock = stocks.get(mint)
  const known = stock ?? mints[mint]
  const token = coin(
    known?.[0] || symbol || stripAddress(mint),
    amount,
    'Solana',
    known?.[1] || name || stripAddress(mint),
  )
  if (!known || stock) delete token.coinId
  if (stock) token.logo = stockLogo(stock[0])
  return { ...token, id, price: price != null && num(price) > 0 ? num(price) : null, contract: mint }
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
        const t = item.token_info
        if (!t?.balance || !['FungibleToken', 'FungibleAsset'].includes(item.interface)) continue
        const asset = spl(
          item.id,
          item.id,
          num(t.balance) / 10 ** num(t.decimals),
          t.symbol || item.content?.metadata?.symbol,
          item.content?.metadata?.name,
          t.price_info?.price_per_token,
        )
        if (stocks.has(item.id)) asset.rawQuantity = asset.quantity
        positions.push(asset)
      }
      if (r.items.length < 1000) return positions
    }
    throw new ProviderError('Incomplete token list. Helius pagination limit reached.')
  }
  for (const programId of [
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  ]) {
    const r = await rpc(url, 'getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed' }])
    for (const item of r.value) {
      const t = item.account.data.parsed.info
      if (num(t.tokenAmount.uiAmountString))
        positions.push(spl(item.pubkey, t.mint, t.tokenAmount.uiAmountString))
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

async function solana(address: string, keys: Keys, warnings: string[], previous: Position[]) {
  const urls = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com']
  const helius = keys.Helius && 'https://mainnet.helius-rpc.com/?api-key=' + enc(keys.Helius.key)
  if (helius) urls.unshift(helius)
  const positions = await firstAvailable(
    'Solana tokens',
    urls.map((url) => async () => {
      const rows = await solTokens(address, url, url === helius)
      if (helius && url !== helius) warnings.push('Helius unavailable. Using public Solana RPC.')
      return rows
    }),
  )
  if (keys.Vybe) return [...positions, ...(await vybe(address, keys.Vybe.key))]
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
      stakes.push({ ...p, id: r.pubkey, protocol: 'Solana', category: 'Staking' })
    }
    await solanaYield(stakes, previous, urls).catch(() => {})
    positions.push(...stakes)
  } catch {
    positions.push(...previous.filter((p) => !p.manual && p.protocol === 'Solana'))
    warnings.push('Stake accounts unavailable. Any previous stake balances are stale.')
  }
  try {
    const k = await kamino(address, warnings)
    return [...positions.filter((p) => !p.contract || !k.receipts.has(p.contract)), ...k.positions]
  } catch {
    positions.push(...previous.filter((p) => !p.manual && p.protocol === 'Kamino'))
    warnings.push('Kamino unavailable. Any previous Kamino balances are stale.')
  }
  return positions
}

export async function wallet(a: Account, keys: Keys, warnings: string[]) {
  const n = network(a.network)!
  if (n.evm) return evm(n, a.address!, keys, warnings, a.positions)
  if (n.id === 'solana') return solana(a.address!, keys, warnings, a.positions ?? [])
  // Older workspaces can contain unnormalized stake hashes or NEAR public keys.
  const address = ['cardano', 'injective', 'near'].includes(n.id)
    ? normalizeAddress(n.id, a.address!)
    : a.address!
  return nativeBalance(n, address, keys, warnings, a.positions, a.bitcoinType)
}

// The Kamino portfolio endpoint reports net USD value after borrowing.
// One record per position keeps collateral and debt from being counted twice.
export async function kamino(address: string, warnings: string[]) {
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
      if (p.shareMint) receipts.add(p.shareMint)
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
        category,
        price: usd == null ? null : num(usd) / quantity,
        aggregate: !(Number(p.amount) > 0),
        quantity,
        apy: p.netApy == null ? undefined : num(p.netApy) * 100,
      })
    }
  }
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
        quantity: amount ?? 1,
        aggregate: amount == null,
        pool,
        price: net == null ? null : net / (amount ?? 1),
      })
    }
  }
  return positions
}
