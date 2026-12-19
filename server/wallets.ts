import {
  network,
  networks,
  blockchair,
  cosmos,
  publicEvm,
  stripAddress,
  type Account,
  type Network,
  type Position,
} from '../shared/model.ts'
import { coin, num, post, ProviderError, request, rpc, type Keys } from './providers.ts'

const enc = encodeURIComponent
function unavailable(): never {
  throw new ProviderError('No automatic balance for this network. Add positions manually.')
}

export async function nativeBalance(n: Network, address: string, keys: Keys): Promise<Position[]> {
  const id = n.id,
    a = enc(address)
  const amount = async () => {
    if (Object.hasOwn(blockchair, id)) {
      const r = await request(
        'https://api.blockchair.com/' +
          blockchair[id] +
          '/dashboards/address/' +
          a +
          (keys.Blockchair ? '?key=' + enc(keys.Blockchair.key) : ''),
      )
      const [row] = Object.values(r.data) as { address: { balance: number } }[]
      return num(row.address.balance) / 1e8
    }
    if (Object.hasOwn(cosmos, id)) {
      const [chain, denom, decimals] = cosmos[id]
      const r = await request(
        'https://rest.cosmos.directory/' +
          chain +
          '/cosmos/bank/v1beta1/balances/' +
          a +
          '/by_denom?denom=' +
          denom,
      )
      return num(r.balance.amount) / 10 ** decimals
    }
    switch (id) {
      case 'bitcoin': {
        const r = await request('https://blockstream.info/api/address/' + a)
        return (num(r.chain_stats.funded_txo_sum) - num(r.chain_stats.spent_txo_sum)) / 1e8
      }
      case 'ripple':
        return (
          num(
            (
              await rpc('https://s1.ripple.com:51234/', 'account_info', [
                { account: address, ledger_index: 'validated' },
              ])
            ).account_data.Balance,
          ) / 1e6
        )
      case 'tron':
        return num((await request('https://api.trongrid.io/v1/accounts/' + a)).data[0].balance) / 1e6
      case 'cardano':
        return (
          num(
            (await post('https://api.koios.rest/api/v1/address_info', { _addresses: [address] }))[0].balance,
          ) / 1e6
        )
      case 'stellar':
        return num(
          (await request('https://horizon.stellar.org/accounts/' + a)).balances.find(
            (b: { asset_type: string }) => b.asset_type === 'native',
          ).balance,
        )
      case 'sui':
        return (
          num(
            (await rpc('https://fullnode.mainnet.sui.io:443', 'suix_getBalance', [address, '0x2::sui::SUI']))
              .totalBalance,
          ) / 1e9
        )
      case 'aptos':
        return (
          num(
            (
              await post('https://api.mainnet.aptoslabs.com/v1/view', {
                function: '0x1::coin::balance',
                type_arguments: ['0x1::aptos_coin::AptosCoin'],
                arguments: [address],
              })
            )[0],
          ) / 1e8
        )
      case 'tezos':
        return num((await request('https://api.tzkt.io/v1/accounts/' + a)).balance) / 1e6
      case 'near':
        return (
          num(
            (
              await rpc('https://rpc.mainnet.near.org', 'query', {
                request_type: 'view_account',
                account_id: address,
                finality: 'final',
              })
            ).amount,
          ) / 1e24
        )
      case 'ton':
        return (
          num((await request('https://toncenter.com/api/v2/getAddressBalance?address=' + a)).result) / 1e9
        )
      case 'algorand':
        return (
          num(
            (await request('https://mainnet-api.algonode.cloud/v2/accounts/' + a + '?exclude=all')).amount,
          ) / 1e6
        )
      case 'kaspa':
        return num((await request('https://api.kaspa.org/addresses/' + a + '/balance')).balance) / 1e8
      case 'vechain':
        return num((await request('https://mainnet.vechain.org/accounts/' + a)).balance) / 1e18
      default:
        return unavailable()
    }
  }
  return [coin(n.symbol, await amount(), n.name, n.name)]
}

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
  const ps: Position[] = []
  for (const row of data.data) {
    const x = row.attributes,
      info = x.fungible_info
    if (x.flags?.is_trash || x.flags?.displayable === false || !info) continue
    const chain = row.relationships.chain.data.id
    const category = String(x.position_type || x.type || x.name || 'Asset')
    const protocol =
      x.application_metadata?.name || x.protocol || (!/^(asset|wallet)$/i.test(category) ? 'DeFi' : undefined)
    const q = num(x.quantity.float ?? x.quantity.numeric)
    if (!q) continue
    const debt = /loan|borrow|debt/i.test(category) || Number(x.value) < 0
    const price = x.price != null ? num(x.price) : x.value != null ? Math.abs(num(x.value) / q) : null
    const impl = info.implementations?.find((i: { chain_id: string }) => i.chain_id === chain)
    ps.push({
      id: row.id,
      chain: network(chain)?.name ?? chain,
      symbol: info.symbol || 'Token',
      name: info.name || info.symbol,
      quantity: debt ? -Math.abs(q) : q,
      price,
      change: x.changes?.percent_1d,
      protocol,
      category,
      contract: impl?.address || undefined,
    })
  }
  return ps
}

