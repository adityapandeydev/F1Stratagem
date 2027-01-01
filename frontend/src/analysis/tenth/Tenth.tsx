import { useState } from 'react'
import { api } from '../../api/client'
import type { TenthRace } from '../../api/types/tenth-race'
import type { TenthSeason } from '../../api/types/tenth-season'
import { useApi } from '../../api/useApi'
import { tenthRace, tenthSeason } from '../../methods/car'
import { eventKey, shortName } from '../../seasons/shared'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Frames } from '../../ui/Frames'
import { Method, type Note } from '../../ui/Method'
import { Empty } from '../../ui/States'
import { and, shorts } from '../strike/figures'
import { nth } from '../turning/figures'
import { Dot, Figures, Ghost, Head, Legend, List, PART, places, PURPLE, Real, Years } from './figures'
import { Grid } from './Grid'
import { Roads } from './Roads'

/** Beside each other where the card is wide enough, in a shared picture too. */
const COLS = 'grid grid-cols-[minmax(0,1fr)] gap-7.5 @min-[1066px]:grid-cols-[minmax(0,400px)_minmax(0,1fr)] @min-[1066px]:gap-11'
const TOP = 'mb-3.5 flex items-start justify-between gap-6 upto-700:grid upto-700:gap-3.5'

/** What a tenth of a second would have been worth in qualifying: a season (`round` left out) or one qualifying. */
export function Tenth({ year, round, codes }: { year: number; round?: number; codes: Map<string, string> }) {
  return round ? <OneRace key={round} year={year} round={round}/> : <WholeSeason year={year} codes={codes}/>
}

const None = ({ eyebrow, status }: { eyebrow: string; status?: number }) => <Card className="champ-full" eyebrow={eyebrow} title="What a tenth was worth"><Empty>{status === 404 ? 'There are no qualifying times yet; they are known from 1996.' : 'Could not be loaded.'}</Empty></Card>

function WholeSeason({ year, codes }: { year: number; codes: Map<string, string> }) {
  const state = useApi(signal => api.tenthSeason(year, signal), [year])
  if (state.status === 'loading') return <Frames of="tenth"/>
  if (state.status === 'error') return <None eyebrow={`${year} season · Qualifying`} status={state.error.status}/>
  return <Season key={year} d={state.data} codes={codes}/>
}

function Season({ d, codes }: { d: TenthSeason; codes: Map<string, string> }) {
  const [picked, pick] = useState(d.drivers[0].driver.id), [all, setAll] = useState(false)
  const names = shorts(d.drivers.map(x => x.driver)), me = d.drivers.find(x => x.driver.id === picked)!, name = names.get(picked)!, knock = d.season >= 2006
  const table = sheet(d.drivers, { Driver: r => r.driver.name, Team: r => r.team.name, 'Places a tenth was worth': r => r.places, Qualifyings: r => r.qualifyings, 'Qualifyings with a place to gain': r => r.gained, 'Poles within a tenth': r => r.poles, 'Out of a part by a tenth': r => r.next, 'Most places at once': r => r.most })
  const title = me.places ? `A tenth was worth ${places(me.places)} in qualifying to ${name}` : `A tenth would not have moved ${name} up once`
  return <Card className={`champ-full ${PURPLE}`} eyebrow={`${d.season} season · Qualifying`} title={title} table={table}>
    <div data-least="1240" className="@container mt-5.5"><div className={COLS}><div className="min-w-0"><Head title="Places a tenth was worth" say="All qualifyings together"/>
      <List season={d.season} me={picked} pick={pick} all={all} setAll={setAll} rows={d.drivers.map((x, i) => ({ id: x.driver.id, name: names.get(x.driver.id)!, team: x.team.name, no: i + 1, value: x.places, big: String(x.places), small: `in ${x.qualifyings}`,
        about: { who: x.driver.name, side: x.team.name, big: places(x.places), say: `in ${x.qualifyings} qualifyings`, rows: [['Moved up at', `${x.gained} of ${x.qualifyings}`], ['Poles within a tenth', x.poles], ...(knock ? [['Out of Q1 or Q2 by a tenth', x.next] as const] : []), ['Most places at once', x.most]] } }))}/></div>
      <div className="min-w-0"><div className={TOP}><Head title={`${name} with a tenth more`} say="Every qualifying, pole at the top"/>
        <Figures of={[[me.places, me.places === 1 ? 'place further up' : 'places further up'], [me.gained, `of ${me.qualifyings} qualifyings`], me.poles ? [me.poles, me.poles === 1 ? 'pole within a tenth' : 'poles within a tenth'] : [me.most, 'at most at once'], !!me.next && [me.next, me.next === 1 ? 'time out by a tenth' : 'times out by a tenth']]}/></div>
        <Grid d={d} me={me} codes={codes}/>
        <Legend><span><Real team={me.team.name} season={d.season}/>where they qualified</span><span><Ghost season={d.season}/>with 0.1 s more</span><span><Dot tone="var(--tenth)"/>it would have been pole</span></Legend></div></div></div>
    <Years years={d.years} career={me.career} me={{ name, team: me.team.name }} season={d.season}/>
    <Method m={tenthSeason} lead={knock ? 'A driver who would have reached the next part of qualifying is counted as its last car.' : 'Places as they were in qualifying, before any grid penalty.'} notes={d.rounds.filter(r => !me.each.some(e => e.round === r.round)).map((r): Note =>
      [`${shortName(r.name)}: nothing to count for ${name}`, 'No time in the part of qualifying that decided the place, put back afterwards, or not there.'])}/>
  </Card>
}

