import { createHash, createHmac, createPrivateKey, randomBytes, sign } from 'node:crypto'
import { type Position, type Provider } from '../shared/model.ts'

export type Key = { key: string; secret?: string }
export type Keys = Partial<Record<Provider, Key>>
export class ProviderError extends Error {}

// Each provider validates its response before it can win. Zero is a valid balance.
export async function firstAvailable<T>(label: string, readers: (() => Promise<T>)[]): Promise<T> {
  for (const read of readers) {
    try {
      return await read()
    } catch {
      // Never expose request URLs, addresses, or credentials in sync errors.
    }
  }
  throw new ProviderError(label + ' unavailable. Check the address or try again later.')
}

export async function request(url: string, options: RequestInit = {}) {
  try {
    const r = await fetch(url, {
      ...options,
      redirect: 'error',
      signal: options.signal ?? AbortSignal.timeout(12000),
    })
    if (!r.ok)
      throw new ProviderError(
        [401, 403].includes(r.status)
          ? 'Access denied. Check key and plan.'
          : r.status === 429
            ? 'Rate limited. Try again later.'
            : 'Provider returned HTTP ' + r.status + '.',
      )
    const data = await r.json()
    if (data == null || typeof data !== 'object') throw new Error()
    return data
  } catch (e) {
    if (e instanceof ProviderError) throw e
    throw new ProviderError('Could not read a response from the provider.')
  }
}
export async function post(url: string, data: unknown) {
  return request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}
export async function rpc(url: string, method: string, params: unknown) {
  const data = await post(url, { jsonrpc: '2.0', id: 1, method, params })
  if (data.error || data.result == null)
    throw new ProviderError('RPC request failed. Check the address, key and network.')
  return data.result
}

export function num(x: unknown) {
  if (
    (typeof x !== 'string' && typeof x !== 'number') ||
    String(x).trim() === '' ||
    !Number.isFinite(Number(x))
  )
    throw new ProviderError('Invalid numeric value from provider.')
  return Number(x)
}

export const ids: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  BNB: 'binancecoin',
  XRP: 'ripple',
  USDT: 'tether',
  USDC: 'usd-coin',
  USDS: 'usds',
  DOT: 'polkadot',
  ADA: 'cardano',
  BCH: 'bitcoin-cash',
  TRX: 'tron',
  DOGE: 'dogecoin',
  LTC: 'litecoin',
  LINK: 'chainlink',
  AVAX: 'avalanche-2',
  DAI: 'dai',
  SUI: 'sui',
  POL: 'polygon-ecosystem-token',
  MATIC: 'matic-network',
  AAVE: 'aave',
  JUP: 'jupiter-exchange-solana',
  ARB: 'arbitrum',
  OP: 'optimism',
  TON: 'the-open-network',
  ATOM: 'cosmos',
  NEAR: 'near',
  XLM: 'stellar',
  INJ: 'injective-protocol',
  ZEC: 'zcash',
  DASH: 'dash',
  DGB: 'digibyte',
  XTZ: 'tezos',
  VET: 'vechain',
  ALGO: 'algorand',
  APT: 'aptos',
  OSMO: 'osmosis',
  AXL: 'axelar',
  STRD: 'stride',
  KAS: 'kaspa',
  UNI: 'uniswap',
  LDO: 'lido-dao',
  RAY: 'raydium',
  WETH: 'weth',
  WBTC: 'wrapped-bitcoin',
  STETH: 'staked-ether',
  JITOSOL: 'jito-staked-sol',
  ETC: 'ethereum-classic',
  FTM: 'fantom',
  S: 'sonic-3',
  CRO: 'crypto-com-chain',
  FLR: 'flare-networks',
  HYPE: 'hyperliquid',
  MON: 'monad',
  MNT: 'mantle',
  CELO: 'celo',
  PEPE: 'pepe',
  SHIB: 'shiba-inu',
  BONK: 'bonk',
  RENDER: 'render-token',
  TAO: 'bittensor',
  FIL: 'filecoin',
  '0G': 'zero-gravity',
  ADI: 'adi-token',
  ASTR: 'astar',
  BABY: 'babylon',
  BERA: 'berachain-bera',
  BTT: 'bittorrent',
  CORE: 'coredaoorg',
  DYDX: 'dydx-chain',
  EWT: 'energy-web-token',
  FIRO: 'zcoin',
  FLOW: 'flow',
  GRAM: 'the-open-network',
  HBAR: 'hedera-hashgraph',
  KAIA: 'kaia',
  KMD: 'komodo',
  LYX: 'lukso-token-2',
  MANTRA: 'mantra',
  METIS: 'metis-token',
  GLMR: 'moonbeam',
  MOVR: 'moonriver',
  EGLD: 'elrond-erd-2',
  NEON: 'neon',
  XPRT: 'persistence',
  RVN: 'ravencoin',
  RBTC: 'rootstock',
  SCRT: 'secret',
  SEI: 'sei-network',
  SOMI: 'somnia',
  SGB: 'songbird',
  STX: 'blockstack',
  STARS: 'stargaze',
  SYS: 'syscoin',
  TLOS: 'telos',
  TX: 'tx',
  VLX: 'velas',
  VERONA: 'verona',
  VIC: 'tomochain',
  WAN: 'wanchain',
  WAVES: 'waves',
  ZCL: 'zclassic',
  ROCK: 'zenrock',
  XMR: 'monero',
}
export function coin(symbol: string, quantity: unknown, chain: string, name = symbol): Position {
  return {
    id: chain + '-' + symbol,
    symbol,
    name,
    chain,
    quantity: num(quantity),
    price: symbol === 'USD' ? 1 : null,
    coinId: Object.hasOwn(ids, symbol) ? ids[symbol] : undefined,
  }
}

