import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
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
const index = z.object({
  version: z.literal(1),
  configured: z.boolean(),
  users: z.array(z.object({ id: z.union([z.literal('admin'), z.string().uuid()]), username })),
})
type Index = z.infer<typeof index>
export type Member = Index['users'][number]

// Only the directory is needed while logged out. Each account's portfolios,
// avatar and MFA secrets are inside its own password-encrypted library.
export function directory(dir: string, bootstrapPassword?: string) {
  const file = join(dir, 'users.json')
  const path = (id: string) => (id === 'admin' ? dir : join(dir, 'users', id))
  let current: Index
  function write(next: Index) {
    writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 })
    renameSync(file + '.tmp', file)
    current = next
  }
  if (existsSync(file)) {
    current = index.parse(JSON.parse(readFileSync(file, 'utf8')))
    if (!current.users.some((u) => u.id === 'admin') || !existsSync(join(dir, 'portfolio.enc')))
      throw Error('Missing administrator data. Restore the full FolioDock volume.')
  } else {
    // The legacy file stays in place. A bad bootstrap password cannot replace it.
    if (existsSync(join(dir, 'users'))) throw Error('Missing users.json. Restore the full FolioDock volume.')
    const admin = openStore(dir, bootstrapPassword)
    write({ version: 1, configured: admin.configured(), users: [{ id: 'admin', username: 'admin' }] })
    admin.close()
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
  return {
    path,
    byName,
    get,
    check,
    names: () => new Map(current.users.map((u) => [u.username, u.id])),
    configured: () => current.configured,
    markConfigured() {
      if (!current.configured) write({ ...current, configured: true })
    },
    async register(name: string, password: string) {
      check(name)
      const credentials = await derive(password)
      const member = { id: randomUUID(), username: name }
      check(name)
      const store = openStore(path(member.id), password, credentials)
      try {
        write({ ...current, configured: true, users: [...current.users, member] })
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
      // IDs are server-generated, never usernames. A later registration always
      // gets a fresh directory, even if it reuses a deleted username.
      write({ ...current, users: current.users.filter((u) => u.id !== id) })
      rmSync(path(id), { recursive: true, force: true })
    },
  }
}
export type Directory = ReturnType<typeof directory>
