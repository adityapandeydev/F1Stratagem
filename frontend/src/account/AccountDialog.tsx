import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError } from '../api/client'
import { auth, closeAccount, passwordChecks, passwordStrength, useAccount, useAccountDialog, type Account } from './account'
import { SignatureMark } from '../brand/SignatureMark'
import './account.css'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const message = (e: unknown) => e instanceof ApiError ? e.message.charAt(0).toUpperCase() + e.message.slice(1) + (/[.!?]$/.test(e.message) ? '' : '.') : 'Something went wrong. Try again.'

/** The account dialog: signing in and creating an account (beside what an account is for), and changing the password. When
 *  signed in, the header's account button opens the account panel (AccountMenu) instead. */
export function AccountDialog() {
  const d = useAccountDialog()
  const account = useAccount()
  const ref = useRef<HTMLDialogElement>(null)
  const [closing, setClosing] = useState(false)
  const [view, setView] = useState<'in' | 'new' | 'password' | 'done' | 'changed'>('in')
  const [welcome, setWelcome] = useState<Account | null>(null)
  // each opening counts: the delayed close after signing in closes only the opening it belongs to
  const opening = useRef(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    // the signed-in panel is not a dialog (AccountMenu)
    if (d.open && d.mode !== 'panel' && !el.open) { opening.current++; setView(d.mode); setClosing(false); setWelcome(null); el.showModal() }
  }, [d.open, d.mode])

  const close = () => {
    if (!ref.current?.open || closing) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    setClosing(true)
    setTimeout(() => { ref.current?.close(); setClosing(false); closeAccount() }, reduce ? 0 : 180)
  }
  const signedIn = (u: Account) => {
    const k = opening.current
    setWelcome(u); setView('done')
    setTimeout(() => { if (opening.current === k) close() }, d.reason ? 900 : 1300)
  }

  const changed = () => {
    const k = opening.current
    setView('changed')
    setTimeout(() => { if (opening.current === k) close() }, 1500)
  }
  // signing in and creating an account sit beside what an account is for; changing the password is the form alone
  const split = view === 'in' || view === 'new' || view === 'done'
  return <dialog ref={ref} className="acct" data-split={split ? '' : undefined} data-closing={closing ? '' : undefined} aria-labelledby="acct-title"
    onCancel={e => { e.preventDefault(); close() }} onClick={e => { if (e.target === ref.current) close() }}>
    <button type="button" className="acct-x" aria-label="Close" onClick={close}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
    </button>
    {split && <Aside/>}
    <div className="acct-main">
      {view === 'done' && welcome ? <Done user={welcome} reason={d.reason}/>
        : view === 'changed' ? <Changed/>
        : view === 'password' && account.status === 'in' ? <PasswordForm user={account.user!} onDone={changed} onBack={close}/>
        : <AuthForm mode={view === 'new' ? 'new' : 'in'} setMode={m => setView(m)} reason={d.reason} onSignedIn={signedIn}/>}
    </div>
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
    {(err || (caps && reveal) || hint) && <div className="acct-msg" id={id + '-m'} role={err ? 'alert' : undefined}>
      {err ? err : caps && reveal ? 'Caps Lock is on' : hint}
    </div>}
  </div>
}

/** The strength bar: length and kinds of characters, capped at "Weak" while the password breaks a rule the server applies. */
function Strength({ password, email, name }: { password: string; email: string; name: string }) {
  const ok = passwordChecks(password, email, name).every(c => c.ok)
  const s = ok ? Math.max(2, passwordStrength(password)) : Math.min(1, passwordStrength(password))
  const words = ['Too weak', 'Weak', 'Fair', 'Strong', 'Very strong']
  return <div className="acct-strength" data-s={password ? s : undefined}>
    <div className="acct-meter" aria-hidden="true">{[0, 1, 2, 3].map(i => <i key={i} data-on={password && i < Math.max(1, s) ? '' : undefined}/>)}</div>
    <span aria-live="polite">{password ? words[s] : ''}</span>
  </div>
}

