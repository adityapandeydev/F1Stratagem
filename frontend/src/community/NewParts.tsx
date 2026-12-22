import { useState, type CSSProperties } from 'react'
import type { EventCarUpdates } from '../api/types/event-car-updates'
import type { SeasonCarUpdates } from '../api/types/season-car-updates'
import { count } from '../analysis/Tyre'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { newParts } from '../methods/other'
import { sheet } from '../share/sheet'
import { teamColourByName, teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { CarTop, OUTSIDE, type Lit } from '../ui/CarTop'
import { Method } from '../ui/Method'
import { Loading } from '../ui/States'
import { GROUP_COLOUR, groups, groupWord, type Group } from './groups'

type Change = { part: string; group: Group; team: string; name: string; n: number; said?: string }
const FIRST = 5, SCOPES = ['This weekend', 'Season so far'] as const
const groupOf = (g: string) => (groups.includes(g as Group) ? g : 'other') as Group
const main = (list: Change[]): Group => groups.map(g => [g, list.filter(c => c.group === g).reduce((a, c) => a + c.n, 0)] as const).reduce((a, b) => b[1] > a[1] ? b : a)[0]
const total = (list: Change[]) => list.reduce((a, c) => a + c.n, 0)
const teamsIn = (list: Change[]) => [...new Set(list.map(c => c.team))]

/** The car from above with every place that got new parts, on one weekend or over the season, for all teams or one. */
export function NewParts({ season, event, round, steps }: { season: SeasonCarUpdates; event: EventCarUpdates | null; round: number; steps: React.ReactNode }) {
  const [scope, setScope] = useState<typeof SCOPES[number]>('This weekend'), [team, setTeam] = useState(''), [asked, setAsked] = useState(''), [all, setAll] = useState(false)
  const weekend = scope === 'This weekend', year = season.season, waiting = weekend && !event
  const every: Change[] = weekend ? (event?.teams ?? []).flatMap(t => t.updates.map(u => ({ part: u.part, group: groupOf(u.reason_group), team: t.team.id, name: t.team.name, n: 1, said: u.geometric_difference || u.description || u.component })))
    : season.teams.flatMap(t => t.parts.flatMap(p => groups.filter(g => p[g]).map(g => ({ part: p.part, group: g, team: t.team.id, name: t.team.name, n: p[g] }))))
  const shown = every.filter(c => !team || c.team === team), of = (part: string) => shown.filter(c => c.part === part)
  // for all teams a place counts the teams that changed it, for one team how often it did
  const value = (part: string) => team ? total(of(part)) : teamsIn(of(part)).length
  const most = Math.max(1, ...OUTSIDE.map(z => value(z.id))), said = (n: number) => team ? count(n, 'part') : count(n, 'team')
  const lit = new Map(OUTSIDE.flatMap((z): [string, Lit][] => { const n = value(z.id), list = of(z.id); if (!n) return []
    const g = main(list); return [[z.id, { colour: GROUP_COLOUR[g], strength: n / Math.max(most, team ? 1 : 5), value: n, tip: { who: z.name, big: said(n), say: team ? undefined : total(list) > n ? `${count(total(list), 'part')} in all` : undefined, rows: groups.filter(k => list.some(c => c.group === k)).map(k => [groupWord[k], total(list.filter(c => c.group === k)), GROUP_COLOUR[k]] as const), go: 'see who' } }]] }))
  const selected = lit.has(asked) ? asked : [...lit].sort((a, b) => Number(b[1].value) - Number(a[1].value))[0]?.[0], zone = OUTSIDE.find(z => z.id === selected)
  const list = selected ? teamsIn(of(selected)).map(id => ({ id, parts: of(selected).filter(c => c.team === id) })).sort((a, b) => total(b.parts) - total(a.parts)) : []
  const other = shown.filter(c => !OUTSIDE.some(z => z.id === c.part)), n = total(shown)
  const where = weekend ? event?.event.name ?? `Round ${round}` : `${year} season`, from = team ? teamDisplayName(shown[0]?.name ?? season.teams.find(t => t.team.id === team)?.team.name ?? '', year) : count(teamsIn(shown).length, 'team')
  return <Card className="champ-full" eyebrow={waiting ? where : `${where} · ${count(n, 'part')} from ${from}`} title="What was new on the cars" table={sheet(shown, { Team: c => teamDisplayName(c.name, year), Part: c => OUTSIDE.find(z => z.id === c.part)?.name ?? 'Elsewhere', Kind: c => groupWord[c.group], Parts: c => c.n, Change: c => c.said })}
    actions={<div className="analysis-pickers flex flex-wrap items-center gap-2.5">{weekend && steps}
      <ChampionshipPicker docked={false} label="Team" caption={team ? teamDisplayName(season.teams.find(t => t.team.id === team)!.team.name, year) : 'Every team'} value={team} options={[{ id: '', label: 'Every team' }, ...season.teams.map(t => ({ id: t.team.id, label: teamDisplayName(t.team.name, year) })).sort((a, b) => a.label.localeCompare(b.label))]} onChange={setTeam}/>
      <Segments label="Over" options={SCOPES} value={scope} change={setScope}/></div>}>
    {waiting ? <Loading shape="map" rows={6}/> : !n ? <p className="py-16 text-center text-muted text-[14px]">{team ? `${from} declared nothing new for ${where}.` : `No team declared a new part for ${where}.`}</p>
      : <div className="mt-2 gap-9 grid grid-cols-[minmax(0,1fr)_minmax(300px,348px)] items-center [&&]:upto-1100:grid-cols-[minmax(0,1fr)]">
        <div><CarTop zones={OUTSIDE} lit={lit} picked={asked && selected === asked ? asked : undefined} pick={id => { setAsked(id === asked ? '' : id); setAll(false) }} quiet label={`New parts, ${where}: ${[...lit].map(([id, l]) => `${OUTSIDE.find(z => z.id === id)!.name} ${l.value}`).join(', ')}`}/>
          <p className="mt-3 gap-x-5 gap-y-1.5 flex flex-wrap items-center text-muted text-[12.5px]">{groups.filter(g => shown.some(c => c.group === g)).map(g => <span key={g} className="gap-2 inline-flex items-center"><i className="size-2.75 rounded-[4px]" style={{ background: GROUP_COLOUR[g] }}/>{groupWord[g]}</span>)}
            <span className="ml-auto upto-700:ml-0">{team ? 'the brighter, the more parts' : 'the brighter, the more teams changed it'}</span></p></div>
        {zone ? <div className="self-start upto-1100:self-auto">
          <p className="gap-3 flex items-end justify-between"><span><small className="eyebrow block">{asked === selected ? 'Selected' : team ? 'Most parts' : 'Changed by most'}</small><b className="text-[25px] font-[720] tracking-[-.03em]">{zone.name}</b></span>
            <span className="whitespace-nowrap"><b className="text-[44px] font-[200] tracking-[-.05em] leading-none" style={{ color: lit.get(selected!)!.colour }}>{value(selected!)}</b><small className="ml-1.5 text-muted text-[13px]">{said(value(selected!)).split(' ')[1]}</small></span></p>
          <ul className="mt-3">{(all ? list : list.slice(0, FIRST)).map(({ id, parts }) => { const g = main(parts)
            return <li key={id} className="py-2.5 border-t border-line" style={{ '--team': teamColourByName(parts[0].name, year, 'dark') } as CSSProperties}>
              <p className="gap-2.5 flex items-center text-[14.5px] font-[650]"><i className="h-4 w-1 rounded-[2px] bg-team"/>{teamDisplayName(parts[0].name, year)}{total(parts) > 1 && <span className="text-muted font-medium text-[12.5px]">{count(total(parts), 'part')}</span>}
                <em className="ml-auto px-2 py-0.5 rounded-pill border border-line text-[11px] not-italic font-[650]" style={{ color: GROUP_COLOUR[g] }}>{groupWord[g]}</em></p>
              {weekend && parts.map((p, i) => <p key={i} className="mt-0.75 pl-3.5 line-clamp-2 text-muted text-[12.5px] leading-[1.45]">{p.said}</p>)}</li> })}</ul>
          {list.length > FIRST && <button type="button" onClick={() => setAll(!all)} className="mt-1.5 text-muted text-[13px] font-semibold cursor-pointer hover:text-ink">{all ? 'Fewer' : `${list.length - FIRST} more teams`}</button>}
        </div> : <p className="text-muted text-[13px]">Nothing of it has a place of its own on the drawing: see the list below.</p>}
      </div>}
    <Method m={newParts} lead={`What each team declared to the FIA. Click a part, or pick a team to see only its car.${other.length ? ` Not drawn: ${count(total(other), 'part')} elsewhere, such as mirrors and exhausts.` : ''}`}/>
  </Card>
}
