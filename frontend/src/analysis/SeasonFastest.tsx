import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import type { FastestCount, FastestRace, FastestTally, PartOwner, Teammate } from '../api/types/season-fastest-laps'
import type { RaceSummary } from '../api/types/season-races'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { seasonFastest } from '../methods/race'
import { shortName } from '../seasons/shared'
import { inkOn, teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Drawing } from '../ui/Drawing'
import { Frames } from '../ui/Frames'
import { Method, type Note } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { TONES } from './LapTape'
import { seasonFastestTable } from './tables'
import { Tile } from './Tile'
import { count } from './Tyre'

const PARTS = [['lap', 'The lap', 'Lap'], ['s1', 'Sector 1', 'S1'], ['s2', 'Sector 2', 'S2'], ['s3', 'Sector 3', 'S3'], ['trap', 'Speed trap', 'Trap']] as const
type Part = typeof PARTS[number][0]
export type By = 'Drivers' | 'Teams'
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`
const figure = (part: Part, v: number) => part === 'lap' ? clock(v) : part === 'trap' ? `${v} km/h` : `${v.toFixed(3)} s`
/** A cell in the colour of its car, with black or white text, whichever reads better. */
const paint = (o: Teammate, year: number, by: By) => { const step = by === 'Teams' ? 0 : o.place, team = o.driver.team.name
  return { ...colour(team, year, step), '--ink-dark': inkOn(team, year, 'dark', step), '--ink-light': inkOn(team, year, 'light', step) } as CSSProperties }
/** The level ones of a part: each driver, or each team once. */
const heads = (p: PartOwner, by: By) => by === 'Drivers' ? p.drivers : p.drivers.filter((o, i) => p.drivers.findIndex(x => x.driver.team.name === o.driver.team.name) === i)

/** A season's quickest laps, sectors and speeds, race by race, and how often each driver or team had them. */
export function SeasonFastest({ year, races, session, setSession, by, setBy }: { year: number; races: RaceSummary[]; session: 'qualifying' | 'race'; setSession: (s: 'qualifying' | 'race') => void; by: By; setBy: (b: By) => void }) {
  const state = useApi(signal => api.seasonFastestLaps(year, session, signal), [year, session]), phone = usePhone()
  if (state.status === 'loading') return <Frames of="fastest-season" year={year}/>
  const word = session === 'race' ? 'race' : 'qualifying'
  const actions = <><Segments label="Session" options={['Qualifying', 'Race'] as const} value={session === 'race' ? 'Race' : 'Qualifying'} change={v => setSession(v === 'Race' ? 'race' : 'qualifying')}/><Segments label="Quickest by" options={['Drivers', 'Teams'] as const} value={by} change={setBy}/></>
  if (state.status === 'error') return <Card className="champ-full" eyebrow={`${year} season · ${word}`} title="Who was quickest, race by race" actions={year >= 2018 && actions}>
    <Empty>{year < 2018 ? 'Lap data starts in 2018.' : state.error.status === 404 ? `No ${word} laps of this season yet.` : 'The laps could not be loaded.'}</Empty></Card>
  const d = state.data, t = by === 'Teams' ? d.teams : d.drivers, place = new Map(races.map(r => [r.event.event_key, r.event]))
  const code = (r: { event: { event_key: string } }) => place.get(r.event.event_key)?.circuit_code ?? r.event.event_key.slice(5)
  const notes: Note[] = d.races.filter(r => r.disqualified).map(r => [`${r.disqualified!.code} was disqualified`, `${shortName(r.event.name)}: the quickest lap is the official one, of the others. Best sectors and speeds are of everybody who drove.`])
  return <Card className={`champ-full ${TONES}`} eyebrow={`${year} season · ${word} · ${count(d.races.length, 'Grand Prix', 'Grands Prix')}`} title="Who was quickest, race by race" table={seasonFastestTable(d.races)} actions={actions}>
    <Tiles t={t} by={by} year={year} word={word} name={key => shortName(place.get(key)?.name ?? d.races.find(r => r.event.event_key === key)?.event.name ?? key)}/>
    {phone ? <Down races={d.races} year={year} by={by} code={code}/> : <Across races={d.races} year={year} by={by} code={code}/>}
    <HowOften t={t} by={by} year={year}/>
    <Method m={seasonFastest} lead={`Under the quickest lap: seconds to the next ${by === 'Teams' ? 'team' : 'driver'}. Click a race to open it.`} notes={notes}/>
  </Card>
}

function Tiles({ t, by, year, word, name }: { t: FastestTally; by: By; year: number; word: string; name: (key: string) => string }) {
  const most = (n: number, of: (r: FastestCount) => number) => { const rows = t.rows.filter(r => of(r) === n), one = rows[0]
    const label = (r: FastestCount) => by === 'Teams' ? teamDisplayName(r.team.name, year) : r.driver!.driver.code
    return !n || !one ? { big: '–', say: null, tone: 'var(--blue)', style: undefined } : rows.length === 1 || by === 'Teams' && rows.length > 2 || rows.length > 3
      ? { big: rows.length === 1 && by === 'Drivers' ? `${label(one)} ${n}` : String(n), say: rows.length === 1 ? by === 'Teams' ? label(one) : null : `${rows.length} level`, tone: 'var(--series)', style: colour(one.team.name, year, by === 'Teams' ? 0 : one.driver!.place) }
      : { big: String(n), say: `${rows.map(label).join(' and ')} each`, tone: 'var(--blue)', style: undefined } }
  const lap = most(t.rows[0]?.lap ?? 0, r => r.lap), sector = most(t.most_sectors, r => r.sectors), c = t.closest
  return <div className="mb-6 gap-3 grid grid-cols-4 upto-900:grid-cols-2">
    <Tile className="tint" label="Most quickest laps" big={lap.big} tone={lap.tone} style={lap.style} say={[lap.say, `of ${count(t.laps, word === 'race' ? 'race' : 'qualifying')}`].filter(Boolean).join(', ')}/>
    <Tile className="tint" label="Most best sectors" big={sector.big} tone={sector.tone} style={sector.style} say={[sector.say, `of ${t.sectors}`].filter(Boolean).join(', ')}/>
    <Tile label="Closest" big={c ? c.gap_s.toFixed(3) : '–'} unit={c ? 's' : undefined} tone="var(--blue)" say={c ? `${c.first.code} to ${c.next.code}, ${name(c.event_key)}` : 'nobody to compare'}/>
    <Tile label="All four parts" big={t.all_four} unit={t.all_four === 1 ? 'time' : 'times'} tone="var(--fastest)" say={`one ${by === 'Teams' ? 'team' : 'driver'} best in every sector and over the lap`}/>
  </div>
}

/** Whose part it is, in the colour of the car; two level ones share the cell. */
function Cell({ r, part, year, by, tall }: { r: FastestRace; part: Part; year: number; by: By; tall?: boolean }) {
  const own = r[part], who = heads(own, by), next = by === 'Teams' ? r.next_team : r.next_driver, label = PARTS.find(p => p[0] === part)![1]
  const text = (o: Teammate) => o.driver.code
  if (own.value == null || !who.length) return <span className={`rounded-[9px] grid place-items-center text-quiet bg-surface-2 ${tall ? 'h-13' : 'h-8.5'}`} {...tip({ who: label, why: 'Not measured in this session.' })}>–</span>
  return <span className={`rounded-[9px] overflow-hidden flex ${tall ? 'h-13' : 'h-8.5'}`} {...tip({ who: own.drivers.map(o => o.driver.code).join(' and '), side: label, big: figure(part, own.value), say: part === 'lap' && next ? `${next.gap_s.toFixed(3)} s ahead of ${next.driver.code}` : own.drivers.length > 1 ? 'level' : undefined })}>
    {who.slice(0, 2).map((o, i) => <span key={o.driver.id} className={`tint min-w-0 flex-1 grid place-content-center justify-items-center leading-[1.2] bg-(color:--series) [color:var(--ink-dark)] light:[color:var(--ink-light)] ${tall ? '' : 'opacity-90'}`} style={paint(o, year, by)}>
      <b className={`font-[750] ${who.length > 1 ? 'text-[9.5px] upto-560:text-[8.5px]' : tall ? 'text-[14px]' : 'text-[11.5px]'}`}>{i === 1 && who.length > 2 ? `+${who.length - 1}` : text(o)}</b>
      {tall && who.length === 1 && next && <small className="text-[10.5px] opacity-85 tabular-nums">{next.gap_s.toFixed(3)}</small>}</span>)}
  </span>
}

type Board = { races: FastestRace[]; year: number; by: By; code: (r: FastestRace) => string }
const open = (year: number, r: FastestRace) => `/analysis/${year}/fastest-laps?race=${r.event.round}`

/** A column per race. */
function Across({ races, year, by, code }: Board) {
  return <div className="overflow-x-auto pb-1"><div className="gap-1 grid" style={{ gridTemplateColumns: `96px repeat(${races.length}, minmax(44px, 1fr))` }}>
    <div className="gap-1.5 grid grid-rows-[62px_52px_repeat(4,34px)] items-center text-[13px] font-[650]"><span/>{PARTS.map(([id, l], i) => <span key={id} className={i ? '' : 'text-[15px] font-[750]'}>{l}</span>)}</div>
    {races.map(r => <Link key={r.event.event_key} to={open(year, r)} aria-label={`${r.event.name}, open the race`} className="gap-1.5 grid grid-rows-[62px_52px_repeat(4,34px)] rounded-[11px] text-ink no-underline transition-colors duration-200 hover:bg-surface-hover">
      <span className="grid justify-items-center content-end gap-1.5 pb-1" {...tip({ who: shortName(r.event.name), side: `round ${r.event.round}` })}><Drawing id={r.drawing} className="[&&]:w-8 [&&]:aspect-square [&&]:m-0"/><b className="text-[11.5px]">{code(r)}</b></span>
      {PARTS.map(([id]) => <Cell key={id} r={r} part={id} year={year} by={by} tall={id === 'lap'}/>)}</Link>)}
  </div></div>
}

/** The same on a phone: a row per race. */
function Down({ races, year, by, code }: Board) {
  const row = 'gap-1 grid grid-cols-[62px_1.25fr_repeat(4,1fr)] items-center'
  return <div className="gap-1 grid"><p className={`${row} text-[11px] text-muted text-center`}><span/>{PARTS.map(([id, , l]) => <span key={id}>{l}</span>)}</p>
    {races.map(r => <Link key={r.event.event_key} to={open(year, r)} aria-label={`${r.event.name}, open the race`} className={`${row} text-ink no-underline`}>
      <span className="gap-1.5 flex items-center"><Drawing id={r.drawing} className="[&&]:w-5.5 [&&]:aspect-square [&&]:m-0"/><b className="text-[11.5px]">{code(r)}</b></span>
      {PARTS.map(([id]) => <Cell key={id} r={r} part={id} year={year} by={by}/>)}</Link>)}</div>
}

/** A square for every time a driver or team had a part. */
function HowOften({ t, by, year }: { t: FastestTally; by: By; year: number }) {
  const rows = t.rows.filter(r => r.lap || r.sectors), cols = PARTS.slice(0, 4)
  const grid = 'gap-x-5 grid grid-cols-[210px_repeat(4,minmax(0,1fr))] upto-900:grid-cols-[92px_repeat(4,minmax(0,1fr))] upto-700:gap-x-2 items-center'
  return <section className="mt-7"><h3 className="mb-2 text-[14px] font-bold">How often</h3>
    <p className={`${grid} mb-1 text-[12px] font-[650] text-muted`}><span/>{cols.map(([id, l], i) => <span key={id}>{i ? l : 'Quickest lap'}</span>)}</p>
    <ol>{rows.map(r => <li key={r.driver?.driver.id ?? r.team.name} className={`tint ${grid} min-h-10`} style={colour(r.team.name, year, by === 'Teams' ? 0 : r.driver!.place)}>
      <span className="min-w-0 gap-2.5 flex items-center"><i className="w-1 h-5.5 flex-none rounded-xs bg-(color:--series)"/><b className="truncate text-[14px] upto-700:text-[12.5px]">{by === 'Teams' ? teamDisplayName(r.team.name, year) : r.name}</b>{by === 'Drivers' && <small className="text-muted text-[12.5px] truncate upto-900:hidden">{teamDisplayName(r.team.name, year)}</small>}</span>
      {cols.map(([id]) => <span key={id} className="gap-1 flex flex-wrap items-center">{Array.from({ length: r[id] }, (_, i) => <i key={i} className={`w-4 h-4.5 rounded-[5px] bg-(color:--series) upto-900:hidden ${id === 'lap' ? '' : 'opacity-60'}`}/>)}
        <b className={`ml-1 text-[13px] tabular-nums ${r[id] ? '' : 'text-quiet font-medium'}`}>{r[id] || '–'}</b></span>)}</li>)}</ol></section>
}
