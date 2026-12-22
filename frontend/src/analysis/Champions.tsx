import { Frames } from '../ui/Frames'
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { ErrorState } from '../ui/States'
import { Method } from '../ui/Method'
import { Segments } from '../championship/Segments'
import { shortName } from '../seasons/shared'
import { colour } from '../championship/standings'
import { driverColours, teamDisplayName } from '../theme/teamColours'
import { champBeat, champBest50, champField, champSeasons, champSide, champTitleCar } from '../methods/drivers'
import type { Champions as AllChampions, ChampionField, ChampionTitle } from '../api/types/champions'
import type { ChampionDriver, ChampionSeason, ChampionSpan, Count, RunStart } from '../api/types/champion-driver'
import { barLeft, barRight } from './bar'
import { CarChart } from './CarChart'
import { HowHardCard } from './HowHard'
import { CUP, Tile } from './Tile'
import { ordinal } from './Tyre'
import { runs, surname, TONE, tone, type Picked } from './picked'
import { SearchPicker, type SearchChoice } from './SwapPicker'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

/* Champions and their cars, in qualifying (since 1950) and in the race (since 1996): every season's field, every title car, and up to three drivers side by side over a span
   of their seasons. Every figure comes from the API; this file only lays them out. */

export type SpanKey = 'career' | 'first12' | 'titles' | 'other'
export const SPANS: Record<SpanKey, string> = { career: 'Whole career', first12: 'First 12 seasons', titles: 'Title seasons', other: 'The other seasons' }
const BY_LABEL = Object.fromEntries(Object.entries(SPANS).map(([k, v]) => [v, k as SpanKey])) as Record<string, SpanKey>
const DEFAULT = ['michael_schumacher', 'hamilton', 'max_verstappen']

const pct = (v: number, d = 2) => { const t = Math.abs(v).toFixed(d); return (Number(t) === 0 ? '' : v > 0 ? '+' : '−') + t + ' %' }
const share = (c: Count) => c.share == null ? '–' : (c.share * 100).toFixed(1) + ' %'
export const raceLabel = (key: string) => `${key.slice(0, 4)} R${Number(key.slice(5))}`
const years = (s?: ChampionSpan) => !s || s.first == null ? 'no seasons' : s.first === s.last ? String(s.first) : `${s.first}–${s.last}`

export const spanOf = (p: Picked, k: SpanKey) => p.d.spans.find(s => s.span === k)
export function seasonsIn(p: Picked, k: SpanKey): ChampionSeason[] {
  const s = p.d.seasons
  return k === 'career' ? s : k === 'first12' ? s.slice(0, 12) : s.filter(x => x.champion === (k === 'titles'))
}

/** Colours for drivers shown together (the owner's rule: last team, latest driver first). */
export function usePicked(ds: ChampionDriver[]): Picked[] {
  return useMemo(() => {
    const people = ds.map(d => ({ team: d.last_team.name, season: d.seasons[d.seasons.length - 1]?.season ?? 2026 }))
    const [dark, light] = [driverColours(people, 'dark'), driverColours(people, 'light')]
    return ds.map((d, i) => ({ d, dark: dark[i], light: light[i] }))
  }, [ds])
}

export function SpanPicker({ value, change }: { value: SpanKey; change: (k: SpanKey) => void }) {
  return <Segments label="Seasons" options={Object.values(SPANS)} value={SPANS[value]} change={l => change(BY_LABEL[l])}/>
}

export type Basis = 'car' | 'team'
const BASIS_LABEL = { car: 'Car only', team: 'Team pace' } as const
/** Car only (the drivers taken out) or team pace (as driven). */
export function BasisPicker({ value, change }: { value: Basis; change: (b: Basis) => void }) {
  return <Segments label="View" options={['Car only', 'Team pace'] as const} value={BASIS_LABEL[value]} change={l => change(l === 'Car only' ? 'car' : 'team')}/>
}

export type Session = 'qualifying' | 'race'
const SESSION_LABEL = { qualifying: 'Qualifying', race: 'Race' } as const
export function SessionPicker({ value, change }: { value: Session; change: (s: Session) => void }) {
  return <Segments label="Pace" options={['Qualifying', 'Race'] as const} value={SESSION_LABEL[value]} change={l => change(l === 'Race' ? 'race' : 'qualifying')}/>
}

/** Says which of the drivers raced before the race figures begin. */
export function RaceFrom({ picks, data }: { picks: Picked[]; data: AllChampions }) {
  const early = data.session === 'race' ? picks.filter(p => (p.d.seasons[0]?.season ?? data.first_season) < data.first_season) : []
  if (!early.length) return null
  const some = early.filter(p => p.d.seasons.some(s => s.season >= data.first_season)), none = early.filter(p => !some.includes(p))
  const names = (ps: Picked[]) => ps.map(p => p.d.driver.name).join(' and ')
  return <p className="mt-3 text-muted text-[13px]">Race pace is measured from {data.first_season}, the first year with lap times.
    {some.length > 0 && ` Earlier seasons of ${names(some)} have no race figure.`}{none.length > 0 && ` ${names(none)} raced before that: use Qualifying.`}</p>
}

/** The note on the seasons without figures. */
const leftOut = (d: AllChampions): (readonly [string, string])[] => d.unmeasured.length
  ? [[runs(d.unmeasured.map(u => u.season)), 'Team pace only: too few cars had a driver linked to the other teams through earlier teammates, so the drivers could not be taken out.']] : []

export const PAIR = 'gap-(--section-gap) grid grid-cols-2 items-start upto-1180:grid-cols-1'
const label = 'block text-muted text-[11px] font-bold tracking-[.14em] uppercase'

