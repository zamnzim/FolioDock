// Read-only integration check. No application data, login, or wallet input.
import { extraRpc } from '../shared/evm.ts'
import { networks, publicEvm } from '../shared/model.ts'
const sample = '0x000000000000000000000000000000000000dead'
async function verify(chain, host) {
  async function rpc(method, params = []) {
    const response = await fetch('https://' + host, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(5500),
      redirect: 'error',
    })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    const data = await response.json()
    if (data.error || data.result == null) throw new Error(method + ' failed')
    return data.result
  }
  try {
    const returned = Number(await rpc('eth_chainId'))
    if (returned !== chain) throw new Error('Returned chain ' + returned)
    const balance = await rpc('eth_getBalance', [sample, 'latest'])
    if (!/^0x[0-9a-f]+$/i.test(balance)) throw new Error('Invalid balance')
    const block = await rpc('eth_getBlockByNumber', ['latest', false])
    const age = (Date.now() / 1000 - Number(block?.timestamp)) / 3600
    if (!Number.isFinite(age) || age > 24 || age < -1)
      throw new Error('Check latest block (' + Math.round(age) + 'h old)')
    return { host, ok: true }
  } catch (e) {
    return { host, ok: false, reason: e.cause?.code ?? e.message.slice(0, 80) }
  }
}
const all = networks.filter((n) => n.evm && n.id !== 'evm')
const checks = all.flatMap((n) => (publicEvm[n.chain] ?? []).map((host) => ({ n, host })))
const results = new Map()
for (let i = 0; i < checks.length; i += 10) {
  await Promise.all(
    checks.slice(i, i + 10).map(async ({ n, host }) => {
      const r = await verify(n.chain, host)
      if (!results.has(n.id)) results.set(n.id, [])
      results.get(n.id).push(r)
    }),
  )
}
let passed = 0,
  unavailable = 0,
  keyed = 0
for (const n of all) {
  const checks = results.get(n.id) ?? []
  const works = checks.some((v) => v.ok)
  const optional = !checks.length && n.chain && extraRpc(n.chain, ['RouteMesh', 'thirdweb'])
  if (works) passed++
  else if (checks.length) unavailable++
  else if (optional) keyed++
  console.log(
    [
      works ? 'PASS' : checks.length ? 'FAIL' : optional ? 'KEYED-UNVERIFIED' : 'MANUAL',
      n.id,
      n.chain ?? '-',
      ...checks.map((c) => c.host + '=' + (c.ok ? 'OK' : c.reason)),
    ].join(' '),
  )
}
console.log(
  'Verified',
  passed,
  'Failed',
  unavailable,
  'Keyed (untested)',
  keyed,
  'Manual',
  all.length - passed - unavailable - keyed,
)
if (unavailable) process.exitCode = 1
