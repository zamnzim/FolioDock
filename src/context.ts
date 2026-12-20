import type { UserView, PublicAccess } from '../shared/identity.ts'
import type { Measure, WindowName } from '../shared/performance.ts'
import { createContext, useContext } from 'react'
import type { Account, Portfolio, Exchange, Position, Provider } from '../shared/model.ts'
import type { Asset } from './format.ts'
export type PortfolioInfo = { id: string; name: string; accounts: number }
export type Data = Portfolio & {
  user?: UserView
  busy: boolean
  portfolioId?: string
  portfolios?: PortfolioInfo[]
}
export type Modal =
  | { kind: 'login'; next?: Modal; signup?: boolean }
  | { kind: 'profile' | 'security' | 'users' | 'proxy' | 'server' }
  | { kind: 'createPortfolio' | 'managePortfolio' | 'removePortfolio' }
  | { kind: 'wallet' }
  | { kind: 'exchange'; exchange?: Exchange }
  | { kind: 'key'; provider: Provider; connect?: boolean }
  | { kind: 'removeKey'; provider: Provider }
  | { kind: 'rename' | 'remove'; account: Account }
  | { kind: 'holding'; account: Account; position?: Position }
  | { kind: 'position'; account: Account; position: Position }
  | { kind: 'asset'; asset: Asset }
  | { kind: 'add' | 'search' | 'workspace' | 'settings' | 'notices' | 'logout' | 'support' }
export type Comparison = { mode: Measure; range: WindowName }
export type Workspace = {
  access: PublicAccess
  comparison: Comparison
  compare: (value: Comparison) => void
  scope: string
  data: Data
  livePrices: boolean
  demo: boolean
  hidden: boolean
  route: string
  toggle: () => void
  go: (path: string) => void
  open: (m: Modal | null, locked?: boolean) => void
  accept: (data: Data) => void
  save: (path: string, body: unknown, message?: string) => Promise<Data>
  notify: (m: string) => void
}
export const UI = createContext<Workspace>(null!)
export const useUI = () => useContext(UI)
export const scopedUrl = (path: string, id?: string) =>
  id ? path + '?portfolio=' + encodeURIComponent(id) : path
