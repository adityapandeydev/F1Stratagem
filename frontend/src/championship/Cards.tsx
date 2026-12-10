import { useState, type ReactNode } from 'react'
import { useRankMotion } from './useRankMotion'
import { Counter } from './Counter'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour, fmt, type Entry, type RoundExtras } from './standings'
import type { GroupStanding } from '../api/types/season-progression'
import { teamDisplayName } from '../theme/teamColours'

export function Leader({ entries, year, loading, odds }: { entries: Entry[]; year: number; loading: boolean;
  odds?: NonNullable<RoundExtras['titleProbability']>['Drivers'] }) {
  const leader = entries[0]
  return <Card className="champ-leader" eyebrow="Leader">
    {loading ? <Loading label="Loading leader…"/> : !leader ? <Empty>No leader published.</Empty> : <>
      <div key={leader.id} className="leader-name tint" style={colour(leader.team, year)}>
        <strong>{leader.name}</strong><small>{[leader.teamName !== leader.name && leader.teamName, leader.number && '#'+leader.number, leader.country].filter(Boolean).join(' · ')}</small>
      </div>
      <p className="leader-score"><Counter value={leader.points}/><span>pts</span></p>
      <div className="leader-margins">{entries.slice(1,3).map(r => <span key={r.id} className="chip">
        +<Counter value={leader.points-r.points}/> over {r.number ? r.name.split(' ').at(-1) : r.name}</span>)}</div>
      <dl className="leader-stats">{Object.entries({Wins:leader.wins,Podiums:leader.stats?.podiums,Poles:leader.stats?.poles,Fastest:leader.stats?.fastest_laps}).map(([label,value]) =>
        <div key={label}><dt>{label}</dt><dd><Counter value={value}/></dd></div>)}</dl>
      <div className="probability"><p className="eyebrow">Title probability</p>
        <div className="probability-track" aria-hidden="true">{odds?.map(o =>
          <i key={o.label} className="tint" style={{...colour(o.team,year), width:o.percent+'%'}}/>)}</div>
        {odds?.length ? <div className="odds-labels">{odds.map(o=><small key={o.label}>{o.label} <b><Counter value={o.percent}/>%</b></small>)}</div>
          : <small>No title forecast published.</small>}</div>
    </>}
  </Card>
}

function RankedBar({ rank, name, points, max, children }: { rank:number; name:ReactNode; points:number; max:number; children:ReactNode }) {
  return <li className="ranked-bar"><span className="quiet">{rank}</span><span>{name}</span>
    <span className="bar-rail"><span className="bar-length" style={{width:Math.min(100,Math.max(0,points / (max || 1) * 100))+'%'}}>{children}</span></span>
    <b><Counter value={points}/></b></li>
}

export function Breakdowns({ constructors, drivers, nations, year, loading, engines }: {
  constructors:Entry[]; drivers:Entry[]; nations:Entry[]; year:number; loading:boolean; engines?:GroupStanding[]
}) {
  const teamsList = useRankMotion<HTMLOListElement>(constructors)
  const nationsList = useRankMotion<HTMLOListElement>(nations)
  // the ten nations with most points, the rest one click away (no hidden inner scroll)
  const [allNations, setAllNations] = useState(false)
  const NATIONS = 10
  return <div className="champ-three">
    <Card eyebrow="Constructors" title="Points by team, split by driver">
      {loading ? <Loading/> : !constructors.length ? <Empty>No constructor points published.</Empty> :
        <ol ref={teamsList}>{constructors.map((team,i) => {
          const members = team.contributions ?? []
          const split = members.length && members.reduce((sum,d)=>sum+d.points,0) === team.points
          return <RankedBar key={team.id} rank={i+1} name={team.name} points={team.points} max={constructors[0].points}>
            {split ? members.map((driver,j) => <i key={driver.id} className="tint" style={{...colour(team.team,year,j), flex:driver.points, minWidth:1}}
              title={driver.name+' · '+fmt(driver.points)+' pts'}/>) : <i className="tint" style={colour(team.team,year)} title={team.name}/>}
          </RankedBar>
        })}</ol>}
    </Card>
    <Card eyebrow="Engine manufacturers" title="Points by power unit, split by team">
      {loading ? <Loading/> : engines?.length ? <ol className="engine-list">{engines.map(engine => {
        const teams = [...engine.members].sort((a,b) => b.points-a.points)
        return <li key={engine.id}>
          <div><strong>{engine.name}</strong><small>{teams.length} {teams.length === 1 ? 'team' : 'teams'}</small><b><Counter value={engine.points}/></b></div>
          <div className="engine-total" style={{width:100*engine.points/(Math.max(...engines.map(e=>e.points)) || 1)+'%'}}>
            {teams.map(t=><i className="tint" key={t.id} style={{...colour(t.name,year),flex:t.points,minWidth:t.points ? 1 : 0}}
              title={teamDisplayName(t.name,year)+' · '+fmt(t.points)+' pts'}/>)}
          </div>
          <small>{teams.map(t=>teamDisplayName(t.name,year)+' '+fmt(t.points)).join(' · ')}</small>
        </li>})}</ol> : <Empty>No power-unit standings for this round.</Empty>}
    </Card>
    <Card eyebrow="Nations" title="Points by driver nationality">
      {loading ? <Loading/> : !nations.length ? <Empty>No nationality breakdown available.</Empty> :
        <><ol ref={nationsList} className="nation-list" aria-label="Points by driver nationality">{(allNations ? nations : nations.slice(0,NATIONS)).map((n,i) => {
          const count = drivers.filter(d => d.country === n.name).length
          return <RankedBar key={n.id} rank={n.position ?? i+1} name={<span className="nation-name">
            <span className="nationality">{n.name}</span><small>{count} {count === 1 ? 'driver' : 'drivers'}</small></span>}
            points={n.points} max={nations[0].points}><i className="nation-bar"/></RankedBar>
        })}</ol>
        {nations.length > NATIONS && <button type="button" className="more-button" aria-expanded={allNations} onClick={() => setAllNations(!allNations)}>
          {allNations ? 'Show the top ten' : `${nations.length-NATIONS} more ${nations.length-NATIONS === 1 ? 'nation' : 'nations'}`}</button>}</>}
    </Card>
  </div>
}
