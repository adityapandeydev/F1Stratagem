import { Fragment, useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import type { EnvelopeColumn, LapDriver } from '../api/types/season-envelope-rounds'
import { useApi } from '../api/useApi'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { envPair } from '../methods/car'
import { inkOn, teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Frames } from '../ui/Frames'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { fmt } from './Envelope'
import { useFamilyNames } from './names'
import { bandsTable } from './tables'
import { count } from './Tyre'

/** Teammates are named in a band only when ahead in at least this share of the sessions both were measured. */
const CLEAR = 0.6
/** Fewer sessions than this in a band: not shown for the season. */
const MIN_SESSIONS = 4
/** A single session's colour is full at this share of the band's own scale (`full`, in its unit); a bar is at its longest at all of it. */
const FULL_AT = 0.5
const signedUnit = (c: EnvelopeColumn) => c.unit === 'km/h per second' ? 'km/h a second' : c.unit
const LINE = 'gap-x-1 grid grid-cols-(--cols)'
const HEADS: Record<string, string> = { acceleration: 'Accelerating', braking: 'Braking from', cornering: 'Cornering at' }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2 }

/** One band of a pair: the first driver's figure less the second's in each session both were measured in, in order. */
type Band = { diff: number | null; wins: number; n: number; each: { round: number; v: number }[]; a?: number; b?: number }
type Pair = { a: LapDriver; b: LapDriver; both: number; out: Band[] }

/** Teammates in one car, band by band: the drivers' own difference. Every pair on one line; the one picked is opened below. */
export function TeamPairs({ year, round, session }: { year: number; round?: number; session?: 'qualifying' | 'sprint_qualifying' }) {
  const rounds = useApi(signal => api.seasonEnvelopeRounds(year, signal), [year])
  const [view, setView] = useState<'Season' | 'This race'>('This race'), [open, setOpen] = useState(''), phone = usePhone()
  if (rounds.status === 'loading') return <Frames of="who-gets-what" year={year}/>
  if (rounds.status === 'error') return null
  const d = rounds.data
  const here = round != null ? d.rounds.find(r => r.round === round && r.session === (session ?? 'qualifying') && r.measured) : undefined
  const season = !here || view === 'Season', sessions = season ? d.rounds.filter(r => r.measured) : [here]
  // each team's two drivers with the most sessions
  const seen = new Map<string, Map<string, { driver: LapDriver; n: number }>>()
  sessions.forEach(r => r.drivers.forEach(x => {
    const m = seen.get(x.driver.team.id) ?? new Map()
    m.set(x.driver.id, { driver: x.driver, n: (m.get(x.driver.id)?.n ?? 0) + 1 })
    seen.set(x.driver.team.id, m)
  }))
  const pairs: Pair[] = [...seen.values()].filter(m => m.size >= 2).map(m => [...m.values()].sort((a, b) => b.n - a.n).slice(0, 2).map(x => x.driver).sort((a, b) => a.code.localeCompare(b.code)))
    .sort((a, b) => teamDisplayName(a[0].team.name, year).localeCompare(teamDisplayName(b[0].team.name, year))).map(([a, b]) => {
      const met = sessions.flatMap(r => { const x = r.drivers.find(v => v.driver.id === a.id), y = r.drivers.find(v => v.driver.id === b.id); return x && y ? [{ round: r.round, x: x.vs_field, y: y.vs_field }] : [] })
      return { a, b, both: met.length, out: d.columns.map((_, k): Band => {
        const each = met.flatMap(m => { const x = m.x[k], y = m.y[k]; return x != null && y != null ? [{ round: m.round, v: x - y }] : [] })
        return { diff: each.length ? median(each.map(e => e.v)) : null, wins: each.filter(e => e.v > 0).length, n: each.length, each, a: season ? undefined : met[0]?.x[k] ?? undefined, b: season ? undefined : met[0]?.y[k] ?? undefined }
      }) } })
  const eyebrow = season ? `${year} season · qualifying · teammates in one car` : `This race · ${session === 'sprint_qualifying' ? 'sprint qualifying' : 'qualifying'} · teammates in one car`
  const groups = [...new Set(d.columns.map(c => c.group))].map(g => ({ g, list: d.columns.map((c, k) => ({ c, k })).filter(x => x.c.group === g) }))
  const picked = pairs.find(p => p.a.team.id === open) ?? pairs[0]
  return <Card className="champ-full" eyebrow={eyebrow} title="Who gets what from the car" table={bandsTable(pairs, d.columns, { team: p => teamDisplayName(p.a.team.name, year), a: p => p.a.code, b: p => p.b.code, value: (p, i) => p.out[i].diff })}
    actions={here ? <Segments label="Show" options={['Season', 'This race'] as const} value={view} change={setView}/> : undefined}>
    {!picked ? <Empty>No teammates measured together.</Empty> : <>
      <div className="-mx-2 px-2 overflow-x-auto"><div className="mt-1 min-w-220 upto-700:min-w-180" style={{ '--cols': `${phone ? '100px' : '148px'} ${groups.map(({ list }) => `repeat(${list.length},minmax(0,1fr))`).join(' 8px ')}` } as CSSProperties}>
        <div className={`${LINE} text-[13px] font-bold`}><span/>{groups.map(({ g, list }, i) => <Fragment key={g}>{i > 0 && <span/>}<span className="pb-1.5 border-b border-line" style={{ gridColumn: `span ${list.length}` }}>{HEADS[g]} <small className="font-normal text-quiet text-[11px]">km/h</small></span></Fragment>)}</div>
        <div className={`${LINE} py-2 text-center text-muted text-[11.5px] whitespace-nowrap`}><span/>{groups.map(({ g, list }, i) => <Fragment key={g}>{i > 0 && <span/>}{list.map(({ c }) => <span key={c.band}>{band(c)}</span>)}</Fragment>)}</div>
        {pairs.map(p => { const on = p === picked
          return <div key={p.a.team.id} data-team={p.a.team.id} data-cells className={`${LINE} py-1 rounded-xl items-center cursor-pointer transition-colors ${on ? 'bg-pressed' : 'hover:bg-surface-hover'}`} onClick={() => setOpen(p.a.team.id)}>
            <button type="button" aria-pressed={on} aria-label={`Open ${p.a.code} and ${p.b.code}`} className="h-9 px-1.5 gap-4 flex items-center font-bold text-[13.5px] cursor-pointer upto-700:gap-2 upto-700:text-[12.5px]">{[p.a, p.b].map((x, k) => <span key={x.id} className="tint gap-2 flex items-center" style={colour(x.team.name, year, k)}><i className="size-2.5 rounded-full bg-(--series)"/>{x.code}</span>)}</button>
            {groups.map(({ g, list }, i) => <Fragment key={g}>{i > 0 && <span/>}{list.map(({ c, k }) => <Cell key={c.band} p={p} k={k} c={c} season={season} year={year}/>)}</Fragment>)}
          </div> })}
      </div></div>
      <Opened event={sessions[sessions.length - 1].event_key} p={picked} groups={groups} season={season} year={year}/></>}
    <Method m={envPair} c={{ clear: CLEAR, min: MIN_SESSIONS }} lead={season ? 'Above: who got more out of it, brighter the more often. Even: neither did it regularly. Click a pair to open it.' : 'Above: who got more out of it in this session, brighter the larger the difference. Click a pair to open it.'}/>
  </Card>
}