export async function request(path: string, body?: unknown, portfolioId?: string, signal?: AbortSignal) {
  const headers = new Headers()
  if (portfolioId) headers.set('X-FolioDock-Portfolio', portfolioId)
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
    headers.set('X-FolioDock', '1')
  }
  const res = await fetch(
    '/api/' + path,
    body !== undefined
      ? {
          method: 'POST',
          signal,
          headers,
          body: JSON.stringify(body),
        }
      : { signal, headers },
  )
  const data = await res.json()
  if (!res.ok)
    throw Object.assign(new Error(data.error || 'Request failed.'), {
      status: res.status,
      access: {
        demoAvailable: data.demoAvailable === true,
        setupRequired: data.setupRequired === true,
        registration: data.registration ?? 'closed',
      } as PublicAccess,
    })
  return data
}
export const keyInfo: Record<Provider, { detail: string; hint: string; url: string }> = {
  RouteMesh: {
    detail: 'Additional EVM balance routes',
    hint: 'Enter a RouteMesh RPC key. Tries Velas, ThunderCore and High Performance Blockchain and backs up public mainnets. Coverage depends on recent blocks. Requests use provider credits.',
    url: 'https://routeme.sh/',
  },
  thirdweb: {
    detail: 'Additional EVM mainnets',
    hint: 'Use a thirdweb client ID with RPC access. FolioDock checks the chain ID and recent blocks before requesting balances. Some older networks may remain unavailable.',
    url: 'https://thirdweb.com/create-api-key',
  },
  Coinbase: {
    detail: 'Advanced Trade balances',
    hint: 'Create a Coinbase App ECDSA key with View permission only. FolioDock reads balances, trades and sends to match wallet transfers. Paste the key name and matching private key.',
    url: 'https://portal.cdp.coinbase.com/access/api',
  },
  Kraken: {
    detail: 'Spot and Earn balances',
    hint: 'Use Query Funds for balances and Earn. For average entry, also allow Query closed orders & trades and Query ledger entries. These read permissions cover withdrawal history. Keep trading, transfers and withdrawals disabled.',
    url: 'https://pro.kraken.com/app/settings/api',
  },
  Helius: {
    detail: 'Solana tokens and staking',
    hint: 'Fetch SOL, SPL and Token-2022 holdings, metadata and available USD prices.',
    url: 'https://dashboard.helius.dev/',
  },
  Etherscan: {
    detail: 'EVM native balances',
    hint: 'Use a V2 API key. Supported networks depend on your plan. Zerion takes priority when configured.',
    url: 'https://etherscan.io/myapikey',
  },
  Zerion: {
    detail: 'EVM tokens and DeFi',
    hint: 'Sync multichain tokens and protocol positions including lending, debt, liquidity and staking on indexed networks.',
    url: 'https://dashboard.zerion.io/',
  },
  DeBank: {
    detail: 'Multichain EVM DeFi',
    hint: 'Use a DeBank Cloud Pro AccessKey. Takes priority over Zerion for All EVM wallets. Loads core wallet tokens and net protocol balances.',
    url: 'https://cloud.debank.com/',
  },
  Vybe: {
    detail: 'Solana DeFi positions',
    hint: 'Requires the Vybe Portfolio package. Replaces the Kamino scan with indexed Solana DeFi. Native validator positions are checked separately.',
    url: 'https://vybenetwork.com/',
  },
  CoinGecko: {
    detail: 'USD prices and 24h moves',
    hint: 'Use a CoinGecko Demo API key for market prices and daily price changes.',
    url: 'https://www.coingecko.com/en/developers/dashboard',
  },
  Jupiter: {
    detail: 'Solana token and xStock prices',
    hint: 'Jupiter works without a key at a lower rate. Add a free API key to increase your limit for token and xStock lookups.',
    url: 'https://portal.jup.ag/',
  },
  NearBlocks: {
    detail: 'NEAR staking, earnings and validator yields',
    hint: 'Public requests work without a key. A NearBlocks key can increase the request limit for balance and staking lookups.',
    url: 'https://nearblocks.io/apis',
  },
  Blockscout: {
    detail: 'EVM balances, tokens and NFTs',
    hint: 'Use a Blockscout PRO key from the developer dashboard. HTTP 402 means the gateway requires valid access or more credits. FolioDock never pays for requests.',
    url: 'https://dev.blockscout.com/',
  },
  CryptoCompare: {
    detail: 'USD quotes for mapped coins',
    hint: 'Enter a CryptoCompare (CoinDesk Data) key with price access. Your plan must include the multi-price endpoint.',
    url: 'https://developers.coindesk.com/',
  },
  'Beaconcha.in': {
    detail: 'Ethereum validator balances',
    hint: 'For Ethereum or All EVM wallets, add validator indices to your wallet for free-tier lookups. Automatic discovery by withdrawal address requires a plan that supports it.',
    url: 'https://beaconcha.in/user/settings',
  },
  OpenSea: {
    detail: 'NFT ownership and collection floors',
    hint: 'Use an OpenSea API key to discover NFTs on supported EVM networks and estimate their values from collection floors.',
    url: 'https://docs.opensea.io/reference/api-keys',
  },
  Monerium: {
    detail: 'E-money in tracked EVM wallets',
    hint: 'Enter your Monerium client ID and secret for the client credentials flow, or paste a bearer access token alone. Use the least privileged application available. FolioDock only reads balances.',
    url: 'https://docs.monerium.com/api/',
  },
  'DefiLlama Pro': {
    detail: 'Contract and token pricing',
    hint: 'Use a DefiLlama API subscription key. FolioDock retries missing or failed quotes through the free endpoint without sending your key.',
    url: 'https://defillama.com/subscription',
  },
  Blockchair: {
    detail: 'Additional UTXO chains',
    hint: 'Increase public explorer limits for Litecoin, Bitcoin Cash, Dogecoin and other supported chains.',
    url: 'https://blockchair.com/api',
  },
}
