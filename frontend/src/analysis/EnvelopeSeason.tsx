import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { HeatLegend } from './HeatLegend'
import type { EnvelopeColumn, EnvelopeRound, LapDriver } from '../api/types/season-envelope-rounds'
import type { EventCarUpdates } from '../api/types/event-car-updates'

const envMiniRow = 'gap-1.5 grid grid-cols-[58px_1fr] items-center h-4.25 text-[10.5px] text-muted'

const GROUP_NAMES: Record<string, string> = { acceleration: 'Acceleration', braking: 'Braking', cornering: 'Cornering' }
/** The colour of a round's cell is full at this many % against the field. */
const FULL_AT = 12
/** Teammates are named in a band only when ahead in at least this share of the sessions both were measured. */
const CLEAR = 0.6
/** Fewer sessions than this in a band: not shown for the season. */
const MIN_SESSIONS = 4

const bandName = (c: EnvelopeColumn) => (c.group === 'braking' ? 'from ' : '') + c.band
const avg = (v: (number | null | undefined)[]) => { const x = v.filter((n): n is number => n != null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null }
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2 }

/** The season's qualifying sessions with their envelopes (sprint qualifying left to the session view). */
function useRounds(year: number) {
  return useApi(signal => api.seasonEnvelopeRounds(year, signal), [year])
}

/** One team, race by race: each band against the field in every qualifying session, with the parts it declared to the FIA. */
/** A short label for why a session was not measured (the full reason is the cell's title). */
function unmeasuredLabel(reason: string | null): string {
  if (reason?.startsWith('a wet')) return 'wet'
  if (reason === 'no laps') return 'no laps'
  return 'n/a'
}

export function CarThroughSeason({ year, round }: { year: number; round?: number }) {
  const rounds = useRounds(year)
  const updates = useApi(signal => api.seasonCarUpdates(year, signal).catch(() => null), [year])
  const [team, setTeam] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const title = 'How the car changed through the season'
  if (rounds.status === 'loading' || updates.status === 'loading') return <Loading/>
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
          return <th key={r.round} className="p-0.5 text-[10.5px]"><button className="gap-0.75 flex flex-col items-center justify-end w-full h-13" type="button" onClick={() => setOpen(r.round)} aria-pressed={shown === r.round}
            title={n ? `${n} performance part${n > 1 ? 's' : ''} declared: tap to list them` : 'No performance parts declared'}>
            {n > 0 && <small className="tracking-normal normal-case text-[10px] text-muted [button[aria-pressed=true]_&]:font-extrabold [button[aria-pressed=true]_&]:text-ink">{n}</small>}<b className="tint rounded-[3px] w-[70%] bg-[color-mix(in_srgb,var(--series)_55%,transparent)] [button[aria-pressed=true]_&]:bg-(color:--series)" style={{ ...colour(teams.get(chosen), year), height: n ? 6 + n / topParts * 30 : 2 } as CSSProperties}/></button></th> })}</tr>
        <tr><th className="p-0.5 text-[10.5px]">Parts</th>{qs.map(r => <th key={r.round} className={`p-0.5 text-[10.5px] [&.env-now]:text-ink ${r.round === round ? 'env-now' : ''}`}><button type="button" className="cp-sort hover:text-ink" onClick={() => setOpen(r.round)}>R{r.round}</button></th>)}</tr>
      </thead>
      <tbody>{groups.map(g => [
        <tr key={g}><td className="pt-2.5 text-muted font-bold text-[10px] tracking-[.16em] uppercase bg-transparent" colSpan={qs.length + 1}>{GROUP_NAMES[g]}</td></tr>,
        ...d.columns.map((c, k) => ({ c, k })).filter(({ c }) => c.group === g).map(({ c, k }) => <tr key={g + k}>
          <td>{bandName(c)}</td>
          {qs.map(r => { const v = r.measured ? value(r, k) : null, now = r.round === round ? ' env-now' : ''
            if (!r.measured) return <td key={r.round} className={'v-none' + now} title={`Not measured: ${r.reason}`}>{k === 0 ? unmeasuredLabel(r.reason) : ''}</td>
            if (v == null) return <td key={r.round} className={'v-none' + now} title="This band is not on the circuit, or fewer than 3 drivers had it"/>
            return <td key={r.round} className={'fl-num v-heat' + (v < 0 ? ' worse' : '') + now} style={{ '--h': Math.min(1, Math.abs(v) / FULL_AT) } as CSSProperties}
              title={`R${r.round} · ${bandName(c)}: ${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1)} % against the field`}>{Math.round(v)}</td> })}
        </tr>)])}</tbody>
    </table></div>
    {shown != null && <RoundParts year={year} round={shown} team={chosen}/>}
    <Method lead="Each column is one qualifying session, each row one band, against the field in % as above (the team's figure is the average of its drivers). The bars at the top are the parts the team told the FIA it brought to that weekend to improve performance; tap a weekend to list them. The card shows when parts arrived and what the car did, side by side; it does not say the parts caused the change.">
      Bands as in “Acceleration, braking and cornering”: acceleration = speed gained per second at full throttle in each speed band;
      braking = speed lost per second from each speed; cornering = sideways acceleration at each corner's slowest point, by the corner's
      speed. Colour is full at ±{FULL_AT} %. Parts: the FIA's car presentation documents, counting the items declared for performance (not
      reliability or circuit-specific parts). The band above 300 km/h is short on most laps, so its figures swing most.</Method>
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
    {parts.length > 0 && <div className="gap-1.5 flex flex-wrap">{parts.map(u => <span className="px-2.5 py-1.25 rounded-[99px] border border-line text-[12px] bg-surface text-muted" key={u.item} title={u.description}>{u.component}</span>)}</div>}
  </div>
}