/** Analysis → Drivers → Champions. */
export function ChampionsView() {
  const [search, setSearch] = useSearchParams()
  const basis: Basis = search.get('basis') === 'team' ? 'team' : 'car'
  const session: Session = search.get('session') === 'race' ? 'race' : 'qualifying'
  const all = useApi(signal => api.champions(session, basis, signal), [session, basis])
  const ids = (search.get('drivers')?.split(',').filter(Boolean) ?? DEFAULT).slice(0, 3)
  const asked = search.get('span') as SpanKey | null
  const span: SpanKey = asked && asked in SPANS ? asked : 'first12'
  const picks = useApi(signal => Promise.all(ids.map(id => api.championDriver(id, session, basis, signal))), [ids.join(','), session, basis])
  const set = (next: string[], s: SpanKey = span, b: Basis = basis, f: Session = session) => setSearch(q => {
    const n = new URLSearchParams(q); n.set('drivers', next.join(',')); n.set('span', s); n.set('basis', b); n.set('session', f); return n }, { replace: true })
  const ds = useMemo(() => picks.status === 'ok' ? picks.data : [], [picks])
  const picked = usePicked(ds)
  if (all.status === 'loading' || picks.status === 'loading') return <Frames of="champions"/>
  if (all.status === 'error') return <ErrorState message="The champions could not be loaded." retry={() => location.reload()}/>
  if (picks.status === 'error') return <ErrorState message="These drivers could not be loaded." retry={() => set(DEFAULT)}/>
  const data = all.data
  const latest = Math.max(...data.champions.map(c => c.last))
  const choices: SearchChoice[] = data.champions.filter(c => !ids.includes(c.driver.id)).map(c => ({
    id: c.driver.id, label: c.driver.name, detail: `${c.titles} title${c.titles > 1 ? 's' : ''} · ${c.first}–${c.last}`, last: c.last, current: c.last >= latest }))
  return <div className="gap-(--section-gap) grid mt-7">
    <Card share={false}>
      <div className="gap-4 flex flex-wrap items-end justify-between">
        <div className="gap-1.75 grid"><span className={label}>Compare up to three champions</span>
          <div className="gap-2.5 flex flex-wrap items-center">
            {picked.map(p => <span key={p.d.driver.id} className={`${TONE} pl-3.5 pr-2 py-1.75 gap-2.25 rounded-[99px] border border-line inline-flex items-center bg-surface text-[14px] font-[650]`} style={tone(p)}>
              <i className="size-2.5 rounded-full bg-(--c)"/>{p.d.driver.name}<small className="text-muted text-[12.5px] font-medium">{years(spanOf(p, span))}</small>
              {picked.length > 1 && <button type="button" aria-label={`Remove ${p.d.driver.name}`} className="size-5.5 rounded-full grid place-items-center text-muted cursor-pointer hover:bg-surface-hover hover:text-ink"
                onClick={() => set(ids.filter(x => x !== p.d.driver.id))}>×</button>}
            </span>)}
            {ids.length < 3 && <SearchPicker label="Add a champion" caption="+ Add a champion" choices={choices} currentLabel="Racing now" onChange={id => set([...ids, id])}/>}
          </div>
        </div>
        <div className="gap-4 flex flex-wrap items-end">
          <div className="gap-1.75 grid"><span className={label}>Pace</span><SessionPicker value={session} change={f => set(ids, span, basis, f)}/></div>
          <div className="gap-1.75 grid"><span className={label}>View</span><BasisPicker value={basis} change={b => set(ids, span, b)}/></div>
          <div className="gap-1.75 grid"><span className={label}>Seasons</span><SpanPicker value={span} change={s => set(ids, s)}/></div>
        </div>
      </div>
      <RaceFrom picks={picked} data={data}/>
    </Card>
    <HowHardCard data={data} picks={picked}/>
    <FieldCard data={data} picks={picked} span={span}/>
    <TitleCarCard data={data} picks={picked}/>
    <SideCard picks={picked} span={span}/>
    <SeasonsCard picks={picked} span={span} data={data}/>
    <div className={PAIR}><BeatCard picks={picked} span={span}/><Best50Card picks={picked} span={span}/></div>
  </div>
}