async function evmCoin(n: Network, address: string, keys: Keys, warnings: string[]) {
  if (!n.chain) unavailable()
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
    if (r?.status === '1') raw = num(r.result)
    else warnings.push('Etherscan could not read ' + n.name + '. Check your plan and key.')
  }
  if (raw === undefined) {
    const host = publicEvm[n.chain]
    if (!host)
      throw new ProviderError('No public RPC configured. Try Zerion or Etherscan for ' + n.name + '.')
    raw = num(await rpc('https://' + host, 'eth_getBalance', [address, 'latest']))
  }
  return coin(n.symbol, raw / (n.id === 'arc' ? 1e6 : 1e18), n.name)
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
  return positions
}

const mints: Record<string, [string, string]> = {
  So11111111111111111111111111111111111111112: ['SOL', 'Wrapped SOL'],
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: ['USDC', 'USD Coin'],
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: ['USDT', 'Tether'],
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: ['JUP', 'Jupiter'],
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: ['JITOSOL', 'Jito Staked SOL'],
}
function spl(id: string, mint: string, amount: unknown, symbol?: string, name?: string, price?: number) {
  const known = mints[mint]
  const token = coin(
    known?.[0] || symbol || stripAddress(mint),
    amount,
    'Solana',
    known?.[1] || name || stripAddress(mint),
  )
  if (!known) delete token.coinId
  return { ...token, id, price: price != null ? num(price) : null, contract: mint }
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
        positions.push(
          spl(
            item.id,
            item.id,
            num(t.balance) / 10 ** num(t.decimals),
            t.symbol,
            item.content?.metadata?.name,
            t.price_info?.price_per_token,
          ),
        )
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
  const url = keys.Helius
    ? 'https://mainnet.helius-rpc.com/?api-key=' + enc(keys.Helius.key)
    : 'https://api.mainnet-beta.solana.com'
  const positions = await solTokens(address, url, !!keys.Helius)
  if (keys.Vybe) return [...positions, ...(await vybe(address, keys.Vybe.key))]
  // The stake program stores the withdrawal authority at offset 44.
  try {
    const staked = await rpc(url, 'getProgramAccounts', [
      'Stake11111111111111111111111111111111111111',
      { encoding: 'jsonParsed', filters: [{ dataSize: 200 }, { memcmp: { offset: 44, bytes: address } }] },
    ])
    for (const r of staked) {
      const p = coin('SOL', num(r.account.lamports) / 1e9, 'Solana', 'Solana stake account')
      positions.push({ ...p, id: r.pubkey, protocol: 'Solana', category: 'Staking' })
    }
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
  return nativeBalance(n, a.address!, keys)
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
      const tokens = p.detail?.supply_token_list ?? p.asset_token_list ?? []
      const symbol = tokens.map((t: { symbol: string }) => t.symbol).join(' / ') || p.name
      positions.push({
        id: protocol.id + '-' + i,
        name: p.detail?.description || symbol,
        chain: protocol.chain,
        protocol: protocol.name || protocol.id,
        symbol,
        category: p.name,
        quantity: 1,
        price: p.stats?.net_usd_value == null ? null : num(p.stats.net_usd_value),
      })
    }
  }
  return positions
}
