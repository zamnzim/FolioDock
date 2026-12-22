import { day, snapshot, dailyPnL, type Account, type Position } from '../shared/model.ts'

const market: Record<string, [string, number, number]> = {
  BTC: ['Bitcoin', 96438.42, 1.62],
  ETH: ['Ethereum', 3618.52, 3.46],
  SOL: ['Solana', 184.32, 9.84],
  USDC: ['USD Coin', 1, 0.01],
  USDT: ['Tether', 1, -0.02],
  LINK: ['Chainlink', 21.86, 7.32],
  AVAX: ['Avalanche', 38.27, -6.48],
  JUP: ['Jupiter', 1.16, 5.86],
  ARB: ['Arbitrum', 1.07, -3.08],
  UNI: ['Uniswap', 12.59, 2.22],
  AAVE: ['Aave', 296.43, 4.38],
  DOGE: ['Dogecoin', 0.3212, -2.18],
  SUI: ['Sui', 4.21, 5.19],
  XRP: ['XRP', 2.31, 3.54],
  LDO: ['Lido DAO', 1.92, -2.38],
  NEAR: ['NEAR Protocol', 4.18, 4.13],
  VVV: ['Venice Token', 28.65, 3.81],
  AAPLx: ['Apple xStock', 340.31, 1.04],
  NIGHT: ['Midnight', 0.0352, -3.14],
  DOT: ['Polkadot', 7.12, 1.8],
}
function holding(
  symbol: string,
  quantity: number,
  chain: string,
  protocol?: string,
  category?: string,
  apy?: number,
): Position {
  const [name, price, change] = market[symbol]
  return {
    id: symbol + chain + protocol,
    symbol,
    quantity,
    chain,
    name,
    price,
    change,
    protocol,
    category,
    apy,
  }
}
const accounts: Account[] = [
  {
    id: 'ledger',
    name: 'Ledger Nano X',
    address: 'bc1q••••••••••••••••••••••••••••••••7r5t',
    network: 'bitcoin',
    warnings: [],
    positions: [holding('BTC', 0.432, 'Bitcoin')],
  },
  {
    id: 'ethereum',
    name: 'Main wallet',
    address: '0xA08E••••••••••••••••••••••••••••••7D21',
    network: 'evm',
    warnings: [],
    positions: [
      holding('ETH', 3.68, 'Ethereum'),
      holding('ETH', 1.15, 'Base'),
      {
        id: 'eth-art-12',
        assetClass: 'nft',
        chain: 'Ethereum',
        name: 'Prism #12',
        symbol: 'Prism',
        collection: 'Prism',
        quantity: 1,
        price: 1352,
        priceSource: 'Demo floor estimate',
      },
      {
        id: 'eth-art-89',
        assetClass: 'nft',
        chain: 'Ethereum',
        name: 'Aurora #89',
        symbol: 'Aurora',
        collection: 'Aurora',
        quantity: 1,
        price: null,
      },
      holding('LINK', 106, 'Ethereum'),
      holding('UNI', 75, 'Ethereum'),
      holding('ARB', 860, 'Arbitrum'),
      {
        ...holding('ETH', 2.45, 'Ethereum', 'Lido', 'Staking', 3.62),
        poolName: 'Lido Curated Module',
        earned: 0.1428,
        earnedSource: 'reported',
      },
      holding('USDC', 6450, 'Base', 'Aave', 'Lending', 5.84),
      holding('AAVE', 4.57, 'Ethereum'),
      {
        ...holding('ETH', 1, 'Arbitrum', 'Uniswap V3', 'Liquidity', 14.28),
        symbol: 'ETH / USDC',
        name: 'ETH / USDC',
        price: 0.87 * market.ETH[1],
        pool: [
          { role: 'deposit', symbol: 'ETH', quantity: 0.42, price: market.ETH[1] },
          { role: 'deposit', symbol: 'USDC', quantity: 0.44 * market.ETH[1], price: 1 },
          { role: 'reward', symbol: 'ETH', quantity: 0.005, price: market.ETH[1] },
          { role: 'reward', symbol: 'USDC', quantity: 0.005 * market.ETH[1], price: 1 },
        ],
      },
      holding('LDO', 280, 'Ethereum'),
    ],
  },
  {
    id: 'solana',
    name: 'Phantom',
    network: 'solana',
    address: '8hs3pJL•••••••••••••••••••••••••••••w9zj',
    warnings: [],
    positions: [
      holding('SOL', 55.42, 'Solana'),
      {
        ...holding('SOL', 10, 'Solana', 'Solana', 'Staking', 6.19),
        poolName: 'Sunrise Validator',
        earned: 0.47,
        earnedSource: 'tracked',
      },
      holding('USDC', 1226.85, 'Solana'),
      {
        ...holding('USDC', 2000, 'Solana', 'Kamino', 'Vault', 6.23),
        poolName: 'USDC Prime',
        earned: 72.41,
        earnedSource: 'history',
        earnedSince: Date.UTC(2026, 4, 11),
        earnedNote: 'Current vault balance plus withdrawals minus deposits.',
      },
      holding('JUP', 1680, 'Solana'),
      holding('VVV', 50, 'Solana'),
      { ...holding('AAPLx', 6.65, 'Solana'), assetClass: 'stock' },
      {
        id: 'sol-art-42',
        assetClass: 'nft',
        chain: 'Solana',
        name: 'Solstice #42',
        symbol: 'Solstice',
        collection: 'Solstice',
        quantity: 1,
        price: 415,
        priceSource: 'Demo floor estimate',
      },
      holding('SOL', 22, 'Solana', 'Jupiter', 'Lending', 6.15),
    ],
  },
  {
    id: 'coinbase',
    name: 'Coinbase',
    network: 'Coinbase',
    exchange: 'Coinbase',
    warnings: [],
    positions: [
      holding('BTC', 0.093, 'Coinbase'),
      holding('ETH', 1.42, 'Coinbase'),
      holding('AVAX', 68.94, 'Coinbase'),
      holding('XRP', 485, 'Coinbase'),
      holding('DOGE', 1950, 'Coinbase'),
    ],
  },
  {
    id: 'kraken',
    name: 'Kraken',
    network: 'Kraken',
    exchange: 'Kraken',
    warnings: [],
    positions: [
      holding('ETH', 0.74, 'Kraken'),
      holding('SOL', 12.8, 'Kraken'),
      holding('SUI', 278, 'Kraken'),
      holding('USDT', 2300, 'Kraken'),
      holding('DOT', 20, 'Kraken'),
      {
        ...holding('DOT', 100, 'Kraken', 'Kraken', 'Kraken Earn'),
        id: 'earn:demo-dot',
        staking: true,
        poolName: 'Bonded',
        earned: 3.18,
        earnedSource: 'reported',
        aprEstimate: { low: 8, high: 12 },
      },
      holding('NIGHT', 3000, 'Kraken'),
    ],
  },
  {
    id: 'near',
    name: 'NEAR wallet',
    network: 'near',
    address: 'demo.near',
    warnings: [],
    positions: [
      holding('NEAR', 25, 'NEAR'),
      {
        ...holding('NEAR', 610, 'NEAR', 'NEAR', 'Staking', 4.09),
        name: 'example.pool.near',
        poolName: 'example.pool.near',
        earned: 10.24,
        earnedSource: 'estimated',
        apySource: 'Estimated from the last NEAR epoch, less the validator fee',
      },
    ],
  },
]
const sumPoint = snapshot(accounts)
const trend = [
  0, 0.105, 0.06, 0.16, 0.135, 0.085, 0.22, 0.38, 0.41, 0.34, 0.32, 0.16, 0.25, 0.24, 0.21, 0.38, 0.56, 0.49,
  0.54, 0.71, 0.75, 0.59, 0.67, 0.61, 0.535, 0.34, 0.39, 0.305, 0.46, 0.45, 0.52, 0.47, 0.58, 0.74, 0.68,
  0.93, 0.92, 0.84, 0.94, 0.88, 0.795, 0.63, 0.73, 0.745, 0.91, 0.88, 1.05, 1.025, 0.93, 1,
]
function random(seed: number) {
  const x = Math.sin(seed * 123.412 + 414.729) * 1459.291
  return x - Math.floor(x)
}
function curve(i: number) {
  const t = i * (trend.length - 1),
    j = Math.floor(t)
  return trend[j] + ((trend[j + 1] ?? 1) - trend[j]) * (t - j)
}
function factor(days: number, index: number) {
  const a = accounts[index],
    v = sumPoint.values[a.id]
  const r = 1 - dailyPnL(a.positions).delta / v
  const wave = (x: number) => Math.sin((index + 1) * x) * 0.042 + Math.sin(x * 3.54 + index * 3) * 0.03
  const rand = (x: number) => random(x + index * 23) - 0.5
  if (days < 1)
    return (
      1 +
      (1 - r) * (curve(1 - days) - 1) +
      days * (1 - days) * (0.02 * Math.sin(days * 44 + index) + 0.032 * rand(days))
    )
  if (days === 1) return r
  if (days <= 30) {
    const t = (30 - days) / 29
    return (
      0.863 +
      (r - 0.863) * curve(t) +
      Math.sin(t * Math.PI) * (wave(days / 5) * 0.26 + 0.013 * rand(days)) +
      0.008 * (random(days) - 0.5)
    )
  }
  return (
    0.863 - (days - 30) * 0.00086 + wave((days - 30) / 20) + Math.cos(days / 8) * 0.034 + 0.038 * rand(days)
  )
}
export function demo(at = Date.now()) {
  const history: ReturnType<typeof snapshot>[] = []
  const times = [
    ...Array.from({ length: 370 }, (_, i) => 400 - i),
    ...Array.from({ length: 232 }, (_, i) => 30 - i / 8),
    ...Array.from({ length: 144 }, (_, i) => 1 - i / 144),
    ...Array.from({ length: 10 }, (_, i) => (9 - i) / 1440),
  ]
  for (const days of times) {
    const point = structuredClone(sumPoint)
    delete point.components
    point.at = at - days * day
    for (const [i, a] of accounts.entries()) {
      if (point.chains?.[a.id]) for (const v of Object.values(point.chains[a.id])) v[0] *= factor(days, i)
      point.values[a.id] *= factor(days, i)
      point.defi[a.id] *= factor(days, i)
      point.staking![a.id] *= factor(days, i)
    }
    for (const [i, [k, v]] of Object.entries(point.prices).entries()) {
      if (k.startsWith('nft:')) continue
      const change = market[k.replace(/^(stock|ticker):/, '')][2]
      if (days > 1) {
        point.prices[k] = v * factor(days, i % accounts.length)
        continue
      }
      const x = 1 - days
      const w =
        Math.sin(13 * x + i * 3.3) * 0.17 +
        Math.sin(26 * x + i * 11) * 0.12 +
        Math.sin(48 * x + i) * 0.07 +
        (0.5 - random(days + i * 17)) * 0.26
      point.prices[k] =
        (v * (1 + (change / 100) * (curve(x) - 1 + Math.sin(Math.PI * x) * w))) /
        (1 - ((change / 100) ** 2 / (1 + change / 100)) * days)
    }
    history.push(point)
  }
  return {
    accounts: accounts.map((a) => ({
      ...a,
      updated: at,
      ...(a.id === 'kraken' && {
        closed: [
          {
            symbol: 'BTC',
            basis: {
              marks: [
                [at - 200 * day, 0.3, 18000, 0, 18000, 60000],
                [at - 150 * day, 0, 0, 0, 18000, 64950],
              ],
              flows: [
                {
                  kind: 'withdrawal',
                  exchange: 'Kraken',
                  id: 'demo-btc',
                  at: at - 150 * day,
                  quantity: -0.3,
                  cost: -18000,
                  price: 64950,
                },
              ],
            },
          },
        ] as Account['closed'],
      }),
      positions: a.positions.map((p, i): Position => {
        if (a.id === 'ledger' && p.symbol === 'BTC')
          return {
            ...p,
            basis: {
              estimated: true,
              marks: [
                [at - 150 * day, 0.3, 18000, 0, 0, 64950],
                [at - 45 * day, 0.432, 28560, 0, 10560, 80000],
              ],
              flows: [
                {
                  kind: 'transfer',
                  id: 'demo-btc',
                  exchange: 'Kraken',
                  at: at - 150 * day,
                  receivedAt: at - 150 * day + 120000,
                  price: 64950,
                  quantity: 0.3,
                  cost: 18000,
                  match: 'transaction',
                },
                {
                  kind: 'receipt',
                  at: at - 45 * day,
                  quotedAt: at - 45 * day - 12000,
                  quantity: 0.132,
                  cost: 10560,
                  price: 80000,
                  source: 'Coinbase',
                },
              ],
            },
          }
        if (!a.exchange || !p.price || ['USDT', 'USDC', 'DOT'].includes(p.symbol)) return p
        const entry =
          p.symbol === 'ETH' ? (a.exchange === 'Kraken' ? 3120 : 2875) : p.price * (i % 2 ? 1.084 : 0.741)
        const q = p.quantity,
          first = q * 1.25,
          spent = first * entry,
          salePrice =
            history.find((point) => point.at === at - 3.25 * day)?.prices['ticker:' + p.symbol] ?? p.price,
          realized = q * 0.25 * (salePrice - entry)
        return {
          ...p,
          basis: {
            marks: [
              [at - 380 * day, first, spent, 0, spent, entry],
              [at - 3.25 * day, q, entry * q, realized, spent, salePrice],
            ],
          },
        }
      }),
    })),
    history,
    keys: [],
    includeNfts: false,
    health: {},
    interval: 30,
    busy: false,
  }
}