/** How close the field was: tiles per driver over the span, and every season's spread. */
export function FieldCard({ data, picks, span }: { data: AllChampions; picks: Picked[]; span: SpanKey }) {
  const field = data.field, race = data.session === 'race'
  const W = 1200, H = 330, L = 44, R = 14, T = 14, B = 64, top = race ? 4 : 8
  const y0 = data.first_season, y1 = field[field.length - 1]?.season ?? 2026
  const X = (y: number) => L + (y - y0) / Math.max(1, y1 - y0) * (W - L - R), Y = (v: number) => T + Math.min(Math.max(v, 0), top) / top * (H - T - B)
  const line = (get: (f: ChampionField) => number | undefined) => {
    let d = '', on = false, last = 0
    for (const f of field) { const v = get(f); if (f.season !== last + 1) on = false; last = f.season; if (v == null) { on = false; continue } d += `${on ? 'L' : 'M'}${X(f.season).toFixed(1)},${Y(v).toFixed(1)}`; on = true }
    return d
  }
  // a break where a season has no figures
  const pieces = field.reduce<ChampionField[][]>((a, f) => { const l = a[a.length - 1]; if (l && l[l.length - 1].season === f.season - 1) l.push(f); else a.push([f]); return a }, [])
  const band = pieces.map(fs => 'M' + fs.map(f => `${X(f.season).toFixed(1)},${Y(f.middle.hi).toFixed(1)}`).join('L') + 'L' + [...fs].reverse().map(f => `${X(f.season).toFixed(1)},${Y(f.middle.lo).toFixed(1)}`).join('L') + 'Z').join('')
  const weak = field.filter(f => f.weak).map(f => f.season)
  const spans = picks.map((p, i) => {
    const s = seasonsIn(p, span).filter(x => x.season >= y0); if (!s.length) return null
    const a = s[0].season, b = s[s.length - 1].season, yy = H - B + 36 + i * 14
    const x0 = X(a - .4), x1 = Math.min(W - 3, X(b + .4)), left = x0 > 170 // the name goes after the bar when there is no room before it
    return <g key={p.d.driver.id} className={TONE} style={tone(p)}>
      <line x1={x0} x2={x1} y1={yy} y2={yy} stroke="var(--c)" strokeWidth="5" strokeLinecap="round"/>
      <text x={left ? x0 - 8 : x1 + 8} y={yy + 4} textAnchor={left ? 'end' : 'start'} className="fill-ink font-[650]">{surname(p.d.driver.name)} {a === b ? a : `${a}–${b}`}</text>
    </g>
  })
  const step = (W - L - R) / Math.max(1, y1 - y0)
  // on a phone the chart scrolls: open it at the earliest span shown
  const from = Math.max(y0, Math.min(...picks.map(p => seasonsIn(p, span)[0]?.season ?? y1)))
  return <Card eyebrow={`Every season since ${y0}`} title="How close the field was" table={sheet(field, { Season: f => f.season, 'Second team (%)': f => f.second?.pct, 'Third team (%)': f => f.third?.pct, 'Middle team (%)': f => f.middle.pct, 'Last team (%)': f => f.last.pct, Teams: f => f.teams, 'Events counted': f => f.events })}>
    <div className="gap-2.5 grid mb-4.5 upto-640:grid-cols-1!" style={{ gridTemplateColumns: `repeat(${picks.length}, minmax(0, 1fr))` }}>
      {picks.map(p => { const s = spanOf(p, span)
        return <div key={p.d.driver.id} className={`${TONE} px-4 py-3.5 rounded-2xl border border-line border-l-4 border-l-(--c) bg-surface-2`} style={tone(p)}>
          <small className="block text-muted text-[12.5px]">{p.d.driver.name} · {years(s)}</small>
          <b className="block text-[26px] font-[760] tracking-[-.02em]">{s?.field_middle_pct == null ? '–' : s.field_middle_pct.toFixed(2) + ' %'}</b>
          <small className="block mt-0.5 text-muted text-[12.5px] leading-[1.4]">the middle car's gap to the quickest car, averaged over these seasons · the 3rd car's gap: {s?.field_third_pct == null ? '–' : s.field_third_pct.toFixed(2) + ' %'}</small>
        </div> })}
    </div>
    <div className="upto-640:overflow-x-auto" ref={el => { if (el) el.scrollLeft = Math.max(0, (X(from) - 150) / W * el.scrollWidth) }}>
      <svg viewBox={`0 0 ${W} ${H + picks.length * 14}`} width="100%" className="upto-640:min-w-190 [&_text]:fill-muted [&_text]:text-[11px]" role="img" aria-label="Gap from the quickest car to the 2nd, 3rd, middle and slowest car, every season">
        <defs><pattern id="champ-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="rgb(128 128 128 / 35%)" strokeWidth="2"/></pattern></defs>
        {[0, 1, 2, 3, 4].map(i => i * top / 4).map(v => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className="stroke-line"/><text x={L - 8} y={Y(v) + 4} textAnchor="end">{v === top ? v + ' %+' : v + ' %'}</text></g>)}
        {weak.length > 0 && <rect x={X(weak[0] - .5)} y={T} width={X(weak[weak.length - 1] + .5) - X(weak[0] - .5)} height={H - T - B} fill="url(#champ-hatch)"/>}
        <path d={band} className="fill-ink" opacity=".1"/>
        <path d={line(f => f.last.pct)} fill="none" className="stroke-muted" strokeWidth="1" strokeDasharray="3 3" opacity=".7"/>
        <path d={line(f => f.middle.pct)} fill="none" className="stroke-ink" strokeWidth="2"/>
        <path d={line(f => f.third?.pct)} fill="none" stroke="#3dbb9c" strokeWidth="2"/>
        <path d={line(f => f.second?.pct)} fill="none" stroke="#f2a900" strokeWidth="2"/>
        {[y0, 1960, 1970, 1980, 1990, 2000, 2010, 2020, y1].filter((y, i) => y === y1 || i === 0 || (y - y0 > 3 && y1 - y > 3)).map(y => <text key={y} x={X(y)} y={H - B + 18} textAnchor="middle">{y}</text>)}
        {spans}
        {data.unmeasured.map(u => <rect key={u.season} x={X(u.season) - step / 2} y={T} width={step} height={H - T - B} fill="transparent" className="hover:fill-ink-5" {...tip({ who: String(u.season), why: u.why })}/>)}
        {field.map(f => <rect key={f.season} x={X(f.season) - step / 2} y={T} width={step} height={H - T - B} fill="transparent" className="hover:fill-ink-5" {...tip({ who: String(f.season), side: `${f.teams} cars · ${f.events} Grand Prix`, rows: [['Second car', f.second ? pct(f.second.pct) : '–', '#f2a900'], ['Third car', f.third ? pct(f.third.pct) : '–', '#3dbb9c'],
            ['Middle of the field', pct(f.middle.pct), 'var(--text)'], ['Slowest car', pct(f.last.pct), 'var(--muted)']], foot: `Middle, 80 % range: ${f.middle.lo.toFixed(2)} to ${f.middle.hi.toFixed(2)} %` })}/>)}
      </svg>
    </div>
    <p className="gap-x-5 gap-y-2 mt-1 flex flex-wrap text-muted text-[12.5px] [&_i]:inline-block [&_i]:w-4 [&_i]:h-0.75 [&_i]:rounded-xs [&_i]:mr-1.75 [&_i]:align-middle">
      <span><i className="bg-[#f2a900]"/>quickest car to the 2nd</span><span><i className="bg-[#3dbb9c]"/>to the 3rd</span><span><i className="bg-ink"/>to the middle car (shaded: its 80 % range)</span>
      <span><i className="bg-muted opacity-60"/>to the slowest regular car</span><span>lower is closer · each season the median over its Grand Prix</span></p>
    <Method m={champField} notes={[...leftOut(data), ...(race ? RACE_NOTES : [
      ['2003–2005', 'One-lap qualifying run in championship order: a weaker measure (hatched).'],
      ['1950–1995', 'There is no weather record: every Grand Prix counts, the median keeps a wet one from moving the season much. 1996–2017: dry sessions and sessions whose weather could not be decided.'],
      ['Indianapolis 500', '1950–1960: run to other rules with other cars, left out.']] as const)]}/>
  </Card>
}

