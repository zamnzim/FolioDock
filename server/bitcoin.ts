import { HDKey } from '@scure/bip32'
import { Address, p2pkh, p2sh, p2tr, p2wpkh } from '@scure/btc-signer'
import { type BitcoinType, isBitcoinKey } from '../shared/model.ts'
import { firstAvailable, num, ProviderError, request } from './providers.ts'

// Ledger can export an xpub for any address type. SLIP-0132 ypub/zpub
// explicitly identify nested and native SegWit respectively.
export function bitcoinAccount(key: string, type: BitcoinType = 'native') {
  if (!isBitcoinKey(key)) throw new Error('Expected a mainnet extended public key.')
  const versions = key.startsWith('ypub')
    ? { public: 0x049d7cb2, private: 0x049d7878 }
    : key.startsWith('zpub')
      ? { public: 0x04b24746, private: 0x04b2430c }
      : undefined
  const account = HDKey.fromExtendedKey(key, versions)
  if (account.privateKey || !account.publicKey || account.depth > 253) throw new Error('Invalid account key.')
  const format = key.startsWith('ypub') ? 'nested' : key.startsWith('zpub') ? 'native' : type
  return {
    format,
    branch(change: 0 | 1) {
      const branch = account.deriveChild(change)
      return (index: number) => {
        const pub = branch.deriveChild(index).publicKey!
        switch (format) {
          case 'legacy':
            return p2pkh(pub).address
          case 'nested':
            return p2sh(p2wpkh(pub)).address
          case 'taproot':
            return p2tr(pub.slice(1)).address
          case 'native':
            return p2wpkh(pub).address
        }
      }
    },
  }
}

export function bitcoinAddress(address: string) {
  const codec = Address()
  return codec.encode(codec.decode(address))
}

function satoshis(value: unknown) {
  const amount = num(value)
  if (!Number.isSafeInteger(amount) || amount < 0) throw new ProviderError('Invalid Bitcoin balance.')
  return amount
}

async function addressStats(address: string, needHistory = false) {
  const path = encodeURIComponent(address)
  const esplora = (host: string) => async () => {
    const r = await request('https://' + host + '/api/address/' + path)
    const s = r.chain_stats
    const amount = satoshis(satoshis(s.funded_txo_sum) - satoshis(s.spent_txo_sum))
    return {
      amount,
      used: !needHistory || satoshis(s.tx_count) > 0 || satoshis(r.mempool_stats?.tx_count ?? 0) > 0,
    }
  }
  return firstAvailable('Bitcoin address', [
    esplora('blockstream.info'),
    esplora('mempool.space'),
    async () => {
      const r = await request('https://btc1.trezor.io/api/v2/address/' + path + '?details=basic')
      return {
        amount: satoshis(r.balance),
        used: !needHistory || satoshis(r.txs) > 0 || satoshis(r.unconfirmedTxs ?? 0) > 0,
      }
    },
    async () => {
      const r = await request('https://api.blockcypher.com/v1/btc/main/addrs/' + path + '/balance')
      return {
        amount: satoshis(r.balance),
        used: !needHistory || satoshis(r.n_tx) > 0 || satoshis(r.unconfirmed_n_tx ?? 0) > 0,
      }
    },
  ])
}

async function scanBranch(derive: (i: number) => string, deadline: number, used?: string[]) {
  let total = 0,
    gap = 0,
    index = 0
  // Batch history discovery, then obtain confirmed balances for used addresses.
  // If the batch endpoint fails or omits an address, use individual lookups.
  while (gap < 20) {
    if (index >= 500 || Date.now() > deadline)
      throw new ProviderError('Bitcoin discovery limit reached. The scan was incomplete.')
    const addresses = Array.from({ length: Math.min(20 - gap, 500 - index) }, () => derive(index++))
    const history = await request(
      'https://blockchain.info/balance?active=' + encodeURIComponent(addresses.join('|')),
    ).catch(() => null)
    for (let i = 0; i < addresses.length; i += 4) {
      if (Date.now() > deadline)
        throw new ProviderError('Bitcoin discovery timed out. The scan was incomplete.')
      const results = await Promise.all(
        addresses.slice(i, i + 4).map(async (address) => {
          const row = history?.[address]
          if (row?.n_tx === 0 && row.final_balance === 0 && row.total_received === 0)
            return { amount: 0, used: false }
          return addressStats(address, true)
        }),
      )
      for (const [j, row] of results.entries()) {
        if (row.used || row.amount) used?.push(addresses[i + j])
        total += row.amount
        gap = row.used || row.amount ? 0 : gap + 1
      }
    }
  }
  return total
}

export async function bitcoinBalance(address: string, type?: BitcoinType, used?: string[]) {
  if (!isBitcoinKey(address)) return (await addressStats(address)).amount / 1e8
  const account = bitcoinAccount(address, type)
  const deadline = Date.now() + 90000
  const receiving = await scanBranch(account.branch(0), deadline, used)
  const change = await scanBranch(account.branch(1), deadline, used)
  return (receiving + change) / 1e8
}
