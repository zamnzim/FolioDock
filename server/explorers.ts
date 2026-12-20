import { nearWallet } from './near.ts'
import {
  blockchair,
  cosmos,
  stripAddress,
  type BitcoinType,
  type Network,
  type Position,
} from '../shared/model.ts'
import { coin, firstAvailable, num, post, ProviderError, request, rpc, type Keys } from './providers.ts'
import { bitcoinBalance } from './bitcoin.ts'
import { cosmosBalance } from './cosmos.ts'

type Reader = () => Promise<number>
function hosts(names: string[], read: (url: string) => Promise<number>): Reader[] {
  return names.map((name) => () => read('https://' + name))
}

export const blockbooks: Record<string, string> = {
  bitcoin_cash: 'bch',
  litecoin: 'ltc',
  dogecoin: 'doge',
  dash: 'dash',
  zcash: 'zec',
  digibyte: 'dgb',
  bitcoin_gold: 'btg',
  groestcoin: 'grs',
  ravencoin: 'rvn',
  komodo: 'kmd',
  zcoin: 'firo',
  zclassic: 'zcl',
}

export function blockbookHosts(ticker: string) {
  const nodes = ['blockbook.' + ticker + '.zelcore.io']
  if (['bch', 'ltc', 'doge', 'zec'].includes(ticker)) nodes.push(ticker + '1.trezor.io')
  if (ticker === 'grs') nodes.push('blockbook.groestlcoin.org')
  return nodes
}

function utxo(id: string, a: string, keys: Keys) {
  const readers: Reader[] = []
  const chain = blockchair[id]
  if (chain)
    for (const key of keys.Blockchair ? [keys.Blockchair.key, undefined] : [undefined])
      readers.push(async () => {
        const data = await request(
          'https://api.blockchair.com/' +
            chain +
            '/dashboards/address/' +
            a +
            (key ? '?key=' + encodeURIComponent(key) : ''),
        )
        const [row] = Object.values(data.data) as { address: { balance: number } }[]
        return num(row.address.balance)
      })
  const ticker = blockbooks[id]
  const nodes = blockbookHosts(ticker)
  readers.push(
    ...hosts(nodes, async (url) =>
      num((await request(url + '/api/v2/address/' + a + '?details=basic')).balance),
    ),
  )
  if (['ltc', 'dash', 'doge'].includes(ticker))
    readers.push(async () =>
      num(
        (await request('https://api.blockcypher.com/v1/' + ticker + '/main/addrs/' + a + '/balance')).balance,
      ),
    )
  return readers
}

async function cardano(address: string) {
  const stake = address.startsWith('stake1')
  const paths = stake ? ['account_info', 'account_info_cached'] : ['address_info', 'address_utxos']
  const row = await firstAvailable(
    'Cardano',
    paths.map((path) => async () => {
      const data = await post(
        'https://api.koios.rest/api/v1/' + path,
        stake ? { _stake_addresses: [address] } : { _addresses: [address] },
      )
      if (!Array.isArray(data)) throw new ProviderError('Invalid Cardano response.')
      if (path === 'address_utxos') {
        if (data.length >= 1000) throw new ProviderError('Incomplete UTxO list.')
        return { balance: data.reduce((total, row) => total + num(row.value), 0) }
      }
      if (data.length !== 1) throw new ProviderError('No Cardano account found.')
      // total_balance already includes available rewards for the entire stake key.
      return { ...data[0], balance: num(stake ? data[0].total_balance : data[0].balance) }
    }),
  )
  const p = coin('ADA', row.balance / 1e6, 'Cardano', 'Cardano')
  const pool = row.delegated_pool
  if (!stake || !pool || !p.quantity) return p
  // The whole account delegates while remaining spendable. Classify it once.
  p.protocol = 'Cardano'
  p.category = 'Delegated'
  p.name = stripAddress(pool)
  p.validator = pool
  const metadata = post('https://api.koios.rest/api/v1/pool_info', { _pool_bech32_ids: [pool] })
    .then((rows) => {
      const info = rows?.find((v: { pool_id_bech32: string }) => v.pool_id_bech32 === pool)
      const label = info?.meta_json?.name ?? info?.ticker
      if (label) p.poolName = String(label).slice(0, 100)
    })
    .catch(() => {})
  if (row.rewards != null) {
    p.earned = num(row.rewards) / 1e6
    p.earnedSource = 'reported'
  }
  if (row.rewards_available != null) p.pending = num(row.rewards_available) / 1e6
  try {
    const history = await request(
      'https://api.koios.rest/api/v1/pool_history?_pool_bech32=' +
        encodeURIComponent(pool) +
        '&order=epoch_no.desc&limit=6',
      { signal: AbortSignal.timeout(5500) },
    )
    // Koios epoch_ros is already annualized as a percentage.
    const rates = history
      .filter((r: { epoch_ros?: number }) => r.epoch_ros != null)
      .map((r: { epoch_ros: number }) => num(r.epoch_ros))
    if (rates.length) {
      p.apy = rates.reduce((sum: number, rate: number) => sum + rate, 0) / rates.length
      p.apySource = 'Average annualized pool return over ' + rates.length + ' recent Cardano epochs'
    }
  } catch {}
  await metadata
  return p
}

