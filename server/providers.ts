import { source, report, responseProblem } from './health.ts'
import { stockSymbols, stockLogo } from './tokens.ts'
import { createHash, createHmac, createPrivateKey, randomBytes, sign } from 'node:crypto'
import { type Position, type Provider } from '../shared/model.ts'

export type Key = { key: string; secret?: string }
export type Keys = Partial<Record<Provider, Key>>
export class ProviderError extends Error {
  status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}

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
  const provider = source(url)
  try {
    const r = await fetch(url, {
      ...options,
      redirect: 'error',
      signal: options.signal ?? AbortSignal.timeout(12000),
    })
    if (!r.ok) {
      report(
        provider,
        provider === 'Blockscout' && r.status === 402
          ? 'HTTP 402. Check your Blockscout PRO key and remaining credits.'
          : [401, 403].includes(r.status)
            ? 'Access denied (HTTP ' + r.status + ')'
            : r.status === 429
              ? 'Rate limit reached (HTTP 429)'
              : 'HTTP ' + r.status,
      )
      throw new ProviderError(
        [401, 403].includes(r.status)
          ? 'Access denied. Check key and plan.'
          : r.status === 429
            ? 'Rate limited. Try again later.'
            : 'Provider returned HTTP ' + r.status + '.',
        r.status,
      )
    }
    const data = await r.json()
    if (data == null || typeof data !== 'object') throw new Error()
    const problem = responseProblem(provider, data)
    report(provider, problem)
    if (problem) throw new ProviderError('Provider rejected the request or returned incomplete data.')
    return data
  } catch (e) {
    if (e instanceof ProviderError) throw e
    report(
      provider,
      e instanceof SyntaxError
        ? 'Invalid response'
        : options.signal?.aborted || (e instanceof Error && e.name === 'TimeoutError')
          ? 'Request timed out'
          : 'Connection failed',
    )
    throw new ProviderError('Could not read a response from the provider.')
  }
}
export async function post(url: string, data: unknown, signal?: AbortSignal) {
  return request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  })
}
export async function rpc(url: string, method: string, params: unknown, signal?: AbortSignal) {
  const data = await post(url, { jsonrpc: '2.0', id: 1, method, params }, signal)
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
  NIGHT: 'midnight-3',
  VVV: 'venice-token',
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

export { prices } from './markets.ts'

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
    MIDNIGHT: 'NIGHT',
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
      const asset = id.replace(/\.(S|M|F|B|T)$/, '')
      const stock = stockSymbols.has(asset) ? asset : id.endsWith('.T') ? asset.replace(/X$/, 'x') : undefined
      if (stock && stockSymbols.has(stock)) {
        const p = coin(stock, v, 'Kraken', stockSymbols.get(stock))
        delete p.coinId
        return { ...p, id, logo: stockLogo(stock), assetClass: 'stock' as const }
      }
      const symbol = names[asset] || asset
      const staked = id.endsWith('.S')
      const label = symbol === 'NIGHT' ? 'Midnight' : symbol === 'VVV' ? 'Venice Token' : symbol
      return {
        ...coin(symbol, v, 'Kraken', id === asset ? label : label + ' · Earn'),
        id,
        logo: 'kraken/' + symbol.toLowerCase(),
        ...(staked ? { staking: true, protocol: 'Kraken', category: 'Staking' } : {}),
      }
    })
}
