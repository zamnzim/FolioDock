import assert from 'node:assert/strict'
import { makeApp } from '../server/app.ts'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export async function seededApp(dir: string, password: string, demo = false) {
  const app = await makeApp(dir)
  const path = join(dir, 'setup-code')
  if (existsSync(path)) {
    const response = await app.inject({
      url: '/api/setup',
      method: 'POST',
      headers: { 'x-foliodock': '1' },
      payload: {
        code: readFileSync(path, 'utf8').trim(),
        username: 'admin',
        password,
        settings: { registration: 'open', demo },
      },
    })
    if (response.statusCode !== 200) throw Error('Test setup failed')
    await app.inject({
      url: '/api/logout',
      method: 'POST',
      headers: { 'x-foliodock': '1', cookie: 'fd=' + response.cookies[0].value },
      payload: {},
    })
  }
  return app
}
type App = Awaited<ReturnType<typeof makeApp>>
export function client(app: App, username: string, password: string) {
  let cookie = ''
  async function send(
    path: string,
    payload?: object,
    portfolio?: string,
    extra: Record<string, string> = {},
  ) {
    const r = await app.inject({
      method: payload ? 'POST' : 'GET',
      url: '/api/' + path,
      headers: {
        cookie,
        'x-foliodock': '1',
        ...(portfolio ? { 'x-foliodock-portfolio': portfolio } : {}),
        ...extra,
      },
      payload,
    })
    if (r.cookies[0]?.value) cookie = 'fd=' + r.cookies[0].value
    return r
  }
  async function ok(path: string, payload?: object, portfolio?: string) {
    const r = await send(path, payload, portfolio)
    assert.equal(r.statusCode, 200, path + ' returned ' + r.statusCode)
    return r.json()
  }
  const login = (proof = {}) => send('login', { username, password, ...proof })
  const verify = (proof = {}) => ok('account/verify', { username, password, ...proof })
  return {
    send,
    ok,
    login,
    verify,
    register: () => ok('register', { username, password }),
    ticket: async () => (await verify()).ticket,
  }
}
