import { useState, type CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Segments } from '../championship/Segments'
import { h3, h3Small, Legend, percent, share, Stack } from '../analysis/breakdowns'
import { engineReliability } from '../methods/history'
import type { EngineRun, EventRef, Reliability, ReliabilityCount, ReliabilitySeason } from '../api/types/reliability'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

const FEW = 20

/** How often cars broke down in every season since 1950, for all cars and for the cars of one engine maker. */
export function EngineReliability() {
  const state = useApi(signal => getJson<Reliability>('/api/v1/history/reliability', signal), [])
  const [picked, setPicked] = useState('')
  if (state.status !== 'ok' || !state.data.makers.length) return null
  const d = state.data, m = d.makers.find(x => x.engine.name === picked) ?? d.makers[0]
  const own = new Map(m.seasons.map(s => [s.season, s.count]))
  // one scale for both charts: 60 %, or as much more as the chosen maker's worst season needs
  const max = Math.max(60, ...[...d.seasons, ...m.seasons].map(s => Math.ceil(share(s.count) / 10) * 10))
  const unknown = d.seasons.reduce((n, s) => n + s.count.no_cause, 0), few = m.seasons.filter(s => s.count.starts < FEW)
  const notes: (Note | false)[] = [
    few.length > 0 && ['Seasons with few starts', `${m.engine.name} powered fewer than ${FEW} starts in ${few.map(s => s.season).join(', ')}, so one breakdown moves those bars a lot.`],
    unknown > 0 && ['No cause given', `${unknown} retirements since 1950 have no cause in the results and are not counted as breakdowns.`],
  ]
  return <Card className="champ-full" eyebrow="Reliability since 1950" title="How often cars broke down" table={sheet(d.seasons, { Season: s => s.season, 'Starts, all cars': s => s.count.starts, 'Breakdowns, all cars': s => s.count.broke, 'All cars (%)': s => share(s.count), [`Starts, ${m.engine.name}`]: s => own.get(s.season)?.starts, [`Breakdowns, ${m.engine.name}`]: s => own.get(s.season)?.broke, [`${m.engine.name} (%)`]: s => { const c = own.get(s.season); return c && share(c) } })}
    actions={<Segments label="Engine maker" options={d.makers.map(x => x.engine.name)} value={m.engine.name} change={setPicked}/>}>
    <Legend className="mb-4.5"/>
    <h3 className={h3}>All cars<small className={h3Small}>share of starts that ended in a breakdown</small></h3>
    <Years seasons={d.seasons} of={s => s.count} max={max}/>
    <h3 className={`${h3} mt-6.5`}>Cars with a {m.engine.name} engine<small className={h3Small}>the line is all cars that season</small></h3>
    <Years seasons={d.seasons} of={s => own.get(s.season)} max={max} marked/>
    <div className="ml-9.5 mt-2 relative h-4.5 text-muted text-[12px] upto-700:text-[10.5px]" aria-hidden="true">{d.seasons.map((s, i) => s.season % 10 === 0 &&
      <span key={s.season} className="absolute" style={{ left: `${i / d.seasons.length * 100}%` }}>{s.season}</span>)}</div>
    <div className="mt-8 gap-12 grid grid-cols-2 upto-1000:grid-cols-[minmax(0,1fr)] upto-1000:gap-8.5">
      <Runs runs={d.runs}/>
      <Decades all={d.seasons} own={m.seasons} name={m.engine.name}/>
    </div>
    <Method m={engineReliability} lead="Breakdowns only: crashes, punctures and penalties are left out." notes={notes}/>
  </Card>
}

