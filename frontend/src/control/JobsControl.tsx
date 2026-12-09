import { useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import { seasonCalendar } from '../weekend/calendar'
import { Card } from '../ui/Card'
import { control, type Job } from './controlApi'

const when = (s: string | null) => s ? new Date(s).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–'
const label: Record<string, string> = {
  'f1data.race-download': 'Race weekend download',
  'analysis.generate': 'Analysis',
  'analysis.standings-check': 'Standings check',
}
const tone = (s: string) => s === 'succeeded' ? 'on' : s === 'failed' || s === 'cancelled' ? 'bad' : s === 'running' ? 'run' : 'warn'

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

/** Operations: download a weekend, run the analysis, check the standings; predictions once the predictor is connected. */
export function JobsControl() {
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [event, setEvent] = useState('')
  const [cloud, setCloud] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [log, setLog] = useState<{ id: number; lines: string[] } | null>(null)
  useEffect(() => { lastWeekend().then(e => setEvent(v => v || e)) }, [])
  useEffect(() => {
    let alive = true
    const load = () => control.jobs().then(r => alive && setJobs(r.jobs), () => {})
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
      setMsg({ ok: true, text: r.joined ? `Already in the queue as job ${r.job.id}.` : `Job ${r.job.id} queued.` })
      setJobs(j => [r.job, ...(j ?? []).filter(x => x.id !== r.job.id)])
    } catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : String(e) }) }
  }
  const validEvent = /^\d{4}-\d{2}$/.test(event)
  return <div className="ctl-ops">
    <div className="ctl-actions">
      <Card className="ctl-action" eyebrow="Data" title="Download a race weekend">
        <p className="ctl-hint">Everything the archive keeps for the weekend and the one before it, into the repository's data folder;
          then the analysis runs on the local database.</p>
        <div className="ctl-row">
          <input className="ctl-input" value={event} onChange={e => setEvent(e.target.value.trim())} placeholder="2027-01" aria-label="Season and round"/>
          <button type="button" className="ctl-btn primary" disabled={!validEvent} onClick={() => run('f1data.race-download', { event })}>Download</button>
        </div>
        <p className="ctl-hint">Season and round, e.g. 2027-01.</p>
      </Card>
      <Card className="ctl-action" eyebrow="Analysis" title="Compute and publish">
        <p className="ctl-hint">Every card and measurement whose data changed, published to the local database.</p>
        <label className="ctl-check"><input type="checkbox" checked={cloud} onChange={e => setCloud(e.target.checked)}/> Also copy the database to the cloud</label>
        <div className="ctl-row">
          <button type="button" className="ctl-btn primary" onClick={() => run('analysis.generate', cloud ? { cloud: 'yes' } : {})}>Run the analysis</button>
          <button type="button" className="ctl-btn" onClick={() => run('analysis.standings-check', {})}>Standings check</button>
        </div>
      </Card>
      <Card className="ctl-action" eyebrow="Predictions" title="Forecasts">
        <p className="ctl-hint">Not connected yet: these run once the predictor is.</p>
        <div className="ctl-row">
          {['Next qualifying', 'Next race', 'Score the last race'].map(t =>
            <button key={t} type="button" className="ctl-btn" disabled title="The predictor is not connected yet">{t}</button>)}
        </div>
      </Card>
    </div>
    <Card eyebrow="Jobs" title="Recent jobs" actions={msg && <span className={msg.ok ? 'ctl-ok' : 'ctl-error'} role="status">{msg.text}</span>}>
      {jobs == null ? <p className="ctl-empty">Loading…</p> : !jobs.length ? <p className="ctl-empty">No job yet. Start one on the left.</p>
        : <div className="ctl-table-wrap"><table className="ctl-table">
          <thead><tr><th>Job</th><th>Status</th><th>Progress</th><th>Started</th><th>Finished</th><th/></tr></thead>
          <tbody>{jobs.map(j => { const t = tone(j.status), p = j.progress
            return <tr key={j.id}>
              <td><span className="ctl-job-name">{label[j.command] ?? j.command}
                <small>#{j.id}{j.args && Object.keys(j.args).length ? ' · ' + Object.entries(j.args).map(([k, v]) => `${k} ${v}`).join(', ') : ''}</small></span></td>
              <td><span className={'ctl-tag ' + t}><i className={'ctl-dot ' + t}/>{j.status}</span></td>
              <td>{p && p.total > 0
                ? <span className="ctl-progress"><i><b style={{ width: `${Math.round(100 * p.done / p.total)}%` }}/></i><small>{p.done} of {p.total}</small></span>
                : <span className="ctl-muted">{j.error ?? j.summary ?? '–'}</span>}</td>
              <td>{when(j.started_at ?? j.requested_at)}</td>
              <td>{when(j.finished_at)}</td>
              <td className="act"><span className="ctl-row" style={{ justifyContent: 'flex-end' }}>
                {(j.status === 'queued' || j.status === 'running') &&
                  <button type="button" className="ctl-btn small ghost" onClick={() => control.cancel(j.id).catch(() => {})}>Cancel</button>}
                <button type="button" className={'ctl-btn small' + (log?.id === j.id ? '' : ' ghost')}
                  onClick={() => setLog(log?.id === j.id ? null : { id: j.id, lines: [] })}>{log?.id === j.id ? 'Hide log' : 'Log'}</button>
              </span></td>
            </tr> })}</tbody>
        </table></div>}
      {log && <><div className="ctl-log-head"><p className="eyebrow">Log · job {log.id}</p>
        <button type="button" className="ctl-btn small ghost" onClick={() => setLog(null)}>Close</button></div>
        <pre className="ctl-log">{log.lines.length ? log.lines.join('\n') : 'No output yet.'}</pre></>}
    </Card>
  </div>
}
