import { bech32 } from '@scure/base'
import bs58 from 'bs58'
import { isBitcoinKey, type BitcoinType } from '../shared/model.ts'
import { bitcoinAccount, bitcoinAddress } from './bitcoin.ts'

import { InputError } from './input.ts'
export { InputError } from './input.ts'

function publicKey(value: string) {
  try {
    const bytes = bs58.decode(value)
    if (bytes.length === 32) return Buffer.from(bytes)
  } catch {}
}

export function normalizeAddress(id: string, address: string, type?: BitcoinType) {
  if (
    /^(?:[xyzut]prv|(?:0x)?[a-f0-9]{64}$|[KL5][1-9A-HJ-NP-Za-km-z]{50,51}$)/i.test(address) &&
    !(id === 'near' && /^[a-f0-9]{64}$/i.test(address)) &&
    !(['sui', 'aptos'].includes(id) && /^0x[a-f0-9]{64}$/i.test(address))
  )
    throw new InputError('Use a public address only.')
  if (id !== 'bitcoin' && isBitcoinKey(address))
    throw new InputError('Choose Bitcoin for an extended public key.')
  if (id === 'bitcoin') {
    try {
      if (isBitcoinKey(address)) {
        bitcoinAccount(address, type)
        return address
      }
      return bitcoinAddress(address)
    } catch {
      throw new InputError('Enter a Bitcoin mainnet address or a valid account xpub, ypub or zpub.')
    }
  }
  if (id === 'near') {
    if (address.startsWith('ed25519:')) {
      const key = publicKey(address.slice(8))
      if (!key) throw new InputError('Use a 32-byte NEAR public key, never a secret key.')
      return key.toString('hex')
    }
    if (/^(?:[a-f0-9]{64}|0x[a-f0-9]{40})$/i.test(address)) return address.toLowerCase()
    if (address.length < 2 || address.length > 64 || !/^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/.test(address))
      throw new InputError('Enter a NEAR account name, 64-character implicit address or ed25519 public key.')
  }
  if (id === 'cardano') {
    if (/^[a-f0-9]{56}$/i.test(address))
      return bech32.encode('stake', bech32.toWords(Buffer.from('e1' + address, 'hex')))
    if (/^stake/i.test(address)) {
      try {
        const { prefix, words } = bech32.decode(address)
        const bytes = bech32.fromWords(words)
        if (prefix === 'stake' && bytes.length === 29 && [0xe1, 0xf1].includes(bytes[0]))
          return address.toLowerCase()
      } catch {}
      throw new InputError('Enter a valid mainnet stake1 address or a 56-character stake key hash.')
    }
    if (/^addr1/i.test(address)) return address.toLowerCase()
  }
  if (id === 'injective' && /^0x[a-f0-9]{40}$/i.test(address))
    return bech32.encode('inj', bech32.toWords(Buffer.from(address.slice(2), 'hex')))
  if (id === 'solana' && !publicKey(address)) throw new InputError('Enter a Solana public address.')
  if (address.length < 3 && id !== 'near') throw new InputError('Enter a public address.')
  return address
}
