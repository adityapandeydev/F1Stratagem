import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { envSeason } from '../methods/car'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { fmt, UNITS } from './Envelope'
import { HeatLegend } from './HeatLegend'
import type { EnvelopeColumn, EnvelopeRound } from '../api/types/season-envelope-rounds'
import type { EventCarUpdates } from '../api/types/event-car-updates'
import { tip } from '../ui/tip'

const GROUP_NAMES: Record<string, string> = { acceleration: 'Acceleration', braking: 'Braking', cornering: 'Cornering' }
/** A figure in a round's cell: % as whole numbers, the smaller figures with a decimal. */
const figure = (v: number, unit: string) => fmt(v, unit === '%' ? 0 : 1).replace(/[+±]/, '')

const bandName = (c: EnvelopeColumn) => (c.group === 'braking' ? 'from ' : '') + c.band
const avg = (v: (number | null | undefined)[]) => { const x = v.filter((n): n is number => n != null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null }

/** One team, race by race: each band against the field in every qualifying session, with the parts it declared to the FIA. */
/** A short label for why a session was not measured (the full reason is the cell's title). */
function unmeasuredLabel(reason: string | null): string {
  if (reason?.startsWith('a wet')) return 'wet'
  if (reason === 'no laps') return 'no laps'
  return 'n/a'
}

export function CarThroughSeason({ year, round }: { year: number; round?: number }) {
  const rounds = useApi(signal => api.seasonEnvelopeRounds(year, signal), [year])
  const updates = useApi(signal => api.seasonCarUpdates(year, signal).catch(() => null), [year])
  const [team, setTeam] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const title = 'How the car changed through the season'
  if (rounds.status === 'loading' || updates.status === 'loading') return <Frames of="car-season" year={year}/>
  if (rounds.status === 'error' || !rounds.data.rounds.length) return null
  const d = rounds.data
  const qs = d.rounds.filter(r => r.session === 'qualifying')
  const teams = new Map<string, string>()
  qs.forEach(r => r.drivers.forEach(x => teams.set(x.driver.team.id, x.driver.team.name)))
  const ups = updates.status === 'ok' && updates.data ? updates.data.teams : []
  const partsOf = (id: string) => new Map((ups.find(t => t.team.id === id)?.rounds ?? []).map(r => [r.round, r.performance]))
  const most = [...teams.keys()].sort((a, b) => [...partsOf(b).values()].reduce((p, q) => p + q, 0) - [...partsOf(a).values()].reduce((p, q) => p + q, 0))
  const chosen = teams.has(team) ? team : most[0]
  if (!chosen) return null
  const parts = partsOf(chosen), topParts = Math.max(1, ...parts.values())
  const lastWithParts = [...parts].filter(([, n]) => n > 0).map(([r]) => r).sort((a, b) => b - a)[0]
  const shown = open ?? (round != null ? round : lastWithParts ?? null)
  const value = (r: EnvelopeRound, k: number) => avg(r.drivers.filter(x => x.driver.team.id === chosen).map(x => x.vs_field[k]))
  const groups = [...new Set(d.columns.map(c => c.group))]
  return <Card className="champ-full" eyebrow={`${year} season · qualifying · one team, race by race`} title={title}
    actions={<><div className="analysis-pickers"><ChampionshipPicker docked={false} label="Team" caption={teamDisplayName(teams.get(chosen)!, year)} value={chosen}
      options={[...teams].sort((a, b) => teamDisplayName(a[1], year).localeCompare(teamDisplayName(b[1], year))).map(([id, name]) => ({ id, label: teamDisplayName(name, year) }))}
      onChange={id => { setTeam(id); setOpen(null) }}/></div><HeatLegend worse="weaker"/></>}>
    <div className="tg-table-wrap"><table className="tg-table vt env-evo border-separate w-full [border-spacing:3px]">
      <thead>
        <tr><th className="p-0.5 text-[10.5px]"/>{qs.map(r => { const n = parts.get(r.round) ?? 0
          return <th key={r.round} data-cell="" className="p-0.5 text-[10.5px]"><button className="gap-0.75 flex flex-col items-center justify-end w-full h-13" type="button" onClick={() => setOpen(r.round)} aria-pressed={shown === r.round}
            {...tip(n ? { who: `Round ${r.round}`, rows: [['Performance parts declared', n]], go: 'list them' } : { who: `Round ${r.round}`, why: 'No performance parts declared.' })}>
            {n > 0 && <small className="tracking-normal normal-case text-[10px] text-muted [button[aria-pressed=true]_&]:font-extrabold [button[aria-pressed=true]_&]:text-ink">{n}</small>}<b className="tint rounded-[3px] w-[70%] bg-[color-mix(in_srgb,var(--series)_55%,transparent)] [button[aria-pressed=true]_&]:bg-(color:--series)" style={{ ...colour(teams.get(chosen), year), height: n ? 6 + n / topParts * 30 : 2 } as CSSProperties}/></button></th> })}</tr>
        <tr><th className="p-0.5 text-[10.5px]">Parts</th>{qs.map(r => <th key={r.round} className={`p-0.5 text-[10.5px] [&.env-now]:text-ink ${r.round === round ? 'env-now' : ''}`}><button type="button" className="cp-sort hover:text-ink" onClick={() => setOpen(r.round)}>R{r.round}</button></th>)}</tr>
      </thead>
      <tbody>{groups.map(g => [
        <tr key={g}><td className="pt-2.5 text-muted font-bold text-[10px] tracking-[.16em] uppercase bg-transparent" colSpan={qs.length + 1}>{GROUP_NAMES[g]} <span className="font-normal normal-case tracking-normal">{UNITS[d.columns.find(c => c.group === g)!.unit]}</span></td></tr>,
        ...d.columns.map((c, k) => ({ c, k })).filter(({ c }) => c.group === g).map(({ c, k }) => <tr key={g + k}>
          <td>{bandName(c)}</td>
          {qs.map(r => { const v = r.measured ? value(r, k) : null, now = r.round === round ? ' env-now' : ''
            if (!r.measured) return <td key={r.round} className={'v-none' + now} {...tip({ who: `Round ${r.round}: not measured`, why: r.reason ?? 'No figure for this race.' })}>{k === 0 ? unmeasuredLabel(r.reason) : ''}</td>
            if (v == null) return <td key={r.round} className={'v-none' + now} {...tip({ why: 'This band is not on the circuit, or fewer than 3 drivers had it.' })}/>
            return <td key={r.round} className={'fl-num v-heat' + (v < 0 ? ' worse' : '') + now} style={{ '--h': Math.min(1, Math.abs(v) / c.full) } as CSSProperties}
              {...tip({ who: bandName(c), side: `Round ${r.round}`, big: `${fmt(v)} ${c.unit}`, say: 'against the field' })}>{figure(v, c.unit)}</td> })}
        </tr>)])}</tbody>
    </table></div>
    {shown != null && <RoundParts year={year} round={shown} team={chosen}/>}
    <Method lead="Each column is one qualifying session, each row one band, against the field as above (the team's figure is the average of its drivers). The bars at the top are the parts the team told the FIA it brought to that weekend to improve performance; tap a weekend to list them. The card shows when parts arrived and what the car did, side by side; it does not say the parts caused the change." m={envSeason} c={{ columns: d.columns }}/>
  </Card>
}

function RoundParts({ year, round, team }: { year: number; round: number; team: string }) {
  const state = useApi(signal => api.eventCarUpdates(eventKey(year, round), signal).catch(() => null), [year, round])
  if (state.status !== 'ok') return null
  const t = (state.data as EventCarUpdates | null)?.teams.find(x => x.team.id === team)
  const parts = (t?.updates ?? []).filter(u => u.reason_group === 'performance')
  return <div className="gap-2 grid">
    <p><span className="eyebrow">Round {round} · {parts.length ? `${parts.length} performance part${parts.length > 1 ? 's' : ''}` : 'no performance parts declared'}</span>
      {parts.length > 0 && <small className="ml-2 text-muted"> from the FIA's car presentation document</small>}</p>
    {parts.length > 0 && <div className="gap-1.5 flex flex-wrap">{parts.map(u => <span className="px-2.5 py-1.25 rounded-[99px] border border-line text-[12px] bg-surface text-muted" key={u.item} {...tip(u.description ? { who: u.component, text: u.description } : null)}>{u.component}</span>)}</div>}
  </div>
}
