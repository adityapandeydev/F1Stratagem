import { useState } from 'react'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { champHard } from '../methods/drivers'
import type { Champions } from '../api/types/champions'
import { runs, surname, TEAM_TONE, TONE, tone, type Picked } from './picked'
import { tip, type TipParts } from '../ui/tip'
import { sheet } from '../share/sheet'

/* How hard was it to win: each title with an average driver in the champion's place. Every figure comes from the API. */

type Title = Champions['odds']['titles'][number]
const FIRST_ROWS = 14
const chance = (v: number) => v < .005 ? '<1 %' : v >= .995 ? '>99 %' : Math.round(v * 100) + ' %'
const told = (t: Title, who: string, side: string): TipParts => t.car == null || t.seat == null ? { who, side, why: t.why ?? 'not measured' }
  : { who, side, rows: [['The car wins this title', chance(t.car), 'color-mix(in srgb, var(--c) 45%, transparent)'], ['That average driver wins it', chance(t.seat), 'var(--c)']], foot: 'with an average driver in their place' }
/** The seasons without a figure, by reason: "1994, 1995" and why. */
const missing = (ts: Title[]) => {
  const by = new Map<string, number[]>()
  for (const t of ts) if (t.car == null) by.set(t.why ?? 'Not measured.', [...by.get(t.why ?? 'Not measured.') ?? [], t.season])
  return [...by].map(([why, ys]) => [runs(ys), why] as const)
}

const oddsTable = (ts: Title[]) => sheet([...ts].sort((a, b) => a.season - b.season), { Season: t => t.season, Champion: t => t.driver.name, Team: t => t.team.name, 'The car wins this title (%)': t => t.car == null ? null : t.car * 100,
  'An average driver in it wins the title (%)': t => t.seat == null ? null : t.seat * 100, 'Why it is not measured': t => t.car == null ? t.why : null })

export function HowHardCard({ data, picks }: { data: Champions; picks: Picked[] }) {
  const [view, setView] = useState<'These drivers' | 'Every title'>('These drivers')
  const one = picks.length === 1 && view === 'These drivers'
  const shares = picks.map(p => p.d.odds?.car_share).filter((v): v is number => v != null)
  const hardest = shares.length > 1 ? Math.min(...shares) : null
  const every = view === 'Every title', first = data.odds.first_season
  return <Card eyebrow={every ? `Every title since ${first}, hardest first` : 'Their titles, with an average driver in their place'} title="How hard was it to win?" table={oddsTable(every ? data.odds.titles : picks.flatMap(p => p.d.odds?.titles ?? []))}
    actions={<Segments label="Titles" options={['These drivers', 'Every title'] as const} value={view} change={setView}/>}>
    {every ? <EveryTitle titles={data.odds.titles}/>
      : <div className="gap-2.5 grid upto-900:grid-cols-1!" style={{ gridTemplateColumns: `repeat(${picks.length}, minmax(0, 1fr))` }}>
        {picks.map(p => <Tile key={p.d.driver.id} p={p} wide={one} hardest={hardest != null && p.d.odds?.car_share === hardest}/>)}</div>}
    <Key/>
    <Notes data={data} titles={every ? data.odds.titles : picks.flatMap(p => p.d.odds?.titles ?? []).sort((a, b) => a.season - b.season)} filters/>
  </Card>
}

/** The same card for one driver's own page: no switch. */
export function HowHardOne({ data, pick }: { data: Champions; pick: Picked }) {
  if (!pick.d.odds) return null
  return <Card eyebrow="Their titles, with an average driver in their place" title="How hard was it to win?" table={oddsTable(pick.d.odds.titles)}>
    <Tile p={pick} wide/><Key/><Notes data={data} titles={pick.d.odds.titles}/>
  </Card>
}

const Notes = ({ data, titles, filters }: { data: Champions; titles: Title[]; filters?: boolean }) =>
  <Method m={champHard} c={{ right: data.odds.favourite_right, of: data.odds.measured }} notes={missing(titles)}
    lead={filters ? 'Qualifying and race pace together, every title: Pace, View and Seasons above do not change this card.' : undefined}/>

function Key() {
  const i = '[&_i]:inline-block [&_i]:size-3 [&_i]:mr-1.75 [&_i]:rounded-[3px] [&_i]:align-[-1px]'
  return <p className={`gap-x-5 gap-y-2 mt-3.5 flex flex-wrap text-muted text-[12.5px] ${i}`}><span><i className="bg-ink opacity-35"/>pale: the car still wins the title</span>
    <span><i className="bg-ink"/>full: the average driver wins it</span><span>a short bar is a hard title</span></p>
}

