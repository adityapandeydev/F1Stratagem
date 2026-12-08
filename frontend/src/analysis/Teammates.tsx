import type { CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { PairRace, SeasonTeammates, TeammatePair } from '../api/types/season-teammates'

const surname = (name: string) => name.split(' ').slice(-1)[0]

/** Every teammate pair of a season: who was ahead in qualifying and in the race, race by race, and the current run. */
export function TeammatesCard({ year, asOf }: { year: number; asOf?: string }) {
  const state = useApi(signal => getJson<SeasonTeammates>(`/api/v1/seasons/${year}/teammates${asOf ? '?as_of=' + asOf : ''}`, signal), [year, asOf])
  // a pair that met in only one or two races (a stand-in) is listed after the regular pairs
  const pairs = state.status === 'ok' ? state.data.pairs : []
  return <Card className="champ-full" eyebrow="Teammates" title="Head to head">
    {state.status === 'loading' ? <Loading/>
      : state.status === 'error' ? (state.error.status === 404 ? <Empty>No races of {year} have results yet.</Empty>
        : <ErrorState message="The head-to-heads could not be loaded." retry={() => location.reload()}/>)
      : !pairs.length ? <Empty>No teammates raced together in {year} yet.</Empty>
      : <div className="h2h-list">{pairs.map((p, i) => <Pair key={p.constructor.id + p.a.id + p.b.id} p={p} year={year} index={i}/>)}</div>}
    <p className="dir-foot">Qualifying: the qualifying classification (the grid before it was published). Race: only when both were classified, so a
      retirement or disqualification leaves the race undecided. Filled square: the first driver ahead; outlined: the second; dot: undecided.</p>
  </Card>
}

function Pair({ p, year, index }: { p: TeammatePair; year: number; index: number }) {
  const [a, b] = [surname(p.a.name), surname(p.b.name)]
  const streak = (s: TeammatePair['quali_streak']) => s && s.count > 1 ? `${s.driver === p.a.id ? a : b} ${s.count} in a row` : ''
  const mark = (r: PairRace, w: string | null | undefined, why: string, what: string) =>
    <i key={r.event_key + what} className={w == null ? 'none' : w === p.a.id ? 'a' : 'b'}
      title={`R${r.round} ${what}: ${w == null ? `undecided${why ? ` (${why})` : ''}` : (w === p.a.id ? a : b) + ' ahead'}`}/>
  return <div className="h2h tint" style={{ ...colour(p.constructor.name, year), '--j': Math.min(index, 12) } as CSSProperties}>
    <div className="h2h-head"><span className="champ-name"><i/><span>{teamDisplayName(p.constructor.name, year)}</span></span>
      <strong>{a} <small>vs</small> {b}</strong></div>
    {(['quali', 'race'] as const).map(k => {
      const t = p[k], s = streak(k === 'quali' ? p.quali_streak : p.race_streak)
      return <div key={k} className="h2h-row">
        <span className="h2h-label">{k === 'quali' ? 'Qualifying' : 'Race'}</span>
        <span className="h2h-score"><b className={t.a > t.b ? 'lead' : ''}>{t.a}</b>–<b className={t.b > t.a ? 'lead' : ''}>{t.b}</b>
          {t.undecided > 0 && <small title="Races without a decision">{t.undecided} undecided</small>}</span>
        <span className="h2h-marks">{p.races.map(r => k === 'quali' ? mark(r, r.quali_winner, r.quali_reason, 'qualifying') : mark(r, r.race_winner, r.race_reason, 'race'))}</span>
        <span className="h2h-streak">{s}</span>
      </div>
    })}
  </div>
}
