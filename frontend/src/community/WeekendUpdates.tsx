import { useMemo, useState } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { SeasonCarUpdates } from '../api/types/season-car-updates'
import type { EventCarUpdates } from '../api/types/event-car-updates'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { teamColourByName, teamDisplayName } from '../theme/teamColours'

/** The seasons the updates section covers: 2025, and every season from 2027 (live after every weekend). */
export function updateSeasons(now = new Date().getUTCFullYear()): number[] {
  const out = [2025]
  for (let y = 2027; y <= now; y++) out.push(y)
  return out
}

const groups = ['performance', 'circuit', 'reliability', 'other'] as const
const groupWord: Record<string, string> = { performance: 'Performance', circuit: 'Circuit specific', reliability: 'Reliability', other: 'Other' }

type Weekend = { round: number; key: string; items: number; teams: number }

/** Every team's declared car updates, weekend by weekend (the FIA car presentation submissions): the latest weekend in
 *  front, the earlier ones one step back each. */
export function WeekendUpdates() {
  const seasons = updateSeasons()
  const [season, setSeason] = useState(seasons[seasons.length - 1])
  const data = useApi(signal => getJson<SeasonCarUpdates>(`/api/v1/seasons/${season}/car-updates`, signal), [season])
  const weekends = useMemo<Weekend[]>(() => {
    if (data.status !== 'ok') return []
    const by = new Map<number, Weekend>()
    for (const t of data.data.teams) for (const r of t.rounds) {
      const w = by.get(r.round) ?? { round: r.round, key: r.event_key, items: 0, teams: 0 }
      const n = r.performance + r.circuit + r.reliability + r.other
      w.items += n
      if (n > 0) w.teams++
      by.set(r.round, w)
    }
    return [...by.values()].sort((a, b) => a.round - b.round)
  }, [data])
  const [picked, setPicked] = useState<{ season: number; round: number } | null>(null)
  const [dir, setDir] = useState<'back' | 'forward'>('back')
  const at = picked?.season === season ? weekends.findIndex(w => w.round === picked.round) : -1
  const index = at >= 0 ? at : weekends.length - 1
  const shown = weekends[index]
  const go = (i: number) => { setDir(i < index ? 'back' : 'forward'); setPicked({ season, round: weekends[i].round }) }
  const event = useApi(signal => shown ? getJson<EventCarUpdates>(`/api/v1/events/${shown.key}/car-updates`, signal) : Promise.resolve(null), [shown?.key])
  const ev = event.status === 'ok' ? event.data : null
  const latest = index === weekends.length - 1

  return <Card className="updates-card" eyebrow={`Weekend updates · ${season}${shown ? ` · round ${shown.round}` : ''}`}
    title={ev ? ev.event.name : 'Car updates'}
    actions={<div className="updates-nav">
      {seasons.length > 1 && <span className="updates-seasons">{seasons.map(y => <button key={y} type="button" aria-pressed={y === season}
        onClick={() => { setSeason(y); setPicked(null) }}>{y}</button>)}</span>}
      <button type="button" className="updates-step" aria-label="Earlier weekend" disabled={index <= 0} onClick={() => go(index - 1)}>‹</button>
      <span className="updates-when">{latest ? 'Latest weekend' : `${weekends.length - 1 - index} weekend${weekends.length - 1 - index > 1 ? 's' : ''} back`}</span>
      <button type="button" className="updates-step" aria-label="Later weekend" disabled={index >= weekends.length - 1} onClick={() => go(index + 1)}>›</button>
    </div>}>
    {data.status === 'loading' ? <Loading/>
      : data.status === 'error' ? <ErrorState message="The car updates could not be loaded." retry={() => location.reload()}/>
      : !weekends.length ? <Empty>No weekend of {season} has its car updates yet.</Empty>
      : <>
        <ol className="updates-strip" aria-label="Weekends">{weekends.map((w, i) => <li key={w.round}>
          <button type="button" aria-current={i === index} title={`Round ${w.round}: ${w.items} update${w.items === 1 ? '' : 's'} from ${w.teams} team${w.teams === 1 ? '' : 's'}`}
            onClick={() => go(i)}><b>R{w.round}</b><small>{w.items || '–'}</small></button></li>)}</ol>
        {event.status === 'error' ? <ErrorState message="This weekend's updates could not be loaded." retry={() => location.reload()}/>
          : !ev ? <Loading/>
          : <div key={ev.event.event_key} className={'updates-weekend slide-' + dir}>
            <p className="updates-sum">{shown.items ? `${shown.items} update${shown.items === 1 ? '' : 's'} from ${shown.teams} team${shown.teams === 1 ? '' : 's'}` : 'No team declared an update'}
              {' · '}{new Date(ev.event.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
              {ev.teams[0] && <> · <a href={ev.teams[0].document_url} target="_blank" rel="noreferrer">FIA document</a></>}</p>
            <div className="updates-teams">{ev.teams.filter(t => t.updates.length).map(t => <section key={t.team.id} className="updates-team"
              style={{ ['--team' as string]: teamColourByName(t.team.name, ev.event.season, 'dark') }}>
              <h3>{teamDisplayName(t.team.name, ev.event.season)}<small>{t.updates.length} update{t.updates.length === 1 ? '' : 's'}</small></h3>
              <ul>{t.updates.map(u => <li key={u.item}>
                <b>{u.component}</b><em className={'updates-why ' + (groups.includes(u.reason_group as typeof groups[number]) ? u.reason_group : 'other')}>
                  {groupWord[u.reason_group] ?? u.reason}</em>
                {u.description && <p>{u.description}</p>}
                {u.geometric_difference && <small>{u.geometric_difference}</small>}
              </li>)}</ul>
            </section>)}</div>
          </div>}
        <p className="updates-note">What each team declared it brought, from the FIA's car presentation submissions. From 2027 a new
          weekend arrives here after every Grand Prix, and the earlier ones move back.</p>
      </>}
  </Card>
}
