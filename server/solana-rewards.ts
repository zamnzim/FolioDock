import type { Position } from '../shared/model.ts'
import type { SolanaReader } from './solana-reader.ts'
import { jupMint, xorca, orca, poolPrograms } from './solana-protocols.ts'
import type { EarnedHistory } from './reward-history.ts'
import { splPrograms } from './solana-nfts.ts'
import catalog from './jupiter-lend.json' with { type: 'json' }
import pools from './solana-pools.json' with { type: 'json' }

type Row = Record<string, any>
const receipts = new Map(Object.entries(catalog))
const poolIds = new Map(Object.entries(pools))
const xorcaProgram = 'StaKE6XNKVVhG8Qu9hDJBqCW3eRe7MDGLz17nJZetLT'
const lendProgram = 'jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9'
const asr = 'Dis2TfkFnXFkrtvAktEkw37sdb7qwJgY6H7YZJwk51wK'
const isKey = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
const keysOf = (tx: Row): string[] =>
  tx.transaction.message.accountKeys.map((a: Row | string) => (typeof a === 'string' ? a : a.pubkey))
const instructions = (tx: Row): Row[] => [
  ...(tx.transaction.message.instructions ?? []),
  ...(tx.meta.innerInstructions ?? []).flatMap((v: Row) => v.instructions),
]
const same = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(1e-12, Math.max(Math.abs(a), Math.abs(b)) * 1e-12)

// Token and stake accounts have much smaller histories than an owner's main
// wallet. The 40 most recent wallet transactions used for entry are insufficient.
async function transactions(accounts: string[], reader: SolanaReader, signal: AbortSignal) {
  if (!accounts.length || accounts.length > 12) return
  const seen = new Map<string, number>()
  for (const address of accounts) {
    if (!isKey(address)) return
    let before: string | undefined
    for (let page = 0; ; page++) {
      if (page === 4 || signal.aborted) return
      const entries = await reader.read('getSignaturesForAddress', [
        address,
        { limit: 100, commitment: 'finalized', ...(before ? { before } : {}) },
      ])
      if (!Array.isArray(entries) || (!page && !entries.length)) return
      for (const row of entries) {
        if (!row?.signature || !Number.isSafeInteger(row.slot)) return
        if (!row.err) seen.set(row.signature, row.slot)
      }
      if (entries.length < 100) break
      if (before === entries.at(-1).signature) return
      before = entries.at(-1).signature
    }
  }
  if (!seen.size || seen.size > 240) return
  const sigs = [...seen.keys()].reverse()
  const rows: Row[] = []
  for (let i = 0; i < sigs.length; i += 3) {
    if (signal.aborted) return
    const batch = await Promise.all(sigs.slice(i, i + 3).map(reader.transaction))
    for (const [j, tx] of batch.entries()) {
      const signature = sigs[i + j]
      if (
        !tx?.meta ||
        tx.meta.err ||
        !tx.transaction?.message ||
        !(tx.blockTime > 0) ||
        (tx.slot != null && tx.slot !== seen.get(signature)) ||
        (tx.transaction.signatures?.length && !tx.transaction.signatures.includes(signature))
      )
        return
      rows.push(tx)
    }
  }
  return rows.sort((a, b) => a.slot - b.slot || a.transactionIndex - b.transactionIndex)
}

