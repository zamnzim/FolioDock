// Additional balance routes advertised by RouteMesh's chain and pricing catalogs.
// A directory entry alone isn't proof that the upstream network is producing blocks.
export const meshExtra = new Set([106, 108, 269])
export const retiredEvm = new Set([99, 820, 1101, 1284, 1285, 81457])
export function extraRpc(chain: number, keys: readonly string[]) {
  return (
    !retiredEvm.has(chain) &&
    (keys.includes('thirdweb') || (keys.includes('RouteMesh') && meshExtra.has(chain)))
  )
}

// Reviewed HTTPS mainnet RPCs from chainid.network and the respective chain
// operators. The app never accepts provider URLs from remote data or users.
export const publicEvm: Record<number, string[]> = {
  2: ['node.expanse.tech', 'node.eggs.cool'],
  1313114: ['rpc.ethoprotocol.com', '1313114.rpc.thirdweb.com'],
  1: ['ethereum-rpc.publicnode.com', 'ethereum.drpc.org', 'mainnet.gateway.tenderly.co'],
  8453: ['base-rpc.publicnode.com', 'mainnet.base.org', 'base.gateway.tenderly.co'],
  42161: ['arbitrum-one-rpc.publicnode.com', 'arb1.arbitrum.io/rpc', 'arbitrum.gateway.tenderly.co'],
  10: ['optimism-rpc.publicnode.com', 'mainnet.optimism.io', 'optimism.gateway.tenderly.co'],
  137: ['polygon.drpc.org', '137.rpc.thirdweb.com'],
  56: ['bsc-rpc.publicnode.com', 'bsc-dataseed1.bnbchain.org', 'bsc-dataseed2.bnbchain.org'],
  43114: ['avalanche-c-chain-rpc.publicnode.com', 'api.avax.network/ext/bc/C/rpc'],
  250: ['fantom.drpc.org', 'rpcapi.fantom.network'],
  61: ['etc.etcdesktop.com', 'geth-at.etc-network.info'],
  8: ['rpc.ubiqsmart.com'],
  25: ['cronos-evm-rpc.publicnode.com', 'evm.cronos.org'],
  146: ['sonic-rpc.publicnode.com', 'rpc.soniclabs.com'],
  324: ['zksync.drpc.org', 'mainnet.era.zksync.io'],
  59144: ['linea-rpc.publicnode.com', 'rpc.linea.build'],
  5000: ['mantle-rpc.publicnode.com', 'rpc.mantle.xyz'],
  534352: ['scroll-rpc.publicnode.com', 'rpc.scroll.io'],
  42220: ['celo-rpc.publicnode.com', 'forno.celo.org'],
  36900: ['rpc.adifoundation.ai', 'adi.drpc.org'],
  200901: ['rpc.bitlayer.org'],
  1116: ['rpc.coredao.org', 'core.drpc.org'],
  14: ['flare-api.flare.network/ext/C/rpc', 'flare.rpc.thirdweb.com'],
  19: ['songbird-api.flare.network/ext/C/rpc'],
  30: ['public-node.rsk.co', 'mycrypto.rsk.co'],
  199: ['rpc.bt.io', 'bittorrent.drpc.org'],
  246: ['rpc.energyweb.org'],
  592: ['evm.astar.network', 'astar.drpc.org'],
  1088: ['metis-rpc.publicnode.com', 'andromeda.metis.io/?owner=1088'],
  288: ['mainnet.boba.network', 'boba-ethereum.gateway.tenderly.co'],
  57: ['rpc.syscoin.org', 'syscoin-evm.publicnode.com'],
  40: ['rpc.telos.net', 'telos.drpc.org'],
  80094: ['rpc.berachain.com', 'berachain-rpc.publicnode.com'],
  1329: ['evm-rpc.sei-apis.com', 'sei-evm-rpc.publicnode.com'],
  999: ['rpc.hyperliquid.xyz/evm', 'hyperliquid-rpc.publicnode.com'],
  5042: ['rpc.mainnet.arc.io', 'rpc.drpc.mainnet.arc.io'],
  8217: ['public-en.node.kaia.io'],
  245022934: ['operator-proxy.neonevm.org'],
  42: ['rpc.mainnet.lukso.network'],
  360: ['mainnet.shape.network', 'shape-mainnet.g.alchemy.com/public'],
  1514: ['mainnet.storyrpc.io', 'mainnet.datarpc.io'],
  42793: ['node.mainnet.etherlink.com'],
  143: ['rpc.monad.xyz', 'rpc1.monad.xyz'],
  5031: ['api.infra.mainnet.somnia.network'],
  16661: ['evmrpc.0g.ai'],
  130: ['mainnet.unichain.org', 'unichain-rpc.publicnode.com'],
  4663: ['rpc.mainnet.chain.robinhood.com', 'robinhood-rpc.publicnode.com'],
  60: ['rpc.gochain.io'],
  88: ['rpc.viction.xyz'],
  888: ['gwan-ssl.wandevs.org:56891'],
}

// Blockscout's public chain directory. A PRO key does not imply every
// chain in the address book is supported.
export const scoutChains = new Set([
  1, 10, 14, 19, 25, 30, 42, 57, 61, 130, 137, 324, 360, 592, 999, 1088, 1514, 4663, 5031, 5042, 8453, 42161,
  42220, 42793, 59144, 534352, 245022934,
])
export const blockscout: Record<number, string> = {
  1313114: 'explorer.ethoprotocol.com',
  1: 'eth.blockscout.com',
  10: 'explorer.optimism.io',
  30: 'rootstock.blockscout.com',
  61: 'etc.blockscout.com',
  130: 'unichain.blockscout.com',
  324: 'zksync.blockscout.com',
  592: 'astar.blockscout.com',
  42161: 'arbitrum.blockscout.com',
  42220: 'celo.blockscout.com',
  534352: 'scrollscan.com',
}
