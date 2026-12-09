import { useEffect, useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { Card } from '../ui/Card'
import { Loading } from '../ui/States'
import { control } from './controlApi'
import { RatingsControl } from './RatingsControl'
import { JobsControl } from './JobsControl'
import '../analysis/analysis.css'
import '../ratings/ratings.css'
import '../calendar/builder.css'
import './control.css'

type Tab = 'ratings' | 'jobs'

/** The control panel (/control): one password, then the ratings review and the jobs (downloads, analysis, predictions). */
export function ControlPage() {
  const [signed, setSigned] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('ratings')
  useEffect(() => { document.title = 'Control · F1 Stratagem'; control.me().then(setSigned, () => setSigned(false)) }, [])
  if (signed == null) return <main className="ctl"><Loading/></main>
  if (!signed) return <main className="ctl ctl-login-page"><Login onIn={() => setSigned(true)}/></main>
  return <main className="ctl">
    <header className="ctl-head">
      <div><p className="eyebrow">F1 Stratagem</p><h1>Control</h1></div>
      <nav className="ctl-tabs" aria-label="Control">
        {(['ratings', 'jobs'] as const).map(t => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
          {t === 'ratings' ? 'Ratings' : 'Data, analysis and predictions'}</button>)}
      </nav>
      <button type="button" className="b-btn" onClick={() => control.logout().finally(() => setSigned(false))}>Sign out</button>
    </header>
    {tab === 'ratings' ? <RatingsControl/> : <JobsControl/>}
  </main>
}

function Login({ onIn }: { onIn: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try { await control.login(password); onIn() } catch (err) { setError(err instanceof ApiError ? err.message : String(err)) } finally { setBusy(false) }
  }
  return <Card eyebrow="F1 Stratagem" title="Control" className="ctl-login">
    <form onSubmit={submit}>
      <label htmlFor="ctl-pw">Password</label>
      <input id="ctl-pw" className="ctl-input wide" type="password" autoComplete="current-password" autoFocus value={password}
        onChange={e => setPassword(e.target.value)}/>
      {error && <p className="ctl-error" role="alert">{error}</p>}
      <button type="submit" className="b-btn primary" disabled={busy || !password}>Enter</button>
    </form>
  </Card>
}