// SOL inflation is credited outside transactions. Every transaction delta of
// the stake account, including rent, splits, top-ups and withdrawals, is a flow.
function nativeRewards(p: Position, owner: string, txs: Row[]): EarnedHistory | undefined {
  let net = 0n,
    since = 0
  for (const tx of txs) {
    const keys = keysOf(tx)
    const idx = keys.indexOf(p.id)
    const pre = tx.meta.preBalances?.[idx],
      post = tx.meta.postBalances?.[idx]
    if (idx < 0 || !Number.isSafeInteger(pre) || !Number.isSafeInteger(post)) return
    if (!since) {
      if (pre !== 0 || !post || !keys.includes(owner)) return
      since = tx.blockTime * 1000
    }
    for (const ix of instructions(tx)) {
      const info = ix.parsed?.info
      if (ix.program !== 'stake' || info?.stakeAccount !== p.id) continue
      if (info.authorized?.withdrawer && info.authorized.withdrawer !== owner) return
      if (/^authorize/.test(ix.parsed.type) && info.authorityType === 'withdrawer') return
    }
    net += BigInt(post) - BigInt(pre)
  }
  const principal = Number(net) / 1e9
  if (!since || p.quantity + 1e-9 < principal) return
  return { since, principal }
}

function tokenTotal(rows: Row[], owner: string, mint: string, accounts?: Set<number>) {
  let total = 0
  for (const t of rows) {
    if (t.mint !== mint || (accounts && !accounts.has(t.accountIndex))) continue
    if (!t.owner) return NaN
    if (t.owner !== owner) continue
    const a = t.uiTokenAmount
    if (!/^\d+$/.test(a?.amount) || !Number.isInteger(a.decimals) || a.decimals > 18) return NaN
    total += Number(a.amount) / 10 ** a.decimals
  }
  return total
}

// Only accept the stake/unstake event emitted by Orca itself. Unstaking fixes
// the amount receivable before cooldown, so a later withdrawal is not income.
// https://github.com/orca-so/xorca/blob/main/solana-program/src/event.rs
function orcaFlow(tx: Row, shares: number) {
  const stack: string[] = []
  const flows: number[] = []
  for (const line of tx.meta.logMessages ?? []) {
    const call = /^Program (\w+) invoke \[\d+\]/.exec(line)
    if (call) stack.push(call[1])
    else if (/^Program \w+ (success|failed)/.test(line)) stack.pop()
    else if (stack.at(-1) === xorcaProgram && line.startsWith('Program data: ')) {
      const data = Buffer.from(line.slice(14), 'base64')
      if (!((data.length === 41 && data[0] === 0) || (data.length === 50 && data[0] === 1))) continue
      const first = Number(data.readBigUInt64LE(1)) / 1e6,
        last = Number(data.readBigUInt64LE(33)) / 1e6
      if (data[0] === 0 && same(last, shares)) flows.push(first)
      if (data[0] === 1 && same(-first, shares)) flows.push(-last)
    }
  }
  return flows.length === 1 ? flows[0] : undefined
}

function solFlow(tx: Row, owner: string, pool: string, mint: string, accounts: string[], shares: number) {
  const ixs = instructions(tx)
  // SPL Stake Pool DepositSol and WithdrawSol account order.
  // https://github.com/solana-program/stake-pool/blob/main/program/src/instruction.rs
  const programs = ixs.filter((i) => {
    const a = i.accounts
    return (
      poolPrograms.has(i.programId) &&
      a?.[0] === pool &&
      a[7] === mint &&
      (shares > 0 ? a[3] === owner && accounts.includes(a[4]) : a[5] === owner && accounts.includes(a[3]))
    )
  })
  if (programs.length !== 1) return
  const reserve = programs[0].accounts[shares > 0 ? 2 : 4]
  if (!reserve) return
  // The SPL Stake Pool instruction includes the reserve account. Do not count
  // fees, ATA rent, or the owner's entire SOL change as delegated principal.
  const flows = ixs.filter((ix) => {
    const info = ix.parsed?.info
    if (!info || !Number.isSafeInteger(info.lamports)) return false
    return shares > 0
      ? ix.program === 'system' &&
          ix.parsed.type === 'transfer' &&
          info.source === owner &&
          info.destination === reserve
      : ix.program === 'stake' &&
          ix.parsed.type === 'withdraw' &&
          info.destination === owner &&
          info.stakeAccount === reserve
  })
  if (flows.length === 1) return (Math.sign(shares) * flows[0].parsed.info.lamports) / 1e9
}

