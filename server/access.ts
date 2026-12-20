import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

import { fetch as viaProxy, WebSocket as ProxySocket } from 'undici'
import { proxyRoute, type ProxyConfig } from './proxy.ts'

// Work spawned by an authenticated request or automatic sync inherits this
// lifetime, including provider retries, queued artwork and background jobs.
const context = new AsyncLocalStorage<{
  controller: AbortController
  id: string
  proxy?: ReturnType<typeof proxyRoute>
}>()
export function lifetime(config?: ProxyConfig) {
  const controller = new AbortController()
  const scope = { controller, id: randomUUID(), proxy: config && proxyRoute(config) }
  return {
    id: scope.id,
    run: <T>(action: () => T) => context.run(scope, action),
    close: () => {
      controller.abort()
      scope.proxy?.close()
    },
    get stopped() {
      return controller.signal.aborted
    },
  }
}
export function currentProxy() {
  const scope = context.getStore()
  scope?.controller.signal.throwIfAborted()
  return scope?.proxy
}
export function portfolioFetch(url: string, options: RequestInit): Promise<Response> {
  const proxy = currentProxy()
  if (!proxy) return fetch(url, options)
  return viaProxy(url, {
    ...(options as Parameters<typeof viaProxy>[1]),
    dispatcher: proxy.dispatcher(),
  }) as unknown as Promise<Response>
}
export function portfolioSocket(url: string): WebSocket {
  const proxy = currentProxy()
  return proxy
    ? (new ProxySocket(url, { dispatcher: proxy.dispatcher() }) as unknown as WebSocket)
    : new WebSocket(url)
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