/** The first password rule broken, as the field's message. */
const ruleBroken = (password: string, email: string, name: string) => {
  const c = passwordChecks(password, email, name).find(x => !x.ok)
  return c ? { 'At least 12 characters': 'Use at least 12 characters', 'At least 5 different characters': 'Use at least 5 different characters',
    'Not your email address or name': 'Leave your email address and name out of it' }[c.text] ?? c.text : null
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
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [n, setN] = useState(0)
  const [emailTaken, setEmailTaken] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const edit = (f: (v: string) => void) => (v: string) => { f(v); setError(null) }
  const fresh = mode === 'new'
  const nameErr = fresh && (name.trim().length < 2 || name.trim().length > 40) ? 'Use 2 to 40 characters' : null
  const emailErr = !EMAIL.test(email.trim()) ? 'Enter an email address like name@example.com' : emailTaken === email ? 'An account with this email address already exists' : null
  const pwErr = !password ? (fresh ? 'Choose a password' : 'Enter your password') : fresh ? ruleBroken(password, email, name) : null
  const confirmErr = !fresh ? null : !confirm ? 'Type the password again' : confirm !== password ? 'The passwords do not match' : null
  const fail = (e: string) => { setError(e); setN(k => k + 1) }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if ((fresh && (nameErr || confirmErr)) || emailErr || pwErr) { fail(fresh ? 'Check the fields marked in red.' : 'Enter your email address and password.'); return }
    setBusy(true); setError(null)
    try { onSignedIn(fresh ? await auth.register(email.trim(), password, name.trim()) : await auth.login(email.trim(), password)) }
    catch (x) {
      if (x instanceof ApiError && x.code === 'email_taken') setEmailTaken(email)
      fail(message(x))
    } finally { setBusy(false) }
  }
  return <form className="acct-form" onSubmit={submit} noValidate>
    <div className="acct-head">
      <h2 id="acct-title">{fresh ? 'Create your account' : 'Welcome back'}</h2>
      <p>{reason ?? 'An account keeps your calendars on every device.'}</p>
    </div>
    <div className="acct-tabs" role="tablist" data-mode={mode}>
      <span className="acct-tab-pill" aria-hidden="true"/>
      <button type="button" role="tab" aria-selected={!fresh} onClick={() => { setMode('in'); setError(null); setTried(false) }}>Sign in</button>
      <button type="button" role="tab" aria-selected={fresh} onClick={() => { setMode('new'); setError(null); setTried(false) }}>Create account</button>
    </div>
    <div className="acct-fields" key={mode} data-cols={fresh ? '' : undefined}>
      {fresh && <Field label="Name shown with your calendars" force={tried} value={name} onChange={edit(setName)} autoComplete="nickname" error={nameErr} valid={!nameErr} maxLength={40} autoFocus/>}
      <Field label="Email" type="email" force={tried} value={email} onChange={edit(setEmail)} autoComplete="email" error={emailErr} valid={!emailErr} autoFocus={!fresh}/>
      <Field label="Password" type="password" reveal force={tried} value={password} onChange={edit(setPassword)} autoComplete={fresh ? 'new-password' : 'current-password'}
        error={pwErr} valid={fresh && !pwErr}/>
      {fresh && <Field label="Confirm password" type="password" reveal force={tried} value={confirm} onChange={edit(setConfirm)} autoComplete="new-password"
        error={confirmErr} valid={!confirmErr}/>}
      {fresh && <Strength password={password} email={email} name={name}/>}
    </div>
    <Banner error={error} n={n}/>
    <Submit busy={busy}>{fresh ? 'Create account' : 'Sign in'}</Submit>
    <p className="acct-foot">{fresh ? <>Already have an account? <button type="button" onClick={() => setMode('in')}>Sign in</button></>
      : <>New here? <button type="button" onClick={() => setMode('new')}>Create an account</button></>}</p>
    {!fresh && <p className="acct-note">Forgot your password? Reset by email is not available yet.</p>}
  </form>
}

