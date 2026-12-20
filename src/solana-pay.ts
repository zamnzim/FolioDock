// The public project recipient is fixed across installations and independent of tracked wallets.
export const donationAddress = 'Zy7QtviHVVa8fetRf8s4QZ5QWEySNkTL9cgyiKhNABg'

export function donationRequest(input: string) {
  const match = /^(\d{0,11})(?:\.(\d{1,9}))?$/.exec(input.trim())
  if (!match) return

  // Check the native transfer's unsigned 64-bit lamport amount without rounding decimals.
  const whole = match[1].replace(/^0+/, '') || '0'
  const fraction = (match[2] ?? '').replace(/0+$/, '')
  const lamports = BigInt(whole + fraction.padEnd(9, '0'))
  if (lamports === 0n || lamports > 0xffff_ffff_ffff_ffffn) return

  const amount = fraction ? whole + '.' + fraction : whole
  return { amount, uri: `solana:${donationAddress}?amount=${amount}&label=FolioDock` }
}