function shareRewards(p: Position, owner: string, accounts: string[], txs: Row[]): EarnedHistory | undefined {
  const mint = p.contract!
  const vote = p.protocol === 'Jupiter DAO'
  const custody = vote ? p.id.replace(/^jupiter-vote-/, '') : owner
  const receipt = receipts.get(mint)
  const pool = poolIds.get(mint)
  let shares = 0,
    principal = 0,
    since = 0,
    credited = 0
  const balances = new Map<string, number>()
  for (const tx of txs) {
    const keys = keysOf(tx)
    const pre = tx.meta.preTokenBalances,
      post = tx.meta.postTokenBalances
    if (!Array.isArray(pre) || !Array.isArray(post)) return
    let change = 0
    for (const account of accounts) {
      const idx = keys.indexOf(account)
      if (idx < 0) continue
      const indices = new Set([idx])
      const from = tokenTotal(pre, custody, mint, indices)
      const to = tokenTotal(post, custody, mint, indices)
      if (!same(balances.get(account) ?? 0, from) || !Number.isFinite(to)) return
      balances.set(account, to)
      change += to - from
    }
    if (Math.abs(change) < 1e-12) continue
    if (!since) {
      if (change < 0) return
      since = tx.blockTime * 1000
    }
    shares += change
    const ixs = instructions(tx)
    if (vote) {
      // Only payouts actually credited by Jupiter's ASR distributor. Wallet
      // deposits, unrelated airdrops and partial unstaking are not rewards.
      if (
        change > 0 &&
        keys.includes(custody) &&
        ixs.some((ix) => ix.programId === asr && ix.accounts?.includes(p.stakeAccount))
      )
        credited += change
      continue
    }
    let amount: number | undefined
    if (pool) amount = solFlow(tx, owner, pool, mint, accounts, change)
    else if (mint === xorca || receipt) {
      if (mint === xorca) amount = orcaFlow(tx, change)
      const asset = receipt?.mint ?? orca
      const program = receipt ? lendProgram : xorcaProgram
      if (
        amount == null &&
        ixs.some((ix) => ix.programId === program && accounts.some((a) => ix.accounts?.includes(a)))
      ) {
        amount = tokenTotal(pre, owner, asset) - tokenTotal(post, owner, asset)
      }
    }
    // A bare transfer or swap has no known redemption value. Decline the
    // reconstruction rather than treating transferred shares as free rewards.
    if (amount == null || !Number.isFinite(amount) || amount * change <= 0) return
    principal += amount
  }
  if (!since || !same(shares, p.quantity)) return
  if (vote) return credited > 0 ? { since, credited } : undefined
  return { since, principal }
}

export async function solanaRewards(p: Position, owner: string, reader: SolanaReader, signal: AbortSignal) {
  if (p.protocol === 'Solana' && p.category === 'Staking') {
    const txs = await transactions([p.id], reader, signal)
    if (txs) return nativeRewards(p, owner, txs)
    return
  }
  const vote = p.protocol === 'Jupiter DAO' && p.contract === jupMint && p.stakeAccount
  if (!vote && (!p.contract || !p.underlying || !(p.liquidStaking || p.protocol === 'Jupiter Lend'))) return
  let accounts: string[] = []
  if (vote) accounts = [vote]
  else if (p.id !== p.contract) accounts = [p.id]
  else {
    for (const programId of splPrograms) {
      const tokens = await reader.read('getTokenAccountsByOwner', [
        owner,
        { programId },
        { encoding: 'jsonParsed' },
      ])
      if (!Array.isArray(tokens?.value)) return
      for (const t of tokens.value)
        if (t.account?.data?.parsed?.info?.mint === p.contract) accounts.push(t.pubkey)
    }
  }
  const txs = await transactions(accounts, reader, signal)
  if (txs) return shareRewards(p, owner, accounts, txs)
}