function OneRace({ year, round }: { year: number; round: number }) {
  const key = eventKey(year, round), state = useApi(signal => api.tenthRace(key, signal), [key])
  if (state.status === 'loading') return <Frames of="tenth-race"/>
  if (state.status === 'error') return <None eyebrow="Qualifying" status={state.error.status}/>
  return <Race key={key} d={state.data}/>
}

function Race({ d }: { d: TenthRace }) {
  const won = (x: TenthRace['drivers'][number]) => x.to == null ? 0 : x.place - x.to
  // at first the driver it was worth most to, of several the one further up
  const [picked, pick] = useState(() => d.drivers.reduce((a, b) => won(b) > won(a) ? b : a).driver.id), [all, setAll] = useState(false)
  const names = shorts(d.drivers.map(x => x.driver)), season = d.event.season, me = d.drivers.find(x => x.driver.id === picked)!, name = names.get(picked)!, gain = won(me)
  const part = d.parts.find(p => p.part === me.part)!, behind = (id: string) => { const t = d.drivers.find(x => x.driver.id === id)?.time_ms; return me.time_ms != null && t != null ? (me.time_ms - t) / 1000 : null }
  const ahead = d.drivers.find(x => x.place === me.place - 1 && x.part === me.part), sec = (v: number) => `${v.toFixed(3)} s`
  const title = me.to == null ? `${name} has no time a tenth could be added to` : gain && me.to === 1 ? `With a tenth more ${name} is on pole, not ${nth(me.place)}` : gain ? `With a tenth more ${name} qualifies ${nth(me.to)}, not ${nth(me.place)}` : me.place === 1 ? `${name} was on pole without the tenth` : `A tenth more leaves ${name} ${nth(me.place)}`
  const say = me.to == null ? 'No time in the part that decided the place, or put back afterwards' : me.next ? `Into ${PART[me.part + 1]}${me.past.length ? `, past ${and(me.past.map(p => names.get(p)!))}` : ''}` : gain ? `Past ${and(me.past.map(p => names.get(p)!))}` : me.place === 1 ? 'Nobody was quicker' : ahead ? `${names.get(ahead.driver.id)} was more than a tenth ahead` : 'The next part was more than a tenth away'
  const to = me.to == null ? null : me.next && part.through && me.time_ms != null ? [sec((me.time_ms - part.through.time_ms) / 1000), 'from going through'] as const : me.past.length ? [sec(behind(me.past[0])!), `to ${names.get(me.past[0])}`] as const : ahead && behind(ahead.driver.id) != null ? [sec(behind(ahead.driver.id)!), `to ${names.get(ahead.driver.id)}`] as const : null
  const table = sheet(d.drivers, { Place: r => r.place, Driver: r => r.driver.name, Team: r => r.team.name, Part: r => PART[r.part], 'Time (s)': r => r.time_ms == null ? null : r.time_ms / 1000, 'With a tenth more': r => r.to, 'Places up': r => r.to == null ? null : won(r), 'Into the next part': r => r.next })
  return <Card className={`champ-full ${PURPLE}`} eyebrow={`${shortName(d.event.name)} · Qualifying`} title={title} table={table}>
    <div data-least="1240" className="@container mt-5.5"><div className={COLS}><div className="min-w-0"><Head title="Places a tenth was worth" say="In the order of qualifying"/>
      <List season={season} me={picked} pick={pick} all={all} setAll={setAll} rows={d.drivers.map(x => ({ id: x.driver.id, name: names.get(x.driver.id)!, team: x.team.name, no: x.place, value: won(x), big: x.to == null ? '–' : won(x) ? `+${won(x)}` : '0', small: won(x) ? `${x.place} to ${x.to}` : x.place === 1 ? 'pole' : '',
        about: x.to == null ? { who: x.driver.name, why: 'No time in the part of qualifying that decided the place, or put back afterwards.' } : { who: x.driver.name, side: x.team.name, big: won(x) ? `P${x.place} to P${x.to}` : `P${x.place}`, say: won(x) ? `${places(won(x))} further up` : 'no place to gain', text: x.next ? `Quick enough for ${PART[x.part + 1]}.` : undefined } }))}/></div>
      <div className="min-w-0"><div className={TOP}><Head title={`${name} with a tenth more`} say={say}/>
        <Figures of={[me.to != null && [gain ? `+${gain}` : '0', gain === 1 ? 'place' : 'places'], [me.to != null && gain ? `${me.place} → ${me.to}` : me.place, 'in qualifying'], to ?? undefined]}/></div>
        <Roads d={d} me={me} names={names}/>
        <Legend>{me.time_ms != null && <><span><Dot tone="var(--tenth)"/>the tenth</span><span><Ghost season={season}/>{name} with it</span></>}{d.parts.some(p => p.through) && <span><Dot tone="var(--better)"/>the last time that went through</span>}</Legend></div></div></div>
    <Years years={d.years} career={me.career} me={{ name, team: me.team.name }} season={season}/>
    <Method m={tenthRace} lead={d.parts.length > 1 ? 'To the right is quicker. A tenth in the part that ended the qualifying.' : 'To the right is quicker.'} notes={d.drivers.filter(x => x.to == null).map((x): Note => [`${names.get(x.driver.id)}: nothing to count`, 'No time in the part of qualifying that decided the place, or put back afterwards.'])}/>
  </Card>
}
