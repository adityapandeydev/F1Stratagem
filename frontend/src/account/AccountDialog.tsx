import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError } from '../api/client'
import { auth, closeAccount, passwordChecks, passwordStrength, useAccount, useAccountDialog, type Account } from './account'
import { SignatureMark } from '../brand/SignatureMark'
import './account.css'

const acctHeadH2 = 'text-[25px] font-bold tracking-[-.03em]'
const acctHeadP = 'text-muted text-[13.5px] leading-[1.45] max-w-[420px]'
const acctTabsButton = 'py-2 rounded-pill relative z-1 bg-transparent text-muted text-[13.5px] font-semibold cursor-pointer transition-[color] duration-200 enabled:cursor-pointer aria-selected:text-tab-ink-text'
const acctFields = 'gap-3 grid animate-[acct-slide_.28s_ease-out] data-cols:gap-x-3.5 data-cols:grid-cols-[1fr_1fr] data-cols:items-start motion-reduce:[animation-duration:.01ms] motion-reduce:[animation-delay:0s] [&&]:upto-560:data-cols:grid-cols-[1fr]'
const acctFoot = 'mt-3 text-center text-[13.5px] text-muted'
const acctFootButton = 'bg-transparent font-[650] text-ink cursor-pointer underline [text-underline-offset:3px] enabled:cursor-pointer'
const acctDone = 'pt-5 pb-2.5 gap-1.5 grid justify-items-center text-center'
const acctDoneSvg = 'size-19 fill-none stroke-[#32d74b] stroke-3 [stroke-linecap:round] [stroke-linejoin:round]'
const acctDoneCircle = '[stroke-dasharray:145] [stroke-dashoffset:145] animate-[acct-draw_.5s_ease-out_forwards] motion-reduce:[animation-duration:.01ms] motion-reduce:[animation-delay:0s]'
const acctDonePath = '[stroke-dasharray:36] [stroke-dashoffset:36] animate-[acct-draw_.3s_.42s_ease-out_forwards] motion-reduce:[animation-duration:.01ms] motion-reduce:[animation-delay:0s]'
const acctDoneH2 = 'mt-2 text-[25px] font-bold tracking-[-.03em]'
const acctAsideLi = 'gap-3 grid grid-cols-[32px_1fr] items-start text-[13.5px] leading-[1.4]'
const acctAsideSpan = 'mt-0.5 block text-muted text-[12.5px]'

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
  return <dialog ref={ref} className="acct px-7.5 pt-6.5 pb-5 overflow-visible rounded-[26px] w-[min(600px,calc(100%_-_24px))] max-h-none box-border [box-shadow:0_30px_80px_rgb(0_0_0/.45),0_0_0_1px_var(--dialog-line)] open:animate-[acct-in_.26s_cubic-bezier(.2,.9,.25,1.05)] data-split:p-0 data-split:overflow-hidden data-split:w-[min(900px,calc(100%_-_24px))] data-split:grid-cols-[330px_minmax(0,1fr)] open:backdrop:animate-[acct-fade_.22s_ease-out] open:backdrop:[backdrop-filter:blur(6px)] data-split:open:grid [&&]:data-closing:animate-[acct-out_.18s_ease-in_forwards] motion-reduce:open:[animation-duration:.01ms] motion-reduce:open:[animation-delay:0s] motion-reduce:backdrop:[animation-duration:.01ms] motion-reduce:backdrop:[animation-delay:0s] [&&]:upto-760:data-split:w-[min(600px,calc(100%_-_24px))] [&&]:upto-760:data-split:grid-cols-[1fr] [&&]:data-closing:backdrop:animate-[acct-fade_.18s_ease-in_reverse_forwards] motion-reduce:data-closing:[animation-duration:.01ms] motion-reduce:data-closing:[animation-delay:0s]" data-split={split ? '' : undefined} data-closing={closing ? '' : undefined} aria-labelledby="acct-title"
    onCancel={e => { e.preventDefault(); close() }} onClick={e => { if (e.target === ref.current) close() }}>
    <button type="button" className="right-3.5 top-3.5 size-8.5 rounded-circle border border-line absolute z-2 bg-surface text-muted grid items-center justify-items-center cursor-pointer transition-[background,color,transform] hover:bg-surface-hover hover:text-ink hover:transform-[rotate(90deg)] enabled:cursor-pointer [&&]:motion-reduce:transition-none" aria-label="Close" onClick={close}>
      <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
    </button>
    {split && <Aside/>}
    <div className="acct-main min-w-0">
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
  return <div className="acct-field gap-1.5 grid" data-error={err ? '' : undefined} data-valid={valid && (touched || force) && !err ? '' : undefined}>
    <label className="text-[12.5px] font-semibold text-muted" htmlFor={id}>{label}</label>
    <div className="relative flex items-center">
      <input className="pr-18.5 pl-3.5 py-2.5 rounded-[13px] border border-line w-full box-border text-[15px] bg-surface text-ink [outline:none] transition-[border-color,box-shadow,background] hover:border-[color-mix(in_oklab,var(--text)_30%,var(--line))] focus:[box-shadow:0_0_0_4px_color-mix(in_oklab,var(--text)_12%,transparent)] [&&]:focus:border-ink [.acct-field[data-error]_&]:[box-shadow:0_0_0_4px_color-mix(in_oklab,var(--error,#ff5a5f)_14%,transparent)] [&&]:[.acct-field[data-error]_&]:border-[color:var(--error,#ff5a5f)]" id={id} type={reveal && shown ? 'text' : type} value={value} autoComplete={autoComplete} autoFocus={autoFocus} maxLength={maxLength}
        spellCheck={false} aria-invalid={err ? true : undefined} aria-describedby={err || hint ? id + '-m' : undefined}
        onChange={e => onChange(e.target.value)} onBlur={() => setTouched(true)}
        onKeyUp={e => setCaps(e.getModifierState?.('CapsLock') ?? false)} onKeyDown={e => setCaps(e.getModifierState?.('CapsLock') ?? false)}/>
      <span className="right-11 size-4.5 absolute text-[#32d74b] opacity-0 transform-[scale(.5)] [transition:opacity_.2s,transform_.25s_cubic-bezier(.2,.9,.3,1.4)] pointer-events-none [.acct-field[data-valid]_&]:opacity-100 [.acct-field[data-valid]_&]:transform-none [.acct-field:not(:has(.acct-eye))_&]:right-3.5" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>
      {reveal && <button type="button" className="acct-eye right-2 size-8 rounded-[9px] absolute bg-transparent text-muted grid items-center justify-items-center cursor-pointer hover:bg-surface-hover hover:text-ink enabled:cursor-pointer" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={() => setShown(s => !s)}>
        <svg className="size-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>{shown && <path d="M3 3l18 18"/>}</svg>
      </button>}
    </div>
    {(err || (caps && reveal) || hint) && <div className="-mt-px text-[12.5px] text-muted transition-[color] [.acct-field[data-error]_&]:text-[color:var(--error,#ff5a5f)] [.acct-field[data-error]_&]:animate-[acct-slide_.2s_ease-out]" id={id + '-m'} role={err ? 'alert' : undefined}>
      {err ? err : caps && reveal ? 'Caps Lock is on' : hint}
    </div>}
  </div>
}

