import { Frames } from '../ui/Frames'
import { Fragment, useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { envelope } from '../methods/car'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { SortHead } from './CarProfile'
import type { EnvelopeColumn } from '../api/types/event-envelope'
import { HeatLegend } from './HeatLegend'
import { tip } from '../ui/tip'

const cpSort = 'hover:text-ink aria-pressed:text-ink aria-pressed:font-extrabold'
const envGroup = 'border-b border-b-line text-[12.5px] text-ink bg-transparent'
const envTableSmall = 'tracking-normal normal-case font-normal block text-muted text-[9.5px]'

// an empty column between two measures, so they read as separate sections of one table
const gapCell = '[&&&]:p-0 [&&&]:border-0'

const GROUPS: Record<string, string> = { acceleration: 'Acceleration at', braking: 'Braking from', cornering: 'Cornering at' }
const PARTS = ['All', 'Acceleration', 'Braking', 'Cornering'] as const
/** What a group's figures are in. */
export const UNITS: Record<string, string> = { 'km/h per second': 'km/h gained each second', '%': '%', 'km/h': 'km/h' }
/** With its sign; what rounds to nothing has none. */
export const fmt = (v: number, digits = 1) => { const s = Math.abs(v).toFixed(digits); return (+s === 0 ? '±' : v > 0 ? '+' : '−') + s }

type Row = { key: string; team: string; code?: string; vs: (number | null)[]; fade: number | null; laps?: number; sessions?: number }

/** A season's or a session's car envelope: each team's (or driver's) acceleration, braking and cornering against the field. */
export function EnvelopeCard({ year, round, session }: { year: number; round?: number; session?: 'qualifying' | 'sprint_qualifying' }) {
  const [who, setWho] = useState<'Teams' | 'Drivers'>('Teams')
  const [by, setBy] = useState('name')
  const [part, setPart] = useState<(typeof PARTS)[number]>('All')
  const ev = useApi(signal => round != null ? api.envelope(eventKey(year, round), session ?? 'qualifying', signal) : Promise.resolve(null), [year, round, session])
  const se = useApi(signal => round == null ? api.seasonEnvelope(year, signal) : Promise.resolve(null), [year, round])
  const state = round != null ? ev : se
  const title = 'Acceleration, braking and cornering'
  if (state.status === 'loading') return <Frames of="envelope" year={year}/>
  if (state.status === 'error' || !state.data) return <Card className="champ-full" eyebrow="Car envelope" title={title}>
    <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'Not measured for this ' + (round != null ? 'session.' : 'season yet.')}</Empty></Card>
  let columns: EnvelopeColumn[], rows: Row[], demand: (number | null)[] = []
  if (round != null && ev.status === 'ok' && ev.data) {
    const d = ev.data
    if (!d.measured) return <Card className="champ-full" eyebrow="Car envelope" title={title}><Empty>Not measured: {d.reason}.</Empty></Card>
    columns = d.columns
    demand = d.demand
    const drivers: Row[] = d.drivers.map(x => ({ key: x.driver.number, team: x.driver.team.name, code: x.driver.code, vs: x.vs_field, fade: x.fade_vs_field, laps: x.laps_used }))
    if (who === 'Teams') {
      const teams = new Map<string, Row[]>()
      drivers.forEach(r => teams.set(r.team, [...(teams.get(r.team) ?? []), r]))
      const avg = (v: (number | null)[]) => { const x = v.filter((n): n is number => n != null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null }
      rows = [...teams].map(([team, rs]) => ({ key: team, team, vs: columns.map((_, k) => avg(rs.map(r => r.vs[k]))), fade: avg(rs.map(r => r.fade)) }))
    } else rows = drivers
  } else if (se.status === 'ok' && se.data) {
    const d = se.data
    columns = d.columns
    rows = (who === 'Teams' ? d.teams : d.drivers).map(x => ({ key: x.driver?.id ?? x.team.name, team: x.team.name, code: x.driver?.code, vs: x.vs_field, fade: x.fade_vs_field, sessions: x.sessions }))
  } else return null
  const hasFade = rows.some(r => r.fade != null) && (part === 'All' || part === 'Acceleration')
  const shown = columns.map((c, k) => ({ c, k })).filter(({ c }) => part === 'All' || c.group === part.toLowerCase())
  const starts = new Set(shown.filter(({ c }, i) => i === 0 || shown[i - 1].c.group !== c.group).map(({ k }) => k))
  const value = (r: Row, id: string) => id === 'fade' ? r.fade : id === 'name' ? null : r.vs[+id]
  const sorted = by === 'name' ? [...rows].sort((a, b) => (a.code ?? teamDisplayName(a.team, year)).localeCompare(b.code ?? teamDisplayName(b.team, year)))
    : [...rows].sort((a, b) => (value(b, by) ?? -Infinity) - (value(a, by) ?? -Infinity))
  const top = (id: string) => Math.max(...rows.map(r => Math.abs(value(r, id) ?? 0)), 0.1)
  const best = (id: string) => Math.max(...rows.map(r => value(r, id) ?? -Infinity))
  const groups = [...new Set(shown.map(({ c }) => c.group))]
  // every figure's box has the same width: the columns share what the name, the gaps and the count leave
  const gaps = groups.length - 1 + (hasFade ? 1 : 0), boxes = shown.length + (hasFade ? 1 : 0)
  const counted = rows.some(r => (r.laps ?? r.sessions) != null)
  const cell = (r: Row, id: string) => {
    const v = value(r, id)
    if (v == null) return <td key={id} className={'v-none' + (by === id ? ' cp-sorted' : '')} {...tip({ why: 'This band is not on the circuit, or fewer than 3 drivers had it.' })}>–</td>
    return <td key={id} className={'fl-num v-heat' + (v < 0 ? ' worse' : '') + (v === best(id) ? ' fl-best' : '') + (by === id ? ' cp-sorted' : '')}
      style={{ '--h': Math.min(1, Math.abs(v) / top(id)) } as CSSProperties}>{fmt(v)}</td>
  }
  const share = (k: number) => {
    const v = demand[k]
    if (v == null || round == null) return null
    return columns[k].group === 'acceleration' ? `${Math.round(v * 100)} % of the lap` : `${v.toFixed(1)} per km`
  }
  const eyebrow = round != null ? `This race · ${session === 'sprint_qualifying' ? 'sprint qualifying' : 'qualifying'} · each car against the field` : `${year} season · qualifying · each car against the field`
  return <Card className="champ-full" eyebrow={eyebrow} title={title}
    actions={<><Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/>
      <Segments label="Measure" options={PARTS} value={part} change={p => { setPart(p); setBy('name') }}/></>}>
    <HeatLegend worse="weaker"/>
    <div className="tg-table-wrap"><table className="tg-table vt env-table table-fixed border-separate w-full [border-spacing:3px]" style={{ minWidth: 170 + boxes * 64 + gaps * 18 + (counted ? 70 : 0) }}>
      <colgroup><col style={{ width: who === 'Teams' ? 150 : 170 }}/>{shown.map(({ k }, i) => <Fragment key={k}>{i > 0 && starts.has(k) && <col style={{ width: 18 }}/>}<col/></Fragment>)}
        {hasFade && <><col style={{ width: 18 }}/><col/></>}{counted && <col style={{ width: 78 }}/>}</colgroup>
      <thead>
        <tr><th rowSpan={2}><button type="button" className={`${cpSort} cp-sort` + (by === 'name' ? ' cp-sorted' : '')} aria-pressed={by === 'name'} onClick={() => setBy('name')}>{who === 'Teams' ? 'Team' : 'Driver'}</button></th>
          {groups.map((g, i) => <Fragment key={g}>{i > 0 && <th rowSpan={2} aria-hidden="true" className={gapCell}/>}
            <th colSpan={shown.filter(({ c }) => c.group === g).length} className={envGroup}>{GROUPS[g]}<small className={envTableSmall}>bands in km/h, figures in {UNITS[shown.find(({ c }) => c.group === g)!.c.unit]}</small></th></Fragment>)}
          {hasFade && <><th rowSpan={2} aria-hidden="true" className={gapCell}/><th rowSpan={2} className={envGroup}><button type="button" className={`${cpSort} cp-sort [&&&]:text-[11px] [&&&]:tracking-normal [&&&]:whitespace-normal` + (by === 'fade' ? ' cp-sorted' : '')} aria-pressed={by === 'fade'} onClick={() => setBy('fade')}>Energy fade<small className={envTableSmall}>m/s²</small></button></th></>}
          {counted && <th rowSpan={2}>{round != null ? 'Laps' : 'Sessions'}</th>}</tr>
        <tr>{shown.map(({ c, k }) => <SortHead key={k} id={String(k)} by={by} set={setBy} className="border-t-0 bg-transparent [&&&]:text-center">{c.band}{share(k) && <small className={envTableSmall}>{share(k)}</small>}</SortHead>)}</tr>
      </thead>
      <tbody>{sorted.map(r => <tr key={r.key}>
        <td><span className="pace-team tint" style={colour(r.team, year)}><i/>{r.code ?? teamDisplayName(r.team, year)}{r.code && <small>{teamDisplayName(r.team, year)}</small>}</span></td>
        {shown.map(({ k }, i) => <Fragment key={k}>{i > 0 && starts.has(k) && <td aria-hidden="true" className={gapCell}/>}{cell(r, String(k))}</Fragment>)}
        {hasFade && <><td aria-hidden="true" className={gapCell}/>{cell(r, 'fade')}</>}
        {counted && <td className="fl-num pit-n">{r.laps ?? r.sessions ?? ''}</td>}
      </tr>)}</tbody>
    </table></div>
    <Method m={envelope} c={{ race: round != null, year, fade: hasFade }}/>
  </Card>
}
