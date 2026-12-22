import { rpc, type Keys } from './providers.ts'

// One short-lived reader per wallet refresh. Entry-price and reward scans
// can request the same signatures without persisting the transaction bodies.
export function solanaReader(keys: Keys, signal: AbortSignal) {
  const urls = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com']
  if (keys.Helius)
    urls.unshift('https://mainnet.helius-rpc.com/?api-key=' + encodeURIComponent(keys.Helius.key))
  const requests = new Map<string, Promise<any>>()
  const waiting: (() => void)[] = []
  let active = 0
  async function fetchOne(method: string, args: unknown[]) {
    if (active >= 4) await new Promise<void>((resolve) => waiting.push(resolve))
    active++
    try {
      let empty
      for (const url of urls) {
        if (signal.aborted) return
        const result = await rpc(
          url,
          method,
          args,
          AbortSignal.any([signal, AbortSignal.timeout(3800)]),
        ).catch(() => null)
        if (method === 'getSignaturesForAddress' && Array.isArray(result) && !result.length) {
          empty = result
          continue
        }
        if (result != null) return result
      }
      return empty
    } finally {
      active--
      waiting.shift()?.()
    }
  }
  function read(method: string, args: unknown[]) {
    const id = JSON.stringify([method, args])
    if (!requests.has(id)) {
      // Don't retain every full transaction for an active wallet.
      if (requests.size >= 80) requests.delete(requests.keys().next().value!)
      requests.set(id, fetchOne(method, args))
    }
    return requests.get(id)!
  }
  return {
    read,
    transaction: (signature: string) =>
      read('getTransaction', [
        signature,
        { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 1 },
      ]),
  }
}
export type SolanaReader = ReturnType<typeof solanaReader>
