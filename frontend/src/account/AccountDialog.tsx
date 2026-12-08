import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { ApiError } from '../api/client'
import { auth, closeAccount, initials, passwordChecks, passwordStrength, useAccount, useAccountDialog, type Account } from './account'
import './account.css'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const message = (e: unknown) => e instanceof ApiError ? e.message.charAt(0).toUpperCase() + e.message.slice(1) + (/[.!?]$/.test(e.message) ? '' : '.') : 'Something went wrong. Try again.'

/** The account dialog (one for the site, opened from the header's account button or by a page that needs an account). */
export function AccountDialog() {
  const d = useAccountDialog()
  const account = useAccount()
  const ref = useRef<HTMLDialogElement>(null)
  const [closing, setClosing] = useState(false)
  const [view, setView] = useState<'in' | 'new' | 'panel' | 'password' | 'done'>('in')
  const [welcome, setWelcome] = useState<Account | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (d.open && !el.open) { setView(d.mode); setClosing(false); setWelcome(null); el.showModal() }
  }, [d.open, d.mode])

  const close = () => {
    if (!ref.current?.open || closing) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    setClosing(true)
    setTimeout(() => { ref.current?.close(); setClosing(false); closeAccount() }, reduce ? 0 : 180)
  }
  const signedIn = (u: Account) => { setWelcome(u); setView('done'); setTimeout(close, d.reason ? 900 : 1300) }

  return <dialog ref={ref} className="acct" data-closing={closing ? '' : undefined} aria-labelledby="acct-title"
    onCancel={e => { e.preventDefault(); close() }} onClick={e => { if (e.target === ref.current) close() }}>
    <button type="button" className="acct-x" aria-label="Close" onClick={close}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
    </button>
    {view === 'done' && welcome ? <Done user={welcome} reason={d.reason}/>
      : (view === 'panel' || view === 'password') && account.status === 'in' ? <Panel user={account.user!} view={view} setView={setView} close={close}/>
      : <AuthForm mode={view === 'new' ? 'new' : 'in'} setMode={m => setView(m)} reason={d.reason} onSignedIn={signedIn}/>}
  </dialog>
}

