import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  BadgeCheck,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  Image as ImageIcon,
  KeyRound,
  LockKeyhole,
  LogOut,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserRound,
  UsersRound,
  Server,
  Network,
} from 'lucide-react'
import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialRequestOptionsJSON,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser'
import { emojis, type UserView, type Avatar, type ArtworkChoice, type Method } from '../shared/identity.ts'
import { type Modal, request, useUI } from './context.ts'

export const message = (err: unknown) =>
  err instanceof Error ? err.message : 'Something went wrong. Try again.'
export const usernameHint =
  'Use 3–32 letters, numbers, dots, hyphens or underscores. Start with a letter or number.'
export const newPassword = (a: string, b: string) => {
  if (a !== b) throw new Error('Passwords do not match.')
  if (a.length < 12 || !a.trim()) throw new Error('Use at least 12 characters.')
}
export function Password({
  title = 'Password',
  name = 'password',
  fresh = false,
}: {
  title?: string
  name?: string
  fresh?: boolean
}) {
  const [visible, show] = useState(false)
  return (
    <label>
      {title}
      <span className="secret-input">
        <input
          type={visible ? 'text' : 'password'}
          aria-label={title}
          name={name}
          autoComplete={fresh ? 'new-password' : 'current-password'}
          minLength={fresh ? 12 : undefined}
          maxLength={512}
          placeholder={fresh ? 'At least 12 characters' : 'Enter your password'}
          required
        />
        <button
          type="button"
          className="bare"
          onClick={() => show(!visible)}
          aria-label={(visible ? 'Hide ' : 'Show ') + title.toLowerCase()}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </span>
    </label>
  )
}
export function ErrorText({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="down">
      {error}
    </p>
  ) : null
}
export function Name({ value, change }: { value: string; change: (name: string) => void }) {
  return (
    <label>
      Username
      <input
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="Your username"
        value={value}
        onChange={(e) => change(e.target.value)}
        required
        minLength={3}
        maxLength={32}
        pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,31}"
        title={usernameHint}
      />
    </label>
  )
}
type Step = {
  challenge: string
  totp: boolean
  backup: boolean
  options?: PublicKeyCredentialRequestOptionsJSON
  password: string
}
export type Verify = { title: string; action: (ticket: string) => Promise<void>; cancel: () => void }
export function AccessForm({
  next,
  signup = false,
  invitation,
  modal = false,
  verify,
}: {
  next?: Modal
  signup?: boolean
  invitation?: string
  modal?: boolean
  verify?: Verify
}) {
  const { accept, open, go, data, access } = useUI()
  const [register, setCreating] = useState(signup)
  const creating = register && access.registration !== 'closed'
  const [username, setUsername] = useState(verify ? data.user!.username : '')
  const [step, setStep] = useState<Step>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const cancel = useRef<AbortController | null>(null)
  useEffect(() => () => cancel.current?.abort(), [])
  async function submit(f?: FormData, passkey = false) {
    if (pending) return
    setPending(true)
    setError('')
    let checking = false
    try {
      const password = step?.password ?? String(f?.get('password') ?? '')
      if (creating) newPassword(password, String(f?.get('confirm')))
      const controller = new AbortController()
      cancel.current = controller
      const assertion =
        passkey && step?.options ? await startAuthentication({ optionsJSON: step.options }) : undefined
      if (controller.signal.aborted) return
      checking = !!step
      const result = await request(
        verify ? 'account/verify' : creating ? 'register' : 'login',
        {
          username: username.trim(),
          ...(creating && access.registration === 'invite' ? { invite: f?.get('invite') } : {}),
          password,
          ...(step
            ? { challenge: step.challenge, ...(passkey ? { assertion } : { code: f?.get('code') }) }
            : {}),
        },
        verify ? data.portfolioId : undefined,
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (result.mfa) {
        setStep({ ...result, password })
        return
      }
      setStep(undefined)
      if (verify) await verify.action(result.ticket)
      else {
        accept(result)
        if (location.hash.startsWith('#account/')) go('overview')
        open(next ?? null)
      }
    } catch (e) {
      if (checking) setStep(undefined)
      setError(
        e instanceof Error && e.name === 'NotAllowedError'
          ? 'The passkey request was canceled. Try again.'
          : message(e),
      )
    } finally {
      setPending(false)
    }
  }
  const heading = step
    ? 'Verify your identity'
    : creating
      ? 'Create account'
      : verify
        ? 'Confirm your identity'
        : 'Sign in'
  return (
    <div className="login-flow">
      {!modal && !verify ? <h1 id="lock-title">{heading}</h1> : <h3>{verify?.title ?? heading}</h3>}
      {step ? (
        <form
          key="factor"
          onSubmit={(e) => {
            e.preventDefault()
            void submit(new FormData(e.currentTarget))
          }}
        >
          <p>
            Complete sign-in for <b>{username}</b> using a saved method.
          </p>
          {step.options && (
            <button
              type="button"
              className="primary"
              disabled={pending}
              onClick={() => submit(undefined, true)}
            >
              <Fingerprint size={18} /> Use a passkey
            </button>
          )}
          {!step.options && !step.totp && (
            <p>Open FolioDock at the HTTPS address or localhost where you registered your passkey.</p>
          )}
          {(step.totp || step.backup) && (
            <>
              <label>
                {step.totp
                  ? step.backup
                    ? 'Authenticator or recovery code'
                    : 'Authenticator code'
                  : 'Recovery code'}
                <input
                  name="code"
                  placeholder={step.totp ? '6-digit code' : 'Single-use code'}
                  maxLength={60}
                  autoComplete="one-time-code"
                  autoFocus
                  inputMode={step.backup ? 'text' : 'numeric'}
                  required
                />
              </label>
              <button className={step.options ? 'secondary' : 'primary'} disabled={pending}>
                Verify code
              </button>
            </>
          )}
          <ErrorText error={error} />
          <button
            type="button"
            className="link"
            disabled={pending}
            onClick={() => {
              setStep(undefined)
              setError('')
            }}
          >
            Back
          </button>
        </form>
      ) : (
        <form
          key={String(creating)}
          onSubmit={(e) => {
            e.preventDefault()
            void submit(new FormData(e.currentTarget))
          }}
        >
          <p>
            {verify
              ? 'Enter your password to continue as ' + username + '.'
              : creating
                ? 'Your password encrypts all your portfolios. No one can reset it for you.'
                : 'Access your encrypted portfolios.'}
          </p>
          {!verify ? (
            <Name value={username} change={setUsername} />
          ) : (
            <input type="hidden" autoComplete="username" value={username} />
          )}
          {creating && <small className="hint">{usernameHint}</small>}
          {creating && access.registration === 'invite' && (
            <label>
              Invitation code
              <input
                name="invite"
                defaultValue={invitation}
                required
                autoComplete="off"
                placeholder="Code from the administrator"
                maxLength={80}
              />
            </label>
          )}
          <Password fresh={creating} title={verify ? 'Current password' : 'Password'} />
          {creating && <Password fresh title="Confirm password" name="confirm" />}
          <ErrorText error={error} />
          <button type="submit" className="primary full" disabled={pending}>
            {pending ? 'Please wait…' : creating ? 'Create account' : verify ? 'Continue' : 'Sign in'}
          </button>
          {verify ? (
            <button className="secondary" disabled={pending} type="button" onClick={verify.cancel}>
              Cancel
            </button>
          ) : (
            <>
              {access.registration === 'closed' ? (
                <p className="register-toggle">New registrations are closed.</p>
              ) : (
                <p className="register-toggle">
                  {creating
                    ? 'Already have an account?'
                    : access.registration === 'invite'
                      ? 'Have an invitation?'
                      : 'New to FolioDock?'}{' '}
                  <button
                    className="link"
                    disabled={pending}
                    type="button"
                    onClick={() => {
                      setCreating(!creating)
                      setError('')
                    }}
                  >
                    {creating ? 'Sign in' : 'Create account'}
                  </button>
                </p>
              )}
            </>
          )}
        </form>
      )}
    </div>
  )
}

function Picture({ avatar }: { avatar: Avatar }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className="user-pic" aria-hidden="true">
      {'emoji' in avatar ? (
        avatar.emoji
      ) : broken ? (
        <ImageIcon size={18} />
      ) : (
        <img src={'/api/account/art/' + avatar.nft} alt="" loading="lazy" onError={() => setBroken(true)} />
      )}
    </span>
  )
}
export function UserMenu({ user }: { user: UserView }) {
  const { open } = useUI()
  const [expanded, setExpanded] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!expanded) return
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setExpanded(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpanded(false)
        root.current?.querySelector('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [expanded])
  const choose = (kind: 'profile' | 'security' | 'users' | 'logout' | 'server' | 'proxy') => {
    setExpanded(false)
    open({ kind })
  }
  return (
    <div className="user-area" ref={root}>
      <button
        className="user-trigger"
        aria-expanded={expanded}
        aria-label={'Account menu for ' + user.username}
        title={user.username}
        onClick={() => setExpanded(!expanded)}
      >
        <Picture key={JSON.stringify(user.avatar)} avatar={user.avatar} />
        <b>{user.username}</b>
        <ChevronDown size={14} />
      </button>
      {expanded && (
        <div className="user-menu panel">
          <div>
            <Picture avatar={user.avatar} />
            <b>{user.username}</b>
          </div>
          <button onClick={() => choose('profile')}>
            <UserRound />
            Profile Settings
          </button>
          <button onClick={() => choose('security')}>
            <ShieldCheck />
            Security Settings
          </button>
          <button onClick={() => choose('proxy')}>
            <Network />
            Proxy Settings
          </button>
          {user.admin && (
            <button onClick={() => choose('server')}>
              <Server />
              Server Settings
            </button>
          )}
          {user.admin && (
            <button onClick={() => choose('users')}>
              <UsersRound />
              Users
            </button>
          )}
          <button onClick={() => choose('logout')}>
            <LogOut />
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}
function useList<T>(url: string) {
  const { data } = useUI()
  const [rows, setRows] = useState<T[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    request(url, undefined, data.portfolioId)
      .then((result) => {
        if (current) setRows(result.users ?? result)
      })
      .catch((e) => {
        if (current) setError(message(e))
      })
    return () => {
      current = false
    }
  }, [url, data.portfolioId])
  return { rows, setRows, error }
}
export function ProfileSettings() {
  const { data, save, open } = useUI()
  const user = data.user!
  const [name, setName] = useState(user.username)
  const [pic, choose] = useState(user.avatar)
  const [nfts, setNfts] = useState('nft' in pic)
  const { rows, error: loadingError } = useList<ArtworkChoice>('account/nfts')
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function update(ticket?: string) {
    await save('account/profile', { username: name, avatar: pic, ticket }, 'Profile updated')
    open(null)
  }
  if (confirm)
    return (
      <AccessForm
        verify={{ title: 'Change username to ' + name, action: update, cancel: () => setConfirm(false) }}
      />
    )
  return (
    <form
      className="profile-form"
      onSubmit={async (e) => {
        e.preventDefault()
        if (user.username !== name) {
          setConfirm(true)
          return
        }
        setBusy(true)
        try {
          await update()
        } catch (e) {
          setError(message(e))
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className="profile-preview">
        <Picture key={JSON.stringify(pic)} avatar={pic} />
        <div>
          <b>{name || user.username}</b>
          <small>Across all your portfolios</small>
        </div>
      </div>
      <Name value={name} change={setName} />
      <small className="hint">{usernameHint}</small>
      <div className="picture-tabs">
        <button type="button" aria-pressed={!nfts} onClick={() => setNfts(false)}>
          Emoji
        </button>
        <button type="button" aria-pressed={nfts} onClick={() => setNfts(true)}>
          My NFTs
        </button>
      </div>
      {nfts ? (
        <>
          <div className="picture-grid nft-picker">
            {rows?.map((item) => (
              <button
                key={item.nft}
                type="button"
                title={item.name + ' · ' + item.portfolio}
                aria-label={item.name + ' · ' + item.portfolio}
                aria-pressed={'nft' in pic && pic.nft === item.nft}
                onClick={() => choose({ nft: item.nft })}
              >
                <Picture avatar={item} />
              </button>
            ))}
          </div>
          <p className="hint">
            {loadingError ||
              (!rows
                ? 'Looking for artwork…'
                : !rows.length
                  ? 'No eligible artwork. Enable Show NFT artwork in portfolio Settings and refresh your wallets.'
                  : 'Only NFTs from your wallets with artwork enabled are available. If you no longer hold one, your profile returns to the default emoji.')}
          </p>
        </>
      ) : (
        <div className="picture-grid">
          {emojis.map((emoji) => (
            <button
              type="button"
              key={emoji}
              aria-label={emoji}
              aria-pressed={'emoji' in pic && pic.emoji === emoji}
              onClick={() => choose({ emoji })}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
      <ErrorText error={error} />
      <button className="primary" disabled={busy}>
        Save profile
      </button>
    </form>
  )
}
function Action({
  icon,
  title,
  detail,
  click,
}: {
  icon: ReactNode
  title: string
  detail: string
  click: () => void
}) {
  return (
    <button type="button" className="method" onClick={click}>
      <span>{icon}</span>
      <div>
        <b>{title}</b>
        <small>{detail}</small>
      </div>
      <ChevronRight size={16} />
    </button>
  )
}
type Setup = { setup: string; qr?: string; secret?: string; options?: PublicKeyCredentialCreationOptionsJSON }
export function SecuritySettings() {
  const { data, save, accept, notify } = useUI()
  const user = data.user!
  const [page, setPage] = useState<'list' | 'password' | 'totp' | 'passkey'>('list')
  const [proof, ask] = useState<Verify>()
  const [setup, setSetup] = useState<Setup>()
  const [codes, setCodes] = useState<string[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function reset() {
    setPage('list')
    ask(undefined)
    setError('')
    setSetup(undefined)
    setCodes(undefined)
  }
  function challenge(title: string, action: Verify['action']) {
    ask({ title, action, cancel: reset })
  }
  function remove(m: Method) {
    challenge('Remove ' + m.name + '?', async (ticket) => {
      await save('account/methods/remove', { id: m.id, ticket }, 'Sign-in method removed')
      reset()
    })
  }
  function recovery() {
    challenge('Replace recovery codes', async (ticket) => {
      const result = await request('account/recovery', { ticket }, data.portfolioId)
      accept(result.state)
      ask(undefined)
      setCodes(result.codes)
    })
  }
  if (codes)
    return (
      <div className="options">
        <h3>Save your recovery codes</h3>
        <p>
          These replace your previous codes. Store them somewhere safe. Each one works once with your password
          and will only appear here.
        </p>
        <div className="recovery-codes">
          {codes.map((code) => (
            <code key={code}>{code}</code>
          ))}
        </div>
        {navigator.clipboard && (
          <button
            className="secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(codes.join('\n'))
                notify('Codes copied')
              } catch {
                setError('Select the codes and copy them manually.')
              }
            }}
          >
            <Copy size={16} /> Copy codes
          </button>
        )}
        <ErrorText error={error} />
        <button className="primary" onClick={reset}>
          Done
        </button>
      </div>
    )
  if (proof) return <AccessForm verify={proof} />
  if (setup)
    return (
      <form
        className="setup-form"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          const code = new FormData(e.currentTarget).get('code')
          setBusy(true)
          setError('')
          try {
            const credential = setup.options
              ? await startRegistration({ optionsJSON: setup.options })
              : undefined
            await save(
              'account/methods/finish',
              { setup: setup.setup, ...(credential ? { credential } : { code }) },
              'Sign-in method added',
            )
            reset()
          } catch (e) {
            setError(message(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        {setup.qr ? (
          <>
            <h3>Scan with your authenticator</h3>
            <p>Scan this QR code in your app. Enter the six-digit code to finish setup.</p>
            <img className="qr" alt="Authenticator setup QR code" src={setup.qr} />
            <details>
              <summary>Enter a setup key manually</summary>
              <code>{setup.secret}</code>
            </details>
            <label>
              Authenticator code
              <input
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
              />
            </label>
          </>
        ) : (
          <>
            <h3>Register your passkey</h3>
            <p>Your browser will ask you to verify with a device, security key or password manager.</p>
          </>
        )}
        <ErrorText error={error} />
        <button type="submit" className="primary" disabled={busy}>
          {setup.options ? 'Create passkey' : 'Verify and add'}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={reset}>
          Cancel
        </button>
      </form>
    )
  if (page === 'password')
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget),
            password = String(f.get('new'))
          try {
            newPassword(password, String(f.get('confirm')))
          } catch (e) {
            setError(message(e))
            return
          }
          challenge('Confirm password change', async (ticket) => {
            await save('account/password', { ticket, password }, 'Password changed')
            reset()
          })
        }}
      >
        <h3>Change password</h3>
        <p>
          Your new password will encrypt all your portfolios. Keep it safe. This will sign out your other
          sessions.
        </p>
        <Password name="new" title="New password" fresh />
        <Password name="confirm" title="Confirm new password" fresh />
        <ErrorText error={error} />
        <button type="submit" className="primary">
          Next
        </button>
        <button type="button" className="secondary" onClick={reset}>
          Cancel
        </button>
      </form>
    )
  if (page !== 'list')
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const name = new FormData(e.currentTarget).get('name')
          challenge('Confirm new sign-in method', async (ticket) => {
            const result = await request(
              'account/methods/start',
              { kind: page, name, ticket },
              data.portfolioId,
            )
            ask(undefined)
            setSetup(result)
          })
        }}
      >
        <h3>{page === 'passkey' ? 'Add a passkey' : 'Add an authenticator'}</h3>
        <p>You'll use this after your password. Choose a name so you can identify it later.</p>
        <label>
          Method name
          <input name="name" maxLength={52} placeholder={page === 'passkey' ? 'Laptop' : 'Phone'} required />
        </label>
        <button className="primary">Next</button>
        <button type="button" className="secondary" onClick={reset}>
          Cancel
        </button>
      </form>
    )
  return (
    <div className="options security-panel">
      <Action
        title="Change password"
        detail="Re-encrypt your portfolios"
        icon={<KeyRound />}
        click={() => setPage('password')}
      />
      <div className="mfa-title">
        <ShieldCheck size={17} />
        <b>Two-step verification</b>
        <small>{user.methods.length ? 'On' : 'Off'}</small>
      </div>
      <p>
        Sign in with your password, then use any one of your saved methods. Changes sign out other sessions.
      </p>
      {user.methods.map((m) => (
        <div key={m.id} className="saved-method">
          <BadgeCheck className="up" size={18} />
          <div>
            <b>{m.name}</b>
            <small>{m.kind === 'totp' ? 'Authenticator app' : 'Passkey'}</small>
          </div>
          <button aria-label={'Remove ' + m.name} className="icon" onClick={() => remove(m)}>
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <Action
        title="Add passkey"
        detail="Device unlock or security key"
        icon={<Fingerprint />}
        click={() => setPage('passkey')}
      />
      <Action
        title="Add authenticator"
        detail="Time-based six-digit codes"
        icon={<Smartphone />}
        click={() => setPage('totp')}
      />
      {user.methods.length > 0 && (
        <>
          <Action
            title={user.backups ? 'Replace recovery codes' : 'Generate recovery codes'}
            detail={user.backups ? user.backups + ' unused codes' : 'Save a backup in case you lose a device'}
            icon={<LockKeyhole />}
            click={recovery}
          />
          {!user.backups && (
            <p className="caution">
              Save recovery codes or add another method before signing out. The administrator cannot reset
              your login.
            </p>
          )}
        </>
      )}
    </div>
  )
}
export function Users() {
  const { data } = useUI()
  const { rows, setRows, error } = useList<string>('users')
  const [target, setTarget] = useState<string>()
  const [confirm, setConfirm] = useState(false)
  function reset() {
    setTarget(undefined)
    setConfirm(false)
  }
  if (!data.user?.admin) return null
  if (target && confirm)
    return (
      <AccessForm
        verify={{
          title: 'Permanently delete ' + target + '?',
          cancel: reset,
          action: async (ticket) => {
            const result = await request('users/delete', { username: target, ticket }, data.portfolioId)
            setRows(result.users)
            reset()
          },
        }}
      />
    )
  if (target)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault()
          setConfirm(true)
        }}
      >
        <h3>Delete {target}?</h3>
        <p>
          This permanently deletes their account, portfolios and API keys. They will be signed out
          immediately.
        </p>
        <label>
          Type {target} to confirm
          <input
            autoComplete="off"
            onChange={(e) =>
              e.target.setCustomValidity(e.target.value === target ? '' : 'Enter the exact username.')
            }
            required
          />
        </label>
        <button className="primary destructive">Delete account</button>
        <button type="button" className="secondary" onClick={reset}>
          Cancel
        </button>
      </form>
    )
  return (
    <div className="options users-list">
      <ErrorText error={error} />
      {!rows && !error && <small>Loading usernames…</small>}
      {rows?.map((name) => (
        <div className="row-between" key={name}>
          <b>{name}</b>
          {name !== data.user?.username && (
            <button className="icon" aria-label={'Delete ' + name} onClick={() => setTarget(name)}>
              <Trash2 size={15} />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