function Done({ user, reason }: { user: Account; reason?: string }) {
  return <div className="acct-done" role="status">
    <svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="m15 27 7.5 7.5L37.5 19"/></svg>
    <h2 id="acct-title">Signed in</h2>
    <p>Welcome, {user.display_name}.{reason ? ' Carrying on where you were…' : ''}</p>
  </div>
}

/** What an account is for (the site stays free to read): beside the sign-in and create-account forms. */
function Aside() {
  const icon = (d: string) => <i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg></i>
  return <aside className="acct-aside">
    <div>
      <SignatureMark className="acct-mark"/>
      <h3>Your seasons, on every screen.</h3>
      <p>The site is free to read. An account only keeps what you build.</p>
    </div>
    <ul>
      <li>{icon('M4 6.5h16M4 6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19zM8 2.5v4M16 2.5v4')}
        <div><b>Your calendars, saved</b><span>Drafts and published seasons on any device</span></div></li>
      <li>{icon('M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17')}
        <div><b>Publish to the Community</b><span>Your name beside the calendars you share</span></div></li>
      <li>{icon('M5 21V4h11l-2 4 2 4H5')}
        <div><b>Run your season <em className="acct-soon">Soon</em></b><span>Simulate the championship on your calendar</span></div></li>
    </ul>
    <p className="acct-fine">We keep your email, the name you choose and a hashed password. Nothing is sold, no newsletters.</p>
  </aside>
}

function Changed() {
  return <div className="acct-done" role="status">
    <svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="m15 27 7.5 7.5L37.5 19"/></svg>
    <h2 id="acct-title">Password changed</h2>
    <p>Every other device you were signed in on is signed out.</p>
  </div>
}

function PasswordForm({ user, onDone, onBack }: { user: Account; onDone: () => void; onBack: () => void }) {
  const [cur, setCur] = useState(''), [next, setNext] = useState(''), [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [n, setN] = useState(0)
  const [tried, setTried] = useState(false)
  const rule = !next ? 'Choose a new password' : next === cur ? 'The new password must differ from the current one' : ruleBroken(next, user.email, user.display_name)
  const againErr = !again ? 'Type the new password again' : again !== next ? 'The passwords do not match' : null
  const ok = !rule && !againErr
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (!cur || !ok) { setError('Check the fields marked in red.'); setN(k => k + 1); return }
    setBusy(true); setError(null)
    try { await auth.changePassword(cur, next); onDone() } catch (x) { setError(message(x)); setN(k => k + 1) } finally { setBusy(false) }
  }
  return <form className="acct-form" onSubmit={submit} noValidate>
    <div className="acct-head">
      <h2 id="acct-title">Change password</h2>
      <p>Every other device you are signed in on will be signed out.</p>
    </div>
    <div className="acct-fields" data-cols="">
      <Field label="Current password" type="password" reveal force={tried} value={cur} onChange={v => { setCur(v); setError(null) }} autoComplete="current-password" error={cur ? null : 'Enter your current password'} autoFocus/>
      <Field label="New password" type="password" reveal force={tried} value={next} onChange={v => { setNext(v); setError(null) }} autoComplete="new-password" valid={!rule} error={rule}/>
      <Field label="Confirm new password" type="password" reveal force={tried} value={again} onChange={v => { setAgain(v); setError(null) }} autoComplete="new-password" valid={!againErr} error={againErr}/>
      <Strength password={next} email={user.email} name={user.display_name}/>
    </div>
    <Banner error={error} n={n}/>
    <Submit busy={busy}>Change password</Submit>
    <p className="acct-foot"><button type="button" onClick={onBack}>Cancel</button></p>
  </form>
}
