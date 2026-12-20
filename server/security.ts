import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { TOTP, Secret } from 'otpauth'
import QRCode from 'qrcode'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server'
import type { FastifyRequest } from 'fastify'
import { InputError } from './addresses.ts'
import type { Profile, Factor } from './store.ts'
import type { Member } from './directory.ts'
import { z } from 'zod'

export const token = () => randomBytes(32).toString('base64url')
const label = z.string().trim().min(1).max(52)
export const proofFields = z.object({
  password: z.string().max(512),
  challenge: z.string().max(128).optional(),
  code: z.string().trim().max(60).optional(),
  assertion: z.custom<AuthenticationResponseJSON>((v) => !!v && typeof v === 'object').optional(),
})
export type Proof = z.infer<typeof proofFields>
export const beginFields = z
  .object({ kind: z.enum(['totp', 'passkey']), name: label, ticket: z.string() })
  .strict()
export const finishFields = z
  .object({
    setup: z.string(),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    credential: z.custom<RegistrationResponseJSON>((v) => !!v && typeof v === 'object').optional(),
  })
  .strict()

// A configured origin pins the relying party behind a proxy. Otherwise only
// accept a same-host HTTPS origin (or localhost during local development).
function site(req: FastifyRequest) {
  const raw = req.headers.origin
  if (!raw) return
  try {
    const url = new URL(raw)
    const configured = process.env.FOLIODOCK_ORIGIN
    if (
      url.origin !== raw ||
      (configured ? new URL(configured).origin !== raw : url.host !== req.headers.host?.toLowerCase())
    )
      return
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) return
    if (url.hostname !== 'localhost' && (!url.hostname.includes('.') || /^[0-9.]+$/.test(url.hostname)))
      return
    return { origin: url.origin, rpID: url.hostname }
  } catch {
    return
  }
}
type Site = NonNullable<ReturnType<typeof site>>
type Passkey = Extract<Factor, { kind: 'passkey' }>
const passkeys = (profile: Profile) => profile.factors.filter((f): f is Passkey => f.kind === 'passkey')
const devices = (profile: Profile, rpID: string) =>
  passkeys(profile)
    .filter((f) => f.rpID === rpID)
    .map((f) => ({ id: f.credentialId }))
export const expires = () => Date.now() + 3 * 60_000
export type Challenge = {
  uid: string
  sid?: string
  until: number
  revision?: string
  site?: Site
  web?: string
}
export async function challenge(req: FastifyRequest, uid: string, profile: Profile, sid?: string) {
  const rp = site(req)
  const allowed = rp ? devices(profile, rp.rpID) : []
  const options =
    rp && allowed.length
      ? await generateAuthenticationOptions({
          rpID: rp.rpID,
          allowCredentials: allowed,
          userVerification: 'required',
          timeout: 120000,
        })
      : undefined
  const publicData = {
    mfa: true,
    challenge: token(),
    options,
    totp: profile.factors.some((f) => f.kind === 'totp'),
    backup: !!profile.recovery?.length,
  }
  const saved: Challenge = {
    uid,
    sid,
    until: expires(),
    revision: profile.revision,
    site: rp,
    web: options?.challenge,
  }
  return { publicData, saved }
}
const totp = (secret: string, username = 'FolioDock') =>
  new TOTP({
    issuer: 'FolioDock',
    label: username,
    secret: Secret.fromBase32(secret),
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  })
function step(secret: string, code: string) {
  const timestamp = Date.now()
  const delta = totp(secret).validate({ token: code, timestamp, window: 1 })
  return delta == null ? -1 : Math.floor(timestamp / 30000) + delta
}
export const digestCode = (code: string) =>
  createHash('sha256').update(code.replaceAll('-', '').toLowerCase()).digest('hex')
export function recoveryCodes() {
  return Array.from({ length: 8 }, () => randomBytes(16).toString('hex').match(/.{4}/g)!.join('-'))
}

