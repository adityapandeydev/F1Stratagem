import { useState, type ReactNode } from 'react'
import { useRankMotion } from './useRankMotion'
import { Counter } from './Counter'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour, fmt, type Entry, type RoundExtras } from './standings'
import type { GroupStanding } from '../api/types/season-progression'
import { teamDisplayName } from '../theme/teamColours'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'
import { surname } from '../analysis/picked'

const barLengthI = 'flex-1 bg-(color:--series) transition-[flex-grow] duration-440 [transition-timing-function:ease-out] [&&]:motion-reduce:transition-none'

export function Leader({ entries, year, loading, odds }: { entries: Entry[]; year: number; loading: boolean;
  odds?: NonNullable<RoundExtras['titleProbability']>['Drivers'] }) {
  const leader = entries[0]
  return <Card className="champ-leader p-[clamp(22px,2.125vw,34px)] [&.card]:p-(--card-pad) upto-780:min-h-0" eyebrow="Leader">
    {loading ? <Loading shape="figure"/> : !leader ? <Empty>No leader published.</Empty> : <>
      <div key={leader.id} className="tint pl-3.5 border-l-5 border-l-(color:--series) animate-[leader-enter_520ms_cubic-bezier(.2,.8,.2,1)_both] [&&]:motion-reduce:animate-none" style={colour(leader.team, year)}>
        <strong className="text-[clamp(23px,1.75vw,28px)] font-[680] leading-[1.12] tracking-[-.025em] block">{leader.name}</strong><small className="text-muted text-[14px]">{[leader.teamName !== leader.name && leader.teamName, leader.number && '#'+leader.number, leader.country].filter(Boolean).join(' · ')}</small>
      </div>
      <p className="leader-score mt-[clamp(20px,1.9vw,30px)] text-[clamp(80px,7.375vw,118px)] font-[250] leading-[.92] tracking-[-.055em]"><Counter value={leader.points}/><span>pts</span></p>
      <div className="leader-margins mt-4.5 gap-1.75 flex items-center flex-wrap">{entries.slice(1,3).map(r => <span key={r.id} className="chip">
        +<Counter value={leader.points-r.points}/> over {r.number ? surname(r.name) : r.name}</span>)}</div>
      <dl className="mt-5.5 mb-4.5 gap-2 grid grid-cols-[repeat(4,minmax(0,1fr))]">{Object.entries({Wins:leader.wins,Podiums:leader.stats?.podiums,Poles:leader.stats?.poles,Fastest:leader.stats?.fastest_laps}).map(([label,value]) =>
        <div className="px-3.5 py-3 rounded-[14px] border border-line bg-surface-2 min-w-0" key={label}><dt className="text-quiet text-[10px] leading-[1.5] uppercase tracking-[.08em] font-[650]">{label}</dt><dd className="text-[clamp(22px,1.88vw,30px)] font-[620]"><Counter value={value}/></dd></div>)}</dl>
      <div data-screen={odds?.length ? undefined : ""}><p className="eyebrow">Title probability</p>
        <div className="mt-3 mb-1.5 gap-0.75 overflow-hidden rounded-lg bg-(color:--progress) flex h-3" aria-hidden="true">{odds?.map(o =>
          <i key={o.label} className="tint rounded-[inherit] h-full bg-(color:--series) transition-[width] duration-440 ease-[cubic-bezier(.23,.75,.22,1)] [&&]:motion-reduce:transition-none" style={{...colour(o.team,year), width:o.percent+'%'}}/>)}</div>
        {odds?.length ? <div className="gap-2.25 flex items-center justify-between flex-wrap">{odds.map(o=><small className="text-muted text-[12px]" key={o.label}>{o.label} <b><Counter value={o.percent}/>%</b></small>)}</div>
          : <small className="text-muted text-[12px]">No title forecast published.</small>}</div>
    </>}
  </Card>
}

function RankedBar({ rank, name, points, max, children }: { rank:number; name:ReactNode; points:number; max:number; children:ReactNode }) {
  return <li className="gap-2.5 grid grid-cols-[16px_minmax(75px,1fr)_minmax(38px,1.2fr)_42px] items-center min-h-9 text-[13px] font-semibold"><span className="text-muted">{rank}</span><span>{name}</span>
    <span className="overflow-hidden rounded-lg bg-(color:--progress) h-2.5"><span className="gap-px overflow-hidden rounded-[inherit] h-2.5 flex transition-[width] duration-440 ease-[cubic-bezier(.23,.75,.22,1)] [&&]:motion-reduce:transition-none" style={{width:Math.min(100,Math.max(0,points / (max || 1) * 100))+'%'}}>{children}</span></span>
    <b className="text-right"><Counter value={points}/></b></li>
}