function Tile({ p, wide, hardest }: { p: Picked; wide?: boolean; hardest?: boolean }) {
  const o = p.d.odds, ts = o?.titles.filter(t => t.car != null) ?? []
  return <div className={`${TONE} px-4.5 pt-4 pb-3.5 rounded-[18px] border border-line border-l-4 border-l-(--c) bg-surface-2`} style={tone(p)}>
    <div className="gap-2 min-h-6 flex items-center justify-between"><small className="text-muted text-[13px]">{p.d.driver.name} · {ts.length ? `${ts.length} title${ts.length > 1 ? 's' : ''} measured` : 'no title measured'}</small>
      {hardest && <span className="px-2.25 py-0.75 rounded-[99px] bg-[color-mix(in_srgb,var(--c)_22%,transparent)] text-[11px] font-bold">hardest</span>}</div>
    {o && ts.length > 0 && <div className={wide ? 'gap-x-12 grid grid-cols-[1fr_1.4fr] items-center upto-900:grid-cols-1' : ''}>
      <div>
        <b className="block mt-2 mb-0.5 text-[34px] font-[760] tracking-[-.03em] leading-none">{o.car.toFixed(1)} of {o.measured}</b>
        <p className="text-muted text-[12.5px] leading-[1.45]">title{o.measured > 1 ? 's' : ''} their car would still have won with an average driver in their place</p>
        <p className="mt-3 pt-2.5 border-t border-line text-muted text-[12.5px] leading-[1.45]"><b className="text-ink text-[15px]">{o.seat.toFixed(1)} of {o.measured}</b> won by that average driver, not by the teammate</p>
      </div>
      <div className="mt-4 gap-1.5 h-33 flex items-end">{ts.map(t => <div key={t.season} className="gap-1.25 flex-1 min-w-0 grid justify-items-center text-muted text-[11px]" {...tip(told(t, String(t.season), teamDisplayName(t.team.name, t.season)))}>
        <b className="text-ink text-[12px] tabular-nums">{chance(t.car!)}</b>
        <span className="w-full max-w-11.5 h-23 rounded-[7px] relative overflow-hidden bg-[color-mix(in_srgb,var(--muted)_14%,transparent)]">
          <i className="absolute inset-x-0 bottom-0 bg-[color-mix(in_srgb,var(--c)_45%,transparent)]" style={{ height: t.car! * 100 + '%' }}/><em className="absolute inset-x-0 bottom-0 bg-(--c)" style={{ height: t.seat! * 100 + '%' }}/></span>
        {t.season}</div>)}</div>
    </div>}
    {o && missing(o.titles).map(([ys, why]) => <p key={ys} className="mt-2 text-muted text-[12.5px] leading-[1.45]">{ys}: {why}</p>)}
  </div>
}

function EveryTitle({ titles }: { titles: Title[] }) {
  const [all, setAll] = useState(false)
  const list = titles.filter(t => t.car != null).sort((a, b) => a.car! - b.car! || a.season - b.season)
  return <div>
    {list.slice(0, all ? undefined : FIRST_ROWS).map((t, i) => <div key={t.season} {...tip(told(t, t.driver.name, `${teamDisplayName(t.team.name, t.season)} · ${t.season}`))} style={colour(t.team.name, t.season)}
      className={`${TEAM_TONE} p-2 gap-3.5 rounded-[10px] grid grid-cols-[28px_230px_minmax(0,1fr)_70px_150px] items-center border-t border-line first:border-t-0 text-[14px] hover:bg-surface-hover upto-640:gap-2.5 upto-640:grid-cols-[24px_minmax(0,1.2fr)_minmax(0,1fr)_46px] upto-640:text-[13px]`}>
      <span className="text-right text-muted font-bold">{i + 1}</span>
      <span className="min-w-0"><b>{t.season}</b> <span className="upto-640:hidden">{t.driver.name}</span><span className="hidden upto-640:inline">{surname(t.driver.name)}</span>
        <small className="block text-muted text-[12px]">{teamDisplayName(t.team.name, t.season)}</small></span>
      <span className="h-3.5 rounded-[7px] relative overflow-hidden bg-[color-mix(in_srgb,var(--muted)_14%,transparent)]">
        <i className="absolute inset-y-0 left-0 bg-[color-mix(in_srgb,var(--c)_45%,transparent)]" style={{ width: t.car! * 100 + '%' }}/><em className="absolute inset-y-0 left-0 bg-(--c)" style={{ width: t.seat! * 100 + '%' }}/></span>
      <b className="text-right tabular-nums">{chance(t.car!)}</b>
      <small className="text-right text-muted text-[12.5px] tabular-nums upto-640:hidden">average driver {chance(t.seat!)}</small></div>)}
    {!all && list.length > FIRST_ROWS && <button type="button" onClick={() => setAll(true)}
      className="px-4.5 py-2.25 mx-auto mt-3.5 rounded-[99px] border border-line block bg-surface text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed">Show all {list.length} titles</button>}
  </div>
}