export async function checkProof(
  req: FastifyRequest,
  profile: Profile,
  saved: Challenge,
  proof: Proof,
): Promise<Profile | undefined> {
  if (saved.until <= Date.now() || saved.revision !== profile.revision) return
  const { code, assertion } = proof
  if (code && /^\d{6}$/.test(code)) {
    for (const f of profile.factors) {
      if (f.kind !== 'totp') continue
      const current = step(f.secret, code)
      if (current > f.lastStep)
        return {
          ...profile,
          factors: profile.factors.map((item) => (item === f ? { ...f, lastStep: current } : item)),
        }
    }
  } else if (code && profile.recovery?.includes(digestCode(code))) {
    return { ...profile, recovery: profile.recovery.filter((hash) => hash !== digestCode(code)) }
  } else if (assertion && saved.web && saved.site && site(req)?.origin === saved.site.origin) {
    const rp = saved.site
    const f = passkeys(profile).find((k) => k.credentialId === assertion.id && k.rpID === rp.rpID)
    if (!f) return
    try {
      const result = await verifyAuthenticationResponse({
        response: assertion,
        expectedChallenge: saved.web,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: true,
        credential: {
          id: f.credentialId,
          publicKey: new Uint8Array(Buffer.from(f.publicKey, 'base64url')),
          counter: f.counter,
        },
      })
      if (result.verified)
        return {
          ...profile,
          factors: profile.factors.map((item) =>
            item === f ? { ...f, counter: result.authenticationInfo.newCounter } : item,
          ),
        }
    } catch {
      return
    }
  }
}

export type Setup = { id: string; name: string; until: number; revision?: string } & (
  { kind: 'totp'; secret: string } | { kind: 'passkey'; web: string; site: Site }
)
export async function begin(
  req: FastifyRequest,
  member: Member,
  profile: Profile,
  fields: z.infer<typeof beginFields>,
) {
  if (profile.factors.length >= 16) throw new InputError('Remove a method before adding another.')
  if (profile.factors.some((f) => f.name.toLowerCase() === fields.name.toLowerCase()))
    throw new InputError('Choose a different method name.')
  const base = { id: token(), name: fields.name, until: expires(), revision: profile.revision }
  if (fields.kind === 'totp') {
    const secret = new Secret({ size: 20 }).base32
    const qr = await QRCode.toDataURL(totp(secret, member.username).toString(), { margin: 2, width: 240 })
    return {
      saved: { ...base, kind: 'totp', secret } satisfies Setup,
      publicData: { setup: base.id, secret, qr },
    }
  }
  const rp = site(req)
  if (!rp) throw new InputError('Passkeys need the configured HTTPS address or http://localhost.')
  const options = await generateRegistrationOptions({
    rpName: 'FolioDock',
    rpID: rp.rpID,
    userName: member.username,
    userID: new TextEncoder().encode(member.id),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    excludeCredentials: devices(profile, rp.rpID),
    attestationType: 'none',
    timeout: 120000,
  })
  return {
    saved: { ...base, kind: 'passkey', web: options.challenge, site: rp } satisfies Setup,
    publicData: { setup: base.id, options },
  }
}

export async function finish(
  req: FastifyRequest,
  profile: Profile,
  setup: Setup,
  input: z.infer<typeof finishFields>,
): Promise<Factor> {
  if (setup.id !== input.setup || setup.until <= Date.now() || setup.revision !== profile.revision)
    throw new InputError('Setup expired. Start again.')
  const base = { id: randomUUID(), name: setup.name }
  if (setup.kind === 'totp') {
    const lastStep = input.code ? step(setup.secret, input.code) : -1
    if (lastStep < 0) throw new InputError('Incorrect code. Check the time on your device and try again.')
    return { ...base, kind: 'totp', secret: setup.secret, lastStep }
  }
  const { site: rp } = setup
  if (input.credential && site(req)?.origin === rp.origin) {
    try {
      const result = await verifyRegistrationResponse({
        response: input.credential,
        expectedChallenge: setup.web,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: true,
      })
      if (result.verified) {
        const c = result.registrationInfo.credential
        if (!passkeys(profile).some((f) => f.credentialId === c.id))
          return {
            ...base,
            kind: 'passkey',
            credentialId: c.id,
            publicKey: Buffer.from(c.publicKey).toString('base64url'),
            counter: c.counter,
            rpID: rp.rpID,
          }
      }
    } catch {
      /* Return the same error for invalid registrations. */
    }
  }
  throw new InputError('Passkey registration failed. Start again from your usual address.')
}
