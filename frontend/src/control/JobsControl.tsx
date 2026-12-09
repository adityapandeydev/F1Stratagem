import { useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import { seasonCalendar } from '../weekend/calendar'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { control, type Job, type Runner } from './controlApi'

const when = (s: string | null) => s ? new Date(s).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
const label: Record<string, string> = {
  'f1data.race-download': 'Download a race weekend',
  'analysis.generate': 'Analysis',
  'analysis.standings-check': 'Standings check',
}

/** The latest weekend of this year (or last year) that has already happened: the one to download after a race. */
async function lastWeekend(): Promise<string> {
  const now = new Date()
  for (const y of [now.getFullYear(), now.getFullYear() - 1]) {
    try {
      const cal = await seasonCalendar(y)
      const done = (cal?.weekends ?? []).filter(w => w.status !== 'cancelled' && w.date <= now.toISOString().slice(0, 10))
      const last = done[done.length - 1]
      if (last?.event_key) return last.event_key
      if (last?.round) return `${y}-${String(last.round).padStart(2, '0')}`
    } catch { /* try the year before */ }
  }
  return ''
}

/** Jobs: download a weekend, run the analysis, check the standings; predictions once the predictor is connected. */
export function JobsControl() {
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [runners, setRunners] = useState<Runner[] | null>(null)
  const [event, setEvent] = useState('')
  const [cloud, setCloud] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [log, setLog] = useState<{ id: number; lines: string[] } | null>(null)
  useEffect(() => { lastWeekend().then(e => setEvent(v => v || e)) }, [])
  useEffect(() => {
    let alive = true
    const load = () => {
      control.jobs().then(r => alive && setJobs(r.jobs), () => {})
      control.runners().then(r => alive && setRunners(r.runners), () => {})
    }
    load()
    const t = setInterval(load, 4000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  useEffect(() => {
    if (!log) return
    let alive = true
    const load = () => control.log(log.id).then(r => alive && setLog(l => l && l.id === log.id ? { id: l.id, lines: r.lines.map(x => x.line) } : l), () => {})
    load()
    const t = setInterval(load, 3000)
    return () => { alive = false; clearInterval(t) }
  }, [log?.id])
  const run = async (command: string, args: Record<string, string>) => {
    setMsg(null)
    try {
      const r = await control.run(command, args)
      setMsg({ ok: true, text: r.joined ? `Already queued: job ${r.job.id}.` : `Queued: job ${r.job.id}.` })
      setJobs(j => [r.job, ...(j ?? []).filter(x => x.id !== r.job.id)])
    } catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : String(e) }) }
  }
  const live = (runners ?? []).filter(r => Date.now() - new Date(r.last_seen_at).getTime() < 2 * 60_000)
  return <div className="ctl-jobs">
    <p className={'ctl-runner ' + (live.length ? 'on' : 'off')}>{runners == null ? 'Checking the job runner…'
      : live.length ? `Job runner connected: ${live.map(r => r.name).join(', ')}` : 'No job runner connected: start it (make dev) or jobs wait in the queue.'}</p>
    {msg && <p className={msg.ok ? 'ctl-ok' : 'ctl-error'} role="status">{msg.text}</p>}
    <div className="ctl-actions">
      <Card eyebrow="Data" title="Download a race weekend">
        <p className="ctl-note">Everything the archive keeps for the weekend (and the one before it) goes into the repository's data folder,
          the reference is rebuilt, then the analysis runs on the local database.</p>
        <div className="ctl-save">
          <input className="ctl-input" value={event} onChange={e => setEvent(e.target.value.trim())} placeholder="2027-01" aria-label="Season and round"/>
          <button type="button" className="b-btn primary" disabled={!/^\d{4}-\d{2}$/.test(event)} onClick={() => run('f1data.race-download', { event })}>Download</button>
        </div>
      </Card>
      <Card eyebrow="Analysis" title="Compute and publish the analysis">
        <p className="ctl-note">Computes every card and measurement whose data changed and publishes them to the local database.</p>
        <label className="rt-check"><input type="checkbox" checked={cloud} onChange={e => setCloud(e.target.checked)}/> Also copy the database to the cloud</label>
        <div className="ctl-save">
          <button type="button" className="b-btn primary" onClick={() => run('analysis.generate', cloud ? { cloud: 'yes' } : {})}>Run the analysis</button>
          <button type="button" className="b-btn" onClick={() => run('analysis.standings-check', {})}>Standings check</button>
        </div>
      </Card>
      <Card eyebrow="Predictions" title="Forecasts">
        <p className="ctl-note">The predictor is not connected to the control panel yet: these run once it is.</p>
        <div className="ctl-save">
          {['Forecast the next qualifying', 'Forecast the next race', 'Score the last race'].map(t =>
            <button key={t} type="button" className="b-btn" disabled title="The predictor is not connected yet">{t}</button>)}
        </div>
      </Card>
    </div>
    <Card eyebrow="Jobs" title="Recent jobs">
      {jobs == null ? <Empty>Loading…</Empty> : !jobs.length ? <Empty>No job yet.</Empty>
        : <div className="tg-table-wrap"><table className="tg-table ctl-table">
          <thead><tr><th>#</th><th>Job</th><th>Status</th><th>Progress</th><th>Asked</th><th>Finished</th><th/></tr></thead>
          <tbody>{jobs.map(j => <tr key={j.id}>
            <td className="num">{j.id}</td>
            <td>{label[j.command] ?? j.command}{j.args && Object.keys(j.args).length ? <small> · {Object.entries(j.args).map(([k, v]) => `${k} ${v}`).join(', ')}</small> : null}</td>
            <td><em className={'ctl-state ' + (j.status === 'succeeded' ? 'on' : j.status === 'failed' || j.status === 'cancelled' ? 'bad' : 'edit')}>{j.status}</em>
              {j.error && <small className="ctl-error"> {j.error}</small>}</td>
            <td>{j.progress ? `${j.progress.done} of ${j.progress.total}` : j.summary ?? ''}</td>
            <td>{when(j.requested_at)}</td><td>{when(j.finished_at)}</td>
            <td className="ctl-row-actions">
              <button type="button" className="b-btn" onClick={() => setLog(log?.id === j.id ? null : { id: j.id, lines: [] })}>{log?.id === j.id ? 'Hide log' : 'Log'}</button>
              {(j.status === 'queued' || j.status === 'running') && <button type="button" className="b-btn" onClick={() => control.cancel(j.id).catch(() => {})}>Cancel</button>}
            </td>
          </tr>)}</tbody>
        </table></div>}
      {log && <pre className="ctl-log" aria-label={`Log of job ${log.id}`}>{log.lines.length ? log.lines.join('\n') : 'No output yet.'}</pre>}
    </Card>
  </div>
}
