import { inviteLink } from './invitations.ts'
import { useState, useEffect, useRef } from 'react'
import { Ban, Check, Copy, FlaskConical, KeyRound, Link2, Network, Trash2, UserPlus } from 'lucide-react'
import type { ServerSettings, ServerView } from '../shared/identity.ts'
import {
  AccessForm,
  ErrorText,
  Name,
  Password,
  newPassword,
  usernameHint,
  message,
  type Verify,
} from './account.tsx'
import { useUI, request } from './context.ts'

const modes = [
  { mode: 'open', icon: UserPlus, name: 'Open', hint: 'Anyone with access can sign up.' },
  { mode: 'invite', icon: KeyRound, name: 'Invite only', hint: 'Require a single-use invitation code.' },
  { mode: 'closed', icon: Ban, name: 'Closed', hint: 'Only existing users can sign in.' },
] as const
function Policy({ value, change }: { value: ServerSettings; change: (next: ServerSettings) => void }) {
  return (
    <div className="policy">
      <h3>New registrations</h3>
      <div role="group" aria-label="Registration policy">
        {modes.map(({ mode, name, icon: Icon, hint }) => (
          <button
            type="button"
            key={mode}
            aria-label={name}
            aria-pressed={value.registration === mode}
            onClick={() => change({ ...value, registration: mode })}
          >
            <Icon />
            <span>
              <b>{name}</b>
              <small>{hint}</small>
            </span>
            {mode === value.registration && <Check />}
          </button>
        ))}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value.demo}
        aria-label="Display demo portfolio"
        onClick={() => change({ ...value, demo: !value.demo })}
      >
        <FlaskConical />
        <span>
          <b>Display demo portfolio</b>
          <small>
            {value.demo ? 'Visitors see sample balances first.' : 'Visitors go straight to sign-in.'}
          </small>
        </span>
        <i />
      </button>
    </div>
  )
}
export function SetupWizard() {
  const { accept, go } = useUI()
  const [second, step] = useState(false)
  const [name, rename] = useState('admin')
  const [settings, configure] = useState<ServerSettings>({ registration: 'open', demo: false })
  const [error, report] = useState('')
  const [busy, pending] = useState(false)
  return (
    <div className="login-flow server-setup">
      <div className="progress-pair">
        <span />
        <span className={second ? 'finished' : ''} />
      </div>
      <small>Server setup · {second ? '2' : '1'} of 2</small>
      <h1 id="lock-title">{second ? 'Choose who can join' : 'Create your admin account'}</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          const f = new FormData(e.currentTarget),
            password = String(f.get('password'))
          report('')
          try {
            newPassword(password, String(f.get('confirm')))
            if (!second) {
              step(true)
              return
            }
            pending(true)
            const view = await request('setup', {
              username: name,
              code: f.get('setupCode'),
              password,
              settings,
            })
            go('overview')
            accept(view)
          } catch (e) {
            step(false)
            report(message(e))
          } finally {
            pending(false)
          }
        }}
      >
        <div className="setup-fields" hidden={second}>
          <p>Get the one-time setup code from your server.</p>
          <code>
            docker compose exec foliodock cat <span>/data/setup-code</span>
          </code>
          <details>
            <summary>Using Docker run?</summary>
            <code>
              docker exec foliodock cat <span>/data/setup-code</span>
            </code>
          </details>
          <label>
            Setup code
            <input
              name="setupCode"
              required
              maxLength={80}
              autoComplete="off"
              placeholder="Paste the code from Docker"
            />
          </label>
          <Name value={name} change={rename} />
          <small className="hint">{usernameHint}</small>
          <Password fresh />
          <Password fresh title="Confirm password" name="confirm" />
          <small className="hint">
            Your password encrypts your portfolios. Save it somewhere safe. There is no password reset.
          </small>
        </div>
        {second && (
          <>
            <p>Change these options later in Server Settings.</p>
            <Policy value={settings} change={configure} />
          </>
        )}
        <ErrorText error={error} />
        <button className="primary full" disabled={busy}>
          {busy ? 'Saving…' : second ? 'Finish setup' : 'Continue'}
        </button>
        {second && (
          <button type="button" className="secondary" disabled={busy} onClick={() => step(false)}>
            Back
          </button>
        )}
      </form>
    </div>
  )
}
const policies = (data: ServerSettings): ServerSettings => ({
  registration: data.registration,
  demo: data.demo,
})
type Issued = { id: string; code: string; link: string }
function InvitationResult({ issued, done }: { issued: Issued; done: () => void }) {
  const field = useRef<HTMLInputElement>(null)
  const [feedback, show] = useState('')
  async function copy(link: boolean) {
    try {
      await navigator.clipboard.writeText(link ? issued.link : issued.code)
      show(link ? 'Invite link copied' : 'Invitation code copied')
    } catch {
      if (link) {
        field.current?.focus()
        field.current?.select()
      }
      show(
        link
          ? 'Link selected. Use your device’s Copy command.'
          : 'Select the code above and copy it manually.',
      )
    }
  }
  return (
    <div className="invite-result">
      <b>Invitation {issued.id.slice(0, 8)}</b>
      <small>Share the link or code privately. Both expire in seven days and work for one signup.</small>
      <input
        ref={field}
        aria-label="Invite link"
        readOnly
        value={issued.link}
        onFocus={(e) => e.currentTarget.select()}
      />
      <button className="primary full" onClick={() => copy(true)}>
        <Link2 size={16} />
        Copy invite link
      </button>
      <code>{issued.code}</code>
      <div>
        <button className="secondary" onClick={() => copy(false)}>
          <Copy size={15} />
          Copy code
        </button>
        <button className="secondary" onClick={done}>
          Done
        </button>
      </div>
      <small role="status">{feedback || 'Save it before closing. You won’t see it again.'}</small>
    </div>
  )
}
export function ServerPanel() {
  const { data, notify } = useUI()
  const [current, setCurrent] = useState<ServerView>()
  const [settings, setSettings] = useState<ServerSettings>()
  const [error, report] = useState('')
  const [issued, setCode] = useState<Issued>()
  const [proof, verify] = useState<Verify>()
  const admin = data.user?.admin
  useEffect(() => {
    if (!admin) return
    let mounted = true
    request('server', undefined, data.portfolioId)
      .then((result) => {
        if (mounted) {
          setCurrent(result)
          setSettings(policies(result))
        }
      })
      .catch((e) => {
        if (mounted) report(message(e))
      })
    return () => {
      mounted = false
    }
  }, [admin, data.portfolioId])
  if (!admin) return null
  if (proof) return <AccessForm verify={proof} />
  if (!settings || !current) return error ? <ErrorText error={error} /> : <p>Loading settings…</p>
  const dirty = settings.registration !== current.registration || settings.demo !== current.demo
  function change(action: 'save' | 'invite' | 'revoke', id?: string) {
    verify({
      title:
        action === 'save'
          ? 'Save server settings'
          : action === 'invite'
            ? 'Generate invitation'
            : 'Revoke invitation?',
      cancel: () => verify(undefined),
      action: async (ticket) => {
        const result = await request(
          'server',
          { ticket, action, id, settings: action === 'save' ? settings : undefined },
          data.portfolioId,
        )
        const { code, id: created, inviteOrigin, ...state } = result
        setCurrent(state)
        setSettings(policies(state))
        if (code) setCode({ id: created, code, link: inviteLink(code, inviteOrigin) })
        else if (issued && !state.invites.some((row: { id: string }) => row.id === issued.id))
          setCode(undefined)
        verify(undefined)
        notify(
          action === 'save'
            ? 'Server settings saved'
            : action === 'invite'
              ? 'Invitation created'
              : 'Invitation revoked',
        )
      },
    })
  }
  return (
    <div className="options server-panel">
      <Policy value={settings} change={setSettings} />
      {current.invites.length > 0 && settings.registration !== 'invite' && (
        <p className="caution">Saving will revoke all outstanding invitations.</p>
      )}
      <button className="primary full" disabled={!dirty} onClick={() => change('save')}>
        Save server settings
      </button>
      {settings.registration === 'invite' && (
        <div className="invites">
          <h3>Invitations</h3>
          {!issued && (
            <p>
              Invitations work once and expire after seven days.{' '}
              {dirty ? 'Save settings first.' : 'Share the link or code privately.'}
            </p>
          )}
          {issued ? (
            <InvitationResult issued={issued} done={() => setCode(undefined)} />
          ) : (
            <button className="secondary full" disabled={dirty} onClick={() => change('invite')}>
              <KeyRound size={16} /> Generate invite code
            </button>
          )}
          {current.invites.map((item) => (
            <div className="invite-row" key={item.id}>
              <div>
                <b>Invitation {item.id.slice(0, 8)}</b>
                <small>Expires {new Date(item.expires).toLocaleString()}</small>
              </div>
              <button
                className="icon"
                disabled={dirty}
                aria-label={'Revoke ' + item.id.slice(0, 8)}
                onClick={() => change('revoke', item.id)}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      <ErrorText error={error} />
    </div>
  )
}
export function ProxySettings() {
  const { data, save } = useUI()
  const proxy = data.user?.proxy
  const [edit, setEdit] = useState(!proxy)
  const [proof, verify] = useState<Verify>()
  const [testing, working] = useState(false)
  const [error, report] = useState('')
  const [tested, success] = useState(false)
  function update(value: { url: string; username: string; password: string } | null) {
    verify({
      title: value ? 'Use this proxy for all portfolios?' : 'Return to a direct connection?',
      cancel: () => verify(undefined),
      action: async (ticket) => {
        await save('account/proxy', { ticket, proxy: value }, value ? 'Proxy saved' : 'Proxy removed')
        verify(undefined)
        setEdit(!value)
        success(false)
        report('')
      },
    })
  }
  if (proof) return <AccessForm verify={proof} />
  return (
    <div className="options proxy-panel">
      <div className="proxy-summary">
        <Network size={20} />
        <div>
          <b>{proxy ? 'Proxy enabled' : 'Direct connection'}</b>
          <small>
            {proxy ? proxy.url + (proxy.authenticated ? ' · Authenticated' : '') : 'No proxy configured'}
          </small>
        </div>
      </div>
      <p>
        Route wallet, exchange, price, live feed and artwork requests for all your portfolios through one
        proxy. Requests stop if the proxy fails. Changing it signs out your other sessions.
      </p>
      {edit ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            update({
              url: String(f.get('url')),
              username: String(f.get('username')),
              password: String(f.get('password')),
            })
          }}
        >
          <label>
            Proxy URL
            <input
              type="url"
              name="url"
              placeholder="https://proxy.example.com:8443"
              required
              defaultValue={proxy?.url}
              maxLength={512}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <p>
            Use a trusted HTTP or HTTPS proxy with CONNECT support. Private addresses require approval in the
            server configuration.
          </p>
          <label>
            Proxy username
            <input name="username" placeholder="Optional" autoComplete="off" maxLength={256} />
          </label>
          <label>
            Proxy password
            <input
              name="password"
              type="password"
              placeholder="Optional"
              autoComplete="new-password"
              maxLength={512}
            />
          </label>
          <small className="hint">
            {proxy?.authenticated ? 'Re-enter credentials or leave both fields empty to clear them. ' : ''}Use
            HTTPS to protect proxy credentials in transit.
          </small>
          <button className="primary">Save proxy</button>
          {proxy && (
            <button className="secondary" type="button" onClick={() => setEdit(false)}>
              Cancel
            </button>
          )}
        </form>
      ) : (
        <>
          <button
            className="primary"
            disabled={testing}
            onClick={async () => {
              report('')
              success(false)
              working(true)
              try {
                await request('account/proxy/test', {}, data.portfolioId)
                success(true)
              } catch (e) {
                report(message(e))
              } finally {
                working(false)
              }
            }}
          >
            {testing ? 'Checking…' : 'Test proxy'}
          </button>
          {tested && (
            <p role="status" className="up">
              Connected to Kraken through your proxy.
            </p>
          )}
          <button
            className="secondary"
            disabled={testing}
            onClick={() => {
              setEdit(true)
              report('')
            }}
          >
            Edit proxy
          </button>
          <button className="secondary" disabled={testing} onClick={() => update(null)}>
            Remove proxy
          </button>
        </>
      )}
      <ErrorText error={error} />
    </div>
  )
}
