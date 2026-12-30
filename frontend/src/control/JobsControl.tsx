import { useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import { Card } from '../ui/Card'
import { Action, Actions, Confirm } from './Actions'
import { control, statusName, type Job } from './controlApi'
import { WeekendActions } from './WeekendActions'
import { YearActions } from './YearActions'

const smallBtn = 'ctl-btn small px-3 py-0 rounded-lg text-[12.5px] h-7.5'
const label: Record<string, string> = {
  'f1data.race-download': 'Weekend download',
  'f1data.season-sweep': 'Season fetched again',
  'analysis.generate': 'Analysis',
  'analysis.standings-check': 'Standings check',
  'analysis.results-check': 'Results check',
  'analysis.record-check': 'Season check recorded',
  'analysis.driver-swap': 'Driver swap',
  'predictor.capture': 'Forecasts',
  'predictor.score': 'Forecasts scored',
  'predictor.titles': 'Title chances',
  'predictor.calendar': 'Fan calendars raced',
  'predictor.yearly-values': 'Yearly values',
  'predictor.season-fit': 'Season fit',
  'predictor.race-settings': 'Race settings',
  'predictor.calendar-prepare': 'Fan calendars, next season',
  'forecasts.publish': 'Forecasts to the site',
  'calendar.import': 'Fan calendars to the site',
}
const nameOf = (j: Job) => j.args?.kind === 'swap.season' ? 'Driver swaps of the season' : label[j.command] ?? j.command
const tone = (s: string) => s === 'succeeded' ? 'on' : s === 'failed' || s === 'cancelled' ? 'bad' : s === 'running' ? 'run' : 'warn'
const when = (s: string | null) => s ? new Date(s).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–'
/** How long a job ran, or has run so far. */
function took(j: Job): string {
  if (!j.started_at) return '–'
  const s = Math.max(0, Math.round(((j.finished_at ? Date.parse(j.finished_at) : Date.now()) - Date.parse(j.started_at)) / 1000))
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`
}

const SHOWN = 8, LOG_LINES = 30

/** The last lines of a job's log, followed while it runs. */
function Log({ id }: { id: number }) {
  const [lines, setLines] = useState<string[] | null>(null)
  useEffect(() => {
    let alive = true, seq = 0, timer = 0
    const load = async () => {
      try {
        for (;;) {
          const r = await control.log(id, seq)
          if (!alive) return
          if (r.lines.length) seq = r.lines[r.lines.length - 1].seq
          setLines(l => [...(l ?? []), ...r.lines.map(x => x.line)].slice(-LOG_LINES))
          if (r.lines.length < 1000) break
        }
      } catch { /* the next turn asks again */ }
      if (alive) timer = window.setTimeout(load, 3000)
    }
    load()
    return () => { alive = false; clearTimeout(timer) }
  }, [id])
  return <pre className="px-4 py-3 mb-3 col-span-full rounded-xl bg-[#0b0d12] text-[#d6dae3] text-[12px] leading-[1.55] [font-family:ui-monospace,'Cascadia_Mono',Consolas,monospace] whitespace-pre-wrap [overflow-wrap:anywhere]">{lines == null ? 'Loading…' : lines.length ? lines.join('\n') : 'No output yet.'}</pre>
}

function JobRow({ j, open, toggle }: { j: Job; open: boolean; toggle: () => void }) {
  const [stopping, setStopping] = useState(false), stop = () => { control.cancel(j.id).catch(() => {}) }
  const t = tone(j.status), p = j.progress, args = Object.entries(j.args ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')
  return <li className="py-2.5 gap-x-5 gap-y-1.5 border-t border-t-line grid items-center grid-cols-[minmax(0,1.3fr)_110px_minmax(0,1.5fr)_110px_90px_auto] upto-900:grid-cols-[minmax(0,1fr)_auto]">
    <div className="min-w-0"><b className="block text-[13.5px] font-semibold">{nameOf(j)}</b>
      <small className="block text-muted text-[12px] [overflow-wrap:anywhere]">#{j.id}{args && ' · ' + args}</small></div>
    <span className={'ctl-tag justify-self-start upto-900:justify-self-end ' + t}><i className={'ctl-dot [&.bad]:bg-[#ef4444] [&&]:[&.run]:bg-[#6366f1] ' + t}/>{statusName(j.status)}</span>
    <div className="min-w-0 upto-900:col-span-full">{p && p.total > 0 && j.status === 'running'
      ? <span className="gap-1 grid"><i className="overflow-hidden rounded-[2px] block h-1 bg-line"><b className="block h-full bg-[#6366f1]" style={{ width: `${Math.round(100 * p.done / p.total)}%` }}/></i><small className="text-muted text-[12px] tabular-nums">{p.done} of {p.total}</small></span>
      : <span className="line-clamp-2 text-muted text-[12.5px] [overflow-wrap:anywhere]">{j.error ?? j.summary ?? ''}</span>}</div>
    <span className="text-muted text-[12.5px] tabular-nums upto-900:hidden">{when(j.started_at ?? j.requested_at)}</span>
    <span className="text-muted text-[12.5px] tabular-nums upto-900:hidden">{took(j)}</span>
    <small className="min-[901px]:hidden text-muted text-[12px] tabular-nums">{when(j.started_at ?? j.requested_at)}{j.started_at && ` · ${took(j)}`}</small>
    <span className="gap-2 flex justify-end min-w-34">
      {(j.status === 'queued' || j.status === 'running') && <button type="button" className={smallBtn} onClick={() => j.status === 'running' ? setStopping(true) : stop()}>Cancel</button>}
      {stopping && <Confirm title={`Stop ${nameOf(j)}?`} text={`It has run for ${took(j)}. Stopped, it has to be started again.`} yes="Stop it" onYes={stop} onClose={() => setStopping(false)}/>}
      <button type="button" className={smallBtn} aria-expanded={open} onClick={toggle}>{open ? 'Close' : 'Log'}</button></span>
    {open && <Log id={j.id}/>}
  </li>
}

/** Operations: a race weekend, the site's figures, what is done once a year, and the jobs. */
export function JobsControl() {
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [cloud, setCloud] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [log, setLog] = useState<number | null>(null)
  const [all, setAll] = useState(false)
  useEffect(() => {
    let alive = true
    const load = () => control.jobs().then(r => alive && setJobs(r.jobs), () => {})
    load()
    const t = setInterval(load, 4000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  const run = async (command: string, args: Record<string, string>) => {
    setMsg(null)
    try {
      const r = await control.run(command, args)
      setMsg({ ok: true, text: r.joined ? `Already in the queue as job ${r.job.id}.` : `Job ${r.job.id} is queued.` })
      setJobs(j => [r.job, ...(j ?? []).filter(x => x.id !== r.job.id)])
    } catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : String(e) }) }
  }
  const shown = all ? jobs ?? [] : (jobs ?? []).slice(0, SHOWN)
  return <div className="gap-5 grid">
    <div className="gap-5 grid grid-cols-2 upto-1000:grid-cols-[minmax(0,1fr)]">
      <div className="gap-5 grid min-w-0 content-start">
        <WeekendActions run={run}/>
        <Actions eyebrow="Analysis" title="The site's figures">
          <Action name="Run the analysis" ask={`Computes every figure whose data or method changed and replaces it on the site. After a large change this takes hours.${cloud ? ' Then the database in the cloud is overwritten with this one.' : ''}`} start={() => run('analysis.generate', cloud ? { cloud: 'yes' } : {})}
            does={<>Every figure whose data changed.<label className="mt-1 gap-2 flex items-center"><input type="checkbox" checked={cloud} onChange={e => setCloud(e.target.checked)}/>Also copy the database to the cloud</label></>}/>
          <Action name="Standings check" does="The computed standings against the results source." start={() => run('analysis.standings-check', {})}/>
          <Action name="Results check" does="Every race and sprint result against a second source." start={() => run('analysis.results-check', {})}/>
        </Actions>
      </div>
      <YearActions jobs={jobs ?? []} run={run} say={setMsg}/>
    </div>
    <Card eyebrow="Jobs" title="Recent jobs" actions={msg && <span className={`text-[13px] ${msg.ok ? 'text-[#22c55e]' : 'text-[color:var(--error,#f87171)]'}`} role="status">{msg.text}</span>}>
      {jobs == null ? <p className="py-6 text-muted">Loading…</p> : !jobs.length ? <p className="py-6 text-muted">No job has run yet.</p>
        : <ul className="m-0 p-0 list-none">{shown.map(j => <JobRow key={j.id} j={j} open={log === j.id} toggle={() => setLog(log === j.id ? null : j.id)}/>)}</ul>}
      {(jobs?.length ?? 0) > SHOWN && <button type="button" className={`${smallBtn} mt-2`} onClick={() => setAll(a => !a)}>{all ? 'Show fewer' : `Show all ${jobs!.length}`}</button>}
    </Card>
  </div>
}
