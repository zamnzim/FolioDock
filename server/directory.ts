import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { ServerSettings } from '../shared/identity.ts'
import { InputError } from './addresses.ts'
import { derive, openStore } from './store.ts'

export const username = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/)
export const passwordField = z
  .string()
  .min(12)
  .max(512)
  .refine((p) => p.trim().length > 0)
export const settingsField = z
  .object({ registration: z.enum(['open', 'invite', 'closed']), demo: z.boolean() })
  .strict()
const defaults: ServerSettings = { registration: 'open', demo: false }
const index = z.object({
  version: z.literal(1),
  settings: settingsField.default(defaults),
  invites: z.array(z.object({ id: z.string().uuid(), hash: z.string(), expires: z.number() })).default([]),
  users: z.array(z.object({ id: z.union([z.literal('admin'), z.string().uuid()]), username })),
})
type Index = z.infer<typeof index>
export type Member = Index['users'][number]
const code = () => randomBytes(16).toString('hex').match(/.{8}/g)!.join('-')
const digest = (value: string) =>
  createHash('sha256').update(value.trim().replaceAll('-', '').toLowerCase()).digest()

// Account names, public access policy and invite digests must be readable
// before sign-in. Credentials, proxy details and portfolios stay encrypted.
export function directory(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'users.json'),
    adminFile = join(dir, 'portfolio.enc'),
    setupFile = join(dir, 'setup-code')
  const path = (id: string) => (id === 'admin' ? dir : join(dir, 'users', id))
  let current: Index = { version: 1, settings: defaults, users: [], invites: [] }
  let setupHash: Buffer | undefined
  function write(next: Index) {
    writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 })
    renameSync(file + '.tmp', file)
    current = next
  }
  if (existsSync(file)) {
    current = index.parse(JSON.parse(readFileSync(file, 'utf8')))
    if (!current.users.some((u) => u.id === 'admin') || !existsSync(adminFile))
      throw Error('Missing administrator data. Restore the full FolioDock volume.')
  } else if (existsSync(join(dir, 'users'))) {
    throw Error('Missing users.json. Restore the full FolioDock volume.')
  } else if (existsSync(adminFile)) {
    // A pre-account installation already has an administrator. Migrate on
    // first successful password login, without needing its password at boot.
    write({ ...current, users: [{ id: 'admin', username: 'admin' }] })
  } else {
    if (!existsSync(setupFile)) writeFileSync(setupFile, code() + '\n', { mode: 0o600, flag: 'wx' })
    const saved = readFileSync(setupFile, 'utf8').trim()
    if (!/^[a-f0-9]{8}(-[a-f0-9]{8}){3}$/.test(saved)) throw Error('Invalid setup-code file.')
    setupHash = digest(saved)
  }
  const byName = (name: string) => current.users.find((u) => u.username.toLowerCase() === name.toLowerCase())
  const get = (id: string) => {
    const account = current.users.find((u) => u.id === id)
    if (!account) throw new InputError('Account unavailable.')
    return account
  }
  function check(name: string, except?: string) {
    const existing = byName(name)
    if ((existing && existing.id !== except) || (name.toLowerCase() === 'admin' && except !== 'admin'))
      throw new InputError('That username is unavailable.')
  }
  const valid = () => current.invites.filter((entry) => entry.expires > Date.now())
  function adminSettings() {
    return { ...current.settings, invites: valid().map(({ id, expires }) => ({ id, expires })) }
  }
  function permitted(invite?: string) {
    if (setupHash) throw new InputError('Complete server setup first.')
    if (current.settings.registration === 'closed') throw new InputError('Registration is closed.')
    if (current.settings.registration === 'open') return
    const hash = digest(invite ?? '').toString('hex')
    const match = valid().find((i) => i.hash === hash)
    if (!match) throw new InputError('Enter a valid, unused invitation code.')
    return match.id
  }
  function checkSetup(value: string) {
    if (!setupHash || existsSync(adminFile) || existsSync(file))
      throw new InputError('Setup is already complete.')
    if (!timingSafeEqual(setupHash, digest(value)))
      throw new InputError('Check the setup code on your server.')
  }
  return {
    path,
    byName,
    get,
    check,
    adminSettings,
    names: () => new Map(current.users.map((u) => [u.username, u.id])),
    access: () => ({
      setupRequired: !!setupHash,
      registration: setupHash ? ('closed' as const) : current.settings.registration,
      demoAvailable: !setupHash && current.settings.demo,
    }),
    async setup(name: string, password: string, value: string, settings: ServerSettings) {
      checkSetup(value)
      const credentials = await derive(password)
      // No await between the second check and publishing both files.
      checkSetup(value)
      const member = { id: 'admin', username: name }
      const store = openStore(dir, password, credentials)
      try {
        write({ ...current, settings, users: [member] })
      } catch (error) {
        store.close()
        rmSync(adminFile, { force: true })
        throw error
      }
      setupHash = undefined
      rmSync(setupFile, { force: true })
      return { member, store }
    },
    configure(settings: ServerSettings) {
      write({ ...current, settings, invites: settings.registration === 'invite' ? valid() : [] })
      return adminSettings()
    },
    invite() {
      if (current.settings.registration !== 'invite')
        throw new InputError('Enable invite-only registration first.')
      const invites = valid()
      if (invites.length >= 100) throw new InputError('Revoke an active invitation first.')
      const value = code(),
        entry = { id: randomUUID(), hash: digest(value).toString('hex'), expires: Date.now() + 7 * 86400000 }
      write({ ...current, invites: [...invites, entry] })
      return { ...adminSettings(), code: value, id: entry.id }
    },
    revoke(id: string) {
      write({ ...current, invites: valid().filter((i) => i.id !== id) })
      return adminSettings()
    },
    async register(name: string, password: string, invite?: string) {
      permitted(invite)
      check(name)
      const credentials = await derive(password)
      const member = { id: randomUUID(), username: name }
      // Re-read policy after hashing. A code can be revoked or consumed
      // while a second registration is waiting for its key.
      const used = permitted(invite)
      check(name)
      const store = openStore(path(member.id), password, credentials)
      try {
        write({
          ...current,
          invites: valid().filter((i) => i.id !== used),
          users: [...current.users, member],
        })
      } catch (error) {
        store.close()
        rmSync(path(member.id), { recursive: true, force: true })
        throw error
      }
      return { member, store }
    },
    rename(id: string, name: string) {
      check(name, id)
      get(id)
      write({ ...current, users: current.users.map((u) => (u.id === id ? { id, username: name } : u)) })
    },
    remove(id: string) {
      if (id === 'admin') throw new InputError('The administrator cannot be deleted.')
      get(id)
      write({ ...current, users: current.users.filter((u) => u.id !== id) })
      rmSync(path(id), { recursive: true, force: true })
    },
  }
}
export type Directory = ReturnType<typeof directory>
