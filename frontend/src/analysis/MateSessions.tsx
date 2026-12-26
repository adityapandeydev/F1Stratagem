import type { CSSProperties, ReactNode } from 'react'
import type { NoPair, PairGap, PairRace, TeammatePair } from '../api/types/season-teammates'
import { colour } from '../championship/standings'
import { mateGaps } from '../methods/drivers'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { TONES } from './LapTape'
import { raceMissing, reason, sessionsFor } from './mateNotes'
import { surname } from './picked'
import { average, fmt, noPairNote, value, type Unit } from './TeammatesViews'

const SHORT: Record<string, string> = { sprint_qualifying: 'Sprint q.', sprint: 'Sprint', qualifying: 'Quali', race: 'Race' }
const ORDER = Object.keys(SHORT)
/** The height of the longest bar, up or down. */
const HALF = 78
type Here = { p: TeammatePair; r: PairRace; gaps: { id: string; label: string; g?: PairGap; v: number | null }[] }
const names = (p: TeammatePair) => [surname(p.a.name), surname(p.b.name)] as const

/** One race weekend: a tile for every pair, a bar for each session towards the quicker driver, up for the left name and down for the right. */
export function MateSessions({ year, pairs, noPair, round, unit, keep, controls }: { year: number; pairs: TeammatePair[]; noPair: NoPair[]; round: number; unit: Unit; keep: (g: PairGap) => boolean; controls: ReactNode }) {
  const found = pairs.flatMap(p => { const r = p.races.find(x => x.round === round); return r ? [{ p, r }] : [] })
  const sessions = [...sessionsFor(found.flatMap(({ r }) => r.gaps))].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id))
  const here: Here[] = found.map(({ p, r }) => ({ p, r, gaps: sessions.map(s => { const g = r.gaps.find(x => x.session === s.id); return { id: s.id, label: s.label, g, v: g && keep(g) ? value(g, unit) : null } }) }))
  const scale = Math.max(...here.flatMap(h => h.gaps.map(x => Math.abs(x.v ?? 0))), unit === 'Percent' ? .3 : .2)
  const apart = here.flatMap(h => { const v = average(h.gaps.flatMap(x => x.v == null ? [] : [Math.abs(x.v)]), 'Mean'); return v == null ? [] : [{ h, v }] }).sort((a, b) => a.v - b.v)
  return <Card className={`champ-full ${TONES}`} eyebrow="Teammates · this race weekend" title="Session by session" actions={controls}
    table={sheet(here, { Team: h => teamDisplayName(h.p.constructor.name, year), Driver: h => h.p.a.name, Teammate: h => h.p.b.name, ...Object.fromEntries(sessions.map((s, i) => [`${s.label} (${unit === 'Percent' ? '%' : 's'}, above zero: the driver quicker)`, (h: Here) => h.gaps[i].v])) })}>
    {!here.length ? <Empty>No teammates raced together at this race.</Empty> : <div className="gap-3.5 grid grid-cols-4 upto-1200:grid-cols-2 upto-560:grid-cols-[minmax(0,1fr)]">
      {here.map(h => <Pair key={h.p.constructor.id + h.p.a.id + h.p.b.id} h={h} year={year} scale={scale} unit={unit}/>)}
      {apart.length > 1 && <div style={{ '--n': 4 - here.length % 4 } as CSSProperties} className={`min-h-34 px-5 py-4.5 gap-5 rounded-[22px] border border-line bg-[radial-gradient(ellipse_120%_120%_at_100%_100%,color-mix(in_srgb,var(--blue)_20%,transparent),transparent_65%)] bg-surface-2 flex flex-wrap [grid-column:span_var(--n)] upto-1200:[grid-column:auto] ${here.length % 4 === 3 ? 'flex-col justify-between' : 'items-center justify-around'}`}>
        <Extreme label="Closest pair" x={apart[0]} unit={unit}/><Extreme label="Furthest apart" x={apart.at(-1)!} unit={unit}/></div>}
    </div>}
    <Method m={mateGaps} lead={here.length ? 'A bar points to the quicker driver: up for the left name, down for the right.' : undefined} notes={[...raceMissing(year, pairs, round, unit, keep), noPairNote(noPair.filter(n => n.round === round), year)]}/>
  </Card>
}