export async function prices(positions: Position[], keys: Keys) {
  const need = positions.filter((p) => !p.manual && p.coinId && (p.price == null || p.change == null))
  const list = [...new Set(need.map((p) => p.coinId!))]
  for (let i = 0; i < list.length; i += 100) {
    const group = list.slice(i, i + 100)
    const data = await request(
      'https://api.coingecko.com/api/v3/simple/price?vs_currencies=usd&include_24hr_change=true&ids=' +
        group.join(','),
      {
        headers: keys.CoinGecko ? { 'x-cg-demo-api-key': keys.CoinGecko.key } : {},
      },
    ).catch(() => null)
    for (const p of need) {
      const quote = data?.[p.coinId!]
      if (Number.isFinite(quote?.usd)) p.price ??= quote.usd
      if (Number.isFinite(quote?.usd_24h_change)) p.change ??= quote.usd_24h_change
    }
  }
  // Exchange quotes also cover tickers with no curated CoinGecko ID.
  const missing = new Set(
    positions
      .filter((p) => ['Coinbase', 'Kraken'].includes(p.chain) && p.price == null && !p.manual)
      .map((p) => p.symbol),
  )
  if (missing.size || need.some((p) => p.price === null)) {
    const rates = await request('https://api.coinbase.com/v2/exchange-rates?currency=USD').catch(() => null)
    for (const p of positions) {
      if (
        p.manual ||
        p.price !== null ||
        p.contract ||
        (p.protocol && !p.coinId) ||
        !(missing.has(p.symbol) || p.coinId)
      )
        continue
      const rate = Number(rates?.data?.rates?.[p.symbol])
      if (rate > 0 && Number.isFinite(1 / rate)) p.price = 1 / rate
    }
  }
}

export function coinbaseJWT(key: Key, path: string) {
  const now = Math.floor(Date.now() / 1000)
  const encode = (x: object) => Buffer.from(JSON.stringify(x)).toString('base64url')
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: key.key, nonce: randomBytes(16).toString('hex') })
  const claims = encode({
    iss: 'cdp',
    sub: key.key,
    nbf: now,
    exp: now + 120,
    uri: 'GET api.coinbase.com' + path,
  })
  const message = header + '.' + claims
  try {
    const privateKey = createPrivateKey(key.secret!.replaceAll('\\n', '\n'))
    if (privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error()
    return (
      message +
      '.' +
      sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString(
        'base64url',
      )
    )
  } catch {
    throw new ProviderError('Use the Coinbase ECDSA API private key in PEM format.')
  }
}
export async function coinbase(key: Key) {
  const path = '/api/v3/brokerage/accounts'
  const positions: Position[] = []
  let cursor = ''
  for (let i = 0; i < 100; i++) {
    const data = await request(
      'https://api.coinbase.com' +
        path +
        '?limit=250' +
        (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
      {
        headers: { Authorization: 'Bearer ' + coinbaseJWT(key, path) },
      },
    )
    if (!Array.isArray(data.accounts)) throw new ProviderError('Could not read Coinbase accounts.')
    for (const a of data.accounts) {
      const quantity = num(a.available_balance.value) + num(a.hold?.value ?? 0)
      if (quantity !== 0) positions.push({ ...coin(a.currency, quantity, 'Coinbase'), id: a.uuid })
    }
    if (!data.has_next) return positions
    if (!data.cursor || cursor === data.cursor) break
    cursor = data.cursor
  }
  throw new ProviderError('Incomplete Coinbase account list.')
}

export function krakenSign(path: string, body: string, nonce: string, secret: string) {
  const digest = createHash('sha256')
    .update(nonce + body)
    .digest()
  return createHmac('sha512', Buffer.from(secret, 'base64')).update(path).update(digest).digest('base64')
}
let previous = 0
export async function kraken(key: Key) {
  const path = '/0/private/Balance'
  const nonce = String((previous = Math.max(Date.now(), previous + 1)))
  const body = 'nonce=' + nonce
  const data = await request('https://api.kraken.com' + path, {
    method: 'POST',
    headers: {
      'API-Key': key.key,
      'API-Sign': krakenSign(path, body, nonce, key.secret!),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  })
  if (data.error?.length || !data.result)
    throw new ProviderError('Kraken rejected the request. Check Query Funds and API credentials.')
  const names: Record<string, string> = {
    XXBT: 'BTC',
    XBT: 'BTC',
    XETH: 'ETH',
    XXRP: 'XRP',
    XLTC: 'LTC',
    XXLM: 'XLM',
    XDG: 'DOGE',
    XXDG: 'DOGE',
    XZEC: 'ZEC',
    XXMR: 'XMR',
    ZUSD: 'USD',
    ZEUR: 'EUR',
    ZGBP: 'GBP',
    ZCAD: 'CAD',
    ZJPY: 'JPY',
    ZAUD: 'AUD',
  }
  return Object.entries(data.result)
    .filter(([, v]) => num(v) !== 0)
    .map(([id, v]) => {
      const asset = id.replace(/\.(S|M|F|B)$/, '')
      const p = coin(names[asset] || asset, v, 'Kraken')
      return { ...p, id, name: id === asset ? p.symbol : p.symbol + ' · Earn' }
    })
}
