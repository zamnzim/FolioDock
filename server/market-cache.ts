// Shared across refreshes and tabs of one server. Cache only public market
// series and reference data, never account balances or authenticated URLs.
export type MarketCache = Map<string, { until: number; work: Promise<unknown> }>
export async function cachedFeed<T>(
  cache: MarketCache,
  key: string,
  load: () => Promise<T>,
  ttl: number,
  errorTTL = 60_000,
): Promise<T> {
  const old = cache.get(key)
  if (old && old.until > Date.now()) return old.work as Promise<T>
  const entry = { until: Infinity, work: load() }
  cache.set(key, entry)
  try {
    const result = await entry.work
    entry.until = Date.now() + (result ? ttl : errorTTL)
    return result
  } catch (error) {
    cache.delete(key)
    throw error
  }
}
