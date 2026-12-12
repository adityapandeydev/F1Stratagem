import { useEffect, useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { Loading } from '../ui/States'
import { control, onControlEnded, trackControlUse, type Runner } from './controlApi'
import { RatingsControl } from './RatingsControl'
import { JobsControl } from './JobsControl'
import './control.css'

type Tab = 'ratings' | 'ops'

/** The control panel (/control): one password, then the ratings review and the operations (downloads, analysis, predictions). */
export function ControlPage() {
  const [signed, setSigned] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('ratings')
  // why the password form is back: the session ended while the panel was open
  const [endedNote, setEndedNote] = useState(false)
  useEffect(() => { document.title = 'Control · F1 Stratagem'; control.me().then(setSigned, () => setSigned(false)) }, [])
  // signed in -> signed out whenever a request finds the session ended, a periodic check does, or the tab comes back
  useEffect(() => {
    if (!signed) return
    const out = () => { setSigned(false); setEndedNote(true) }
    const off = onControlEnded(out)
    const idle = trackControlUse()
    const check = () => { control.me().then(ok => { if (!ok) out() }, () => {}) }
    const timer = setInterval(check, 5 * 60_000)
    const back = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', back)
    return () => { off(); idle(); clearInterval(timer); document.removeEventListener('visibilitychange', back) }
  }, [signed])
  if (signed == null) return <main className="ctl"><Loading/></main>
  if (!signed) return <Login note={endedNote ? 'Your control session ended. Enter the password again.' : null}
    onIn={() => { setEndedNote(false); setSigned(true) }}/>
  return <main className="ctl">
    <header className="ctl-bar">
      <div className="ctl-brand"><p className="eyebrow">F1 Stratagem</p><h1>Control</h1></div>
      <div className="ctl-seg" role="group" aria-label="Section">
        {([['ratings', 'Ratings'], ['ops', 'Data and analysis']] as const).map(([t, l]) =>
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{l}</button>)}
      </div>
      <div className="ctl-bar-end">
        <RunnerChip/>
        <SignOut onOut={() => { setEndedNote(false); setSigned(false) }}/>
      </div>
    </header>
    {tab === 'ratings' ? <RatingsControl/> : <JobsControl/>}
  </main>
}

/** Whether a job runner is connected (jobs wait in the queue without one). */
function RunnerChip() {
  const [runners, setRunners] = useState<Runner[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => control.runners().then(r => alive && setRunners(r.runners), () => {})
    load()
    const t = setInterval(load, 15000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  const live = (runners ?? []).filter(r => Date.now() - new Date(r.last_seen_at).getTime() < 2 * 60_000)
  return <span className="ctl-chip" title={live.length ? live.map(r => r.name).join(', ') : 'Start it with make dev; jobs wait in the queue meanwhile'}>
    <i className={'ctl-dot ' + (runners == null ? '' : live.length ? 'on' : 'warn')}/>
    {runners == null ? 'Runner…' : live.length ? 'Runner connected' : 'No runner'}
  </span>
}

/** Signs out. The password form comes back only once the server has ended the session (or says it already had, which the
 *  page hears through onControlEnded); a request that fails leaves the panel open, says so and can be tried again. */
function SignOut({ onOut }: { onOut: () => void }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const out = async () => {
    setBusy(true); setFailed(false)
    try { await control.logout(); onOut() } catch { setFailed(true); setBusy(false) }
  }
  return <>
    {failed && <p className="ctl-error" role="alert">You are still signed in: signing out failed.</p>}
    <button type="button" className="ctl-btn ghost" disabled={busy} onClick={out}>{busy ? 'Signing out…' : failed ? 'Try again' : 'Sign out'}</button>
  </>
}

function Login({ onIn, note }: { onIn: () => void; note: string | null }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { document.title = 'Control · F1 Stratagem' }, [])
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try { await control.login(password); onIn() } catch (err) { setError(err instanceof ApiError ? err.message : String(err)) } finally { setBusy(false) }
  }
  return <main className="ctl-login">
    <form onSubmit={submit}>
      <div><p className="eyebrow">F1 Stratagem</p><h1>Control</h1></div>
      <p className="ctl-hint">{note ?? 'Enter the control password.'}</p>
      <label htmlFor="ctl-pw">Password</label>
      <input id="ctl-pw" className="ctl-input big" type="password" autoComplete="current-password" autoFocus value={password}
        onChange={e => setPassword(e.target.value)}/>
      {error && <p className="ctl-error" role="alert">{error}</p>}
      <button type="submit" className="ctl-btn primary wide" disabled={busy || !password}>{busy ? 'Checking…' : 'Sign in'}</button>
    </form>
  </main>
}