type Band = { diff: number | null; wins: number; n: number }

/** Teammates in one car, band by band: the drivers' own difference. */
export function WhoGetsWhat({ year, round, session }: { year: number; round?: number; session?: 'qualifying' | 'sprint_qualifying' }) {
  const rounds = useRounds(year)
  const [view, setView] = useState<'Season' | 'This race'>('This race')
  if (rounds.status === 'loading') return <Loading/>
  if (rounds.status === 'error') return null
  const d = rounds.data
  const here = round != null ? d.rounds.find(r => r.round === round && r.session === (session ?? 'qualifying') && r.measured) : undefined
  const show = here ? view : 'Season'
  const sessions = show === 'Season' ? d.rounds.filter(r => r.measured) : [here!]
  // each team's two drivers with the most sessions
  const seen = new Map<string, Map<string, { driver: LapDriver; n: number }>>()
  sessions.forEach(r => r.drivers.forEach(x => {
    const m = seen.get(x.driver.team.id) ?? new Map()
    m.set(x.driver.id, { driver: x.driver, n: (m.get(x.driver.id)?.n ?? 0) + 1 })
    seen.set(x.driver.team.id, m)
  }))
  const pairs = [...seen.values()].filter(m => m.size >= 2).map(m => [...m.values()].sort((a, b) => b.n - a.n).slice(0, 2).map(x => x.driver).sort((a, b) => a.code.localeCompare(b.code)))
    .sort((a, b) => teamDisplayName(a[0].team.name, year).localeCompare(teamDisplayName(b[0].team.name, year)))
  const bands = (a: LapDriver, b: LapDriver) => {
    let both = 0
    const out: Band[] = d.columns.map((_, k) => {
      const ds: number[] = []
      sessions.forEach(r => {
        const x = r.drivers.find(v => v.driver.id === a.id)?.vs_field[k], y = r.drivers.find(v => v.driver.id === b.id)?.vs_field[k]
        if (x != null && y != null) ds.push(x - y)
      })
      return { diff: ds.length ? median(ds) : null, wins: ds.filter(v => v > 0).length, n: ds.length }
    })
    sessions.forEach(r => { if (r.drivers.some(v => v.driver.id === a.id) && r.drivers.some(v => v.driver.id === b.id)) both++ })
    return { out, both }
  }
  const groups = [...new Set(d.columns.map(c => c.group))]
  const eyebrow = show === 'Season' ? `${year} season · qualifying · teammates in one car` : `This race · ${session === 'sprint_qualifying' ? 'sprint qualifying' : 'qualifying'} · teammates in one car`
  return <Card className="champ-full" eyebrow={eyebrow} title="Who gets what from the car"
    actions={here ? <Segments label="Show" options={['Season', 'This race'] as const} value={view} change={setView}/> : undefined}>
    {!pairs.length ? <Empty>No teammates measured together.</Empty> : <div className="gap-3.5 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))]">{pairs.map(([a, b]) => {
      const { out, both } = bands(a, b)
      const ca = colour(a.team.name, year, 0), cb = colour(b.team.name, year, 1)
      return <section key={a.team.id} className="px-3.5 pt-3.5 pb-2.5 rounded-2xl border border-line bg-surface-2">
        <header className="gap-2 flex justify-between items-baseline"><b><span className="tint text-(color:--series)" style={ca}>{a.code}</span> <i className="not-italic text-quiet font-medium">vs</i> <span className="tint text-(color:--series)" style={cb}>{b.code}</span></b>
          <small className="text-muted text-[11.5px] whitespace-nowrap">{teamDisplayName(a.team.name, year)}{show === 'Season' ? ` · ${both} sessions` : ''}</small></header>
        <p className="mt-1.5 flex justify-between text-[10px] text-quiet"><span>← {a.code} better</span><span>{b.code} better →</span></p>
        {groups.map(g => <div key={g}><p className="mt-2 mb-0.5 text-[9.5px] tracking-[.14em] uppercase text-quiet font-bold">{GROUP_NAMES[g]}</p>
          {d.columns.map((c, k) => ({ c, k })).filter(({ c }) => c.group === g).map(({ c, k }) => { const x = out[k]
            const few = x.diff == null || (show === 'Season' && x.n < MIN_SESSIONS)
            if (few) return <div key={k} className={`env-mini-row ${envMiniRow}`}><span>{c.band}</span><em className="not-italic text-quiet">{x.n ? 'too few sessions' : 'not measured'}</em></div>
            const v = x.diff!, w = Math.max(x.wins, x.n - x.wins), clear = show === 'This race' || w / x.n >= CLEAR
            return <div key={k} className={`${envMiniRow} env-mini-row` + (clear ? '' : ' faint')}>
              <span>{c.band}</span>
              <div className="relative h-2.75"><i className="left-[50%] -inset-y-0.5 absolute w-px bg-line"/>
                <b className="tint top-0 rounded-[3px] absolute h-2.75 bg-(color:--series) [.env-mini-row.faint_&]:opacity-30" style={{ ...(v > 0 ? ca : cb), [v > 0 ? 'right' : 'left']: '50%', width: `${Math.min(50, Math.abs(v) / 8 * 50)}%` } as CSSProperties}/>
                <small className="-top-px absolute text-[10px] whitespace-nowrap [.env-mini-row.faint_&]:text-quiet" style={{ [v > 0 ? 'left' : 'right']: '52%' } as CSSProperties}>{Math.abs(v).toFixed(1)}{show === 'Season' ? ` · ${v > 0 ? x.wins : x.n - x.wins}/${x.n}` : ''}</small>
              </div>
            </div> })}
        </div>)}
      </section> })}</div>}
    <Method lead={show === 'Season'
      ? "Both drivers share the car, so the difference in each band is the drivers'. Bars point to the driver who did better in that band: the median over the sessions both were measured, in % of the band's figure; the count is the sessions he was better. Bands where the two swap from session to session are faint."
      : "Both drivers share the car, so the difference in each band is the drivers'. Bars point to the driver who did better in that band in this session, in % of the band's figure."}>
      Bands as in “Acceleration, braking and cornering”. A band is faint when neither driver was better in at least {CLEAR * 100} % of the
      sessions; for the season a band needs {MIN_SESSIONS} sessions with both drivers measured. One lap's band can be a few metres of
      track, so a single session's difference says less than the season's.</Method>
  </Card>
}
