import { useState, type CSSProperties } from 'react'
import { CUP, FLAG, Tile } from '../analysis/Tile'
import { colour } from '../championship/standings'
import { shortName } from '../seasons/shared'
import { teamDisplayName } from '../theme/teamColours'
import type { CircuitWin, CircuitWinner, HistoryCircuit } from '../api/types/history-circuit'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

const FEW = 5
const YEAR = 'size-6.25 grid place-items-center rounded-lg not-italic text-[10.5px] font-[750] text-white tabular-nums bg-[linear-gradient(160deg,var(--series),color-mix(in_srgb,var(--series)_72%,#000))]'
const last = (w: CircuitWinner) => w.wins[w.wins.length - 1]
const team = (w: CircuitWin) => teamDisplayName(w.team.name, w.season)

/** The most wins at a circuit, every win a square with its year in the colour of the team that won. */
export function CircuitWins({ d }: { d: HistoryCircuit }) {
  const [all, setAll] = useState(false)
  const [drivers, teams] = [d.driver_wins, d.constructor_wins], latest = d.races.find(r => r.winners.length)
  if (!drivers.length || !latest) return <Card className="champ-full" eyebrow="Most wins" title="Drivers and constructors"><Empty>No race has been run here yet.</Empty></Card>
  const best = (list: CircuitWinner[], name: (w: CircuitWinner) => string) => { const ties = list.filter(w => w.wins.length === list[0].wins.length).length
    return ties === 1 ? name(list[0]) : ties === 2 ? `${name(list[0])} and ${name(list[1])}` : `${name(list[0])}, the latest of several` }
  const wins = (n: number) => n === 1 ? 'win' : 'wins'
  const named = (w: CircuitWinner) => team(last(w)), top = last(drivers[0]), first = latest.winners[0]
  const rows = (list: CircuitWinner[], stick: boolean) => <ol>{(all ? list : list.slice(0, FEW)).map(w =>
    <li key={w.id} {...{ [stick ? 'data-team' : 'data-driver']: w.id }} className="gap-3 grid grid-cols-[164px_minmax(0,1fr)_34px] items-center min-h-9.25 text-[13.5px] upto-560:grid-cols-[minmax(0,1fr)_34px] upto-560:gap-y-2 upto-560:py-2 upto-560:border-t upto-560:border-line">
      <span className="tint flex items-center font-[650]" style={stick ? colour(last(w).team.name, last(w).season) : undefined}>{stick && <i className="flex-none w-0.75 h-3.75 mr-2.25 rounded-[2px] bg-(color:--series)"/>}{stick ? named(w) : w.name}</span>
      <span className="py-1 gap-1 flex flex-wrap upto-560:col-span-full upto-560:row-[2] upto-560:p-0">{w.wins.map(x => <i key={x.event_key} className={`tint ${YEAR}`} style={colour(x.team.name, x.season)} {...tip({ who: `${x.season} ${shortName(x.race)}`, side: stick ? undefined : team(x) })}>{String(x.season).slice(2)}</i>)}</span>
      <b className={`text-right text-[17px] tabular-nums ${w.wins.length === list[0].wins.length ? 'text-(color:--fastest)' : ''}`}>{w.wins.length}</b></li>)}</ol>
  return <Card className="champ-full" eyebrow="Most wins" title="Drivers and constructors" table={sheet([...drivers.map(w => ({ w, kind: 'Driver' })), ...teams.map(w => ({ w, kind: 'Constructor' }))], { Kind: r => r.kind, Name: r => r.kind === 'Driver' ? r.w.name : named(r.w), Wins: r => r.w.wins.length, Seasons: r => r.w.wins.map(x => x.season).join(' ') })}>
    <div className="mb-6 gap-2 grid grid-cols-3 upto-560:grid-cols-2">
      <Tile label="Driver" big={drivers[0].wins.length} unit={wins(drivers[0].wins.length)} say={best(drivers, w => w.name)} className="tint" style={colour(top.team.name, top.season)} tone="var(--series)" icon={CUP}/>
      <Tile label="Team" big={teams[0].wins.length} unit={wins(teams[0].wins.length)} say={best(teams, named)} className="tint" style={colour(last(teams[0]).team.name, last(teams[0]).season)} tone="var(--series)" icon={CUP}/>
      <Tile label="Last winner" big={latest.season} say={`${latest.winners.map(w => `${w.driver.given_name} ${w.driver.family_name}`).join(' and ')}, ${teamDisplayName(first.constructor.name, latest.season)}`} className="tint upto-560:col-span-2" style={colour(first.constructor.name, latest.season)} tone="var(--series)" icon={FLAG}/>
    </div>
    <div className="gap-x-12 gap-y-6 grid grid-cols-2 upto-1000:grid-cols-[minmax(0,1fr)]"><section><p className="eyebrow mb-2">Drivers</p>{rows(drivers, false)}</section>
      <section><p className="eyebrow mb-2">Constructors</p>{rows(teams, true)}</section></div>
    <p className="mt-3 gap-x-6 gap-y-2 flex flex-wrap items-center text-[12.5px] text-muted"><span className="gap-2 inline-flex items-center"><i className={`${YEAR} [&&]:size-5.25`} style={{ '--series': '#7b808e' } as CSSProperties}>{String(top.season).slice(2)}</i>a win, with its year, in the colour of the team that won</span>
      {Math.max(drivers.length, teams.length) > FEW && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="ml-auto px-3 py-1 rounded-pill border border-line bg-surface text-ink text-[12.5px] font-semibold cursor-pointer hover:bg-surface-hover">{all ? 'Show fewer' : 'Show the first ten'}</button>}</p>
  </Card>
}
