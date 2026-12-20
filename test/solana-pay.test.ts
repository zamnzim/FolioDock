import { test } from 'node:test'
import assert from 'node:assert/strict'
import bs58 from 'bs58'
import { donationAddress, donationRequest } from '../src/solana-pay.ts'

test('Solana Pay requests use the project wallet and exact native SOL amounts', () => {
  const wallet = 'Zy7QtviHVVa8fetRf8s4QZ5QWEySNkTL9cgyiKhNABg'
  assert.equal(donationAddress, wallet)
  assert.equal(bs58.decode(wallet).length, 32)
  for (const [input, amount] of [
    ['0.01', '0.01'],
    ['.05', '0.05'],
    [' 00.100 ', '0.1'],
    ['1.000000000', '1'],
    ['0.000000001', '0.000000001'],
    ['18446744073.709551615', '18446744073.709551615'],
  ]) {
    assert.deepEqual(donationRequest(input), {
      amount,
      uri: `solana:${wallet}?amount=${amount}&label=FolioDock`,
    })
  }
})

test('empty, invalid, overflowing and inexact amounts cannot generate payment requests', () => {
  for (const input of [
    '',
    ' ',
    '.',
    '0',
    '.0',
    '0.000000000',
    '-1',
    '+1',
    '1.',
    '1,000',
    '1e-7',
    'Infinity',
    '0.0000000001',
    '0.1234567891',
    '18446744073.709551616',
    '99999999999',
    '1&amount=2',
    '0.1&spl-token=USDC',
    '1#other',
    '1 2',
  ]) {
    assert.equal(donationRequest(input), undefined, input)
  }
})
