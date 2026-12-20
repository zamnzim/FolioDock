import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

// Work spawned by an authenticated request or automatic sync inherits this
// lifetime, including provider retries, queued artwork and background jobs.
const context = new AsyncLocalStorage<{ controller: AbortController; id: string }>()
export function lifetime() {
  const controller = new AbortController()
  const scope = { controller, id: randomUUID() }
  return {
    id: scope.id,
    run: <T>(action: () => T) => context.run(scope, action),
    close: () => controller.abort(),
    get stopped() {
      return controller.signal.aborted
    },
  }
}
export function scopedSignal(timeout: AbortSignal) {
  const signal = context.getStore()?.controller.signal
  signal?.throwIfAborted()
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}
export function cacheKey(key: string) {
  const scope = context.getStore()
  return scope ? scope.id + '/' + key : key
}
