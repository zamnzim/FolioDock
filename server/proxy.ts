import dns from 'node:dns/promises'
import { isIP, type LookupFunction } from 'node:net'
import { ProxyAgent, request } from 'undici'
import ipaddr from 'ipaddr.js'
import { z } from 'zod'
import { InputError } from './input.ts'

export function publicAddress(address: string) {
  if (!isIP(address)) return false
  const ip = ipaddr.parse(address)
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || (ip.toByteArray()[0] & 0xe0) === 0x20)
}
export const proxyField = z
  .object({
    url: z.string().trim().min(1).max(512),
    username: z
      .string()
      .max(256)
      .regex(/^[^:\r\n]*$/)
      .optional(),
    password: z.string().max(512).optional(),
  })
  .strict()
export type ProxyConfig = z.infer<typeof proxyField>

function trusted(origin: string) {
  return (process.env.FOLIODOCK_TRUSTED_PROXIES ?? '').split(',').some((entry) => {
    if (!entry.trim()) return false
    try {
      const allowed = new URL(entry.trim())
      return allowed.origin === origin && allowed.href === origin + '/'
    } catch {
      return false
    }
  })
}
const strip = (host: string) => host.replace(/^\[|\]$/g, '')
function blocked() {
  return new InputError('Use a public proxy or ask the server operator to allow this exact proxy origin.')
}
export function normalizeProxy(input: ProxyConfig): ProxyConfig {
  let url: URL
  try {
    url = new URL(input.url)
  } catch {
    throw new InputError('Enter a full HTTP or HTTPS proxy URL.')
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.pathname !== '/' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.hostname ||
    url.port === '0'
  )
    throw new InputError('Use only the scheme, host and port. Enter credentials separately.')
  const host = strip(url.hostname)
  if (
    !trusted(url.origin) &&
    (isIP(host)
      ? !publicAddress(host)
      : !host.includes('.') || host.endsWith('.') || /\.(local|internal|lan|localhost|home|arpa)$/.test(host))
  )
    throw blocked()
  if (!input.username && input.password) throw new InputError('Provide a proxy username with the password.')
  return {
    url: url.origin,
    ...(input.username ? { username: input.username, password: input.password } : {}),
  }
}
// Pin validated addresses on each new connection. A hostname resolving to
// both private and public addresses must not be usable as a private relay.
const lookup: LookupFunction = (host, options, done) => {
  dns.lookup(host, { all: true }).then(
    (answers) => {
      if (!answers.length || answers.some((a) => !publicAddress(a.address))) return done(blocked(), '')
      const first = answers.find((a) => a.family === 4) ?? answers[0]
      if (options.all) done(null, answers)
      else done(null, first.address, first.family)
    },
    () => done(new Error('Proxy hostname unavailable.'), ''),
  )
}

function agent(config: ProxyConfig, servername?: string) {
  const { url, username, password } = normalizeProxy(config)
  return new ProxyAgent({
    uri: url,
    proxyTunnel: true,
    connectTimeout: 6500,
    proxyTls: { ...(!trusted(url) && { lookup }), allowH2: false },
    ...(servername && { requestTls: { servername, allowH2: false } }),
    ...(username && { token: 'Basic ' + Buffer.from(username + ':' + (password ?? '')).toString('base64') }),
  })
}
export function proxyRoute(config: ProxyConfig) {
  let shared: ProxyAgent | undefined
  return {
    dispatcher: () => (shared ??= agent(config)),
    close: () => {
      void shared?.destroy().catch(() => {})
    },
    // Artwork URLs come from untrusted metadata. Tunnel to the already
    // checked IP and verify TLS and the Host header against its original name.
    async image(
      url: URL,
      address: string,
      headers: Record<string, string>,
      limit: number,
      signal: AbortSignal,
    ) {
      const dispatcher = agent(config, url.hostname)
      try {
        const pinned = isIP(address) === 6 ? '[' + address + ']' : address
        const res = await request('https://' + pinned + url.pathname, {
          dispatcher,
          headers,
          signal,
          method: 'GET',
        })
        if (
          res.statusCode !== 200 ||
          Number(res.headers['content-length']) > limit ||
          (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')
        )
          throw Error('Unavailable artwork')
        let size = 0
        const chunks: Buffer[] = []
        for await (const chunk of res.body) {
          size += chunk.length
          if (size > limit) throw Error('Artwork too large')
          chunks.push(chunk)
        }
        return Buffer.concat(chunks)
      } finally {
        await dispatcher.destroy()
      }
    },
  }
}
