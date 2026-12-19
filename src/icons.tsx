import { scopedUrl, useUI } from './context.ts'
import { useState } from 'react'
import Coinbase from '@web3icons/core/svgs/exchanges/background/coinbase.svg.js'
import Kraken from '@web3icons/core/svgs/exchanges/background/kraken.svg.js'
import { Layers, Wallet } from 'lucide-react'
import { network, networks } from '../shared/model.ts'

declare const __ICON_PATHS__: Record<string, string>
const paths = __ICON_PATHS__
const aliases: Record<string, string> = {
  adi: 'adi-chain',
  arbitrum: 'arbitrum-one',
  avalanche_c_chain: 'avalanche',
  bsc: 'binance-smart-chain',
  canton_network: 'canton',
  cosmos: 'cosmos-hub',
  crypto_org: 'cronos',
  elrond: 'multiversx',
  hedera: 'hedera-hashgraph',
  hyperevm: 'hyper-evm',
  hypercore: 'hyper-evm',
  klaytn: 'kaia',
  metis: 'metis-andromeda',
  near: 'near-protocol',
  osmo: 'osmosis',
  polygon_zk_evm: 'polygon-zkevm',
  ripple: 'xrp',
  rsk: 'rootstock',
  sei_evm: 'sei-network',
  syscoin: 'sys',
  telos_evm: 'telos',
  tomo: 'viction',
  velas_evm: 'velas',
  assethub_polkadot: 'polkadot',
}
const coins: Record<string, string> = {
  midnight: 'night',
  xbt: 'btc',
  wsol: 'sol',
  render: 'rndr',
  nano: 'xno',
  lbry: 'lbc',
  uniswap: 'uni',
  lido: 'ldo',
  jupiter: 'jup',
  raydium: 'ray',
  kamino: 'kmno',
  'usdc.e': 'usdc',
  'usdt.e': 'usdt',
  'weth.e': 'weth',
  'wbtc.e': 'wbtc',
}
function tokenIcon(name: string) {
  const ticker = name.trim().toLowerCase()
  const symbol = Object.hasOwn(coins, ticker) ? coins[ticker] : ticker
  const direct = paths['coin/' + symbol]
  if (direct) return direct
  const native = networks.find((n) => n.symbol.toLowerCase() === symbol || n.name.toLowerCase() === ticker)
  return native && chainIcon(native.id)
}
function chainIcon(id: string) {
  const key = Object.hasOwn(aliases, id) ? aliases[id] : id.replaceAll('_', '-')
  return paths['chain/' + key]
}
function picture(id: string, chain: boolean) {
  if (chain) {
    const symbol = network(id)?.symbol
    // A gas token shared between chains is not a network's identity.
    return (
      (id === 'bitlayer' || id === 'shape' ? paths['coin/' + id] : chainIcon(id)) ||
      (symbol && !['BTC', 'ETH', 'USDC'].includes(symbol) && tokenIcon(symbol))
    )
  }
  if (id === 'Coinbase' || id === 'Kraken')
    return 'data:image/svg+xml,' + encodeURIComponent(id === 'Coinbase' ? Coinbase : Kraken)
  return tokenIcon(id)
}

export function Logo({
  id,
  size = 36,
  chain = false,
  nft = false,
  fallback,
  logo,
}: {
  id: string
  size?: number
  chain?: boolean
  nft?: boolean
  fallback?: string
  logo?: string
}) {
  const { data } = useUI()
  const [failed, setFailed] = useState('')
  const style = { width: size, height: size }
  if (chain && (id === 'evm' || id === 'other')) {
    const Icon = id === 'evm' ? Layers : Wallet
    return (
      <span className="logo letter" style={style}>
        <Icon size={size * 0.58} />
      </span>
    )
  }
  const local = !nft && (picture(id, chain) || (fallback && tokenIcon(fallback)))
  const remote =
    logo && /^(stock|robinhood|jupiter|kraken|nft)\/[a-zA-Z0-9.-]+$/.test(logo)
      ? scopedUrl('/api/icons/' + logo, data.portfolioId)
      : undefined
  const src =
    logo?.startsWith('stock/') || logo?.startsWith('robinhood/') || logo?.startsWith('nft/')
      ? remote
      : local || remote
  if (src && src !== failed)
    return (
      <img
        loading={logo?.startsWith('nft/') ? 'lazy' : undefined}
        onError={() => setFailed(src)}
        className="logo"
        style={style}
        alt=""
        src={src}
      />
    )
  const label = chain ? network(id)?.symbol || id : id
  const hue = [...label].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
  return (
    <span
      className="logo letter"
      style={{
        ...style,
        fontSize: size * 0.34,
        color: 'white',
        background: 'linear-gradient(135deg,hsl(' + hue + ' 65% 48%),hsl(' + (hue + 36) + ' 55% 26%))',
      }}
    >
      {label.slice(0, 2).toUpperCase()}
    </span>
  )
}
