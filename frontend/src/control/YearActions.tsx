import { useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import { Action, Actions } from './Actions'
import { control, STATE, statusName, type Job, type SeasonCheck, type SeasonChecks, type YearlyState } from './controlApi'

const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const Tag = ({ tone, children }: { tone: string; children: string }) =>
  <span className={'ctl-tag ' + tone}><i className={'ctl-dot [&.bad]:bg-[#ef4444] [&&]:[&.run]:bg-[#6366f1] ' + tone}/>{children}</span>

const STEPS = ['predictor.yearly-values', 'predictor.season-fit', 'predictor.race-settings', 'predictor.calendar-prepare']
/** Why a step is needed, in place of what it does. */
const WHY: Record<string, string> = {
  code: 'The model code has changed since it was made.', data: 'Results of an earlier season have changed since it was made.',
  older: 'The stored one is older than the season fit.', unfinished: 'It stopped part-way and goes on where it was.',
}

/** What of the yearly steps is needed, looked up when the panel opens, after each of them and every five minutes. */
function useYearlyState(season: number, made: string): { state: YearlyState | null; waiting: string } {
  const [state, setState] = useState<YearlyState | null>(null)
  const [waiting, setWaiting] = useState('Checking whether it is needed…')
  useEffect(() => {
    if (!season) return
    let alive = true, timer = 0
    const later = (ms: number, f: () => void) => { if (alive) timer = window.setTimeout(f, ms) }
    const look = async (id: number, turn: number) => {
      try {
        const j = await control.job(id)
        if (!alive) return
        if (j.status === 'succeeded' && j.summary) { setState(JSON.parse(j.summary)); return later(300_000, ask) }
        if (j.status === 'failed' || j.status === 'cancelled') { setState(null); setWaiting('Whether it is needed could not be checked.'); return later(300_000, ask) }
        if (j.status === 'queued' && turn > 6) setWaiting('Waiting for the job runner.')
      } catch { /* the next turn asks again */ }
      later(1500, () => look(id, turn + 1))
    }
    const ask = async () => {
      try { const r = await control.run(STATE, { season: String(season) }); if (alive) look(r.job.id, 0) } catch { later(15_000, ask) }
    }
    ask()
    return () => { alive = false; clearTimeout(timer) }
  }, [season, made])
  return { state, waiting }
}

/** What is done once every year: the two checks of the results, then the steps from the season that ended to the next one. */
export function YearActions({ jobs, run, say }: {
  jobs: Job[]; run: (command: string, args: Record<string, string>) => void; say: (m: { ok: boolean; text: string }) => void
}) {
  const [data, setData] = useState<SeasonChecks | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    const load = () => control.checks().then(r => alive && setData(r), () => {})
    load()
    const t = setInterval(load, 15_000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  const start = async (c: SeasonCheck) => {
    setBusy(true)
    try {
      setData(await control.startCheck(c.season, c.kind))
      say({ ok: true, text: 'The check is queued.' })
    } catch (e) { say({ ok: false, text: e instanceof ApiError ? e.message : String(e) }) } finally { setBusy(false) }
  }
  // the checks of the season that ended last stay until they are done
  const check = (kind: SeasonCheck['kind']) => { const all = (data?.checks ?? []).filter(c => c.kind === kind); return all.find(c => c.through && c.state !== 'done') ?? all.at(-1) }
  const row = (kind: SeasonCheck['kind'], name: string, early: string) => { const c = check(kind)
    return <Action name={name} button={c?.state === 'failed' ? 'Try again' : 'Start'} busy={busy || !c || c.state === 'running'} closed={c && !c.through && early}
      does="Fetches every race of the season again and computes everything from it."
      ask={`Downloads every race of ${c?.season ?? 'the season'} so far again and replaces what changed, then computes every figure from it. This takes hours.`}
      tag={c && (c.state === 'running' ? <Tag tone="run">Running</Tag> : c.state === 'failed' ? <Tag tone="bad">Failed</Tag> : c.state === 'done' && c.recorded_at ? <Tag tone="on">{`Done ${day(c.recorded_at)}`}</Tag>
        : <span className="text-muted text-[12px] font-medium">{day(c.due)}</span>)} start={() => c && start(c)}/> }
  const over = data?.finished_season ?? 0
  const made = jobs.filter(j => STEPS.includes(j.command) && j.finished_at).map(j => j.id).join()
  const { state, waiting } = useYearlyState(over ? over + 1 : 0, made)
  // a job of the queue that runs is no reason to wait: the next one queues behind it
  const elsewhere = !!state?.running.length && !jobs.some(j => j.status === 'running' && j.command.startsWith('predictor.'))
  const step = (name: string, does: string, ask: string, key: keyof YearlyState['steps'], season: number) => { const s = state?.steps[key]
    const j = jobs.find(x => x.command === 'predictor.' + key && x.args?.season === String(season)), live = j?.status === 'queued' || j?.status === 'running'
    const closed = !over ? 'After the last race of the season.' : !s ? waiting : s.state === 'done' ? 'Up to date: neither the model code nor the data has changed since.'
      : s.state === 'waits' ? s.why === 'values' ? 'After the yearly values.' : 'After the season fit.' : elsewhere && 'Another long run of the predictor is going on this computer.'
    return <Action name={name} does={(s && WHY[s.why]) || does} ask={ask} closed={live ? false : closed} busy={live} start={() => run('predictor.' + key, { season: String(season) })}
      tag={live ? <Tag tone={j.status === 'running' ? 'run' : 'warn'}>{statusName(j.status)}</Tag> : s?.state === 'done' && s.at ? <Tag tone="on">{`Done ${day(s.at)}`}</Tag>
        : j?.status === 'failed' ? <Tag tone="bad">Failed</Tag> : s?.state === 'needed' ? <Tag tone="warn">Needed</Tag> : undefined}/> }
  return <Actions eyebrow="Once a year" title="Checks and the next season">
    {row('summer', 'Check in the summer break', 'From the first race on.')}
    {row('year_end', 'Check at the end of the year', 'After the last race of the season.')}
    {step('Yearly values', 'What changes from year to year, measured for the next season.', `Measures the values of ${over + 1} again and replaces the stored ones. If they change, the season fit has to run again. This can take hours.`, 'yearly-values', over + 1)}
    {step('Season fit', 'Everything the forecasts of the next season need. Takes hours.', `Fits every model the forecasts of ${over + 1} need. This takes hours and uses most of the computer.`, 'season-fit', over + 1)}
    {step('Race settings', 'How the races of the finished season ran, then its driver swaps.', `Fits the race settings of ${over} again, then simulates all driver swaps of ${over} and replaces the ones on the site. This can take hours.`, 'race-settings', over)}
    {step('Fan calendars', 'The cars of the next season for calendars built by fans.', `Fits the race model of ${over + 1} and replaces the stored one. This can take hours.`, 'calendar-prepare', over + 1)}
  </Actions>
}
