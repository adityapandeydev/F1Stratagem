import { useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import { Action, Actions } from './Actions'
import { control, statusName, type Job, type SeasonCheck, type SeasonChecks } from './controlApi'

const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const Tag = ({ tone, children }: { tone: string; children: string }) =>
  <span className={'ctl-tag ' + tone}><i className={'ctl-dot [&.bad]:bg-[#ef4444] [&&]:[&.run]:bg-[#6366f1] ' + tone}/>{children}</span>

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
  const between = !over && 'After the last race of the season.'
  const step = (name: string, does: string, ask: string, command: string, season: number) => { const j = over ? jobs.find(x => x.command === command && x.args?.season === String(season)) : undefined
    const live = j?.status === 'queued' || j?.status === 'running'
    return <Action name={name} does={does} ask={ask} closed={between} busy={live} start={() => run(command, { season: String(season) })}
      tag={j && <Tag tone={j.status === 'succeeded' ? 'on' : j.status === 'running' ? 'run' : j.status === 'queued' ? 'warn' : 'bad'}>{j.status === 'succeeded' && j.finished_at ? `Done ${day(j.finished_at)}` : statusName(j.status)}</Tag>}/> }
  return <Actions eyebrow="Once a year" title="Checks and the next season">
    {row('summer', 'Check in the summer break', 'From the first race on.')}
    {row('year_end', 'Check at the end of the year', 'After the last race of the season.')}
    {step('Yearly values', 'What changes from year to year, measured for the next season.', `Measures the values of ${over + 1} again and replaces the stored ones. If they change, the season fit has to run again. This can take hours.`, 'predictor.yearly-values', over + 1)}
    {step('Season fit', 'Everything the forecasts of the next season need. Takes hours.', `Fits every model the forecasts of ${over + 1} need. This takes hours and uses most of the computer.`, 'predictor.season-fit', over + 1)}
    {step('Race settings', 'How the races of the finished season ran, then its driver swaps.', `Fits the race settings of ${over} again, then simulates all driver swaps of ${over} and replaces the ones on the site. This can take hours.`, 'predictor.race-settings', over)}
    {step('Fan calendars', 'The cars of the next season for calendars built by fans.', `Fits the race model of ${over + 1} and replaces the stored one. This can take hours.`, 'predictor.calendar-prepare', over + 1)}
  </Actions>
}