/** A column per season; `marked` draws the share of all cars across each column. */
function Years({ seasons, of, max, marked = false }: { seasons: ReliabilitySeason[]; of: (s: ReliabilitySeason) => ReliabilityCount | undefined; max: number; marked?: boolean }) {
  return <div className="ml-9.5 relative">
    <div className="inset-0 absolute pointer-events-none" aria-hidden="true">{Array.from({ length: Math.floor(max / 20) + 1 }, (_, i) => i * 20).map(v =>
      <span key={v} className="inset-x-0 absolute border-t border-t-line" style={{ bottom: `${v / max * 100}%` }}><small className="-left-9.5 -top-2 absolute w-7.5 text-right text-muted text-[11px]">{v}%</small></span>)}</div>
    <div className="gap-0.75 relative grid grid-cols-[repeat(var(--n),minmax(0,1fr))] h-44 upto-700:gap-px" style={{ '--n': seasons.length } as CSSProperties}>
      {seasons.map(s => { const c = of(s)
        return <div key={s.season} className="gap-px relative flex flex-col justify-end" {...tip(c ? { who: String(s.season), big: percent(c), say: 'of starts ended in a breakdown', foot: `${c.broke} in ${c.starts} starts${marked ? ` · all cars ${percent(s.count)}` : ''}` } : { who: String(s.season), why: 'Did not race.' })}>
          {c && <Stack count={c} of={c.starts} max={max / 100} tight/>}
          {c && marked && <span className="-inset-x-0.5 absolute border-t-2 border-t-ink upto-700:inset-x-0" style={{ bottom: `${share(s.count) / max * 100}%` }}/>}
        </div> })}
    </div>
  </div>
}

const race = (e: EventRef) => `${e.season} race ${e.round}`

function Runs({ runs }: { runs: EngineRun[] }) {
  return <section>
    <h3 className={h3}>Longest runs without an engine failure<small className={h3Small}>starts in a row, all its cars together</small></h3>
    <ol>{runs.map(r => <li key={r.engine.id} {...tip({ who: r.engine.name, text: `${r.from.name} ${r.from.season} to ${r.to.name} ${r.to.season}` })}
      className="gap-x-3 gap-y-1 grid grid-cols-[minmax(0,112px)_minmax(0,1fr)_186px] items-center min-h-9 border-t border-t-line text-[13.5px] upto-700:grid-cols-[84px_minmax(0,1fr)] upto-700:py-1.75">
      <span className="font-[650] truncate">{r.engine.name}</span>
      <span className="gap-2.25 flex items-center font-bold tabular-nums"><i className="h-2.5 rounded-r-sm bg-[color-mix(in_srgb,var(--muted)_55%,transparent)]" style={{ width: `${r.starts / runs[0].starts * 82}%` }}/>{r.starts}</span>
      <span className="text-right text-muted text-[12.5px] upto-700:col-span-2 upto-700:text-left">{race(r.from)} to {r.current ? 'now' : race(r.to)}</span></li>)}</ol>
  </section>
}

const decade = (s: ReliabilitySeason) => Math.floor(s.season / 10) * 10
const total = (list: ReliabilitySeason[]) => list.reduce((n, s) => ({ starts: n.starts + s.count.starts, broke: n.broke + s.count.broke, engine: n.engine + s.count.engine }), { starts: 0, broke: 0, engine: 0 })

function Decades({ all, own, name }: { all: ReliabilitySeason[]; own: ReliabilitySeason[]; name: string }) {
  const last = all[all.length - 1].season
  const row = 'grid grid-cols-[minmax(0,1fr)_80px_80px_96px] items-center tabular-nums upto-700:grid-cols-[minmax(0,1fr)_60px_68px_84px] [&>:nth-child(n+2)]:text-right'
  return <section>
    <h3 className={h3}>Decade by decade<small className={h3Small}>share of starts that ended in a breakdown</small></h3>
    <div className={`${row} min-h-6 text-muted text-[11.5px]`}><span/><span>All cars</span><span className="truncate">{name}</span><span>Engine only</span></div>
    {[...new Set(all.map(decade))].map(t => { const a = total(all.filter(s => decade(s) === t)), b = total(own.filter(s => decade(s) === t))
      return <div key={t} className={`${row} min-h-9 border-t border-t-line text-[13.5px]`}>
        <span>{t + 9 > last ? `${t} to now` : `${t}s`}</span><b>{Math.round(a.broke / a.starts * 100)}%</b>
        <span>{b.starts ? `${Math.round(b.broke / b.starts * 100)}%` : '–'}</span>
        <span>{!b.starts ? '–' : b.engine ? `1 in ${Math.round(b.starts / b.engine)}` : `none in ${b.starts}`}</span></div> })}
  </section>
}