function Extreme({ label, x, unit }: { label: string; x: { h: Here; v: number }; unit: Unit }) {
  return <div><small className="block text-[10.5px] font-bold tracking-[.12em] uppercase text-muted">{label}</small>
    <p data-figure="" className="text-[36px] font-extralight tracking-[-.045em] leading-[1.2] tabular-nums">{fmt(x.v, unit)}</p><p className="text-[12.5px] text-muted">{names(x.h.p).join(' and ')}</p></div>
}

function Pair({ h, year, scale, unit }: { h: Here; year: number; scale: number; unit: Unit }) {
  const [a, b] = names(h.p), team = h.p.constructor.name, first = h.gaps.filter(x => x.v != null && x.v > 0).length, second = h.gaps.filter(x => x.v != null && x.v < 0).length, tones = [colour(team, year, 0), colour(team, year, 1)] as [CSSProperties, CSSProperties]
  const who = (name: string, k: 0 | 1, behind: boolean) => <span className={`tint min-w-0 gap-2.5 flex items-center text-[15.5px] font-bold ${k ? 'flex-row-reverse' : ''} ${behind ? 'text-muted' : ''}`} style={tones[k]}><i className="w-1 h-5 flex-none rounded-xs bg-(color:--series)"/><span className="truncate">{name}</span></span>
  return <section aria-label={`${a} and ${b}`} className="min-w-0 px-5 pt-4 pb-3.5 rounded-[22px] border border-line bg-surface-2">
    <header className="gap-2 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center [&>:last-child]:justify-self-end" {...tip({ who: teamDisplayName(team, year), say: `${a} quicker in ${first}, ${b} in ${second}` })}>
      {who(a, 0, first < second)}<b className="text-[24px] font-extralight tracking-[.06em] tabular-nums">{first}:{second}</b>{who(b, 1, second < first)}</header>
    <div className="relative mt-2" style={{ height: HALF * 2 + 54 }}>
      <i className="absolute inset-x-0 h-px bg-quiet opacity-70" style={{ top: HALF + 22 }}/>
      <div className="h-full grid" style={{ gridTemplateColumns: `repeat(${h.gaps.length}, minmax(0,1fr))` }}>{h.gaps.map(({ id, label, g, v }) => {
        if (v == null || !g) return <span key={id} className="relative" {...tip({ who: label, why: g ? 'A wet or mixed session: hidden by Dry only.' : reason(h.r, id as Parameters<typeof reason>[1]) })}><small className="absolute inset-x-0 text-center text-[11px] leading-[1.15] text-quiet" style={{ bottom: HALF + 36 }}>{g ? 'wet, hidden' : 'not measured'}</small></span>
        const up = v >= 0, tall = Math.max(3, Math.abs(v) / scale * HALF), wet = g.condition !== 'dry', at = HALF + 22
        return <span key={id} className="relative" {...tip({ duel: { a, b, to: v / scale, tones }, say: `${up ? a : b} quicker by ${fmt(v, unit)}`, foot: [label + (g.segment ? ` ${g.segment}` : ''), wet ? g.condition : '', g.unsure ? 'less sure: one of them was in traffic most of the race' : '', g.laps_a != null ? `${g.laps_a} and ${g.laps_b} laps` : '', g.note].filter(Boolean).join(' · ') })}>
          <i className="tint absolute left-1/2 w-3/5 max-w-14 -translate-x-1/2 bg-(color:--series)" style={{ ...tones[up ? 0 : 1], height: tall, [up ? 'bottom' : 'top']: up ? HALF + 32 : at + 1, borderRadius: Math.min(8, tall / 2) }}/>
          <b className="absolute inset-x-0 text-center text-[12.5px] tabular-nums whitespace-nowrap" style={up ? { bottom: HALF + 35 + tall } : { top: at + 4 + tall }}>{g.unsure && '≈'}{fmt(v, unit).replace(/ .*/, '')}{wet && ' 💧'}</b></span> })}</div></div>
    <p className="grid text-center text-[12px] text-muted" style={{ gridTemplateColumns: `repeat(${h.gaps.length}, minmax(0,1fr))` }}>{h.gaps.map(x => <span key={x.id}>{SHORT[x.id]}</span>)}</p>
  </section>
}
