import { Fragment, useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { envelope } from '../methods/car'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { SortHead } from './CarProfile'
import type { EnvelopeColumn } from '../api/types/event-envelope'
import { HeatLegend } from './HeatLegend'

const cpSort = 'hover:text-ink aria-pressed:text-ink aria-pressed:font-extrabold'
const envGroup = 'border-b border-b-line text-[12.5px] text-ink bg-transparent'
const envTableSmall = 'tracking-normal normal-case font-normal block text-muted text-[9.5px]'

// every second measure stands on a grey panel, with a gap either side, so the three read as three sections of one table
const zoneCell = "relative before:content-[''] before:absolute before:-inset-[2px] before:-z-1 before:bg-[color-mix(in_srgb,var(--text)_11%,var(--canvas))]"
const gapCell = '[&&&]:p-0 [&&&]:border-0 w-3 min-w-3'

const GROUPS: Record<string, string> = { acceleration: 'Acceleration at', braking: 'Braking from', cornering: 'Cornering in corners taken at' }
const PARTS = ['All', 'Acceleration', 'Braking', 'Cornering'] as const
const fmt = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(1)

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
  if (state.status === 'loading') return <Loading/>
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
  // the energy fade, when there, is the section after the last measure
  const grey = (g: string) => part === 'All' && (g === 'fade' ? groups.length : groups.indexOf(g)) % 2 === 1
  const counted = rows.some(r => (r.laps ?? r.sessions) != null)
  const cell = (r: Row, id: string, last: boolean) => {
    const v = value(r, id), g = id === 'fade' ? 'fade' : columns[+id].group
    const ends = id === 'fade' || !shown.some(({ c }, i) => c.group === g && i > shown.findIndex(x => x.k === +id))
    const edge = !grey(g) ? '' : ` ${zoneCell}${last ? (starts.has(+id) || id === 'fade' ? ' before:rounded-bl-[14px]' : '') + (ends ? ' before:rounded-br-[14px]' : '') : ''}`
    if (v == null) return <td key={id} className={'v-none' + edge + (by === id ? ' cp-sorted' : '')} title="Not measured: this band is not on the circuit, or fewer than 3 drivers had it">–</td>
    return <td key={id} className={'fl-num v-heat' + edge + (v < 0 ? ' worse' : '') + (v === best(id) ? ' fl-best' : '') + (by === id ? ' cp-sorted' : '')}
      style={{ '--h': Math.min(1, Math.abs(v) / top(id)) } as CSSProperties}>{fmt(v)}</td>
  }
  const share = (k: number) => {
    const v = demand[k]
    if (v == null || round == null) return null
    return columns[k].group === 'acceleration' ? `${Math.round(v * 100)} % of the lap` : `${v.toFixed(1)} per km`
  }
  const eyebrow = round != null ? `This race · ${session === 'sprint_qualifying' ? 'sprint qualifying' : 'qualifying'} · each car against the field, in %` : `${year} season · qualifying · each car against the field, in %`
  return <Card className="champ-full" eyebrow={eyebrow} title={title}
    actions={<><Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/>
      <Segments label="Measure" options={PARTS} value={part} change={p => { setPart(p); setBy('name') }}/></>}>
    <HeatLegend worse="weaker"/>
    <div className="tg-table-wrap"><table className="tg-table vt env-table isolate border-separate w-full [border-spacing:3px]">
      <thead>
        <tr><th rowSpan={2}><button type="button" className={`${cpSort} cp-sort` + (by === 'name' ? ' cp-sorted' : '')} aria-pressed={by === 'name'} onClick={() => setBy('name')}>{who === 'Teams' ? 'Team' : 'Driver'}</button></th>
          {groups.map((g, i) => <Fragment key={g}>{i > 0 && <th rowSpan={2} aria-hidden="true" className={gapCell}/>}
            <th colSpan={shown.filter(({ c }) => c.group === g).length} className={envGroup + (grey(g) ? ` ${zoneCell} before:rounded-t-[14px]` : '')}>{GROUPS[g]}<small className={envTableSmall}>speed band, km/h</small></th></Fragment>)}
          {hasFade && <><th rowSpan={2} aria-hidden="true" className={gapCell}/><th rowSpan={2} className={envGroup + (grey('fade') ? ` ${zoneCell} before:rounded-t-[14px]` : '')}><button type="button" className={`${cpSort} cp-sort` + (by === 'fade' ? ' cp-sorted' : '')} aria-pressed={by === 'fade'} onClick={() => setBy('fade')}>Energy fade<small className={envTableSmall}>m/s²</small></button></th></>}
          {counted && <th rowSpan={2}>{round != null ? 'Laps' : 'Sessions'}</th>}</tr>
        <tr>{shown.map(({ c, k }) => <SortHead key={k} id={String(k)} by={by} set={setBy} className={'border-t-0 bg-transparent' + (grey(c.group) ? ' ' + zoneCell : '')}>{c.band}{share(k) && <small className={envTableSmall}>{share(k)}</small>}</SortHead>)}</tr>
      </thead>
      <tbody>{sorted.map((r, row) => <tr key={r.key}>
        <td><span className="pace-team tint" style={colour(r.team, year)}><i/>{r.code ?? teamDisplayName(r.team, year)}{r.code && <small>{teamDisplayName(r.team, year)}</small>}</span></td>
        {shown.map(({ k }, i) => <Fragment key={k}>{i > 0 && starts.has(k) && <td aria-hidden="true" className={gapCell}/>}{cell(r, String(k), row === sorted.length - 1)}</Fragment>)}
        {hasFade && <><td aria-hidden="true" className={gapCell}/>{cell(r, 'fade', row === sorted.length - 1)}</>}
        {counted && <td className="fl-num pit-n">{r.laps ?? r.sessions ?? ''}</td>}
      </tr>)}</tbody>
    </table></div>
    <Method m={envelope} c={{ race: round != null, year, fade: hasFade }}/>
  </Card>
}
