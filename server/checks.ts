import { keyedBalance } from './keyed-evm.ts'
import { scoutPro } from './scout.ts'
import { providers, type Provider } from '../shared/model.ts'
import { monitor, checked, report } from './health.ts'
import { beaconRead, moneriumHeaders } from './extra.ts'
import { kraken, coinbase, request, rpc, type Key } from './providers.ts'
import { zerion, debank, vybe } from './wallets.ts'
import { network } from '../shared/model.ts'
import type { State } from './store.ts'

// Use fixed public examples. No wallet address from the portfolio is sent as a
// probe, and exchange responses are discarded without changing balances.
const eth = '0x0000000000000000000000000000000000001234'
const sol = 'So11111111111111111111111111111111111111112'
async function probe(id: Provider, k: Key) {
  const { key } = k
  const encoded = encodeURIComponent(key)
  const get = (url: string, headers: Record<string, string> = {}) =>
    request(url, { headers, signal: AbortSignal.timeout(8000) })
  switch (id) {
    case 'Coinbase':
      await coinbase(k)
      return true
    case 'Kraken':
      await kraken(k)
      return true
    case 'Zerion':
      await zerion(network('ethereum')!, eth, key)
      return true
    case 'DeBank':
      await debank(eth, key)
      return true
    case 'Vybe':
      await vybe(sol, key)
      return true
    case 'Helius':
      return (
        (await rpc('https://mainnet.helius-rpc.com/?api-key=' + encoded, 'getBalance', [sol])).value != null
      )
    case 'RouteMesh':
    case 'thirdweb':
      return Number.isFinite(await keyedBalance(id, 1, key, eth, new Map()))
    case 'Etherscan':
      return (
        (
          await get(
            'https://api.etherscan.io/v2/api?chainid=1&module=account&action=balance&address=' +
              eth +
              '&apikey=' +
              encoded,
          )
        ).result != null
      )
    case 'Blockscout':
      return (await scoutPro('1/api/v2/addresses/' + eth, key, true)).coin_balance != null
    case 'CoinGecko':
      return (
        (
          await get('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd', {
            'x-cg-demo-api-key': key,
          })
        ).bitcoin?.usd > 0
      )
    case 'CryptoCompare':
      return (
        (
          await get('https://min-api.cryptocompare.com/data/pricemulti?fsyms=BTC&tsyms=USD', {
            authorization: 'Apikey ' + key,
          })
        ).BTC?.USD > 0
      )
    case 'Blockchair':
      return !!(await get('https://api.blockchair.com/bitcoin/stats?key=' + encoded)).data
    case 'Jupiter':
      return (await get('https://api.jup.ag/price/v3?ids=' + sol, { 'x-api-key': key }))[sol]?.usdPrice > 0
    case 'NearBlocks':
      return !!(await get('https://api.nearblocks.io/v3/validators/info', { Authorization: 'Bearer ' + key }))
        .data
    case 'OpenSea':
      return Array.isArray(
        (
          await get('https://api.opensea.io/api/v2/chain/ethereum/account/' + eth + '/nfts?limit=1', {
            'x-api-key': key,
          })
        ).nfts,
      )
    case 'Beaconcha.in':
      return (await beaconRead(key, 'balances', { validator_identifiers: [1] })).length > 0
    case 'Monerium':
      return !!(await get('https://api.monerium.app/auth/context', await moneriumHeaders(k))).userId
    case 'DefiLlama Pro':
      return (
        (await get('https://pro-api.llama.fi/coins/prices/current/coingecko:bitcoin', { 'x-api-key': key }))
          .coins?.['coingecko:bitcoin']?.price > 0
      )
  }
}
export async function testKeys(s: State) {
  await monitor(s, async () => {
    await Promise.allSettled(
      providers
        .filter((p) => s.keys[p])
        .map((p) =>
          checked(p, async () => {
            if (!(await probe(p, s.keys[p]!))) report(p, 'Incomplete test response')
          }),
        ),
    )
  })
}
