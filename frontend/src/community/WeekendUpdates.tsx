import { useMemo, useState, type CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { SeasonCarUpdates, TeamUpdateRound } from '../api/types/season-car-updates'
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
type Group = typeof groups[number]
const groupWord: Record<Group, string> = { performance: 'Performance', circuit: 'Circuit-specific', reliability: 'Reliability', other: 'Other' }
const GROUP_COLOUR: Record<Group, string> = { performance: '#7c7cf6', circuit: '#14b89a', reliability: '#e0a21a', other: '#8b8f98' }
const parts = (r?: TeamUpdateRound) => r ? r.performance + r.circuit + r.reliability + r.other : 0

/** Every team's declared car updates (the FIA car presentation submissions): the season as a team-by-round matrix, the
 *  picked weekend's parts by kind beside it with the season's mix, and every part the teams declared that weekend below. */
export function CarUpdates() {
  const seasons = updateSeasons()
  const [season, setSeason] = useState(seasons[seasons.length - 1])
  const data = useApi(signal => getJson<SeasonCarUpdates>(`/api/v1/seasons/${season}/car-updates`, signal), [season])
  const rounds = useMemo(() => data.status !== 'ok' ? [] : [...new Map(data.data.teams.flatMap(t => t.rounds).map(r => [r.round, r.event_key])).entries()]
    .sort((a, b) => a[0] - b[0]).map(([round, key]) => ({ round, key })), [data])
  const [picked, setPicked] = useState<{ season: number; round: number } | null>(null)
  const [dir, setDir] = useState<'back' | 'forward'>('back')
  const at = picked?.season === season ? rounds.findIndex(w => w.round === picked.round) : -1
  // opens on the latest weekend that brought any part
  const lastWithParts = data.status === 'ok' ? rounds.map(w => w.round).filter(r => data.data.teams.some(t => parts(t.rounds.find(x => x.round === r)) > 0)).pop() : undefined
  const index = at >= 0 ? at : lastWithParts != null ? rounds.findIndex(w => w.round === lastWithParts) : rounds.length - 1
  const shown = rounds[index]
  const go = (i: number) => { if (i < 0 || i >= rounds.length) return; setDir(i < index ? 'back' : 'forward'); setPicked({ season, round: rounds[i].round }) }
  const event = useApi(signal => shown ? getJson<EventCarUpdates>(`/api/v1/events/${shown.key}/car-updates`, signal) : Promise.resolve(null), [shown?.key])
  const ev = event.status === 'ok' ? event.data : null

  if (data.status === 'loading') return <Card eyebrow={`Car updates · ${season}`} title="Parts brought, round by round"><Loading/></Card>
  if (data.status === 'error') return <Card eyebrow={`Car updates · ${season}`} title="Parts brought, round by round"><ErrorState message="The car updates could not be loaded." retry={() => location.reload()}/></Card>
  const teams = data.data.teams.map(t => ({ ...t, total: t.rounds.reduce((a, r) => a + parts(r), 0),
    mix: groups.map(g => t.rounds.reduce((a, r) => a + r[g], 0)), colour: teamColourByName(t.team.name, season, 'dark') }))
    .sort((a, b) => b.total - a.total || a.team.name.localeCompare(b.team.name))
  const max = Math.max(1, ...teams.flatMap(t => t.rounds.map(parts)))
  const maxTotal = Math.max(1, ...teams.map(t => t.total))
  const seasonSwitch = seasons.length > 1 && <span className="updates-seasons">{seasons.map(y => <button key={y} type="button" aria-pressed={y === season}
    onClick={() => { setSeason(y); setPicked(null) }}>{y}</button>)}</span>
  if (!rounds.length) return <Card eyebrow={`Car updates · ${season}`} title="Parts brought, round by round" actions={seasonSwitch}><Empty>No weekend of {season} has its car updates yet.</Empty></Card>
  const week = teams.map(t => ({ t, r: t.rounds.find(r => r.round === shown.round) })).filter(x => parts(x.r) > 0).sort((a, b) => parts(b.r) - parts(a.r))

  return <>
    <div className="cu-grid">
      <Card className="cu-matrix-card" eyebrow={`Car updates · ${season}`} title="Parts brought, round by round"
        actions={<div className="cu-head">{seasonSwitch}<small>as declared to the FIA · number = parts</small></div>}>
        <div className="cu-scroll"><table className="cu-matrix" style={{ '--n': rounds.length } as CSSProperties}>
          <thead><tr><th scope="col">Team</th>{rounds.map((w, i) => <th key={w.round} scope="col">
            <button type="button" aria-pressed={i === index} onClick={() => go(i)} title={`Show round ${w.round}`}>{w.round}</button></th>)}<th scope="col">Total</th></tr></thead>
          <tbody>{teams.map(t => <tr key={t.team.id} style={{ '--team': t.colour } as CSSProperties}>
            <th scope="row"><i/>{teamDisplayName(t.team.name, season)}</th>
            {rounds.map((w, i) => { const r = t.rounds.find(x => x.round === w.round), n = parts(r)
              return <td key={w.round} className={i === index ? 'on' : ''}>
                <button type="button" onClick={() => go(i)} style={n ? { '--a': `${Math.round(28 + 72 * n / max)}%` } as CSSProperties : undefined}
                  className={n ? 'has' : r && !r.declared ? 'none' : ''}
                  title={`${teamDisplayName(t.team.name, season)} · round ${w.round}: ${r && !r.declared ? 'no declaration' : `${n} part${n === 1 ? '' : 's'}`}${n ? ` (${groups.filter(g => r![g]).map(g => `${r![g]} ${groupWord[g].toLowerCase()}`).join(', ')})` : ''}`}>{n || ''}</button></td> })}
            <td className="cu-total">{t.total}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="updates-note">Outlined: round {shown.round}. Click a round to see its parts. From 2027 a new weekend arrives after every Grand Prix.</p>
      </Card>
      <Card className="cu-week-card" eyebrow={`Round ${shown.round}${ev ? ` · ${ev.event.name.replace(/ Grand Prix$/, '')}` : ''}`} title="This weekend's parts"
        actions={<span className="cu-step"><button type="button" className="updates-step" aria-label="Earlier weekend" disabled={index <= 0} onClick={() => go(index - 1)}>‹</button>
          <button type="button" className="updates-step" aria-label="Later weekend" disabled={index >= rounds.length - 1} onClick={() => go(index + 1)}>›</button></span>}>
        {week.length ? <ul key={shown.round} className={'cu-week slide-' + dir}>{week.map(({ t, r }) => <li key={t.team.id} style={{ '--team': t.colour } as CSSProperties}>
          <b>{teamDisplayName(t.team.name, season)}</b>
          <span>{groups.flatMap(g => Array.from({ length: r![g] }, (_, k) => <i key={g + k} style={{ background: GROUP_COLOUR[g] }} title={groupWord[g]}/>))}</span>
          <em>{parts(r)}</em></li>)}</ul>
          : <p className="muted">No team declared an update for round {shown.round}.</p>}
        <p className="cu-key">{groups.map(g => <span key={g}><i style={{ background: GROUP_COLOUR[g] }}/>{groupWord[g]}</span>)}</p>
        <h4 className="cu-sub">Season · what kind of parts</h4>
        <ul className="cu-mix">{teams.map(t => <li key={t.team.id} title={groups.map((g, k) => `${groupWord[g]} ${t.mix[k]}`).join(' · ')}>
          <span>{teamDisplayName(t.team.name, season)}</span>
          <span className="cu-bar" style={{ width: `${100 * t.total / maxTotal}%` }}>{groups.map((g, k) => t.mix[k] ? <i key={g} style={{ flex: t.mix[k], background: GROUP_COLOUR[g] }}/> : null)}</span>
        </li>)}</ul>
      </Card>
    </div>

    <Card className="updates-card" eyebrow={`Round ${shown.round} · what each team declared`} title={ev ? ev.event.name : 'Car updates'}>
      {event.status === 'error' ? <ErrorState message="This weekend's updates could not be loaded." retry={() => location.reload()}/>
        : !ev ? <Loading/>
        : <div key={ev.event.event_key} className={'updates-weekend slide-' + dir}>
          <p className="updates-sum">{week.length ? `${(n => `${n} part${n === 1 ? '' : 's'}`)(week.reduce((a, x) => a + parts(x.r), 0))} from ${week.length} team${week.length === 1 ? '' : 's'}` : 'No team declared an update'}
            {' · '}{new Date(ev.event.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
            {ev.teams[0] && <> · <a href={ev.teams[0].document_url} target="_blank" rel="noreferrer">FIA document</a></>}</p>
          <div className="updates-teams">{ev.teams.filter(t => t.updates.length).map(t => <section key={t.team.id} className="updates-team"
            style={{ ['--team' as string]: teamColourByName(t.team.name, ev.event.season, 'dark') }}>
            <h3>{teamDisplayName(t.team.name, ev.event.season)}<small>{t.updates.length} part{t.updates.length === 1 ? '' : 's'}</small></h3>
            <ul>{t.updates.map(u => { const g = (groups.includes(u.reason_group as Group) ? u.reason_group : 'other') as Group
              return <li key={u.item}>
                <b>{u.component}</b><em className="updates-why" style={{ '--g': GROUP_COLOUR[g] } as CSSProperties}>{groupWord[g] ?? u.reason}</em>
                {u.description && <p>{u.description}</p>}
                {u.geometric_difference && <small>{u.geometric_difference}</small>}
              </li> })}</ul>
          </section>)}</div>
        </div>}
      <p className="updates-note">What each team declared it brought, from the FIA's car presentation submissions.</p>
    </Card>
  </>
}