/** The strength bar: length and kinds of characters, capped at "Weak" while the password breaks a rule the server applies. */
function Strength({ password, email, name }: { password: string; email: string; name: string }) {
  const ok = passwordChecks(password, email, name).every(c => c.ok)
  const s = ok ? Math.max(2, passwordStrength(password)) : Math.min(1, passwordStrength(password))
  const words = ['Too weak', 'Weak', 'Fair', 'Strong', 'Very strong']
  return <div className="acct-strength mb-1 gap-3 grid grid-cols-[1fr_auto] items-center" data-s={password ? s : undefined}>
    <div className="gap-1.25 grid grid-cols-[repeat(4,1fr)]" aria-hidden="true">{[0, 1, 2, 3].map(i => <i className="rounded-[3px] h-1.25 bg-line transition-[background] duration-300 [.acct-strength[data-s='0']_&]:data-on:bg-[#ff5a5f] [.acct-strength[data-s='1']_&]:data-on:bg-[#ff5a5f] [&&]:[.acct-strength[data-s='2']_&]:data-on:bg-[#ffb340] [&&&]:[.acct-strength[data-s='3']_&]:data-on:bg-[#32d74b] [&&&]:[.acct-strength[data-s='4']_&]:data-on:bg-[#32d74b]" key={i} data-on={password && i < Math.max(1, s) ? '' : undefined}/>)}</div>
    <span className="text-[12px] font-semibold text-muted min-w-19.5 text-right" aria-live="polite">{password ? words[s] : ''}</span>
  </div>
}

