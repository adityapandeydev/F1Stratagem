import { useState } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import { SortHead } from './CarProfile'
import { PickRace } from './RaceStory'
import type { RaceSummary } from '../api/types/season-races'
import type { TeamUpdates } from '../api/types/season-car-updates'

const GROUP_NAMES: Record<string, string> = { performance: 'Performance', circuit: 'Circuit specific', reliability: 'Reliability', other: 'Other' }
const pct = (v: number | null | undefined) => v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(2) + ' %'

export function CarUpdates({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  if (year < 2024) return <Card className="champ-full" eyebrow="Car updates" title={`${year}`}>
    <Empty>The FIA publishes each team's declared car updates from the 2024 Saudi Arabian Grand Prix, so there is nothing for {year}.</Empty></Card>
  if (round == null) return <><SeasonUpdates year={year} races={races}/><PickRace year={year} view="car-updates" races={races}/></>
  return <RaceUpdates year={year} round={round}/>
}

function SeasonUpdates({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => api.seasonCarUpdates(year, signal), [year])
  const [pace, setPace] = useState<'Qualifying' | 'Race'>('Qualifying')
  const [by, setBy] = useState('quali')
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Car updates" title={`${year}`}><Empty>No car update documents for {year} yet.</Empty></Card>
  const teams = state.data.teams
  const name = (key: string) => { const r = races.find(x => eventKey(year, x.event.round) === key); return r ? shortName(r.event.name) : key }
  const gapOf = (r: TeamUpdates['rounds'][number]) => pace === 'Qualifying' ? r.quali_gap_pct : r.race_gap_pct
  const span = Math.max(0.5, ...teams.flatMap(t => t.rounds.map(r => Math.abs(gapOf(r) ?? 0))))
  const most = Math.max(1, ...teams.flatMap(t => t.rounds.map(r => r.performance + r.circuit + r.reliability + r.other)))
  const packages = teams.flatMap(t => t.packages.map(p => ({ t, p })))
  const key = (x: (typeof packages)[number]) => by === 'race' ? x.p.race_change_pct ?? Infinity : by === 'items' ? -x.p.performance : by === 'round' ? x.p.round : x.p.quali_change_pct ?? Infinity
  packages.sort((a, b) => key(a) - key(b))
  return <>
    <Card className="champ-full" eyebrow="Car updates" title={`${year}: what each team brought, and its pace`}>
      <div className="story-bar"><Segments label="Pace" options={['Qualifying', 'Race'] as const} value={pace} change={setPace}/></div>
      <div className="cu-grid">{teams.map(t => {
        const n = t.rounds.length, W = 300, H = 150, mid = 58, bars = 40
        const x = (i: number) => 6 + (i + 0.5) * (W - 12) / n
        const y = (g: number) => mid + g / span * (mid - 8)
        const pts = t.rounds.map((r, i) => gapOf(r) == null ? null : `${x(i).toFixed(1)},${y(gapOf(r)!).toFixed(1)}`)
        const path = pts.reduce<string>((d, p, i) => p == null ? d : d + (i === 0 || pts[i - 1] == null ? ' M' : ' L') + p, '')
        return <section key={t.team.id} className="cu-team tint" style={colour(t.team.name, year)}>
          <h3 className="cu-name"><i/>{teamDisplayName(t.team.name, year)}<small className="pit-n">{t.rounds.reduce((a, r) => a + r.performance, 0)} performance items</small></h3>
          <svg viewBox={`0 0 ${W} ${H}`} className="cu-chart" role="img" aria-label={`${t.team.name}: updates and pace by round`}>
            <line x1={4} x2={W - 4} y1={mid} y2={mid} className="ts-mid"/>
            <path d={path} className="cu-line"/>
            {t.rounds.map((r, i) => gapOf(r) != null && <circle key={i} cx={x(i)} cy={y(gapOf(r)!)} r={2.4} className="cu-dot"/>)}
            {t.rounds.map((r, i) => { const all = r.performance + r.circuit + r.reliability + r.other, bw = Math.max(3, (W - 12) / n - 3)
              const hp = r.performance / most * bars, ho = (all - r.performance) / most * bars
              return <g key={'b' + i}><title>{`${name(r.event_key)}: ${r.declared ? `${r.performance} performance, ${r.circuit} circuit specific, ${r.reliability} reliability${r.other ? `, ${r.other} other` : ''}` : 'no document'}; ${pace.toLowerCase()} ${pct(gapOf(r))} against the median team`}</title>
                {!r.declared && <rect x={x(i) - bw / 2} y={H - 3} width={bw} height={2} className="cu-missing"/>}
                <rect x={x(i) - bw / 2} y={H - 2 - hp} width={bw} height={hp} rx={1.5} className="cu-perf"/>
                <rect x={x(i) - bw / 2} y={H - 2 - hp - ho - (ho > 0 && hp > 0 ? 1 : 0)} width={bw} height={ho} rx={1.5} className="cu-other"/></g> })}
          </svg>
        </section>
      })}</div>
      <p className="pace-legend"><span><i className="re-key cu-perf-key"/>Performance updates</span><span><i className="re-key cu-other-key"/>Circuit specific, reliability, other</span>
        <span><i className="cp-line-key"/>{pace} pace against the median team (up = faster)</span><span className="pit-n">a dash under a round: no document for that team</span></p>
      <p className="dir-foot">Bars: the updates each team declared to the FIA before each grand prix (the Car Presentation Submissions), by the team's own
        primary reason. Line: the team's {pace === 'Qualifying' ? 'qualifying pace (its quicker driver)' : 'race pace'} that weekend against the
        median team, in % (above the middle line = faster than the median; the same scale for every team). Hover a round for the numbers.
        The FIA publishes these documents from the 2024 Saudi Arabian Grand Prix.</p>
    </Card>
    <Card className="champ-full" eyebrow="Car updates" title="Packages and the pace around them">
      {packages.length === 0 ? <Empty>No team declared 3 or more performance updates at one grand prix this season.</Empty>
        : <div className="tg-table-wrap"><table className="tg-table">
          <thead><tr><th>Team</th><SortHead id="round" by={by} set={setBy}>Grand prix</SortHead><SortHead id="items" by={by} set={setBy}>Performance items</SortHead>
            <SortHead id="quali" by={by} set={setBy}>Qualifying change</SortHead><SortHead id="race" by={by} set={setBy}>Race change</SortHead></tr></thead>
          <tbody>{packages.map(({ t, p }) => <tr key={t.team.id + p.event_key}>
            <td><span className="pace-team tint" style={colour(t.team.name, year)}><i/>{teamDisplayName(t.team.name, year)}</span></td>
            <td>{name(p.event_key)}</td><td className={'fl-num' + (by === 'items' ? ' cp-sorted' : '')}>{p.performance}</td>
            <td className={'fl-num' + ((p.quali_change_pct ?? 0) < 0 ? ' re-up' : ' re-down') + (by === 'quali' ? ' cp-sorted' : '')}>{pct(p.quali_change_pct)}</td>
            <td className={'fl-num' + ((p.race_change_pct ?? 0) < 0 ? ' re-up' : ' re-down') + (by === 'race' ? ' cp-sorted' : '')}>{pct(p.race_change_pct)}</td>
          </tr>)}</tbody></table></div>}
      <p className="dir-foot">A package: 3 or more performance updates at one grand prix. Change: the team's average gap to the median team over that race and
        the next two, minus its average over the three races before (− = faster against the field afterwards). This shows what followed, not what
        the update alone was worth: circuits differ from race to race, other teams bring updates too, and a team can also have a weak or strong
        weekend for other reasons. A dash: no measured race on one side.</p>
    </Card>
  </>
}

function RaceUpdates({ year, round }: { year: number; round: number }) {
  const state = useApi(signal => api.carUpdates(eventKey(year, round), signal), [year, round])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Car updates" title="This grand prix"><Empty>No car update document for this grand prix.</Empty></Card>
  const d = state.data
  return <Card className="champ-full" eyebrow="Car updates" title="What each team brought">
    <div className="cu-teams">{d.teams.map(t => <section key={t.team.id} className="cu-race-team">
      <h3 className="cu-name"><span className="pace-team tint" style={colour(t.team.name, year)}><i/>{teamDisplayName(t.team.name, year)}</span>
        <small className="pit-n">{t.updates.length === 0 ? 'no updates declared' : `${t.updates.length} update${t.updates.length === 1 ? '' : 's'}`}</small></h3>
      {t.updates.length > 0 && <ol className="cu-items">{t.updates.map(u => <li key={u.item}>
        <p><b>{u.component}</b> <span className={'cu-tag cu-' + u.reason_group}>{GROUP_NAMES[u.reason_group]}</span><small className="pit-n"> {u.reason.replace(/^(Performance|Circuit specific)\s*-\s*/i, '')}</small></p>
        {u.geometric_difference && <p className="cu-geo">{u.geometric_difference}</p>}
        {u.description && <p className="cu-desc">{u.description}</p>}
      </li>)}</ol>}
    </section>)}</div>
    <p className="dir-foot">Each team's declared updates for this grand prix, in its own words, from the FIA's Car Presentation Submissions document{d.teams[0]?.document_url && <> (<a href={d.teams[0].document_url} target="_blank" rel="noreferrer">the document</a>)</>}.
      Performance: meant to make the car faster; circuit specific: parts chosen for this track (drag, cooling, balance); reliability: to stop a failure.</p>
  </Card>
}