const band = (c: EnvelopeColumn) => c.band.replace(/ ?km\/h/, '')
const few = (x: Band, season: boolean) => x.diff == null || (season && x.n < MIN_SESSIONS)
/** The share of sessions the better driver of a band was ahead in, and whether that is often enough to name them. */
const often = (x: Band) => Math.max(x.wins, x.n - x.wins) / x.n
const clear = (x: Band, season: boolean) => season ? often(x) >= CLEAR : Math.abs(x.diff!) >= .05
const why = (x: Band, season: boolean) => x.n && season ? `Only ${count(x.n, 'session')} with both drivers measured.` : 'Not measured: the band is not on the circuit, or a driver had no clean run through it.'

function Cell({ p, k, c, season, year }: { p: Pair; k: number; c: EnvelopeColumn; season: boolean; year: number }) {
  const x = p.out[k], head = `${HEADS[c.group]} ${band(c)} km/h`
  if (few(x, season)) return <span className="h-9 rounded-lg block border border-dashed border-line" {...tip({ who: head, side: `${p.a.code} and ${p.b.code}`, why: why(x, season) })}/>
  const step = x.diff! > 0 ? 0 : 1, best = step ? p.b : p.a, sure = clear(x, season), wins = step ? x.n - x.wins : x.wins
  const full = sure ? .34 + .66 * Math.min(1, season ? (often(x) - CLEAR) / (1 - CLEAR) : Math.abs(x.diff!) / (c.full * FULL_AT)) : .12
  const ink = { '--ink-dark': inkOn(best.team.name, year, 'dark', step), '--ink-light': inkOn(best.team.name, year, 'light', step) }
  return <span className={`tint h-9 rounded-lg grid place-items-center text-[12.5px] bg-[color-mix(in_srgb,var(--series)_var(--full),transparent)] ${sure ? full > .62 ? 'font-bold text-(--ink-dark) light:text-(--ink-light)' : 'font-bold' : 'text-quiet'}`}
    style={{ ...colour(best.team.name, year, step), ...ink, '--full': `${Math.round(full * 100)}%` } as CSSProperties}
    {...tip({ who: head, side: `${p.a.code} and ${p.b.code}`, big: `${Math.abs(x.diff!).toFixed(1)} ${signedUnit(c)}`, say: `better: ${best.code}`, foot: season ? `Ahead in ${wins} of ${count(x.n, 'session')}${sure ? '' : ': not regular enough to name a driver'}` : undefined })}>{sure ? best.code : 'even'}</span>
}