export function Breakdowns({ constructors, drivers, nations, year, loading, engines }: {
  constructors:Entry[]; drivers:Entry[]; nations:Entry[]; year:number; loading:boolean; engines?:GroupStanding[]
}) {
  const teamsList = useRankMotion<HTMLOListElement>(constructors)
  const nationsList = useRankMotion<HTMLOListElement>(nations)
  // the ten nations with most points, the rest one click away (no hidden inner scroll)
  const [allNations, setAllNations] = useState(false)
  const NATIONS = 10
  return <div className="champ-three gap-(--section-gap) grid grid-cols-[repeat(3,minmax(0,1fr))] animate-none motion-reduce:animate-none [&&]:upto-1080:grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] [&:nth-child(2)]:[animation-delay:60ms]">
    <Card eyebrow="Constructors" title="Points by team, split by driver" table={sheet(constructors.flatMap((t): { t: Entry; d: string | null; points: number }[] => t.contributions?.length ? t.contributions.map(d => ({ t, d: d.name, points: d.points })) : [{ t, d: null, points: t.points }]), { Team: r => r.t.name, 'Points of the team': r => r.t.points, Driver: r => r.d, 'Points of the driver': r => r.d ? r.points : null })}>
      {loading ? <Loading shape="bars"/> : !constructors.length ? <Empty>No constructor points published.</Empty> :
        <ol ref={teamsList}>{constructors.map((team,i) => {
          const members = team.contributions ?? []
          const split = members.length && members.reduce((sum,d)=>sum+d.points,0) === team.points
          return <RankedBar key={team.id} rank={i+1} name={team.name} points={team.points} max={constructors[0].points}>
            {split ? members.map((driver,j) => <i key={driver.id} className={`tint ${barLengthI}`} style={{...colour(team.team,year,j), flex:driver.points, minWidth:1}}
              {...tip({ who: driver.name, side: teamDisplayName(team.name, year), big: fmt(driver.points), say: 'points' })}/>) : <i className={`tint ${barLengthI}`} style={colour(team.team,year)} {...tip(teamDisplayName(team.name, year))}/>}
          </RankedBar>
        })}</ol>}
    </Card>
    <Card eyebrow="Engine manufacturers" title="Points by power unit, split by team" table={engines?.length ? sheet(engines.flatMap(e => e.members.map(t => ({ e, t }))), { Engine: r => r.e.name, 'Points of the engine': r => r.e.points, Team: r => teamDisplayName(r.t.name, year), 'Points of the team': r => r.t.points }) : undefined}>
      {loading ? <Loading shape="bars" rows={5}/> : engines?.length ? <ol>{engines.map(engine => {
        const teams = [...engine.members].sort((a,b) => b.points-a.points)
        return <li className="py-3 border-t border-t-line first:border-t-0" key={engine.id}>
          <div className="gap-2.25 flex items-center"><strong>{engine.name}</strong><small className="text-quiet text-[12px]">{teams.length} {teams.length === 1 ? 'team' : 'teams'}</small><b className="ml-auto"><Counter value={engine.points}/></b></div>
          <div className="my-1.5 gap-0.5 rounded-lg flex items-center h-2.5 transition-[width] duration-440 ease-[cubic-bezier(.23,.75,.22,1)] [&&]:motion-reduce:transition-none" style={{width:100*engine.points/(Math.max(...engines.map(e=>e.points)) || 1)+'%'}}>
            {teams.map(t=><i className="tint rounded-[inherit] h-full bg-(color:--series) transition-[flex-grow] duration-440 [transition-timing-function:ease-out] [&&]:motion-reduce:transition-none" key={t.id} style={{...colour(t.name,year),flex:t.points,minWidth:t.points ? 1 : 0}}
              {...tip({ who: teamDisplayName(t.name, year), side: engine.name, big: fmt(t.points), say: 'points' })}/>)}
          </div>
          <small className="text-quiet text-[12px]">{teams.map(t=>teamDisplayName(t.name,year)+' '+fmt(t.points)).join(' · ')}</small>
        </li>})}</ol> : <Empty>No power-unit standings for this round.</Empty>}
    </Card>
    <Card eyebrow="Nations" title="Points by driver nationality" table={sheet(nations, { Place: (_, i) => i + 1, Nation: n => n.name, Points: n => n.points })}>
      {loading ? <Loading shape="bars"/> : !nations.length ? <Empty>No nationality breakdown available.</Empty> :
        <><ol ref={nationsList} className="nation-list" aria-label="Points by driver nationality">{(allNations ? nations : nations.slice(0,NATIONS)).map((n,i) => {
          const count = drivers.filter(d => d.country === n.name).length
          return <RankedBar key={n.id} rank={n.position ?? i+1} name={<span className="gap-1.5 flex items-center flex-wrap">
            <span className="nationality px-1.5 py-0.75 rounded-md text-[10px] bg-surface text-muted">{n.name}</span><small className="text-[11px] text-quiet font-[450]">{count} {count === 1 ? 'driver' : 'drivers'}</small></span>}
            points={n.points} max={nations[0].points}><i className="flex-1 bg-transparent bg-[linear-gradient(90deg,var(--pressed),var(--status-swept))] transition-[flex-grow] duration-440 [transition-timing-function:ease-out] [&&]:motion-reduce:transition-none"/></RankedBar>
        })}</ol>
        {nations.length > NATIONS && <button type="button" className="px-4 py-1.75 mx-auto mt-2.5 rounded-pill border border-line block bg-surface-2 text-muted text-[12.5px] cursor-pointer hover:text-ink enabled:cursor-pointer" aria-expanded={allNations} onClick={() => setAllNations(!allNations)}>
          {allNations ? 'Show the top ten' : `${nations.length-NATIONS} more ${nations.length-NATIONS === 1 ? 'nation' : 'nations'}`}</button>}</>}
    </Card>
  </div>
}
