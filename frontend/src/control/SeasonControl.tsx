import { useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import { Card } from '../ui/Card'
import { tip } from '../ui/tip'
import { control, type SeasonCheck, type SeasonChecks } from './controlApi'

const name = { summer: 'Summer break', year_end: 'Year end' }
const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const primaryClass = 'border-(color:--tab-ink) bg-transparent bg-(image:--tab-ink) text-tab-ink-text hover:enabled:border-muted'

function state(c: SeasonCheck): [tone: string, text: string] {
  if (c.state === 'running') return ['run', 'Running']
  if (c.state === 'failed') return ['bad', 'Failed']
  if (c.state === 'done') return ['on', `Done ${c.recorded_at ? day(c.recorded_at) : ''}`]
  return ['warn', `Due ${day(c.due)}`]
}

/** The two checks of a season's results, and the work between two seasons in its order. */
export function SeasonControl({ run, say }: {
  run: (command: string, args: Record<string, string>) => void
  say: (m: { ok: boolean; text: string }) => void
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
      say({ ok: true, text: `${name[c.kind]} check of ${c.season} queued.` })
    } catch (e) { say({ ok: false, text: e instanceof ApiError ? e.message : String(e) }) } finally { setBusy(false) }
  }
  const button = (c: SeasonCheck) => <button type="button" className={`ctl-btn ${primaryClass}`} disabled={busy || !c.through || c.state === 'running'}
    {...(c.through ? {} : tip({ who: 'Not yet', why: c.kind === 'summer' ? 'Between the first race and the last.' : 'After the last race of the season.' }))}
    onClick={() => start(c)}>{c.state === 'failed' ? 'Try again' : 'Start now'}</button>
  const over = data?.finished_season ?? 0
  const yearly: [string, string, string, string][] = [
    ['Yearly values', `What changes from year to year, measured for ${over + 1}.`, 'predictor.yearly-values', String(over + 1)],
    ['Season fit', `Everything the forecasts of ${over + 1} need. Hours.`, 'predictor.season-fit', String(over + 1)],
    ['Race settings for driver swaps', `How the races of ${over} ran, then its driver swaps. Hours.`, 'predictor.race-settings', String(over)],
    ['Fan calendars', `The race model of ${over + 1}.`, 'predictor.calendar-prepare', String(over + 1)],
  ]
  return <>
    <Card className="ctl-action gap-3 grid" eyebrow="Season" title="Check the results again">
      <p className="ctl-hint">Every race so far is fetched again, everything made from it is computed again, then the check is recorded. Takes hours.</p>
      {data?.checks.map(c => { const [tone, text] = state(c)
        return <div key={c.season + c.kind} className="gap-3 flex items-center justify-between">
          <span className="gap-1 grid justify-items-start text-[13.5px] font-semibold">{name[c.kind]} {c.season}
            <span className={'ctl-tag ' + tone}><i className={'ctl-dot [&.bad]:bg-[#ef4444] [&&]:[&.run]:bg-[#6366f1] ' + tone}/>{text}</span></span>
          {button(c)}
        </div> })}
      {data && <p className="ctl-hint">{data.automatic ? 'Both start by themselves on their day.' : 'They do not start by themselves: the weekend jobs are switched off.'}</p>}
    </Card>
    {over > 0 && <Card className="ctl-action gap-3 grid" eyebrow="Season" title={`From ${over} to ${over + 1}`}>
      <p className="ctl-hint">In this order, after the year-end check.</p>
      <ol className="m-0 p-0 gap-3 grid list-none">{yearly.map(([title, hint, command, season], i) =>
        <li key={command} className="gap-3 flex items-center justify-between">
          <span className="gap-0.5 grid text-[13.5px] font-semibold"><span>{i + 1}. {title}</span><small className="text-muted text-[12.5px] font-normal">{hint}</small></span>
          <button type="button" className="ctl-btn" onClick={() => run(command, { season })}>Start</button>
        </li>)}</ol>
    </Card>}
  </>
}
