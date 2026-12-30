import { useState, type CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { paceDevelopment } from '../methods/car'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { shortName } from '../seasons/shared'
import type { DevelopmentTeam, DevelopmentThird, DevelopmentView, SeasonDevelopment } from '../api/types/season-development'
import type { RaceSummary } from '../api/types/season-races'
import { tip } from '../ui/tip'
import { lapSaid, perLap, signOf, UNITS, type Unit } from './unit'
import { Tile } from './Tile'
import { count } from './Tyre'
import { developmentTable } from './tables'

const sub = 'mb-2 text-[13.5px] font-[650] [&>small]:block [&>small]:mt-0.5 [&>small]:text-muted [&>small]:text-[12px] [&>small]:font-normal'
const signed = (v: number) => { const n = Math.abs(v).toFixed(2); return Number(n) === 0 ? n : (v > 0 ? '+' : '−') + n }
/** The view with every gap in the unit asked for. */
function inUnit(v: DevelopmentView, unit: Unit): DevelopmentView {
  const f = perLap(unit, v.lap_s), x = (g: number | null) => g == null ? null : g * f, third = (t: DevelopmentThird) => ({ ...t, gap: x(t.gap) })
  return { ...v, teams: v.teams.map(t => ({ ...t, first: third(t.first), middle: third(t.middle), last: third(t.last), change: x(t.change), lo: x(t.lo), hi: x(t.hi), races: t.races.map(r => ({ ...r, gap: r.gap * f })) })) }
}
const MEASURES = { car: 'Car only', team: 'Team pace' } as const
const VIEWS = ['Chart', 'Table'] as const
const THIRDS = ['First third', 'Middle', 'Last third']
/** name, the line from first to last third, the change, the parts; on a phone the line goes under the rest */
const row = 'grid items-center gap-x-3 grid-cols-[124px_minmax(0,1fr)_104px_40px] upto-700:grid-cols-[minmax(0,1fr)_104px_40px]'
const lane = 'relative h-6 upto-700:row-[2] upto-700:col-span-3 upto-700:mx-2'

/** Who developed their car: each car's gap to the quickest car in the first and the last third of the season. */
export function Development({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => getJson<SeasonDevelopment>(`/api/v1/seasons/${year}/development`, signal), [year])
  const [measure, setMeasure] = useState<string>(MEASURES.car)
  const [view, setView] = useState<(typeof VIEWS)[number]>('Chart')
  const [unit, setUnit] = useState<Unit>('Percent')
  const [picked, setPicked] = useState<string | null>(null)
  if (state.status !== 'ok') return null // the cards above say why there is nothing
  const d = state.data
  const v = inUnit(d.views.find(x => MEASURES[x.view as keyof typeof MEASURES] === measure) ?? d.views[0], unit), sign = signOf(unit)
  const name = (t: DevelopmentTeam) => teamDisplayName(t.team.name, year)
  const gp = (round: number) => { const r = races.find(x => x.event.round === round); return r ? shortName(r.event.name) : `Round ${round}` }
  const team = v.teams.find(t => t.team.id === picked) ?? v.teams[0]
  const gained = v.teams.find(t => t.team.id === v.gained), lost = v.teams.find(t => t.team.id === v.lost)
  const held = races.filter(r => r.podium.length)
  const sofar = races.some(r => !r.podium.length)
  const notes: Note[] = [
    ...v.teams.filter(t => t.change == null).map(t => [`${name(t)}: no change given`, t.reason] as Note),
    ...held.filter(r => !v.rounds.some(x => x.round === r.event.round)).map(r => [`${shortName(r.event.name)}: not measured`, 'Race pace could not be measured there, so it is in none of the thirds.'] as Note),
    v.view === 'car' && v.teams.some(t => t.races.length < v.rounds.length) && ['Races missing for a car', "A car-only figure is given only where both its drivers can be compared well with the rest of the grid through their teammates. Team pace does not need that, so it has more of the races."],
    d.parts_reason ? ['Parts: none shown', d.parts_reason] : year === 2024 && ['Parts', 'The documents start at the second race of 2024, so parts brought to the first are not counted.'],
  ].filter((n): n is Note => !!n)
  const say = (t: DevelopmentTeam) => `${name(t)}, ${t.clear ? 'first third to last' : 'no clear change'}`
  return <Card className="champ-full" eyebrow={`${year} season · race · ${measure.toLowerCase()}`} title="Who developed their car?" table={view === 'Chart' ? developmentTable(v, year, sign) : undefined}
    actions={<><Segments label="Measure" options={d.views.map(x => MEASURES[x.view as keyof typeof MEASURES])} value={MEASURES[v.view as keyof typeof MEASURES]} change={setMeasure}/>
      <Segments label="Unit" options={UNITS} value={unit} change={setUnit}/><Segments label="View" options={VIEWS} value={view} change={setView}/></>}>
    {view === 'Chart' ? <>
      <div className="mb-6 gap-3 grid grid-cols-3 upto-700:grid-cols-[minmax(0,1fr)]">
        <Tile label="Gained most" className={gained && 'tint'} style={gained && colour(gained.team.name, year)} tone={gained ? 'var(--series)' : 'var(--muted)'} big={gained ? `${signed(gained.change!)} ${sign}` : '–'} say={gained ? say(gained) : 'no car closed in on the quickest'}/>
        <Tile label="Lost most" className={lost && 'tint'} style={lost && colour(lost.team.name, year)} tone={lost ? 'var(--series)' : 'var(--muted)'} big={lost ? `${signed(lost.change!)} ${sign}` : '–'} say={lost ? say(lost) : 'no car fell back from the quickest'}/>
        <Tile label="Clear changes" tone="var(--muted)" big={v.shown ? `${v.clear} of ${v.shown}` : '–'} say={v.shown ? 'teams whose range is clear of nought' : 'no team has enough races yet'}/>
      </div>
      <div className="gap-x-8 gap-y-6 grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-start upto-1100:grid-cols-[minmax(0,1fr)]">
        <div className="min-w-0"><p className={sub}>First third against last third<small>Each car's gap to the quickest car of each race, averaged over the first and the last third of the season{sofar ? ' so far' : ''}. The most gained first.{unit === 'Seconds' && ` In seconds on the season's average lap, ${lapSaid(v.lap_s)}.`}</small></p>
          <Teams v={v} sign={sign} year={year} picked={team.team.id} pick={setPicked} partsReason={d.parts_reason}/></div>
        <div className="min-w-0"><p className={sub}>{name(team)}, race by race<small>Click a team to see its season here. Dashes: the average of each third.</small></p>
          <Season key={`${v.view}-${team.team.id}`} v={v} sign={sign} t={team} year={year} name={name(team)} gp={gp}/></div>
      </div>
      <p className="mt-4 gap-x-6 gap-y-2 flex flex-wrap items-center text-[12.5px] text-muted">
        <span className="gap-2 inline-flex items-center"><i className="size-2.75 rounded-circle border-2 border-muted"/>first third</span>
        <span className="gap-2 inline-flex items-center"><i className="size-2.75 rounded-circle bg-muted"/>last third</span>
        <span><b className="text-better">closer</b> / <b className="text-worse">further back</b>: the 80 % range is clear of nought</span>
        <span>Parts: performance parts declared to the FIA</span></p>
    </> : <Table v={v} sign={sign} year={year}/>}
    <Method m={paceDevelopment} c={{ min: d.min_races }} notes={notes} lead="Measured against the quickest car: when that car stops gaining, every other car closes in. The circuits of the two thirds differ too."/>
  </Card>
}

/** Every team's line from its first third (ring) to its last (dot); a click shows its season. */
function Teams({ v, sign, year, picked, pick, partsReason }: { v: DevelopmentView; sign: string; year: number; picked: string; pick: (id: string) => void; partsReason: string }) {
  const most = Math.max(0.5, ...v.teams.flatMap(t => [t.first.gap ?? 0, t.last.gap ?? 0]))
  const step = most > 3 ? 1 : most > 1.2 ? 0.5 : 0.2, x = (g: number) => `${g / most * 100}%`
  const marks = Array.from({ length: Math.floor(most / step + 1e-9) + 1 }, (_, k) => k * step)
  const dot = 'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-circle'
  return <div>
    <div className={`${row} mb-1 text-[10.5px] font-bold tracking-[.1em] uppercase text-muted`}><span>Team</span><span className="upto-700:hidden">Gap to the quickest car</span>
      <span className="text-right">Change</span><span className="text-right">Parts</span></div>
    <div className={`${row} text-[10.5px] text-muted tabular-nums`} aria-hidden="true"><span className="upto-700:hidden"/><span className={`${lane} h-4 upto-700:h-4 upto-700:row-[1]`}>
      {marks.map(m => <span key={m} className={`absolute whitespace-nowrap ${m ? '-translate-x-1/2' : '-translate-x-1.5'}`} style={{ left: x(m) }}>{m ? `${m.toFixed(1)} ${sign}` : 'quickest'}</span>)}</span></div>
    <ol>{v.teams.map(t => { const name = teamDisplayName(t.team.name, year), a = t.first.gap, b = t.last.gap, on = t.team.id === picked
      const about = t.change == null ? { who: name, why: t.reason, go: 'show its season' }
        : { who: name, big: `${signed(t.change)} ${sign}`, say: t.clear ? (t.change < 0 ? 'closer to the quickest car' : 'further back') : 'no clear change', range: { at: t.change, lo: t.lo!, hi: t.hi! },
          foot: `${a!.toFixed(2)} ${sign} over ${count(t.first.races, 'race')}, then ${b!.toFixed(2)} ${sign} over ${t.last.races}`, go: 'show its season' }
      return <li key={t.team.id} data-team={t.team.id} style={colour(t.team.name, year)} className="tint border-t border-line">
        <button type="button" aria-pressed={on} onClick={() => pick(t.team.id)} {...tip(about)}
          className={`${row} w-[calc(100%+20px)] -mx-2.5 px-2.5 min-h-11 py-1 rounded-xl text-left cursor-pointer transition-colors ${on ? 'bg-surface-2' : 'hover:bg-surface'}`}>
          <span className="min-w-0 gap-2 flex items-center text-[13.5px] font-semibold"><i className="w-1 h-3.5 flex-none rounded-[2px] bg-(--series)"/><span className="truncate">{name}</span></span>
          <span className={lane}>
            {a != null && b != null && <i className="absolute top-1/2 h-0.75 -translate-y-1/2 rounded-[2px]" style={{ left: x(Math.min(a, b)), width: x(Math.abs(a - b)),
              background: `linear-gradient(${b < a ? 270 : 90}deg,color-mix(in srgb,var(--series) 25%,transparent),var(--series))` }}/>}
            {a != null && <i className={`${dot} size-3 border-2 border-(--series) bg-canvas`} style={{ left: x(a) }}/>}
            {b != null && <i className={`${dot} size-3.25 bg-(--series)`} style={{ left: x(b) }}/>}
          </span>
          <Change t={t} sign={sign}/>
          <span className="text-right text-[12.5px] text-muted tabular-nums" {...(t.parts == null ? tip({ who: 'Parts', why: partsReason || 'No document from this team.' }) : {})}>{t.parts ?? '–'}</span>
        </button></li> })}</ol>
  </div>
}

function Change({ t, sign }: { t: DevelopmentTeam; sign: string }) {
  if (t.change == null) return <span className="text-right text-[12px] leading-tight text-quiet">too few races</span>
  return <span className={`text-right text-[13.5px] font-[650] leading-tight tabular-nums ${t.clear ? (t.change < 0 ? 'text-better' : 'text-worse') : ''}`}>{signed(t.change)} {sign}
    <small className="block text-[11px] font-normal text-muted">{t.clear ? (t.change < 0 ? 'closer' : 'further back') : 'no clear change'}</small></span>
}

/** One team's gap at every race, the thirds behind it with their averages. */
function Season({ v, sign, t, year, name, gp }: { v: DevelopmentView; sign: string; t: DevelopmentTeam; year: number; name: string; gp: (round: number) => string }) {
  const W = 520, H = 292, L = 58, R = W - 8, T = 34, B = 240
  const n = v.rounds.length, slot = (R - L) / n, x = (i: number) => L + slot * (i + .5)
  const top = Math.max(.4, ...t.races.map(r => r.gap)) * 1.06, y = (g: number) => T + g / top * (B - T)
  const step = top > 4 ? 2 : top > 2 ? 1 : top > 1 ? .5 : .2
  const thirds = [t.first, t.middle, t.last]
  return <svg viewBox={`0 0 ${W} ${H}`} className="tint block w-full max-w-170 h-auto overflow-visible" style={colour(t.team.name, year) as CSSProperties} role="img" aria-label={`${name}: gap to the quickest car at every race of ${year}`}>
    {thirds.map((g, k) => { const at = v.rounds.flatMap((r, i) => r.third === k + 1 ? [i] : [])
      if (!at.length) return null
      const a = x(at[0]) - slot / 2 + 2, b = x(at[at.length - 1]) + slot / 2 - 2
      return <g key={k}><rect x={a} y={T - 28} width={b - a} height={B - T + 34} rx={9} className="fill-surface-2"/>
        <text x={(a + b) / 2} y={T - 13} textAnchor="middle" className="fill-muted text-[11px]">{THIRDS[k]}{g.gap != null && <> · <tspan className="fill-ink font-[650] tabular-nums">{g.gap.toFixed(2)} {sign}</tspan></>}</text></g> })}
    {Array.from({ length: Math.floor(top / step + 1e-9) + 1 }, (_, k) => k * step).map(g => <g key={g}><line x1={L} x2={R} y1={y(g)} y2={y(g)} className="stroke-line" strokeDasharray={g ? '2 4' : undefined}/>
      <text x={L - 8} y={y(g) + 4} textAnchor="end" className="fill-muted text-[11.5px] tabular-nums">{g ? `${g.toFixed(1)} ${sign}` : 'quickest'}</text></g>)}
    {thirds.map((g, k) => { const at = v.rounds.flatMap((r, i) => r.third === k + 1 ? [i] : [])
      return g.gap != null && at.length > 0 && <line key={k} x1={x(at[0]) - slot / 2 + 8} x2={x(at[at.length - 1]) + slot / 2 - 8} y1={y(g.gap)} y2={y(g.gap)} strokeWidth={2.5} strokeDasharray="6 4" className="stroke-(--series)"/> })}
    {v.rounds.map((r, i) => { const g = t.races.find(q => q.round === r.round), best = g?.gap === 0
      return <g key={r.round} {...tip(!g ? { who: gp(r.round), why: v.view === 'car' ? 'No car-only figure for this car here.' : 'This team has no race pace here.' }
        : { who: gp(r.round), side: name, big: best ? 'Quickest' : `${g.gap.toFixed(2)} ${sign}`, say: best ? 'the quickest car of the race' : `behind the quickest car${r.quickest ? ` (${teamDisplayName(r.quickest.name, year)})` : ''}` })}>
        <rect x={x(i) - slot / 2} y={T - 6} width={slot} height={B - T + 12} className="fill-transparent"/>
        {g && <circle cx={x(i)} cy={y(g.gap)} r={best ? 5.5 : 4.5} strokeWidth={2} className={`stroke-canvas ${best ? 'fill-(--series)' : 'fill-ink'}`}/>}</g> })}
    {v.rounds.map((r, i) => (i === 0 || r.third !== v.rounds[i - 1].third || i === n - 1) && <text key={r.round} x={x(i)} y={B + 24} textAnchor="middle" className="fill-muted text-[11.5px] tabular-nums">R{r.round}</text>)}
    <text x={(L + R) / 2} y={H - 2} textAnchor="middle" className="fill-muted text-[11px]">higher = nearer the quickest car · a coloured dot: the quickest car that day</text>
  </svg>
}

/** Every team's thirds and change in figures. */
function Table({ v, sign, year }: { v: DevelopmentView; sign: string; year: number }) {
  const gap = (g: number | null) => g == null ? '–' : `${g.toFixed(2)} ${sign}`
  return <div className="tg-table-wrap"><table className="tg-table">
    <thead><tr><th>Team</th><th>Races</th><th>First third</th><th>Middle</th><th>Last third</th><th>Change</th><th>80 % range</th><th>Parts</th></tr></thead>
    <tbody>{v.teams.map(t => <tr key={t.team.id} data-team={t.team.id}>
      <td>{teamDisplayName(t.team.name, year)}</td><td className="fl-num">{t.races.length}</td>
      <td className="fl-num">{gap(t.first.gap)}</td><td className="fl-num">{gap(t.middle.gap)}</td><td className="fl-num">{gap(t.last.gap)}</td>
      {t.change == null ? <td colSpan={2} className="text-muted">{t.reason}</td> : <>
        <td className={`fl-num ${t.clear ? (t.change < 0 ? 'text-better' : 'text-worse') : ''}`}>{signed(t.change)} {sign}</td><td className="fl-num">{signed(t.lo!)} to {signed(t.hi!)}</td></>}
      <td className="fl-num">{t.parts ?? '–'}</td>
    </tr>)}</tbody></table></div>
}