/** The first password rule broken, as the field's message. */
const ruleBroken = (password: string, email: string, name: string) => {
  const c = passwordChecks(password, email, name).find(x => !x.ok)
  return c ? { 'At least 12 characters': 'Use at least 12 characters', 'At least 5 different characters': 'Use at least 5 different characters',
    'Not your email address or name': 'Leave your email address and name out of it' }[c.text] ?? c.text : null
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <button type="submit" className="acct-submit p-3.25 mt-4 rounded-[14px] relative w-full text-[15px] font-[650] cursor-pointer bg-transparent bg-(image:--tab-ink) text-tab-ink-text [box-shadow:var(--tab-ink-shadow,none)] [transition:transform_.12s,filter_.15s,opacity_.15s] enabled:cursor-pointer [&&]:disabled:cursor-progress [&:not(:disabled)]:hover:[filter:brightness(1.06)] [&:not(:disabled)]:hover:transform-[translateY(-1px)] [&&]:[&:not(:disabled)]:active:transform-[translateY(0)_scale(.99)]" disabled={busy} aria-busy={busy}>
    <span className="transition-[opacity] [.acct-submit[aria-busy=true]_&]:opacity-0">{children}</span><span className="m-auto inset-0 size-5 rounded-circle border-[2.5px] border-r-transparent border-l-current border-y-current absolute opacity-0 transition-[opacity] animate-[spin_.7s_linear_infinite] [.acct-submit[aria-busy=true]_&]:opacity-100" aria-hidden="true"/>
  </button>
}

function Banner({ error, n }: { error: string | null; n: number }) {
  if (!error) return null
  return <p key={n} className="px-3 py-2.5 mt-3.5 gap-2.25 rounded-xl border border-[color-mix(in_oklab,var(--error,#ff5a5f)_30%,transparent)] flex items-start text-[13px] leading-[1.4] text-[color:var(--error,#ff5a5f)] bg-[color-mix(in_oklab,var(--error,#ff5a5f)_11%,transparent)] animate-[acct-shake_.38s_cubic-bezier(.36,.07,.19,.97)] motion-reduce:[animation-duration:.01ms] motion-reduce:[animation-delay:0s]" role="alert">
    <svg className="mt-px size-4.25 flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>{error}</p>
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
      <h2 className={acctHeadH2} id="acct-title">{fresh ? 'Create your account' : 'Welcome back'}</h2>
      <p className={acctHeadP}>{reason ?? 'An account keeps your calendars on every device.'}</p>
    </div>
    <div className="acct-tabs" role="tablist" data-mode={mode}>
      <span className="left-1 inset-y-1 rounded-pill absolute w-[calc(50%_-_4px)] bg-transparent bg-(image:--tab-ink) [box-shadow:var(--tab-ink-shadow,none)] transition-[transform] duration-320 ease-[cubic-bezier(.3,.9,.3,1.1)] [&&]:motion-reduce:transition-none [.acct-tabs[data-mode=new]_&]:transform-[translateX(100%)]" aria-hidden="true"/>
      <button className={acctTabsButton} type="button" role="tab" aria-selected={!fresh} onClick={() => { setMode('in'); setError(null); setTried(false) }}>Sign in</button>
      <button className={acctTabsButton} type="button" role="tab" aria-selected={fresh} onClick={() => { setMode('new'); setError(null); setTried(false) }}>Create account</button>
    </div>
    <div className={`acct-fields ${acctFields}`} key={mode} data-cols={fresh ? '' : undefined}>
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
    <p className={acctFoot}>{fresh ? <>Already have an account? <button className={acctFootButton} type="button" onClick={() => setMode('in')}>Sign in</button></>
      : <>New here? <button className={acctFootButton} type="button" onClick={() => setMode('new')}>Create an account</button></>}</p>
    {!fresh && <p className="pt-2.5 mt-3 border-t border-t-line text-[11.5px] leading-[1.5] text-[color:var(--quiet,var(--muted))] text-center">Forgot your password? Reset by email is not available yet.</p>}
  </form>
}