function Field({ label, type = 'text', value, onChange, autoComplete, error, valid, hint, reveal, autoFocus, maxLength, force }: {
  label: string; type?: string; value: string; onChange: (v: string) => void; autoComplete?: string; error?: string | null
  valid?: boolean; hint?: ReactNode; reveal?: boolean; autoFocus?: boolean; maxLength?: number
  /** show the field's state without waiting for it to be left (after a submit) */
  force?: boolean
}) {
  const id = useId()
  const [shown, setShown] = useState(false), [caps, setCaps] = useState(false), [touched, setTouched] = useState(false)
  const err = touched || force ? error : null
  return <div className="acct-field" data-error={err ? '' : undefined} data-valid={valid && (touched || force) && !err ? '' : undefined}>
    <label htmlFor={id}>{label}</label>
    <div className="acct-input">
      <input id={id} type={reveal && shown ? 'text' : type} value={value} autoComplete={autoComplete} autoFocus={autoFocus} maxLength={maxLength}
        spellCheck={false} aria-invalid={err ? true : undefined} aria-describedby={err || hint ? id + '-m' : undefined}
        onChange={e => onChange(e.target.value)} onBlur={() => setTouched(true)}
        onKeyUp={e => setCaps(e.getModifierState?.('CapsLock') ?? false)} onKeyDown={e => setCaps(e.getModifierState?.('CapsLock') ?? false)}/>
      <span className="acct-ok" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>
      {reveal && <button type="button" className="acct-eye" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={() => setShown(s => !s)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>{shown && <path d="M3 3l18 18"/>}</svg>
      </button>}
    </div>
    <div className="acct-msg" id={id + '-m'} role={err ? 'alert' : undefined}>
      {err ? err : caps && reveal ? 'Caps Lock is on' : hint}
    </div>
  </div>
}

function Strength({ password, email, name }: { password: string; email: string; name: string }) {
  const s = passwordStrength(password), checks = passwordChecks(password, email, name)
  const words = ['Too weak', 'Weak', 'Fair', 'Strong', 'Very strong']
  return <div className="acct-strength" data-s={password ? s : undefined}>
    <div className="acct-meter" aria-hidden="true">{[0, 1, 2, 3].map(i => <i key={i} data-on={password && i < Math.max(1, s) ? '' : undefined}/>)}</div>
    <span aria-live="polite">{password ? words[s] : 'Choose a password'}</span>
    <ul>{checks.map(c => <li key={c.text} data-ok={c.ok && password ? '' : undefined}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">{c.ok && password ? <path d="m5 12.5 4.5 4.5L19 7.5"/> : <circle cx="12" cy="12" r="3.5"/>}</svg>{c.text}</li>)}</ul>
  </div>
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <button type="submit" className="acct-submit" disabled={busy} aria-busy={busy}>
    <span className="label">{children}</span><span className="acct-spin" aria-hidden="true"/>
  </button>
}

function Banner({ error, n }: { error: string | null; n: number }) {
  if (!error) return null
  return <p key={n} className="acct-banner" role="alert">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>{error}</p>
}

function AuthForm({ mode, setMode, reason, onSignedIn }: { mode: 'in' | 'new'; setMode: (m: 'in' | 'new') => void; reason?: string; onSignedIn: (u: Account) => void }) {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [n, setN] = useState(0)
  const [emailTaken, setEmailTaken] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const edit = (f: (v: string) => void) => (v: string) => { f(v); setError(null) }
  const fresh = mode === 'new'
  const nameErr = fresh && (name.trim().length < 2 || name.trim().length > 40) ? 'Use 2 to 40 characters' : null
  const emailErr = !EMAIL.test(email.trim()) ? 'Enter an email address like name@example.com' : emailTaken === email ? 'An account with this email address already exists' : null
  const checks = passwordChecks(password, email, name)
  const pwErr = !password ? (fresh ? 'Choose a password' : 'Enter your password') : fresh && !checks.every(c => c.ok) ? 'The password does not meet the rules below' : null
  const fail = (e: string) => { setError(e); setN(k => k + 1) }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if ((fresh && nameErr) || emailErr || pwErr) { fail(fresh ? 'Check the fields marked in red.' : 'Enter your email address and password.'); return }
    setBusy(true); setError(null)
    try { onSignedIn(fresh ? await auth.register(email.trim(), password, name.trim()) : await auth.login(email.trim(), password)) }
    catch (x) {
      if (x instanceof ApiError && x.code === 'email_taken') setEmailTaken(email)
      fail(message(x))
    } finally { setBusy(false) }
  }
  return <form className="acct-form" onSubmit={submit} noValidate>
    <div className="acct-head">
      <span className="acct-mark" aria-hidden="true"><img src="/favicon.svg" alt="" width="30" height="30"/></span>
      <h2 id="acct-title">{fresh ? 'Create your account' : 'Welcome back'}</h2>
      <p>{reason ?? (fresh ? 'An account keeps your calendars on every device. The rest of the site needs none.' : 'Sign in to keep your calendars on every device.')}</p>
    </div>
    <div className="acct-tabs" role="tablist" data-mode={mode}>
      <span className="acct-tab-pill" aria-hidden="true"/>
      <button type="button" role="tab" aria-selected={!fresh} onClick={() => { setMode('in'); setError(null); setTried(false) }}>Sign in</button>
      <button type="button" role="tab" aria-selected={fresh} onClick={() => { setMode('new'); setError(null); setTried(false) }}>Create account</button>
    </div>
    <div className="acct-fields" key={mode}>
      {fresh && <Field label="Name shown with your calendars" force={tried} value={name} onChange={edit(setName)} autoComplete="nickname" error={nameErr} valid={!nameErr} maxLength={40} autoFocus/>}
      <Field label="Email" type="email" force={tried} value={email} onChange={edit(setEmail)} autoComplete="email" error={emailErr} valid={!emailErr} autoFocus={!fresh}/>
      <Field label="Password" type="password" reveal force={tried} value={password} onChange={edit(setPassword)} autoComplete={fresh ? 'new-password' : 'current-password'}
        error={pwErr} valid={fresh && checks.every(c => c.ok)}/>
      {fresh && <Strength password={password} email={email} name={name}/>}
    </div>
    <Banner error={error} n={n}/>
    <Submit busy={busy}>{fresh ? 'Create account' : 'Sign in'}</Submit>
    <p className="acct-foot">{fresh ? <>Already have an account? <button type="button" onClick={() => setMode('in')}>Sign in</button></>
      : <>New here? <button type="button" onClick={() => setMode('new')}>Create an account</button></>}</p>
    <p className="acct-note">Passwords are stored only as an Argon2id hash: nobody, us included, can read them. Forgot your password? Password reset by email is not available yet.</p>
  </form>
}

function Done({ user, reason }: { user: Account; reason?: string }) {
  return <div className="acct-done" role="status">
    <svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="m15 27 7.5 7.5L37.5 19"/></svg>
    <h2 id="acct-title">Signed in</h2>
    <p>Welcome, {user.display_name}.{reason ? ' Carrying on where you were…' : ''}</p>
  </div>
}

function Panel({ user, view, setView, close }: { user: Account; view: 'panel' | 'password'; setView: (v: 'panel' | 'password' | 'in') => void; close: () => void }) {
  const navigate = useNavigate()
  const [confirmAll, setConfirmAll] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [n, setN] = useState(0)
  const [note, setNote] = useState<string | null>(null)
  const since = new Date(user.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const out = async (all: boolean) => {
    setBusy(true); setError(null)
    try { if (all) await auth.logoutAll(); else await auth.logout(); setView('in') } catch (x) { setError(message(x)); setN(k => k + 1) } finally { setBusy(false) }
  }
  if (view === 'password') return <PasswordForm user={user} onDone={() => { setNote('Password changed. Every other device was signed out.'); setView('panel') }} onBack={() => setView('panel')}/>
  return <div className="acct-panel">
    <div className="acct-head">
      <span className="acct-avatar" aria-hidden="true">{initials(user.display_name)}</span>
      <h2 id="acct-title">{user.display_name}</h2>
      <p>{user.email} · member since {since}</p>
    </div>
    {note && <p className="acct-good" role="status">{note}</p>}
    <div className="acct-actions">
      <button type="button" onClick={() => { close(); navigate('/calendar/fans') }}><b>My calendars</b><span>Your saved and published calendars</span><i aria-hidden="true">→</i></button>
      <button type="button" onClick={() => { close(); navigate('/calendar/build') }}><b>Build a calendar</b><span>Start a new season plan</span><i aria-hidden="true">→</i></button>
      <button type="button" onClick={() => { setNote(null); setView('password') }}><b>Change password</b><span>Signs out every other device</span><i aria-hidden="true">→</i></button>
    </div>
    <Banner error={error} n={n}/>
    <div className="acct-out">
      <button type="button" className="acct-ghost" disabled={busy} onClick={() => out(false)}>Sign out</button>
      {confirmAll
        ? <span className="acct-confirm">Sign out on every device? <button type="button" className="acct-danger" disabled={busy} onClick={() => out(true)}>Yes, everywhere</button>
            <button type="button" className="acct-ghost" onClick={() => setConfirmAll(false)}>Cancel</button></span>
        : <button type="button" className="acct-ghost" onClick={() => setConfirmAll(true)}>Sign out everywhere</button>}
    </div>
  </div>
}

function PasswordForm({ user, onDone, onBack }: { user: Account; onDone: () => void; onBack: () => void }) {
  const [cur, setCur] = useState(''), [next, setNext] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [n, setN] = useState(0)
  const [tried, setTried] = useState(false)
  const ok = passwordChecks(next, user.email, user.display_name).every(c => c.ok) && next !== cur
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (!cur || !ok) { setError(!cur ? 'Enter your current password.' : next === cur ? 'The new password must differ from the current one.' : 'The new password does not meet the rules.'); setN(k => k + 1); return }
    setBusy(true); setError(null)
    try { await auth.changePassword(cur, next); onDone() } catch (x) { setError(message(x)); setN(k => k + 1) } finally { setBusy(false) }
  }
  return <form className="acct-form" onSubmit={submit} noValidate>
    <div className="acct-head">
      <h2 id="acct-title">Change password</h2>
      <p>Every other device you are signed in on will be signed out.</p>
    </div>
    <div className="acct-fields">
      <Field label="Current password" type="password" reveal force={tried} value={cur} onChange={v => { setCur(v); setError(null) }} autoComplete="current-password" error={cur ? null : 'Enter your current password'} autoFocus/>
      <Field label="New password" type="password" reveal force={tried} value={next} onChange={v => { setNext(v); setError(null) }} autoComplete="new-password" valid={ok}
        error={!next ? 'Choose a new password' : next === cur ? 'The new password must differ from the current one' : null}/>
      <Strength password={next} email={user.email} name={user.display_name}/>
    </div>
    <Banner error={error} n={n}/>
    <Submit busy={busy}>Change password</Submit>
    <p className="acct-foot"><button type="button" onClick={onBack}>← Back to your account</button></p>
  </form>
}
