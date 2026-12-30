import { useState, type CSSProperties } from 'react'
import { useRankMotion } from './useRankMotion'
import { Counter } from './Counter'
import { Card } from '../ui/Card'
import { Loading } from '../ui/States'
import { Segments } from './Segments'
import { curve } from './curve'
import { about, colour, fmt, type Division, type Entry } from './standings'
import { tip } from '../ui/tip'

const modes = ['Points', 'Average finish', 'Points per start'] as const
const titles: Record<Division, string> = { Drivers: 'Drivers’ championship', Constructors: 'Constructors’ championship',
  Engines: 'Engine manufacturers', Nations: 'Points by nationality', Teammates: 'Teammate comparison' }

function Sparkline({ series, name }: { series: Entry['series']; name: string }) {
  const values = series.flatMap(s => s ? s.points : [])
  if (!values.length) return <>–</>
  const min = Math.min(0,...values), max = Math.max(...values)
  const paths: [number,number][][] = []
  let run: [number, number][] = []
  series.forEach((point,i) => {
    if (!point) { run=[]; return }
    if (!run.length) paths.push(run)
    run.push([3+i*142/Math.max(1,series.length-1), 32-(point.points-min)*27/Math.max(1,max-min)])
  })
  const last = paths.at(-1)!.at(-1)!
  return <svg className="inline-block w-[clamp(88px,9vw,150px)] h-8.5 text-(color:--series) align-middle" viewBox="0 0 150 38" role="img" aria-label={`Season trend from ${fmt(values[0])} to ${fmt(values.at(-1)!)} points`}
    {...tip({ who: name, side: 'the season so far', big: fmt(values.at(-1)!), say: values.at(-1) === 1 ? 'point' : 'points' })}>
    {paths.map((points,i)=><path key={i} d={curve(points)} stroke="currentColor" strokeWidth="2" fill="none"/>)}
    <circle cx={last[0]} cy={last[1]} r="2.5" fill="currentColor"/>
  </svg>
}

export function StandingsTable({ rows, year, division, loading }: {rows:Entry[]; year:number; division:Division; loading:boolean}) {
  const [mode,setMode] = useState<typeof modes[number]>('Points')
  const driverView = division === 'Drivers' || division === 'Teammates'
  const individual = driverView || division === 'Constructors'
  const metric = individual ? mode : 'Points'
  const score = (r:Entry) => metric === 'Points' ? r.points : metric === 'Average finish' ? r.average :
    r.stats?.starts ? r.points / r.stats.starts : null
  const sorted = metric === 'Points' ? rows : [...rows].sort((a,b) => {
    const av=score(a), bv=score(b)
    if(av === null) return bv === null ? 0 : 1
    if(bv === null) return -1
    return metric === 'Average finish' ? av-bv : bv-av
  })
  const body = useRankMotion<HTMLTableSectionElement>(sorted)
  const identity = driverView ? 'Driver' : division === 'Constructors' ? 'Constructor' : division === 'Nations' ? 'Nation' : 'Engine'
  return <Card className="champ-full" eyebrow="Full standings" title={titles[division]} actions={<>
    {individual && <Segments options={modes} label="Standings order" value={metric} change={setMode}/>}
    {!!rows.length && <span className="chip">{rows.length} {driverView ? 'drivers' : division.toLowerCase()}</span>}
  </>}>
    <div className="overflow-auto [scrollbar-width:thin]" role="region" aria-label="Championship standings" tabIndex={0}>
      <table className="rows-pill"><thead><tr>
        <th scope="col">Pos</th><th scope="col">{identity}</th>{driverView && <th scope="col">Team</th>}
        <th scope="col">{metric}</th><th scope="col">Gap</th><th scope="col">Wins</th>
        {individual && <><th scope="col">Podiums</th><th scope="col">Poles</th><th scope="col">Last five races</th></>}
        <th scope="col">Season trend</th>
      </tr></thead>
      <tbody ref={body}>{sorted.map((r,i) => <tr className="tint standing-row" key={r.id} {...about(division, r.id)}
        style={{...colour(r.team,year),'--row-delay':Math.min(i,14)*20+'ms'} as CSSProperties}>
        <td>{r.positionText || '–'}</td><th className="px-2 py-0 h-12.5" scope="row"><div className="gap-2 flex items-center font-[650]"><i className="rounded-[3px] w-1 h-6.5 bg-(color:--series)"/>{r.name}
          {r.country && <span className="nationality px-1.5 py-0.75 rounded-md text-[10px] bg-surface text-muted">{r.country}</span>}</div></th>
        {driverView && <td>{r.teamName ?? r.team ?? '–'}</td>}
        <td className="score text-ink font-bold text-[15px]"><Counter value={score(r)}/></td>
        <td><Counter value={r.points-rows[0].points}/></td>
        <td><Counter value={r.wins}/></td>{individual && <><td><Counter value={r.stats?.podiums}/></td><td><Counter value={r.stats?.poles}/></td>
          <td><div className="gap-1 flex items-center justify-end" {...tip(driverView ? 'Race classifications' : 'Best car in each race')}>
            {r.finishes.slice(-5).map((f,j)=><span className="px-0.75 rounded-md grid items-center justify-items-center min-w-6 h-5.5 text-[11px] font-bold bg-surface data-[place=1]:bg-(color:--status-provisional) data-[place=1]:text-canvas [&:is([data-place='2'],[data-place='3'])]:text-canvas [&&]:[&:is([data-place=R],[data-place=DNF])]:text-error [&&]:[&:is([data-place='2'],[data-place='3'])]:bg-ink" key={j} data-place={f}>{f === 'R' ? 'DNF' : f ?? '–'}</span>)}</div></td></>}
        <td><Sparkline series={r.series} name={r.name}/></td>
      </tr>)}</tbody></table>
    </div>
    {loading ? <Loading shape="table" rows={20}/> : !rows.length && <p className="state empty">No standings available for this selection.</p>}
  </Card>
}
