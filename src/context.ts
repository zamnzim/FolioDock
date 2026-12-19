import { createContext, useContext } from 'react'
import type { Account, Portfolio, Exchange, Position, Provider } from '../shared/model.ts'
import type { Asset } from './format.ts'
export type Data = Portfolio & { busy: boolean }
export type Modal =
  | { kind: 'login'; next?: Modal }
  | { kind: 'wallet' }
  | { kind: 'exchange'; exchange?: Exchange }
  | { kind: 'key'; provider: Provider; connect?: boolean }
  | { kind: 'removeKey'; provider: Provider }
  | { kind: 'rename' | 'remove'; account: Account }
  | { kind: 'holding'; account: Account; position?: Position }
  | { kind: 'position'; account: Account; position: Position }
  | { kind: 'asset'; asset: Asset }
  | { kind: 'add' | 'search' | 'workspace' | 'settings' | 'notices' | 'logout' }
export type Workspace = {
  data: Data
  demo: boolean
  hidden: boolean
  route: string
  toggle: () => void
  go: (path: string) => void
  open: (m: Modal | null, locked?: boolean) => void
  save: (path: string, body: unknown, message?: string) => Promise<Data>
  notify: (m: string) => void
}
export const UI = createContext<Workspace>(null!)
export const useUI = () => useContext(UI)
export async function request(path: string, body?: unknown) {
  const res = await fetch(
    '/api/' + path,
    body !== undefined
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-FolioDock': '1' },
          body: JSON.stringify(body),
        }
      : {},
  )
  const data = await res.json()
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed.'), { status: res.status })
  return data
}
export const keyInfo: Record<Provider, { detail: string; hint: string; url: string }> = {
  Coinbase: {
    detail: 'Advanced Trade balances',
    hint: 'Create a Coinbase App ECDSA key with View permission only. Paste the key name and the matching API private key.',
    url: 'https://portal.cdp.coinbase.com/access/api',
  },
  Kraken: {
    detail: 'Spot and Earn balances',
    hint: 'Use a dedicated spot API key with Query Funds permission only. Disable trading and withdrawals.',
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
    hint: 'Requires the Vybe Portfolio package. Replaces native staking and Kamino with indexed Solana DeFi positions.',
    url: 'https://vybenetwork.com/',
  },
  CoinGecko: {
    detail: 'USD prices and 24h moves',
    hint: 'Use a CoinGecko Demo API key for market prices and daily price changes.',
    url: 'https://www.coingecko.com/en/developers/dashboard',
  },
  Jupiter: {
    detail: 'Solana token prices and metadata',
    hint: 'Jupiter works without a key at a lower rate. Add a free API key to increase your limit for token and xStock lookups.',
    url: 'https://portal.jup.ag/',
  },
  NearBlocks: {
    detail: 'NEAR staking, earnings and validator yields',
    hint: 'Public requests work without a key. A NearBlocks key can increase the request limit for balance and staking lookups.',
    url: 'https://nearblocks.io/apis',
  },
  Blockchair: {
    detail: 'Additional UTXO chains',
    hint: 'Increase public explorer limits for Litecoin, Bitcoin Cash, Dogecoin and other supported chains.',
    url: 'https://blockchair.com/api',
  },
}