function Done({ user, reason }: { user: Account; reason?: string }) {
  return <div className={acctDone} role="status">
    <svg className={acctDoneSvg} viewBox="0 0 52 52" aria-hidden="true"><circle className={acctDoneCircle} cx="26" cy="26" r="23"/><path className={acctDonePath} d="m15 27 7.5 7.5L37.5 19"/></svg>
    <h2 className={acctDoneH2} id="acct-title">Signed in</h2>
    <p className="text-muted">Welcome, {user.display_name}.{reason ? ' Carrying on where you were…' : ''}</p>
  </div>
}

/** What an account is for (the site stays free to read): beside the sign-in and create-account forms. */
function Aside() {
  const icon = (d: string) => <i className="size-8 rounded-[10px] border border-line grid items-center justify-items-center bg-surface text-ink not-italic" aria-hidden="true"><svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg></i>
  return <aside className="px-7.5 pt-8.5 pb-7.5 gap-7 border-r border-r-line grid [align-content:space-between] [background:radial-gradient(420px_320px_at_0%_0%,var(--glow-1),transparent_70%),radial-gradient(380px_300px_at_100%_100%,var(--glow-2),transparent_70%),var(--surface-2)] [&&]:upto-760:hidden">
    <div>
      <SignatureMark className="size-11.5"/>
      <h3 className="mt-4 mb-2 text-[23px] leading-[1.15] tracking-[-.02em]">Your seasons, on every screen.</h3>
      <p className="text-muted text-[13.5px] leading-[1.55]">The site is free to read. An account only keeps what you build.</p>
    </div>
    <ul className="gap-3.75 grid">
      <li className={acctAsideLi}>{icon('M4 6.5h16M4 6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19zM8 2.5v4M16 2.5v4')}
        <div><b className="block font-semibold">Your calendars, saved</b><span className={acctAsideSpan}>Drafts and published seasons on any device</span></div></li>
      <li className={acctAsideLi}>{icon('M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17')}
        <div><b className="block font-semibold">Publish to the Community</b><span className={acctAsideSpan}>Your name beside the calendars you share</span></div></li>
      <li className={acctAsideLi}>{icon('M5 21V4h11l-2 4 2 4H5')}
        <div><b className="block font-semibold">Run your season <em className="px-1.75 py-px ml-1.5 rounded-pill border border-line not-italic text-[10.5px] font-bold tracking-[.04em] uppercase text-quiet align-[1px]">Soon</em></b><span className={acctAsideSpan}>Simulate the championship on your calendar</span></div></li>
    </ul>
    <p className="text-quiet text-[12px] leading-[1.5]">We keep your email, the name you choose and a hashed password. Nothing is sold, no newsletters.</p>
  </aside>
}

function Changed() {
  return <div className={acctDone} role="status">
    <svg className={acctDoneSvg} viewBox="0 0 52 52" aria-hidden="true"><circle className={acctDoneCircle} cx="26" cy="26" r="23"/><path className={acctDonePath} d="m15 27 7.5 7.5L37.5 19"/></svg>
    <h2 className={acctDoneH2} id="acct-title">Password changed</h2>
    <p className="text-muted">Every other device you were signed in on is signed out.</p>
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
      <h2 className={acctHeadH2} id="acct-title">Change password</h2>
      <p className={acctHeadP}>Every other device you are signed in on will be signed out.</p>
    </div>
    <div className={`acct-fields ${acctFields}`} data-cols="">
      <Field label="Current password" type="password" reveal force={tried} value={cur} onChange={v => { setCur(v); setError(null) }} autoComplete="current-password" error={cur ? null : 'Enter your current password'} autoFocus/>
      <Field label="New password" type="password" reveal force={tried} value={next} onChange={v => { setNext(v); setError(null) }} autoComplete="new-password" valid={!rule} error={rule}/>
      <Field label="Confirm new password" type="password" reveal force={tried} value={again} onChange={v => { setAgain(v); setError(null) }} autoComplete="new-password" valid={!againErr} error={againErr}/>
      <Strength password={next} email={user.email} name={user.display_name}/>
    </div>
    <Banner error={error} n={n}/>
    <Submit busy={busy}>Change password</Submit>
    <p className={acctFoot}><button className={acctFootButton} type="button" onClick={onBack}>Cancel</button></p>
  </form>
}