/** The pair picked: each band as a bar towards the better driver, and who was better in each session. */
function Opened({ p, groups, season, year, event }: { event: string; p: Pair; groups: { g: string; list: { c: EnvelopeColumn; k: number }[] }[]; season: boolean; year: number }) {
  const names = useFamilyNames(event), phone = usePhone(), part = (x: Band, c: EnvelopeColumn) => Math.min(1, Math.abs(x.diff!) / c.full), top = Math.max(...groups.flatMap(g => g.list).filter(({ k }) => !few(p.out[k], season)).map(({ c, k }) => part(p.out[k], c)), .1), a = colour(p.a.team.name, year, 0), b = colour(p.b.team.name, year, 1)
  const who = (x: LapDriver, k: number) => <div className={`tint gap-3 flex items-center ${k ? 'flex-row-reverse text-right' : ''}`} style={k ? b : a}><i className="w-1 h-10.5 rounded-full bg-(--series)"/><p className="text-[22px] font-bold leading-tight upto-700:text-[18px]">{names.get(x.id) ?? x.code}<small className="block text-muted text-[12.5px] font-normal">{k ? 'better to the right' : 'better to the left'}</small></p></div>
  return <div className="mt-6 pt-4 border-t border-line">
    <div className="gap-3 flex items-end justify-between">{who(p.a, 0)}<p className="pb-0.5 text-center text-muted text-[13px]">{teamDisplayName(p.a.team.name, year)}{season ? ` · ${count(p.both, 'session')} together` : ''}</p>{who(p.b, 1)}</div>
    <div className="mt-4 gap-4 grid">{groups.map(({ g, list }) => <div key={g} className="gap-x-6 grid grid-cols-[100px_minmax(0,1fr)] [&&]:upto-700:grid-cols-[minmax(0,1fr)]"><b className="pt-1 text-[13px]">{HEADS[g]}<small className="block font-normal text-muted text-[11.5px]">{list[0].c.unit === 'km/h per second' ? 'km/h gained each second' : `in ${list[0].c.unit}`}</small></b>
      <div>{list.map(({ c, k }) => { const x = p.out[k], none = few(x, season), step = none || x.diff! > 0 ? 0 : 1, sure = !none && clear(x, season)
        return <div key={c.band} className="h-7.5 gap-x-4 grid grid-cols-[92px_minmax(0,1fr)_minmax(228px,.42fr)] items-center text-[12.5px] [&&]:upto-700:grid-cols-[62px_minmax(0,1fr)_44px] upto-700:gap-x-2">
          <span className="text-muted text-right whitespace-nowrap">{band(c)}{phone ? '' : ' km/h'}</span>
          <div className={`h-full relative ${none ? '' : "before:absolute before:inset-y-0 before:left-1/2 before:w-px before:bg-ink-34 before:content-['']"}`}>{none ? <small className="absolute inset-0 grid place-items-center text-quiet text-[12px]">{x.n ? 'too few sessions' : 'not measured'}</small>
            : <span className={`tint absolute top-1.5 h-4.5 flex items-center ${step ? 'left-1/2' : 'right-1/2 flex-row-reverse'} ${sure ? '' : 'opacity-55'}`} style={{ ...(step ? b : a), width: '50%' }}><i className={`h-full rounded-[6px] flex-none from-(--series) to-[color-mix(in_srgb,var(--series)_30%,transparent)] transition-[width] duration-500 ${step ? 'bg-linear-to-l' : 'bg-linear-to-r'}`} style={{ width: `${Math.max(part(x, c) / top * (phone ? 52 : 76), 1.5)}%` }}/><b className={`px-2 whitespace-nowrap tabular-nums ${sure ? '' : 'font-normal'}`}>{Math.abs(x.diff!).toFixed(1)}</b></span>}</div>
          {none ? <span/> : season ? <div className="gap-3 flex items-center justify-end">{!phone && <span className="gap-0.75 flex flex-1 max-w-70">{x.each.map((e, i) => <i key={i} className="tint h-3.5 flex-1 rounded-[3px] bg-(--series)" style={{ ...(e.v > 0 ? a : b), opacity: sure ? 1 : .5 }} {...tip({ who: `Round ${e.round}`, big: `${Math.abs(e.v).toFixed(1)} ${signedUnit(c)}`, say: `better: ${e.v > 0 ? p.a.code : p.b.code}` })}/>)}</span>}<b className="w-13 text-right tabular-nums">{x.wins} : {x.n - x.wins}</b></div>
            : <span className="text-right text-muted tabular-nums whitespace-nowrap">{phone ? '' : <>{x.a != null && `${p.a.code} ${fmt(x.a)}`} · {x.b != null && `${p.b.code} ${fmt(x.b)}`} against the field</>}</span>}
        </div> })}</div></div>)}</div>
  </div>
}