async function balance(n: Network, address: string, keys: Keys, type?: BitcoinType, used?: string[]) {
  const a = encodeURIComponent(address)
  const read = async (unit: number, readers: Reader[]) => (await firstAvailable(n.name, readers)) / unit
  if (Object.hasOwn(blockbooks, n.id)) return read(1e8, utxo(n.id, a, keys))
  switch (n.id) {
    case 'bitcoin':
      return bitcoinBalance(address, type, used)
    case 'ripple':
      return read(
        1e6,
        hosts(['s1.ripple.com:51234/', 's2.ripple.com:51234/', 'xrplcluster.com/'], async (url) =>
          num(
            (await rpc(url, 'account_info', [{ account: address, ledger_index: 'validated' }])).account_data
              .Balance,
          ),
        ),
      )
    case 'tron':
      return read(1e6, [
        async () => num((await request('https://api.trongrid.io/v1/accounts/' + a)).data[0].balance),
        async () => num((await request('https://apilist.tronscanapi.com/api/account?address=' + a)).balance),
        async () =>
          num(
            (await post('https://tron-rpc.publicnode.com/wallet/getaccount', { address, visible: true }))
              .balance,
          ),
      ])
    case 'stellar':
      return read(
        1,
        hosts(['horizon.stellar.org', 'horizon.stellar.lobstr.co'], async (url) =>
          num(
            (await request(url + '/accounts/' + a)).balances.find(
              (b: { asset_type: string }) => b.asset_type === 'native',
            ).balance,
          ),
        ),
      )
    case 'sui':
      return read(
        1e9,
        hosts(['fullnode.mainnet.sui.io:443', 'sui-rpc.publicnode.com'], async (url) =>
          num((await rpc(url, 'suix_getBalance', [address, '0x2::sui::SUI'])).totalBalance),
        ),
      )
    case 'aptos':
      return read(1e8, [
        ...hosts(['api.mainnet.aptoslabs.com', 'fullnode.mainnet.aptoslabs.com'], async (url) =>
          num(
            (
              await post(url + '/v1/view', {
                function: '0x1::coin::balance',
                type_arguments: ['0x1::aptos_coin::AptosCoin'],
                arguments: [address],
              })
            )[0],
          ),
        ),
      ])
    case 'tezos':
      return read(1e6, [
        async () => num((await request('https://api.tzkt.io/v1/accounts/' + a)).balance),
        ...hosts(['rpc.tzkt.io/mainnet', 'mainnet.api.tez.ie'], async (url) =>
          num((await request(url + '/chains/main/blocks/head/context/contracts/' + a)).balance),
        ),
      ])
    case 'ton':
      return read(1e9, [
        async () =>
          num((await request('https://toncenter.com/api/v2/getAddressBalance?address=' + a)).result),
        async () => num((await request('https://tonapi.io/v2/accounts/' + a)).balance),
        async () => num((await request('https://toncenter.com/api/v3/account?address=' + a)).balance),
      ])
    case 'algorand':
      return read(1e6, [
        async () =>
          num((await request('https://mainnet-api.algonode.cloud/v2/accounts/' + a + '?exclude=all')).amount),
        async () =>
          num((await request('https://mainnet-idx.algonode.cloud/v2/accounts/' + a)).account.amount),
      ])
    case 'kaspa':
      return read(1e8, [
        async () => num((await request('https://api.kaspa.org/addresses/' + a + '/balance')).balance),
        async () =>
          num((await post('https://api.kaspa.org/addresses/balances', { addresses: [address] }))[0].balance),
      ])
    case 'vechain':
      return read(
        1e18,
        hosts(['mainnet.vechain.org', 'mainnet.vechainthor.com', 'vethor-node.vechain.com'], async (url) =>
          num((await request(url + '/accounts/' + a)).balance),
        ),
      )
    case 'hedera':
      return read(
        1e8,
        hosts(['mainnet-public.mirrornode.hedera.com', 'mainnet.mirrornode.hedera.com'], async (url) =>
          num((await request(url + '/api/v1/accounts/' + a)).balance.balance),
        ),
      )
    case 'elrond':
      return read(1e18, [
        async () => num((await request('https://api.multiversx.com/accounts/' + a)).balance),
        async () =>
          num((await request('https://gateway.multiversx.com/address/' + a + '/balance')).data.balance),
      ])
    case 'stacks':
      return read(1e6, [
        async () =>
          num((await request('https://api.hiro.so/extended/v1/address/' + a + '/balances')).stx.balance),
        async () => num((await request('https://api.mainnet.hiro.so/v2/accounts/' + a + '?proof=0')).balance),
      ])
    case 'waves':
      return read(
        1e8,
        hosts(['nodes.wavesnodes.com', 'nodes.wavesexplorer.com'], async (url) =>
          num((await request(url + '/addresses/balance/' + a)).balance),
        ),
      )
    case 'filecoin':
      return read(
        1e18,
        hosts(['api.node.glif.io'], async (url) =>
          num(await rpc(url + '/rpc/v1', 'Filecoin.WalletBalance', [address])),
        ),
      )
    case 'flow':
      return read(1e8, [
        async () =>
          num(
            (
              await request(
                'https://rest-mainnet.onflow.org/v1/accounts/' +
                  a.replace(/^0x/i, '') +
                  '?block_height=sealed',
              )
            ).balance,
          ),
      ])
    default:
      throw new ProviderError('No automatic balance for this network. Add positions manually.')
  }
}

export async function nativeBalance(
  n: Network,
  address: string,
  keys: Keys,
  warnings: string[] = [],
  previous: Position[] = [],
  type?: BitcoinType,
  used?: string[],
): Promise<Position[]> {
  if (n.id === 'near') return nearWallet(address, keys, previous, warnings)
  if (n.id === 'cardano') return [await cardano(address)]
  if (Object.hasOwn(cosmos, n.id)) return cosmosBalance(n, address, warnings, previous)
  return [coin(n.symbol, await balance(n, address, keys, type, used), n.name, n.name)]
}
