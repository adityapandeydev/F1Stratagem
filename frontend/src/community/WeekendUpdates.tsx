import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { ApiError, getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { SeasonCarUpdates, TeamUpdateRound } from '../api/types/season-car-updates'
import type { EventCarUpdates } from '../api/types/event-car-updates'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { teamColourByName, teamDisplayName } from '../theme/teamColours'
import { tip } from '../ui/tip'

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
const slide = { back: '[--from:-28px]', forward: '[--from:28px]' }, slideShort = { back: '[--from:-20px]', forward: '[--from:20px]' }
// the matrix: one column per round, the team on the left and the total on the right
const roundHead = 'px-0.5 pt-0 pb-0.5 text-center text-[10.5px] font-bold tracking-[.1em] text-quiet uppercase'
const cellButton = 'h-[30px] w-full min-w-0 rounded-[7px] p-0 text-[12.5px] font-[750] text-white'
const hasParts = 'bg-[color-mix(in_srgb,var(--team)_var(--a),#15171c)] light:bg-[color-mix(in_srgb,var(--team)_var(--a),#9aa0ab)]'
const stepButton = 'grid size-[34px] place-items-center rounded-full border border-line text-[18px] leading-none text-ink enabled:hover:border-muted disabled:cursor-default disabled:opacity-35'
const note = 'mt-4 text-[12px] text-quiet'
const parts = (r?: TeamUpdateRound) => r ? r.performance + r.circuit + r.reliability + r.other : 0

/** Every team's declared car updates (the FIA car presentation submissions): the season as a team-by-round matrix, the
 *  picked weekend's parts by kind beside it with the season's mix, and every part the teams declared that weekend below. */
export function CarUpdates() {
  const seasons = updateSeasons()
  // opens on the newest season that has updates: seasons found empty are passed over until the reader picks one
  const [chosen, setChosen] = useState<number | null>(null)
  const [empties, setEmpties] = useState<number[]>([])
  const asked = chosen ?? seasons.findLast(y => !empties.includes(y)) ?? seasons[0]
  const data = useApi(signal => getJson<SeasonCarUpdates>(`/api/v1/seasons/${asked}/car-updates`, signal)
    .catch(e => { if (e instanceof ApiError && e.status === 404) return null; throw e }).then(d => ({ season: asked, teams: d?.teams ?? [] })), [asked])
  // the season on the page: the one asked for once it is in, until then the one before it
  const season = data.status === 'ok' ? data.data.season : asked
  const passed = chosen == null && asked !== seasons[0] && data.status === 'ok' && season === asked && !data.data.teams.some(t => t.rounds.some(r => parts(r) > 0))
  useEffect(() => { if (passed) setEmpties(e => [...e, asked]) }, [passed, asked])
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

  const seasonSwitch = seasons.length > 1 && <span className="mr-1.5 inline-flex gap-1">{seasons.map(y => <button key={y} type="button" className="rounded-pill border border-line px-3 py-1.5 text-[12.5px] font-semibold text-muted aria-pressed:border-(--tab-ink) aria-pressed:bg-(image:--tab-ink) aria-pressed:text-tab-ink-text" aria-pressed={y === asked}
    onClick={() => { setChosen(y); setPicked(null) }}>{y}</button>)}</span>
  if (data.status === 'loading' || passed || (season !== asked && !rounds.length)) return <Card eyebrow={`Car updates · ${asked}`} title="Parts brought, round by round" actions={seasonSwitch}><Loading shape="matrix" rows={11}/></Card>
  if (data.status === 'error') return <Card eyebrow={`Car updates · ${season}`} title="Parts brought, round by round" actions={seasonSwitch}><ErrorState message="The car updates could not be loaded." retry={() => location.reload()}/></Card>
  const teams = data.data.teams.map(t => ({ ...t, total: t.rounds.reduce((a, r) => a + parts(r), 0),
    mix: groups.map(g => t.rounds.reduce((a, r) => a + r[g], 0)), colour: teamColourByName(t.team.name, season, 'dark') }))
    .sort((a, b) => b.total - a.total || a.team.name.localeCompare(b.team.name))
  const max = Math.max(1, ...teams.flatMap(t => t.rounds.map(parts)))
  const maxTotal = Math.max(1, ...teams.map(t => t.total))
  if (!rounds.length) return <Card eyebrow={`Car updates · ${season}`} title="Parts brought, round by round" actions={seasonSwitch}><Empty>No weekend of {season} has its car updates yet.</Empty></Card>
  const week = teams.map(t => ({ t, r: t.rounds.find(r => r.round === shown.round) })).filter(x => parts(x.r) > 0).sort((a, b) => parts(b.r) - parts(a.r))

  return <>
    <div className="grid grid-cols-[minmax(0,1.75fr)_minmax(320px,1fr)] items-stretch gap-4.5 upto-1180:grid-cols-1">
      <Card eyebrow={`Car updates · ${season}`} title="Parts brought, round by round"
        actions={<div className="flex flex-wrap items-center gap-3">{seasonSwitch}<small className="text-[12.5px] text-quiet">as declared to the FIA · number = parts</small></div>}>
        <div className="overflow-x-auto"><table className="w-full min-w-[640px] table-fixed border-separate border-spacing-x-0 border-spacing-y-1.5 tabular-nums">
          <thead><tr><th scope="col" className={`${roundHead} w-32 text-left`}>Team</th>{rounds.map((w, i) => <th key={w.round} scope="col" className={roundHead}>
            <button type="button" className="w-full rounded-md px-0 py-1 text-[11.5px] font-bold tracking-normal text-quiet aria-pressed:bg-ink-10 aria-pressed:text-ink" aria-pressed={i === index} onClick={() => go(i)} {...tip(`Show round ${w.round}`)}>{w.round}</button></th>)}<th scope="col" className={`${roundHead} w-[50px] text-right`}>Total</th></tr></thead>
          <tbody>{teams.map(t => <tr key={t.team.id} style={{ '--team': t.colour } as CSSProperties}>
            <th scope="row" className="w-32 py-0 pr-2.5 pl-0 text-left text-[13.5px] font-[650] whitespace-nowrap"><i className="mr-2.5 inline-block h-4.5 w-[3px] rounded-[2px] bg-team align-[-4px]"/>{teamDisplayName(t.team.name, season)}</th>
            {rounds.map((w, i) => { const r = t.rounds.find(x => x.round === w.round), n = parts(r)
              return <td key={w.round} data-cell={r && !r.declared ? '' : n} className="px-[1.5px] py-0 text-center">
                <button type="button" onClick={() => go(i)} style={n ? { '--a': `${Math.round(28 + 72 * n / max)}%` } as CSSProperties : undefined}
                  className={`${cellButton} ${n ? hasParts : 'bg-ink-4'} ${i === index ? 'shadow-[inset_0_0_0_2px_var(--text)]' : ''}`}
                  {...tip(r && !r.declared ? { who: teamDisplayName(t.team.name, season), side: `round ${w.round}`, why: 'No declaration.' }
                    : { who: teamDisplayName(t.team.name, season), side: `round ${w.round}`, big: String(n), say: n === 1 ? 'part' : 'parts', rows: n ? groups.filter(g => r![g]).map(g => [groupWord[g], r![g], GROUP_COLOUR[g]] as const) : undefined })}>{n || ''}</button></td> })}
            <td className="py-0 pr-[1.5px] pl-2.5 text-right text-[14px] font-bold">{t.total}</td>
          </tr>)}</tbody>
        </table></div>
        <p className={note}>Outlined: round {shown.round}. Click a round to see its parts. From 2027 a new weekend arrives after every Grand Prix.</p>
      </Card>
      <Card className="flex flex-col" eyebrow={`Round ${shown.round}${ev ? ` · ${ev.event.name.replace(/ Grand Prix$/, '')}` : ''}`} title="This weekend's parts"
        actions={<span className="inline-flex gap-1.5"><button type="button" className={stepButton} aria-label="Earlier weekend" disabled={index <= 0} {...tip(index <= 0 && { who: 'Earlier weekend', why: 'This is the first one.' })} onClick={() => go(index - 1)}>‹</button>
          <button type="button" className={stepButton} aria-label="Later weekend" disabled={index >= rounds.length - 1} {...tip(index >= rounds.length - 1 && { who: 'Later weekend', why: 'This is the latest one.' })} onClick={() => go(index + 1)}>›</button></span>}>
        {week.length ? <ul key={shown.round} className={`grid animate-updates-in gap-3 [animation-duration:240ms] ${slideShort[dir]}`}>{week.map(({ t, r }) => <li key={t.team.id} className="grid grid-cols-[130px_1fr_auto] items-center gap-3" style={{ '--team': t.colour } as CSSProperties}>
          <b className="border-l-3 border-team pl-2.5 text-[15px]">{teamDisplayName(t.team.name, season)}</b>
          <span className="flex flex-wrap gap-1">{groups.flatMap(g => Array.from({ length: r![g] }, (_, k) => <i key={g + k} className="size-4.5 rounded-[5px]" style={{ background: GROUP_COLOUR[g] }} {...tip(groupWord[g])}/>))}</span>
          <em className="font-bold tabular-nums not-italic">{parts(r)}</em></li>)}</ul>
          : <p className="muted">No team declared an update for round {shown.round}.</p>}
        <p className="mt-4.5 flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-muted">{groups.map(g => <span key={g} className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-[3px]" style={{ background: GROUP_COLOUR[g] }}/>{groupWord[g]}</span>)}</p>
        <h4 className="mt-6 mb-2.5 text-[11px] font-bold tracking-[.16em] text-quiet uppercase">Season · what kind of parts</h4>
        <ul className="grid gap-2">{teams.map(t => <li key={t.team.id} className="grid grid-cols-[110px_1fr] items-center gap-3 text-[13px]" {...tip({ who: teamDisplayName(t.team.name, season), rows: groups.map((g, k) => [groupWord[g], t.mix[k], GROUP_COLOUR[g]] as const) })}>
          <span>{teamDisplayName(t.team.name, season)}</span>
          <span className="flex h-[9px] gap-0.5" style={{ width: `${100 * t.total / maxTotal}%` }}>{groups.map((g, k) => t.mix[k] ? <i key={g} className="min-w-[3px] rounded-[3px]" style={{ flex: t.mix[k], background: GROUP_COLOUR[g] }}/> : null)}</span>
        </li>)}</ul>
      </Card>
    </div>

    <Card eyebrow={`Round ${shown.round} · what each team declared`} title={ev ? ev.event.name : 'Car updates'}>
      {event.status === 'error' ? <ErrorState message="This weekend's updates could not be loaded." retry={() => location.reload()}/>
        : !ev ? <Loading shape="list" rows={4}/>
        : <div key={ev.event.event_key} className={`animate-updates-in motion-reduce:animate-none ${slide[dir]}`}>
          <p className="mb-3.5 text-[13px] text-muted">{week.length ? `${(n => `${n} part${n === 1 ? '' : 's'}`)(week.reduce((a, x) => a + parts(x.r), 0))} from ${week.length} team${week.length === 1 ? '' : 's'}` : 'No team declared an update'}
            {' · '}{new Date(ev.event.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
            {ev.teams[0] && <> · <a className="text-inherit" href={ev.teams[0].document_url} target="_blank" rel="noreferrer">FIA document</a></>}</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] items-start gap-3">{ev.teams.filter(t => t.updates.length).map(t => <section key={t.team.id} className="rounded-[14px] border border-l-3 border-line border-l-team px-3.5 py-3"
            style={{ ['--team' as string]: teamColourByName(t.team.name, ev.event.season, 'dark') }}>
            <h3 className="mb-2 flex items-baseline gap-2 text-[14.5px]">{teamDisplayName(t.team.name, ev.event.season)}<small className="ml-auto text-[12px] font-medium text-muted">{t.updates.length} part{t.updates.length === 1 ? '' : 's'}</small></h3>
            <ul className="grid gap-2.5">{t.updates.map(u => { const g = (groups.includes(u.reason_group as Group) ? u.reason_group : 'other') as Group
              return <li key={u.item} className="grid grid-cols-[1fr_auto] gap-x-2.5 gap-y-[3px]">
                <b className="text-[13px]">{u.component}</b><em className="self-start rounded-pill border border-[color-mix(in_srgb,var(--g)_45%,transparent)] px-2 py-0.5 text-[11px] font-[650] whitespace-nowrap text-(--g) not-italic" style={{ '--g': GROUP_COLOUR[g] } as CSSProperties}>{groupWord[g] ?? u.reason}</em>
                {u.description && <p className="col-span-full text-[12.5px] leading-[1.45] text-muted">{u.description}</p>}
                {u.geometric_difference && <small className="col-span-full text-[11.5px] leading-[1.45] text-quiet">{u.geometric_difference}</small>}
              </li> })}</ul>
          </section>)}</div>
        </div>}
      <p className={note}>What each team declared it brought, from the FIA's car presentation submissions.</p>
    </Card>
  </>
}
