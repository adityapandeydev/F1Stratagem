import { useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import { PickRace } from './RaceStory'
import { count } from './Tyre'
import type { RaceSummary } from '../api/types/season-races'
import type { CornerDriver, CornerSection, EventCorners } from '../api/types/event-corners'
import type { SeasonCornerEntry } from '../api/types/season-corners'

const KINDS = ['straight', 'slow', 'medium', 'fast'] as const
const KIND_NAMES: Record<string, string> = { straight: 'Straights', slow: 'Slow corners', medium: 'Medium corners', fast: 'Fast corners', flat: 'Flat out' }
const KIND_SHORT: Record<string, string> = { straight: 'Straight', slow: 'Slow', medium: 'Medium', fast: 'Fast', flat: 'Flat' }

const gap = (v: number) => v < 0.0005 ? '–' : '+' + v.toFixed(3)

const RULE = "Each driver's fastest clean lap of the session (no other car within 2 s ahead at the line or either sector line, " +
  "green flag, dry tyres), put on distance from the car's telemetry. A straight: at least 200 m at full throttle on the session's " +
  "reference lap (the median of the five quickest drivers); a corner section: everything between two straights, braking, " +
  'turning and the run back to full throttle, by its lowest speed: slow under 120 km/h, medium 120–200, fast 200 and over. ' +
  "A straight's time includes the speed carried in from the corner before it. The sections add up to the lap time. Qualifying " +
  'in the dry only: a session where anyone ran intermediates or wets is left out.'

/** Car profile: straights against corners for a session, every section and every numbered turn; the season by team. */
export function CarProfile({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  if (round == null) return <><SeasonProfile year={year} races={races}/><PickRace year={year} view="car-profile" races={races}/></>
  return <RaceProfile year={year} round={round} race={races.find(r => r.event.round === round)}/>
}

function RaceProfile({ year, round, race }: { year: number; round: number; race?: RaceSummary }) {
  const [session, setSession] = useState<'Qualifying' | 'Sprint qualifying'>('Qualifying')
  const id = session === 'Qualifying' ? 'qualifying' : 'sprint_qualifying'
  const state = useApi(signal => api.corners(eventKey(year, round), id, signal), [year, round, id])
  const switcher = race?.event.has_sprint
    ? <div className="story-bar"><Segments label="Session" options={['Qualifying', 'Sprint qualifying'] as const} value={session} change={setSession}/></div> : null
  if (state.status === 'loading') return <>{switcher}<Loading/></>
  if (state.status === 'error' || !state.data.measured) {
    const why = year < 2018 ? 'Car telemetry starts in 2018.'
      : state.status === 'ok' ? `Not measured: ${state.data.reason}.` : 'Not measured for this session.'
    return <>{switcher}<Card className="champ-full" eyebrow="Car profile" title="Straights and corners"><Empty>{why}</Empty></Card></>
  }
  const d = state.data
  return <>
    {switcher}
    <KindsCard d={d} year={year}/>
    <SectionsCard d={d} year={year}/>
    <TurnsCard d={d} year={year}/>
  </>
}

function Driver({ d, year }: { d: CornerDriver; year: number }) {
  return <span className="pace-team tint" style={colour(d.driver.team.name, year)}><i/>{d.driver.code}<small>{teamDisplayName(d.driver.team.name, year)}</small></span>
}

/** Per driver: the gap to the quickest summed time on straights and in each corner type. */
function KindsCard({ d, year }: { d: EventCorners; year: number }) {
  const kinds = KINDS.filter(k => d.sections.some(s => s.kind === k))
  const worst = Object.fromEntries(kinds.map(k => [k, Math.max(...d.drivers.map(x => x.by_kind[k] ?? 0), 0.001)]))
  return <Card className="champ-full" eyebrow="Car profile" title="Where each lap gained and lost time">
    <div className="tg-table-wrap"><table className="tg-table cp-table">
      <thead><tr><th>Driver</th><th>Lap</th>{kinds.map(k => <th key={k}>{KIND_NAMES[k]}<small className="pit-n"> · {count(d.sections.filter(s => s.kind === k).length, 'section')}</small></th>)}</tr></thead>
      <tbody>{d.drivers.map((x, i) => <tr key={x.driver.number} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
        <td><Driver d={x} year={year}/></td>
        <td className={'fl-num' + (i === 0 ? ' fl-best' : '')}>{i === 0 ? x.lap_time_s.toFixed(3) : gap(x.gap_s)}</td>
        {kinds.map(k => {
          const v = x.by_kind[k] ?? 0
          return <td key={k} className="fl-num"><span className="cp-cell">
            <i className="cp-bar" style={{ width: `${v / worst[k] * 100}%` }}/><span className={v < 0.0005 ? 'fl-best' : ''}>{v < 0.0005 ? 'Quickest' : gap(v)}</span>
          </span></td>
        })}
      </tr>)}</tbody>
    </table></div>
    <p className="dir-foot">Seconds behind the quickest driver over all the session's straights, and over each type of corner. {RULE}</p>
  </Card>
}

const sectionName = (s: CornerSection) => s.turns.length === 0 ? KIND_SHORT[s.kind]
  : `T${s.turns[0]}${s.turns.length > 1 ? '–' + s.turns[s.turns.length - 1] : ''}`

/** The lap as a strip of sections, then every driver's gap in each. */
function SectionsCard({ d, year }: { d: EventCorners; year: number }) {
  const length = d.length_m ?? d.sections[d.sections.length - 1]?.end_m ?? 1
  const worst = d.sections.map((_, k) => Math.max(...d.drivers.map(x => x.gaps_s[k] ?? 0), 0.001))
  return <Card className="champ-full" eyebrow="Car profile" title="The lap, section by section">
    <div className="cp-strip" aria-hidden="true">{d.sections.map(s =>
      <i key={s.index} className={'cp-k-' + s.kind} style={{ flexGrow: s.end_m - s.start_m }} title={`${sectionName(s)}: ${Math.round(s.start_m)}–${Math.round(s.end_m)} m`}/>)}</div>
    <p className="pace-legend">{KINDS.filter(k => d.sections.some(s => s.kind === k)).map(k => <span key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>)}
      <span className="cp-len">{(length / 1000).toFixed(3)} km</span></p>
    <div className="tg-table-wrap"><table className="tg-table cp-sections">
      <thead><tr><th>Driver</th>{d.sections.map(s => <th key={s.index}><i className={'cp-key cp-k-' + s.kind}/>{sectionName(s)}
        <small>{s.kind === 'straight' ? `${Math.round(s.max_speed)} km/h` : `${Math.round(s.min_speed)} km/h`}</small></th>)}</tr></thead>
      <tbody>{d.drivers.map(x => <tr key={x.driver.number}>
        <td><Driver d={x} year={year}/></td>
        {d.sections.map((_, k) => {
          const v = x.gaps_s[k] ?? 0
          return <td key={k} className={'fl-num cp-heat' + (v < 0.0005 ? ' fl-best' : '')} style={{ '--h': v / worst[k] } as CSSProperties}>{v < 0.0005 ? 'Best' : gap(v)}</td>
        })}
      </tr>)}</tbody>
    </table></div>
    <p className="dir-foot">Seconds behind the quickest driver in each section; the darker, the more time lost there. Under each section:
      the reference lap's top speed on a straight, its lowest speed in a corner section. The turns are F1's numbered turns; a turn on a
      straight is taken flat out.</p>
  </Card>
}

/** Every numbered turn: one driver's apex speed against the teammate and the field's best. */
function TurnsCard({ d, year }: { d: EventCorners; year: number }) {
  const [pick, setPick] = useState(0)
  const x = d.drivers[pick] ?? d.drivers[0]
  const mate = d.drivers.findIndex((o, i) => i !== pick && o.driver.team.name === x.driver.team.name)
  const turns = d.turns.filter(t => t.kind !== 'flat' || t.speeds.some(v => v != null))
  return <Card className="champ-full" eyebrow="Car profile" title="Every corner">
    <div className="story-bar"><label className="cp-pick">Driver <select value={pick} onChange={e => setPick(Number(e.target.value))}>
      {d.drivers.map((o, i) => <option key={o.driver.number} value={i}>{o.driver.code} · {teamDisplayName(o.driver.team.name, year)}</option>)}
    </select></label></div>
    <div className="tg-table-wrap"><table className="tg-table cp-turns">
      <thead><tr><th>Turn</th><th>Type</th><th>{x.driver.code}</th><th>{mate >= 0 ? d.drivers[mate].driver.code + ' (teammate)' : 'Teammate'}</th><th>Field best</th><th>{x.driver.code}’s rank</th></tr></thead>
      <tbody>{turns.map(t => {
        const mine = t.speeds[pick]
        const theirs = mate >= 0 ? t.speeds[mate] : null
        const rank = mine == null ? null : t.speeds.filter(v => v != null && v > mine + 0.5).length + 1
        const measured = t.speeds.filter(v => v != null).length
        return <tr key={t.turn}>
          <td className="fl-num">T{t.turn}</td>
          <td><i className={'cp-key cp-k-' + (t.kind === 'flat' ? 'straight' : t.kind)}/>{KIND_SHORT[t.kind]}</td>
          <td className={'fl-num' + (mine != null && mine >= t.best - 0.5 ? ' fl-best' : '')}>{mine != null ? Math.round(mine) + ' km/h' : '–'}</td>
          <td className="fl-num">{theirs != null ? Math.round(theirs) + ' km/h' : '–'}
            {theirs != null && mine != null && <small className="pit-n"> {mine - theirs >= 0 ? '+' : '−'}{Math.abs(Math.round(mine - theirs))}</small>}</td>
          <td className="fl-num fl-best">{Math.round(t.best)} km/h</td>
          <td className="fl-num">{rank != null ? `${rank} of ${measured}` : '–'}</td>
        </tr>
      })}</tbody>
    </table></div>
    <p className="dir-foot">Apex speed: the lowest speed within 60 m of the turn (at most halfway to the next turn) on each driver's fastest
      clean lap. In a flat-out turn this is the speed through it. The number after the teammate's speed: how much quicker (+) or slower
      (−) {x.driver.code} went through. Car telemetry comes about four times a second, so a speed can read a few km/h off the true
      lowest; drivers within 1 km/h share a rank.</p>
  </Card>
}

/** The season: each team's and driver's typical gap by section type, and each circuit's mix of straights and corners. */
function SeasonProfile({ year, races }: { year: number; races: RaceSummary[] }) {
  const [who, setWho] = useState<'Teams' | 'Drivers'>('Teams')
  const state = useApi(signal => api.seasonCorners(year, signal), [year])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Car profile" title={`${year} season`}>
    <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'Nothing measured for this season yet.'}</Empty></Card>
  const d = state.data
  const rows = who === 'Teams' ? d.teams : d.drivers
  const best = Object.fromEntries(KINDS.map(k => [k, Math.min(...rows.map(r => r.gap_pct[k] ?? Infinity))]))
  const name = (key: string) => {
    const r = races.find(x => eventKey(year, x.event.round) === key)
    return r ? shortName(r.event.name) : key
  }
  return <>
    <Card className="champ-full" eyebrow="Car profile" title="Straights and corners over the season">
      <div className="story-bar"><Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/></div>
      <div className="tg-table-wrap"><table className="tg-table cp-table">
        <thead><tr><th>{who === 'Teams' ? 'Team' : 'Driver'}</th>{KINDS.map(k => <th key={k}>{KIND_NAMES[k]}</th>)}<th>Sessions</th></tr></thead>
        <tbody>{rows.map((r, i) => <SeasonRow key={(r.driver?.id ?? r.team.id) + i} r={r} year={year} best={best}/>)}</tbody>
      </table></div>
      <p className="dir-foot">The typical gap to the quickest {who === 'Teams' ? 'team' : 'driver'} in each session, in % of that
        session's quickest time on its straights or in that type of corner: the median over the season's dry qualifying and sprint
        qualifying sessions, so one bad session does not set the season. {who === 'Teams' ? "A team's lap: its quicker driver's." : ''} {RULE}</p>
    </Card>
    <Card className="champ-full" eyebrow="Car profile" title="What each circuit asks for">
      <ul className="cp-circuits">{d.circuits.map(c => <li key={c.event_key + c.session}>
        <span><small>R{c.round}</small> {name(c.event_key)}{c.session === 'sprint_qualifying' && <small className="pit-n"> · sprint qualifying</small>}</span>
        {c.measured ? <>
          <span className="cp-strip cp-share">{KINDS.filter(k => c.share[k]).map(k => <i key={k} className={'cp-k-' + k} style={{ flexGrow: c.share[k] }}
            title={`${KIND_NAMES[k]}: ${Math.round(c.share[k] * 100)} % of the lap, ${count(c.sections[k] ?? 0, 'section')}`}/>)}</span>
          <span className="fl-num">{Math.round((c.share.straight ?? 0) * 100)} % flat out</span>
        </> : <span className="pit-note">Not measured: {c.reason}.</span>}
      </li>)}</ul>
      <p className="pace-legend">{KINDS.map(k => <span key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>)}</p>
      <p className="dir-foot">Share of the session's quickest lap spent on straights and in each type of corner section.</p>
    </Card>
  </>
}

function SeasonRow({ r, year, best }: { r: SeasonCornerEntry; year: number; best: Record<string, number> }) {
  return <tr>
    <td><span className="pace-team tint" style={colour(r.team.name, year)}><i/>{r.driver ? r.driver.code : teamDisplayName(r.team.name, year)}
      {r.driver && <small>{teamDisplayName(r.team.name, year)}</small>}</span></td>
    {KINDS.map(k => {
      const v = r.gap_pct[k]
      return <td key={k} className={'fl-num' + (v != null && v <= best[k] ? ' fl-best' : '')}>{v == null ? '–' : '+' + v.toFixed(2) + ' %'}</td>
    })}
    <td className="fl-num">{r.sessions}</td>
  </tr>
}
