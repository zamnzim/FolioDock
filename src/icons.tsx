import { scopedUrl, useUI } from './context.ts'
import type { Location } from '../shared/locations.ts'
import type { Asset } from './format.ts'
import { useState, type CSSProperties } from 'react'
import { Layers, Wallet, ChevronDown, X } from 'lucide-react'
import { network, networks } from '../shared/model.ts'
import { useTheme } from './theme.tsx'

export function Wordmark() {
  const { scheme } = useTheme()
  const src = scheme === 'light' ? '/FolioDock.svg' : '/FolioDock-on-dark.svg'
  return <img className="wordmark" src={src} width={190} height={32} alt="FolioDock" />
}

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
  xorca: 'orca',
  juiced: 'jupusd',
  wrseth: 'rseth',
  wsthype: 'hype',
  dsol: 'drift',
  behype: 'ethfi',
  'usdc.e': 'usdc',
  'usdt.e': 'usdt',
  'weth.e': 'weth',
  'wbtc.e': 'wbtc',
}
// Provider names often include a product or version. Keep this lookup separate
// from token tickers so protocol aliases cannot replace an unrelated coin logo.
const providers: Record<string, string> = {
  kamino: 'kmno',
  jupiter: 'jup',
  orca: 'orca',
  raydium: 'ray',
  meteora: 'meteora',
  marinade: 'mnde',
  jito: 'jto',
  save: 'slnd',
  solend: 'slnd',
  sanctum: 'sanctum',
  drift: 'drift',
  aave: 'aave',
  compound: 'comp',
  morpho: 'morpho',
  spark: 'spk',
  uniswap: 'uni',
  sushiswap: 'sushi',
  curve: 'crv',
  convex: 'cvx',
  lido: 'ldo',
  rocketpool: 'rpl',
  benqi: 'qi',
  yearn: 'yfi',
  ethena: 'ena',
  pendle: 'pendle',
  aerodrome: 'aero',
  pancakeswap: 'cake',
  balancer: 'bal',
  maker: 'mkr',
  makerdao: 'mkr',
  beefy: 'bifi',
  eigenlayer: 'eigen',
  etherfi: 'ethfi',
  puffer: 'puffer',
  maple: 'syrup',
  stader: 'stader',
  silo: 'silo',
  renzo: 'rez',
  kelp: 'rseth',
  gmx: 'gmx',
  fluid: 'fluid',
  sky: 'sky',
  ondo: 'ondo',
  solayer: 'layer',
  saber: 'sbr',
  euler: 'eul',
  justlend: 'jst',
  hyperliquid: 'hype',
  kinetiq: 'khype',
  hyperbeat: 'ethfi',
  '1inch': '1inch',
}
export function providerIcon(name: string) {
  const key = name
    .trim()
    .toLowerCase()
    .replace(/^(ether[. -]fi|rocket[ -]pool)/, (part) => part.replace(/[. -]/g, ''))
    .split(/[^a-z0-9]/)[0]
    .replace(/v\d+$/, '')
  return Object.hasOwn(providers, key) ? providers[key] : name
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
  if (id === 'Coinbase' || id === 'Kraken') return paths['exchange/' + id.toLowerCase()]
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

export function LocationLogo({ item, size = 17 }: { item: Location; size?: number }) {
  return <Logo id={item.id} chain={!item.exchange} size={size} />
}
export function SourceLogo({
  id,
  size = 36,
  logo,
  locations,
  nft,
  fallback,
}: {
  id: string
  size?: number
  logo?: string
  locations: Location[]
  nft?: boolean
  fallback?: string
}) {
  const names = locations.map((item) => item.name).join(', ')
  const diameter = Math.max(12, Math.round(size * 0.44))
  const limit = locations.length > 4 ? 3 : 4
  return (
    <span
      className="source-logo"
      style={{ '--diameter': size + 'px', '--badge': diameter + 'px' } as CSSProperties}
    >
      <Logo id={id} size={size} logo={logo} nft={nft} fallback={fallback} />
      <span className="badge-stack" title={names} aria-label={'Held on ' + names} role="img">
        {locations.slice(0, limit).map((item) => (
          <span key={item.id} data-network={item.id} title={item.name}>
            <LocationLogo item={item} size={diameter} />
          </span>
        ))}
        {locations.length > limit && <span className="badge-count">+{locations.length - limit}</span>}
      </span>
    </span>
  )
}
export function AssetLogo({ asset, size }: { asset: Asset; size?: number }) {
  return (
    <SourceLogo
      id={asset.symbol}
      size={size}
      logo={asset.logo}
      locations={asset.locations}
      nft={asset.assetClass === 'nft'}
    />
  )
}
export function NetworkSelect({
  options,
  selected,
  choose,
}: {
  options: Location[]
  selected: string
  choose: (id: string) => void
}) {
  const current = options.find((item) => item.id === selected)
  const chains = options.filter((n) => !n.exchange)
  const exchanges = options.filter((n) => n.exchange)
  const rows = (items: Location[]) =>
    items.map((n) => (
      <option value={n.id} key={n.id}>
        {n.name}
      </option>
    ))
  return (
    <div className={'network-control' + (current ? ' filtered' : '')}>
      <label className="network-select">
        {current ? <LocationLogo item={current} size={17} /> : <Layers size={15} />}
        <span>{current?.name ?? 'All networks'}</span>
        <ChevronDown size={14} />
        <select aria-label="Filter by network" value={selected} onChange={(e) => choose(e.target.value)}>
          <option value="">All networks</option>
          {chains.length > 0 && <optgroup label="Blockchains">{rows(chains)}</optgroup>}
          {exchanges.length > 0 && <optgroup label="Exchanges">{rows(exchanges)}</optgroup>}
        </select>
      </label>
      {current && (
        <button
          className="clear-network"
          aria-label="Clear network filter"
          title="All networks"
          onClick={() => choose('')}
        >
          <X size={14} />
        </button>
      )}
    </div>
  )
}
