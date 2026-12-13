import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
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
  const counted = rows.some(r => (r.laps ?? r.sessions) != null)
  const cell = (r: Row, id: string, unit: string) => {
    const v = value(r, id)
    const edge = starts.has(+id) || id === 'fade' ? ' env-start' : ''
    if (v == null) return <td key={id} className={'v-none' + edge + (by === id ? ' cp-sorted' : '')} title="Not measured: this band is not on the circuit, or fewer than 3 drivers had it">–</td>
    return <td key={id} className={'fl-num v-heat' + edge + (v < 0 ? ' worse' : '') + (v === best(id) ? ' fl-best' : '') + (by === id ? ' cp-sorted' : '')}
      style={{ '--h': Math.min(1, Math.abs(v) / top(id)) } as CSSProperties}>{fmt(v)}{unit}</td>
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
    <div className="tg-table-wrap"><table className="tg-table vt env-table border-separate w-full [border-spacing:3px]">
      <thead>
        <tr><th rowSpan={2}><button type="button" className={`${cpSort} cp-sort` + (by === 'name' ? ' cp-sorted' : '')} aria-pressed={by === 'name'} onClick={() => setBy('name')}>{who === 'Teams' ? 'Team' : 'Driver'}</button></th>
          {groups.map(g => <th key={g} colSpan={shown.filter(({ c }) => c.group === g).length} className={`${envGroup} env-start env-` + g}>{GROUPS[g]}<small className={envTableSmall}>speed band, km/h</small></th>)}
          {hasFade && <th rowSpan={2} className={`env-start ${envGroup}`}><button type="button" className={`${cpSort} cp-sort` + (by === 'fade' ? ' cp-sorted' : '')} aria-pressed={by === 'fade'} onClick={() => setBy('fade')}>Energy fade<small className={envTableSmall}>m/s²</small></button></th>}
          {counted && <th rowSpan={2}>{round != null ? 'Laps' : 'Sessions'}</th>}</tr>
        <tr>{shown.map(({ c, k }) => <SortHead key={k} id={String(k)} by={by} set={setBy} className={'border-t-0 bg-transparent env-' + c.group + (starts.has(k) ? ' env-start' : '')}>{c.band}{share(k) && <small className={envTableSmall}>{share(k)}</small>}</SortHead>)}</tr>
      </thead>
      <tbody>{sorted.map(r => <tr key={r.key}>
        <td><span className="pace-team tint" style={colour(r.team, year)}><i/>{r.code ?? teamDisplayName(r.team, year)}{r.code && <small>{teamDisplayName(r.team, year)}</small>}</span></td>
        {shown.map(({ k }) => cell(r, String(k), ''))}
        {hasFade && cell(r, 'fade', '')}
        {counted && <td className="fl-num pit-n">{r.laps ?? r.sessions ?? ''}</td>}
      </tr>)}</tbody>
    </table></div>
    <Method>Each figure: against the {round != null ? "session's" : 'session'} field median of the same measure, in % (+ = stronger: more
      acceleration, harder braking, more sideways grip at the apex); the strongest in each column outlined in purple; teal = stronger than the median, rose = weaker, the stronger the colour the further
      from it; hatched = not measured. Measured on each driver's fastest clean laps in free air (up to 3, within 1 % of their best) in dry qualifying and sprint
      qualifying. Acceleration: speed gained per second at full throttle in each speed band{year < 2026 ? ', with DRS shut' : ''};
      braking: speed lost per second through each braking zone, by the speed braking starts from; cornering: sideways acceleration at
      each corner's slowest point, by that corner's speed. {round != null ? 'Under each band: how much of this lap it covers (time at full throttle in that band; braking zones and corners per km).' : `Season: the median over the sessions; a team's figure in a session is the average of its drivers.`}
      {hasFade && ' Energy fade (2026): how much acceleration drops late in long full-throttle stretches against early, compared with the field (m/s²; + = fades less).'}
      {' '}A dash: the band is not on {round != null ? 'this circuit' : 'enough circuits'}, or fewer than 3 drivers had it. The bands above 300 km/h and under
      150 km/h are short and rare, so their percentages move a lot. These figures describe the car as driven: setup, fuel load and the
      driver all play a part, and telemetry at about four samples a second reads the absolute levels low, which is why only comparisons
      are shown.</Method>
  </Card>
}