/** Every title and its car against the quickest other car. */
function TitleCarCard({ data, picks }: { data: AllChampions; picks: Picked[] }) {
  const C = data.titles, ranked = data.title_cars.titles - data.title_cars.unranked, W = 1200, H = 300, L = 44, R = 10, T = 16, B = 40, lim = 2
  const X = (i: number) => L + (i + .5) / C.length * (W - L - R), bw = (W - L - R) / C.length * .62, Y0 = T + (H - T - B) / 2, k = (H - T - B) / 2 / lim
  const clamp = (v: number) => Math.max(-lim, Math.min(lim, v))
  const s = data.title_cars, big = s.biggest
  const who = (id: string) => picks.find(p => p.d.driver.id === id)
  return <Card eyebrow={`Every champion, ${C[0]?.season ?? 1950} to ${C[C.length - 1]?.season ?? ''}`} title="The title car" table={sheet(C, { Season: t => t.season, Champion: t => t.driver.name, Team: t => t.car?.team.name, 'Place of the car': t => t.car?.rank, 'Gap to the quickest other car (%)': t => t.car?.vs_next?.pct, '80 % range from (%)': t => t.car?.vs_next?.lo, 'to (%)': t => t.car?.vs_next?.hi, 'Why it is not measured': t => t.car ? null : t.car_why })}>
    <div className="gap-2.5 grid grid-cols-4 mb-4.5 upto-900:grid-cols-2 upto-640:grid-cols-1 [&>div]:px-4 [&>div]:py-3.5 [&>div]:rounded-2xl [&>div]:border [&>div]:border-line [&>div]:bg-surface-2 [&_b]:block [&_b]:text-[26px] [&_b]:font-[760] [&_b]:tracking-[-.02em] [&_small]:block [&_small]:mt-0.5 [&_small]:text-muted [&_small]:text-[12.5px]">
      <div><b>{s.fastest} of {ranked}</b><small>titles won in the quickest car{s.unranked > 0 && ` · ${s.unranked} more not ranked`}</small></div>
      <div><b>{s.second}</b><small>won in the 2nd-quickest car</small></div>
      <div><b>{s.further}</b><small>won from the 3rd-quickest or slower</small></div>
      <div><b>{big?.car?.vs_next ? pct(big.car.vs_next.pct) : '–'}</b><small>{big ? `the biggest lead: ${big.driver.name}, ${big.season}` : 'no lead measured'}</small></div>
    </div>
    <div className="upto-640:overflow-x-auto" ref={el => { if (el) el.scrollLeft = el.scrollWidth }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="upto-640:min-w-190 [&_text]:fill-muted [&_text]:text-[11px]" role="img" aria-label="Each title car against the quickest other car">
        {[-2, -1, 0, 1, 2].map(v => <g key={v}><line x1={L} x2={W - R} y1={Y0 - v * k} y2={Y0 - v * k} className={v ? 'stroke-line' : 'stroke-muted'}/>
          <text x={L - 8} y={Y0 - v * k + 4} textAnchor="end">{v ? (v > 0 ? '+' : '−') + Math.abs(v) + ' %' : '0'}</text></g>)}
        {C.map((c, i) => {
          const vn = c.car?.vs_next, p = who(c.driver.id)
          if (!vn) return <text key={c.season} x={X(i)} y={Y0 + 4} textAnchor="middle" {...tip({ who: `${c.season} ${c.driver.name}`, why: c.car_why ?? 'not ranked' })}>·</text>
          const v = clamp(-vn.pct), y = v > 0 ? Y0 - v * k : Y0, faint = c.car!.weak
          return <g key={c.season} className={p ? TONE : ''} style={p ? tone(p) : undefined} opacity={faint ? .35 : 1} {...tip({ who: c.driver.name, side: `${c.car!.team.name} · ${c.season}`, big: pct(vn.pct), say: 'against the quickest other car', range: { at: -vn.pct, lo: -vn.hi, hi: -vn.lo },
              foot: `80 % range: ${pct(vn.lo)} to ${pct(vn.hi)} · ${ordinal(c.car!.rank!)} quickest of ${c.car!.of}` })}>
            <line x1={X(i)} x2={X(i)} y1={Y0 - clamp(-vn.lo) * k} y2={Y0 - clamp(-vn.hi) * k} className="stroke-muted" strokeWidth="1" opacity=".55"/>
            <rect x={X(i) - bw / 2} y={y} width={bw} height={Math.max(1.5, Math.abs(v) * k)} rx="2" fill={p ? 'var(--c)' : 'var(--muted)'} opacity={p ? 1 : .38}/>
          </g>
        })}
        {C.map((c, i) => c.season % 10 === 0 && <text key={'y' + c.season} x={X(i)} y={H - B + 18} textAnchor="middle">{c.season}</text>)}
        <text x={W - R} y={T + 10} textAnchor="end">above the line: the champion's car was quicker than every other car</text>
        <text x={W - R} y={H - B - 6} textAnchor="end">below: another car was quicker, and the title was won anyway</text>
      </svg>
    </div>
    <p className="gap-x-5 gap-y-2 mt-1 flex flex-wrap text-muted text-[12.5px]">
      {picks.map(p => <span key={p.d.driver.id} className={`${TONE} gap-1.75 inline-flex items-center`} style={tone(p)}><i className="size-2.5 rounded-[3px] bg-(--c)"/>{p.d.driver.name}</span>)}
      <span className="gap-1.75 inline-flex items-center"><i className="size-2.5 rounded-[3px] bg-muted opacity-40"/>every other champion</span>
      <span>bar: the title car against the quickest other car over the season · thin line: its 80 % range</span></p>
    <Method m={champTitleCar} notes={[...leftOut(data), ...(data.session === 'race' ? RACE_NOTES : [
      ['1950–1957', "No constructors' title yet, but every car is measured."],
      ['2003–2005', 'Drawn faint: one-lap qualifying in championship order, a weaker measure.']] as const),
      ['Not ranked', 'A dot: hover it for why.']]}/>
  </Card>
}

const RACE_NOTES: (readonly [string, string])[] = [['1996–2017', 'Only lap times and pit stops were recorded, so tyres and fuel are taken out more roughly than from 2018. Races run wholly or partly in the wet are left out.']]

type Row = { label: string; best?: 'max' | 'min'; cell: (s: ChampionSpan, p: Picked) => { main: ReactNode; sub?: ReactNode; v?: number } }
const counted = (c: Count) => ({ main: c.n, sub: share(c), v: c.share ?? undefined })
const outOf = (c: Count) => ({ main: `${c.n} of ${c.of}`, sub: share(c), v: c.share ?? undefined })
const ROWS: (string | Row)[] = [
  'Results',
  { label: 'Teams', cell: s => ({ main: s.teams.length ? s.teams.join(', ') : '–' }) },
  { label: 'Grands Prix started', cell: s => ({ main: s.starts }) },
  { label: 'Titles', best: 'max', cell: s => ({ main: s.titles, v: s.titles }) },
  { label: 'Constructors\' titles of their team', best: 'max', cell: s => ({ main: s.team_titles, v: s.team_titles }) },
  { label: 'Wins', best: 'max', cell: s => counted(s.wins) },
  { label: 'Podiums', best: 'max', cell: s => counted(s.podiums) },
  { label: 'Fastest laps', best: 'max', cell: s => counted(s.fastest_laps) },
  { label: 'Did not finish', best: 'min', cell: s => counted(s.retirements) },
  'From the grid',
  { label: 'Pole positions', best: 'max', cell: s => counted(s.poles) },
  { label: 'Pole to win', best: 'max', cell: s => outOf(s.pole_wins) },
  { label: 'Front-row starts', best: 'max', cell: s => counted(s.front_rows) },
  { label: 'Front row to win', best: 'max', cell: s => outOf(s.front_row_wins) },
  { label: 'From 2nd on the grid to win', best: 'max', cell: s => outOf(s.second_wins) },
  { label: 'Won from 3rd or further back', best: 'max', cell: s => outOf(s.back_wins) },
  'What they had',
  { label: 'Seasons in the quickest car', cell: s => ({ main: `${s.fastest_car.n} of ${s.fastest_car.of}` }) },
  { label: 'Average gap to the quickest car', best: 'min', cell: s => ({ main: s.avg_gap_pct == null ? '–' : s.avg_gap_pct.toFixed(2) + ' %', v: s.avg_gap_pct ?? undefined }) },
]

/** The drivers' figures over the span, the best of each row marked when more than one driver is shown. */
export function SideCard({ picks, span }: { picks: Picked[]; span: SpanKey }) {
  return <Card eyebrow={SPANS[span]} title="Side by side">
    <FiguresTable picks={picks} span={span}/>
    <Method m={champSide} notes={[
      ['Points', 'Not compared: the scoring changed many times.'],
      ...picks.filter(p => p.d.seasons[p.d.seasons.length - 1]?.season === Number(p.d.as_of_event.slice(0, 4)))
        .map(p => [p.d.driver.name, `Counted to ${raceLabel(p.d.as_of_event)}, the latest race measured.`] as const)]}/>
  </Card>
}

/** The figures themselves, one column for each driver. */
export function FiguresTable({ picks, span }: { picks: Picked[]; span: SpanKey }) {
  const n = picks.length
  const td = 'px-3.5 py-2.75 bg-surface-2 text-left! upto-640:rounded-none!'
  return <table className="w-full table-fixed [&_td]:border-0 [&_th]:border-0 border-separate border-spacing-y-1 text-[14px] upto-640:block upto-640:[&_tbody]:block upto-640:[&_thead]:block">
    <thead className="upto-640:[&_tr]:grid upto-640:[&_tr]:grid-cols-(--cols)" style={{ '--cols': `repeat(${n}, minmax(0, 1fr))` } as CSSProperties}><tr>
      <th className={`${n === 1 ? 'w-[45%]' : 'w-[24%]'} upto-640:hidden`}/>
      {picks.map(p => <th key={p.d.driver.id} className={`${TONE} px-3.5 pb-1.5 text-left text-ink text-[11px] font-bold tracking-[.12em] uppercase upto-640:text-[10px] upto-640:tracking-[.06em]`} style={tone(p)}>
        <i className="size-2.25 mr-2 rounded-full inline-block bg-(--c)"/><span className="upto-640:hidden">{p.d.driver.name}</span><span className="hidden upto-640:inline">{surname(p.d.driver.name)}</span>
        <span className="ml-1 text-muted font-medium tracking-normal normal-case upto-640:hidden">{years(spanOf(p, span))}</span></th>)}
    </tr></thead>
    <tbody>{ROWS.map(r => {
      if (typeof r === 'string') return <tr key={r}><td colSpan={n + 1} className="px-3.5 pt-4 pb-0.5 text-muted text-[11px] font-bold tracking-[.14em] uppercase">{r}</td></tr>
      const cells = picks.map(p => { const s = spanOf(p, span); return s ? r.cell(s, p) : { main: '–' as ReactNode } })
      const vals = cells.map(c => c.v).filter((v): v is number => v != null)
      const top = n > 1 && r.best && vals.length ? (r.best === 'max' ? Math.max(...vals) : Math.min(...vals)) : null
      return <tr key={r.label} className="upto-640:grid upto-640:grid-cols-(--cols) upto-640:mb-1.5" style={{ '--cols': `repeat(${n}, minmax(0, 1fr))` } as CSSProperties}>
        <td className={`${td} rounded-l-xl text-muted font-semibold text-[13.5px] upto-640:col-span-full upto-640:rounded-t-xl! upto-640:pb-1`}>{r.label}</td>
        {cells.map((c, i) => <td key={i} className={`${td} ${TONE} tabular-nums last:rounded-r-xl upto-640:last:rounded-br-xl! upto-640:nth-2:rounded-bl-xl! ${top != null && c.v === top ? 'font-bold before:inline-block before:size-1.75 before:mr-2 before:rounded-full before:bg-(--c) before:align-[1px] upto-640:before:hidden upto-640:shadow-[inset_0_-3px_0_var(--c)]' : ''}`} style={tone(picks[i])}>
          {c.main}{c.sub && <small className="ml-1.5 text-muted text-[12.5px] font-normal upto-640:block upto-640:ml-0 upto-640:mt-0.5">{c.sub}</small>}</td>)}
      </tr>
    })}</tbody>
  </table>
}

/** Each driver's car, season by season: how far ahead or behind it was (chart), or where it ranked (strip). */
export function SeasonsCard({ picks, span, data }: { picks: Picked[]; span: SpanKey; data: AllChampions }) {
  const race = data.session === 'race'
  const [view, setView] = useState<'Chart' | 'Strip'>('Chart')
  const n = Math.max(1, ...picks.map(p => seasonsIn(p, span).length))
  const cell = (s: ChampionSeason | undefined, i: number) => {
    if (!s) return <span key={i}/>
    const k = s.car?.rank ?? null
    const bg = k === 1 ? 'bg-(--c) text-[#0b0d12]' : k === 2 ? 'bg-[color-mix(in_srgb,var(--c)_55%,transparent)]' : k === 3 ? 'bg-[color-mix(in_srgb,var(--c)_28%,transparent)]' : 'bg-surface-2'
    return <span key={i} {...tip(!s.car || k == null ? { who: `${s.team.name} ${s.season}`, why: s.car_why ?? 'not ranked' }
      : { who: s.team.name, side: `${s.season}${s.champion ? ' · champion' : ''}`, big: `${ordinal(k)} of ${s.car.of}`, say: `${pct(s.car.gap.pct)} to the quickest car`,
        foot: `80 % range: ${s.car.rank_lo === s.car.rank_hi ? ordinal(s.car.rank_lo!) : `${ordinal(s.car.rank_lo!)} to ${ordinal(s.car.rank_hi!)}`}` })}
      className={`h-11.5 rounded-[7px] relative grid place-items-center text-[11px] font-bold tabular-nums ${bg} ${s.car?.weak ? 'bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgb(128_128_128/22%)_4px_6px)]' : ''}`}>
      <small className="absolute top-0.75 left-1.25 text-[9.5px] font-semibold opacity-70">{String(s.season).slice(2)}</small>
      {k ? ordinal(k) : '–'}{s.champion && <em className="absolute bottom-0.5 right-1.25 not-italic text-[11px]">★</em>}
    </span>
  }
  return <Card eyebrow={`${SPANS[span]} · season 1 to ${n}`} title="Their cars, season by season" table={sheet(picks.flatMap(p => seasonsIn(p, span).map((s, i) => ({ p, s, i }))), { Driver: r => r.p.d.driver.name, 'Season of the career': r => r.i + 1, Season: r => r.s.season, Team: r => r.s.team.name, Champion: r => r.s.champion, 'Place of the car': r => r.s.car?.rank, 'Gap to the quickest car (%)': r => r.s.car?.gap.pct, 'Why it is not measured': r => r.s.car ? null : r.s.car_why })}
    actions={<Segments label="Show as" options={['Chart', 'Strip'] as const} value={view} change={setView}/>}>
    {view === 'Chart' ? <>
      {picks.map(p => <div key={p.d.driver.id} className={`${TONE} py-3.5 border-t border-line first-of-type:border-t-0`} style={tone(p)}>
        <p className="mb-1 font-bold"><i className="size-2.5 mr-2.25 rounded-full inline-block bg-(--c)"/>{p.d.driver.name} <small className="ml-1 text-muted text-[12.5px] font-medium">{years(spanOf(p, span))}</small></p>
        {seasonsIn(p, span).length ? <CarChart id={p.d.driver.id} name={p.d.driver.name} seasons={seasonsIn(p, span)} of={n}/> : <p className="text-muted text-[12.5px]">No seasons here.</p>}
      </div>)}
      <p className="gap-x-5 gap-y-2 mt-3 flex flex-wrap text-muted text-[12.5px]"><span>above the line: how far their car was ahead of every other · below: how far it was behind the quickest</span>
        <span>★ and full colour: title season</span><span>under each year: the quickest other car</span></p>
    </> : <>
    {picks.map(p => { const s = spanOf(p, span), list = seasonsIn(p, span)
      return <div key={p.d.driver.id} className={`${TONE} py-3 gap-4 grid grid-cols-[150px_minmax(0,1fr)_230px] items-center border-t border-line first-of-type:border-t-0 upto-900:grid-cols-1`} style={tone(p)}>
        <div className="font-bold">{p.d.driver.name}<small className="block text-muted text-[12.5px] font-medium">{years(s)}</small></div>
        <div className="gap-0.75 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>{Array.from({ length: n }, (_, i) => cell(list[i], i))}</div>
        <div className="gap-x-3.5 gap-y-1.5 grid grid-cols-2 text-muted text-[12.5px] [&_b]:block [&_b]:text-ink [&_b]:text-[16px]">
          <span><b>{s?.vs_next_titles_pct == null ? '–' : pct(s.vs_next_titles_pct)}</b>title years</span>
          <span><b>{s?.vs_next_other_pct == null ? '–' : pct(s.vs_next_other_pct)}</b>other years</span></div>
      </div> })}
    <p className="gap-x-5 gap-y-2 mt-3 flex flex-wrap text-muted text-[12.5px]"><span>cell: where the car ranked on {race ? 'race' : 'one-lap'} pace that season, {data.basis === 'team' ? 'as driven' : 'drivers taken out'}</span><span>★ champion</span>
      <span>darker: quicker car</span><span>right: the car against the quickest other car on average, minus is ahead of it</span></p>
    </>}
    <Method m={champSeasons} notes={[...leftOut(data), ...(race ? RACE_NOTES : [['2003–2005', 'Hatched: a weaker measure, left out of the strip\'s averages.']] as const), ['A dash', 'The car was not ranked: hover it for why.']]}/>
  </Card>
}

const points = (t: ChampionTitle) => Number(t.margin_points.toFixed(2))
/** What stands in the place of the bar when the two cars cannot be set apart. */
const level = (t: ChampionTitle) => t.relation === 'same car' ? 'the same car' : t.relation === 'level' ? 'as quick' : t.diff ? null : 'not measured'
const titleRow = 'grid grid-cols-[42px_138px_minmax(0,1fr)_52px_130px] gap-x-3 items-center upto-640:grid-cols-[38px_minmax(0,1fr)_52px_44px] upto-640:gap-x-2.5'

/** Every title with its runner-up: which of the two had the quicker car, and how many points were between them. */
export function BeatCard({ picks, span }: { picks: Picked[]; span: SpanKey }) {
  const won = picks.map(p => { const ys = new Set(seasonsIn(p, span).map(s => s.season)); return { p, ts: p.d.titles.filter(t => ys.has(t.season)) } })
  const all = won.flatMap(({ p, ts }) => ts.map(t => ({ p, t }))), by = [...all].sort((a, b) => (a.t.margin_share ?? 0) - (b.t.margin_share ?? 0))
  const measured = all.filter(x => x.t.relation !== 'not measured'), slower = measured.filter(x => x.t.relation === 'quicker').length
  const most = Math.max(.5, ...all.map(x => Math.abs(x.t.diff?.pct ?? 0))), widest = Math.max(.01, ...all.map(x => x.t.margin_share ?? 0))
  const tile = (label: string, { p, t }: (typeof all)[number]) => <Tile label={label} big={points(t)} unit={points(t) === 1 ? 'pt' : 'pts'} say={`${surname(p.d.driver.name)}, ${t.season}`} className={TONE} style={tone(p)} tone="var(--c)" icon={CUP}/>
  return <Card eyebrow="Who they beat" title="Each title and the runner-up" table={sheet(all, { Season: x => x.t.season, Champion: x => x.p.d.driver.name, 'Runner-up': x => x.t.runner.name, 'Team of the runner-up': x => x.t.runner_team.name, 'Won by (points)': x => x.t.margin_points, "The runner-up's car minus the champion's (%)": x => x.t.diff?.pct, 'The two cars': x => x.t.relation })}>
    {all.length > 0 && <div className={`mb-4.5 gap-2.5 grid ${all.length > 1 ? 'grid-cols-3 upto-560:grid-cols-2' : 'grid-cols-2'}`}>
      {all.length > 1 ? <>{tile('Closest', by[0])}{tile('Clearest', by[by.length - 1])}</> : tile('Won by', all[0])}
      <Tile label="In the slower car" big={measured.length ? slower : '–'} unit={measured.length ? `of ${measured.length}` : undefined} say={!measured.length ? 'cars not measured' : measured.length < all.length ? 'titles with both cars measured' : measured.length === 1 ? 'title' : 'titles'} tone="var(--worse)" className={all.length > 1 ? 'upto-560:col-span-2' : ''}/>
    </div>}
    {all.length > 0 && <div className={`${titleRow} h-6 text-[12px] text-muted upto-640:h-auto upto-640:pb-1.5`} aria-hidden="true"><span/><span>beat</span>
      <span className="relative h-4.5 upto-640:col-[2/4] upto-640:row-[2]"><span className="absolute right-1/2 pr-2.25 whitespace-nowrap">← slower car</span><span className="absolute left-1/2 pl-2.25 whitespace-nowrap">quicker car →</span></span><span className="upto-640:hidden"/><span className="text-right whitespace-nowrap upto-640:col-span-2">points ahead</span></div>}
    {won.map(({ p, ts }) => <section key={p.d.driver.id} className={`${TONE} mt-5 first:mt-0`} style={tone(p)}>
      <p className="mb-1 flex items-baseline text-[15px] font-bold"><i className="w-0.75 h-3.75 mr-2.25 self-center rounded-[2px] bg-(--c)"/>{p.d.driver.name}<small className="ml-auto text-[12.5px] font-medium text-muted">{ts.length ? `${ts.length} title${ts.length > 1 ? 's' : ''}` : 'no title in these seasons'}</small></p>
      {ts.map(t => { const d = t.diff, same = level(t), left = (d?.pct ?? 0) < 0
        return <div key={t.season} className={`${titleRow} h-9.5 text-[13px] upto-640:h-auto upto-640:py-1.5 upto-640:border-t upto-640:border-line`}
          {...tip(d ? { who: `${t.season}: the two cars`, big: pct(d.pct), say: "the runner-up's car minus the champion's", range: { at: d.pct, lo: d.lo, hi: d.hi }, foot: `80 % range: ${pct(d.lo)} to ${pct(d.hi)}`, tone: 'var(--muted)' }
            : t.relation === 'not measured' ? { who: `${t.season}: the two cars`, why: t.car_why ?? `${t.runner_team.name}'s car was not measured that season.` } : null)}>
          <b className="text-[14.5px] tabular-nums">{t.season}</b>
          <span className="min-w-0 leading-[1.25]"><b className="block font-[650] truncate">{t.runner.name}</b><small className="tint flex items-center text-[11.5px] text-muted" style={colour(t.runner_team.name, t.season)}><i className="flex-none w-0.75 h-2.5 mr-1.5 rounded-[2px] bg-[var(--team-dark)] light:bg-[var(--team-light)]"/><span className="truncate">{teamDisplayName(t.runner_team.name, t.season)}</span></small></span>
          <span className="relative self-stretch upto-640:col-[2/4] upto-640:row-[2] upto-640:h-5" style={{ '--series': `var(--${left ? 'worse' : 'better'})` } as CSSProperties}><i className="absolute inset-y-0 left-1/2 border-l-[1.5px] border-quiet opacity-75"/>
            {same ? <span className="absolute left-1/2 top-1/2 -translate-1/2 px-2.75 py-0.75 rounded-pill text-[11.5px] font-semibold whitespace-nowrap text-muted bg-[color-mix(in_srgb,var(--canvas)_88%,var(--text))]">{same}</span>
              : <span className={`${left ? barLeft : barRight} h-2.5`} style={{ [left ? 'right' : 'left']: '50%', width: `${Math.abs(d!.pct) / most * 50}%` }}/>}</span>
          <b className="text-right text-[12.5px] font-[650] whitespace-nowrap tabular-nums upto-640:col-[4] upto-640:row-[2] upto-640:text-[11.5px]">{same ? '' : `${Math.abs(d!.pct).toFixed(2)} %`}</b>
          <span className="grid grid-cols-[minmax(0,1fr)_38px] gap-2 items-center self-stretch upto-640:col-[3/5] upto-640:row-[1]" style={{ '--series': 'var(--c)' } as CSSProperties}><span className="relative self-stretch"><span className={`${barRight} left-0 h-2.5`} style={{ width: `${(t.margin_share ?? 0) / widest * 100}%` }}/></span>
            <b className="text-right text-[13.5px] tabular-nums">{points(t)}</b></span>
        </div> })}
    </section>)}
    <Method m={champBeat} notes={[['Ranges', 'Hover a title for the 80 % range of the two cars\' difference.'],
      all.some(x => level(x.t) === 'not measured') && ['Not measured', 'One of the two cars has no figure for that season in this view. Hover the title for why.']]}/>
  </Card>
}

const SQUARE = { won: 'bg-[linear-gradient(160deg,var(--c),color-mix(in_srgb,var(--c)_78%,#000))]', podium: 'bg-[color-mix(in_srgb,var(--c)_36%,transparent)]', neither: 'bg-surface' } as const
const square = (result: string) => SQUARE[result as keyof typeof SQUARE] ?? SQUARE.neither
const race = (s: RunStart) => `${s.event_key.slice(0, 4)} ${shortName(s.race)}`
const finish = (s: RunStart) => /^\d+$/.test(s.finish) ? `P${s.finish}` : s.finish === 'D' ? 'Disqualified' : s.finish === 'R' ? 'Retired' : 'Not classified'

/** The best 50 starts in a row, a square per start: won in full colour, a podium paler, a line under those from pole. */
export function Best50Card({ picks, span }: { picks: Picked[]; span: SpanKey }) {
  const some = picks.some(p => spanOf(p, span)?.best50), swatch = 'size-4 rounded-[5px]'
  return <Card eyebrow="Best run of 50 races" title="Fifty starts in a row, most wins" table={sheet(picks.flatMap(p => (spanOf(p, span)?.best50?.starts ?? []).map((s, i) => ({ p, s, i }))), { Driver: r => r.p.d.driver.name, Start: r => r.i + 1, 'Grand Prix': r => race(r.s), Finish: r => finish(r.s) })}>
    {picks.map(p => { const b = spanOf(p, span)?.best50
      return <section key={p.d.driver.id} className={`${TONE} py-4 border-t border-line first-of-type:pt-0 first-of-type:border-t-0`} style={tone(p)}>
        <p className="gap-x-4 flex flex-wrap items-baseline justify-between"><span className="gap-2.5 inline-flex items-center text-[15.5px] font-bold"><i className="w-0.75 h-3.75 rounded-[2px] bg-(--c)"/>{p.d.driver.name}</span>
          {b && <span className="text-[12px] text-muted">{race(b.starts[0])} to {race(b.starts[b.starts.length - 1])}</span>}</p>
        {b ? <>
          <ol className="mt-3 mb-1 gap-1 grid grid-cols-[repeat(25,minmax(0,1fr))] upto-560:grid-cols-[repeat(10,minmax(0,1fr))]">{b.starts.map(s => <li key={s.event_key} className={`relative h-5 mb-1.5 rounded-[5px] ${square(s.result)} ${s.on_pole ? "after:absolute after:inset-x-0.75 after:-bottom-1.25 after:h-0.5 after:rounded-[2px] after:bg-ink after:opacity-75 after:content-['']" : ''}`}
            {...tip({ who: race(s), big: finish(s), say: s.on_pole ? 'from pole' : undefined, tone: 'var(--muted)' })}/>)}</ol>
          <p className="gap-6.5 flex items-baseline text-[12.5px] text-muted">{([['wins', b.wins], ['podiums', b.podiums], ['poles', b.poles]] as const).map(([what, n]) => <span key={what}><b className="mr-1.5 text-[34px] font-extralight tracking-[-.045em] text-ink tabular-nums">{n}</b>{what}</span>)}
            <span className="ml-auto upto-560:hidden">of {b.starts.length} starts</span></p></>
          : <p className="mt-2 text-muted text-[12.5px]">Fewer than 50 starts in these seasons.</p>}
      </section> })}
    {some && <p className="mt-1 gap-x-5 gap-y-1.5 flex flex-wrap items-center text-[12.5px] text-muted [--c:var(--quiet)] *:inline-flex *:items-center *:gap-2">
      <span><i className={`${swatch} ${SQUARE.won}`}/>won</span><span><i className={`${swatch} ${SQUARE.podium}`}/>podium</span><span><i className={`${swatch} ${SQUARE.neither} border border-line`}/>neither</span>
      <span><i className="w-3.5 h-0.5 bg-ink opacity-75"/>from pole</span></p>}
    <Method m={champBest50}/>
  </Card>
}
