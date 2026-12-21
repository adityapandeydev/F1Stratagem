import { useState, type CSSProperties, type ReactNode } from 'react'
import type { EventTyreWear, StintWear } from '../api/types/event-tyre-wear'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { tyresRace } from '../methods/race'
import { shortName } from '../seasons/shared'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'
import { compoundTable } from './tables'
import { TYRE_CODES, TYRE_NAMES, count } from './Tyre'

const ORDER = ['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'], WETS = ['INTERMEDIATE', 'WET']
const cls = (c: string) => 'c-' + (ORDER.includes(c) ? c.toLowerCase() : 'unknown')
const signed = (v: number, places: number) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(places)

const WIDE = { W: 930, H: 540, left: 50, right: 70, top: 34, foot: 46, font: 12, dot: 6.5 }
const NARROW: typeof WIDE = { W: 440, H: 440, left: 38, right: 44, top: 46, foot: 44, font: 11.5, dot: 5.5 }

type Dot = { s: StintWear; x: number; y: number; edge: boolean; label: { x: number; y: number; end: boolean } | null }

/** Gives every dot its driver's code where one fits: right, left, under or over it, clear of the other dots and codes. */
function labelled(dots: Omit<Dot, 'label'>[], r: number, font: number, right: number): Dot[] {
  const taken = dots.map(d => [d.x - r, d.y - r, d.x + r, d.y + r]), w = font * 2.3, h = font
  const free = (b: number[], own: number) => b[2] < right && taken.every((t, i) => i === own || b[2] < t[0] || b[0] > t[2] || b[3] < t[1] || b[1] > t[3])
  return dots.map((d, i) => {
    for (const [x, y, end] of [[d.x + r + 5, d.y + font * .36, false], [d.x - r - 5, d.y + font * .36, true], [d.x - w / 2, d.y + r + font, false], [d.x - w / 2, d.y - r - 4, false]] as const) {
      const box = end ? [x - w, y - h, x, y + 2] : [x, y - h, x + w, y + 2]
      if (free(box, i)) { taken.push(box); return { ...d, label: { x, y, end } } }
    }
    return { ...d, label: null }
  })
}

/** What each compound costs at an age the reader picks: a figure each, their lines on one scale, and every measured stint as a dot at its last lap. */
export function TyreAge({ d, switcher }: { d: EventTyreWear; switcher: ReactNode }) {
  const g = usePhone() ? NARROW : WIDE, year = d.event.season
  const both = d.compounds.some(c => WETS.includes(c.compound)) && d.compounds.some(c => !WETS.includes(c.compound))
  const [kind, setKind] = useState<'Dry tyres' | 'Wet tyres'>('Dry tyres'), [who, setWho] = useState<'All cars' | 'One team'>('All cars'), [team, setTeam] = useState<string | null>(null)
  const of = (c: string) => !both || WETS.includes(c) === (kind === 'Wet tyres')
  const stints = d.stints.filter(s => of(s.compound))
  // a line runs to the oldest set measured on that compound
  const oldest = Math.max(10, ...stints.map(s => s.age_to))
  const lines = d.compounds.filter(c => of(c.compound)).sort((a, b) => ORDER.indexOf(a.compound) - ORDER.indexOf(b.compound))
    .map(c => { const own = stints.filter(s => s.compound === c.compound).map(s => s.age_to); return { ...c, to: own.length ? Math.max(...own) : 0 } })
  // a compound nobody ran long enough to measure is named, without a figure
  const drawn = lines.filter(c => c.to > 0)
  const [age, setAge] = useState(16), at = Math.min(age, oldest)
  const teams = [...new Map(stints.map(s => [s.driver.team.id, s.driver.team.name]))], chosen = teams.find(t => t[0] === team) ?? teams[0]
  const shown = who === 'All cars' || !chosen ? stints : stints.filter(s => s.driver.team.id === chosen[0])

  // the scale holds every line with its range and nine dots in ten; a stint far off stands at the edge
  const ends = stints.map(s => s.rate_s * s.age_to).sort((a, b) => a - b), part = (p: number) => ends[Math.round((ends.length - 1) * p)] ?? 0
  const bands = drawn.flatMap(c => [(c.rate_s + (c.range_s ?? 0)) * c.to, (c.rate_s - (c.range_s ?? 0)) * c.to])
  const hi = Math.max(.2, part(.95), ...bands) * 1.06, lo = Math.min(0, part(.05), ...bands) * 1.06
  const x = (a: number) => g.left + a / (oldest + 1) * (g.W - g.left - g.right), y = (v: number) => g.top + (hi - v) / (hi - lo) * (g.H - g.top - g.foot)
  const raw = (hi - lo) / 5, ten = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(m => m * ten).find(s => s >= raw)!, places = Math.max(0, -Math.floor(Math.log10(step) + 1e-9))
  const ticks: number[] = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(Math.abs(v) < 1e-9 ? 0 : v)
  const every = oldest > 24 ? 10 : 5
  const dots = labelled(shown.map(s => { const v = s.rate_s * s.age_to; return { s, x: x(s.age_to), y: y(Math.max(lo, Math.min(hi, v))), edge: v > hi || v < lo } }), g.dot, g.font, g.W)
  const thin = drawn.filter(c => c.range_s == null), none = lines.filter(c => !c.to)

  return <Card className="champ-full" eyebrow={`Tyre degradation · ${shortName(d.event.name)}`} title="What the tyres cost as they age" table={compoundTable(d)} actions={<>
    {switcher}
    {both && <Segments label="Tyres" options={['Dry tyres', 'Wet tyres'] as const} value={kind} change={setKind}/>}
    {who === 'One team' && chosen && <span className="relative"><ChampionshipPicker docked={false} label="Team" caption={teamDisplayName(chosen[1], year)} value={chosen[0]} options={teams.map(([id, name]) => ({ id, label: teamDisplayName(name, year) })).sort((a, b) => a.label.localeCompare(b.label))} onChange={setTeam}/></span>}
    {teams.length > 1 && <Segments label="Cars" options={['All cars', 'One team'] as const} value={who} change={setWho}/>}</>}>
    <div data-whole="" className="gap-8.5 grid grid-cols-[300px_minmax(0,1fr)] items-center upto-1000:gap-5 upto-1000:grid-cols-[minmax(0,1fr)]">
      <div className="upto-1000:gap-x-6 upto-1000:grid upto-1000:grid-cols-[repeat(auto-fit,minmax(230px,1fr))]">
        {lines.map(c => { const left = c.to ? Math.max(0, 1 - at / c.to) : 0, past = c.to > 0 && at > c.to, r = 33, round = 2 * Math.PI * r
          return <div key={c.compound} className={`py-4 gap-4.5 grid grid-cols-[86px_minmax(0,1fr)] items-center border-t border-line first:border-t-0 upto-1000:border-t-0 upto-1000:py-2 ${cls(c.compound)}`}
            {...tip(c.to > 0 && { who: TYRE_NAMES[c.compound] ?? c.compound, big: `${signed(c.rate_s, 3)} s`, say: 'more with every lap of age', rows: [['Longest stint', `${c.to} laps`], ['Stints measured', c.stints]] })}>
            <svg viewBox="-43 -43 86 86" width="86" height="86" aria-hidden="true">
              <circle r={r} fill="none" stroke="var(--pressed)" strokeWidth="9"/>
              {left > 0 && <circle r={r} fill="none" stroke="var(--compound)" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${round * left} ${round}`} transform="rotate(-90)"/>}
              <circle r="17" fill="none" stroke="var(--line)" strokeWidth="1.5"/><text y="4.5" textAnchor="middle" className="fill-ink font-bold text-[12.5px]">{(TYRE_CODES[c.compound] ?? '?')[0]}</text></svg>
            <div className={past ? 'opacity-55' : ''}><h3 className="mb-1 text-[14px] font-bold">{TYRE_NAMES[c.compound] ?? c.compound}</h3>
              <b className="block text-[42px] font-[250] tracking-[-.045em] leading-none tabular-nums">{c.to ? `${signed(c.rate_s * at, 2)} s` : '–'}</b>
              <small className="mt-1.25 block text-muted text-[13px]">{!c.to ? 'no stint long enough to measure' : <>{c.rate_s * at < 0 ? 'a lap quicker' : 'a lap slower'}{c.range_s != null && `, ± ${(c.range_s * at).toFixed(2)}`}{past && <> · nobody ran it past {c.to}</>}</>}</small></div>
          </div> })}
        <label className="mt-3 pt-4 border-t border-line block col-span-full" data-screen="">
          <span className="flex justify-between text-[14px]"><b className="font-[650]">Age of the tyre</b><span className="text-muted tabular-nums">{count(at, 'lap')}</span></span>
          <input type="range" min={1} max={oldest} value={at} onChange={e => setAge(Number(e.target.value))} aria-valuetext={count(at, 'lap')} style={{ '--f': `${(at - 1) / Math.max(1, oldest - 1) * 100}%` } as CSSProperties}
            className="my-1.5 block w-full h-7.5 appearance-none bg-transparent cursor-pointer
              [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-[4px] [&::-webkit-slider-runnable-track]:[background:linear-gradient(var(--text),var(--text))_0_0/var(--f)_100%_no-repeat,var(--pressed)]
              [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-[4px] [&::-moz-range-track]:[background:linear-gradient(var(--text),var(--text))_0_0/var(--f)_100%_no-repeat,var(--pressed)]
              [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:-mt-1.75 [&::-webkit-slider-thumb]:rounded-circle [&::-webkit-slider-thumb]:bg-ink [&::-webkit-slider-thumb]:shadow-[0_2px_10px_#0006]
              [&::-moz-range-thumb]:size-5 [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:rounded-circle [&::-moz-range-thumb]:bg-ink [&::-moz-range-thumb]:shadow-[0_2px_10px_#0006]"/>
          <span className="flex justify-between text-quiet text-[12px]"><span>1 lap</span><span>{oldest}, the oldest set measured</span></span>
        </label>
      </div>
      <svg className="block w-full h-auto overflow-visible" viewBox={`0 0 ${g.W} ${g.H}`} role="img" aria-label="Seconds a lap slower than on a new set, against the age of the tyre" fontSize={g.font}>
        {ticks.map(v => <g key={v}><path d={`M${g.left} ${y(v)}H${g.W - g.right}`} stroke="var(--line)" strokeWidth={v ? 1 : 1.6}/><text x={g.left - 9} y={y(v) + 4} textAnchor="end" className="fill-muted tabular-nums">{v ? signed(v, places) : 'new'}</text></g>)}
        {Array.from({ length: Math.floor(oldest / every) + 1 }, (_, i) => i * every).map(a => <text key={a} x={x(a)} y={g.H - g.foot + 22} textAnchor="middle" className="fill-muted tabular-nums">{a}</text>)}
        <text x={g.W - g.right} y={g.H - 4} textAnchor="end" className="fill-muted">laps on the tyre →</text><text x={g.left} y={11} className="fill-muted">seconds a lap slower than when new</text>
        {drawn.map(c => c.range_s != null && <path key={'r' + c.compound} className={`fill-(--compound) opacity-15 ${cls(c.compound)}`} d={`M${x(0)} ${y(0)}L${x(c.to)} ${y((c.rate_s + c.range_s) * c.to)}V${y((c.rate_s - c.range_s) * c.to)}Z`}/>)}
        {drawn.map(c => <path key={c.compound} className={cls(c.compound)} d={`M${x(0)} ${y(0)}L${x(c.to)} ${y(c.rate_s * c.to)}`} stroke="var(--compound)" strokeWidth="4" strokeLinecap="round" fill="none"/>)}
        <g><rect x={x(at) - .75} y={g.top - 6} width="1.5" height={g.H - g.top - g.foot + 6} className="fill-ink opacity-55"/><text x={Math.max(g.left + 34, x(at))} y={g.top - 11} textAnchor="middle" className="fill-ink font-bold tabular-nums">{at === 1 ? '1 lap old' : `${at} laps old`}</text></g>
        {dots.map(({ s, x, y, edge, label }) => <g key={s.driver.id + s.stint} className={`tint ${cls(s.compound)}`} style={colour(s.driver.team.name, year)}
          {...tip({ who: s.driver.code, side: `laps ${s.first_lap}–${s.last_lap}`, big: `${signed(s.rate_s * s.age_to, 2)} s`, say: `a lap ${s.rate_s < 0 ? 'quicker' : 'slower'} at ${count(s.age_to, 'lap')} old`, tyre: { compound: s.compound, used: s.fresh_tyre === false, text: `${s.laps} clean laps` }, rows: [['A lap of age', `${signed(s.rate_s, 3)} s`]], foot: edge ? 'Outside the scale: drawn at its edge.' : undefined })}>
          <circle cx={x} cy={y} r={g.dot} className="fill-(--series) stroke-(--compound)" strokeWidth="2.2" strokeDasharray={edge ? '2.5 2' : undefined}/>
          {label && <text x={label.x} y={label.y} textAnchor={label.end ? 'end' : 'start'} className="fill-ink font-semibold stroke-canvas [paint-order:stroke]" strokeWidth="3" strokeLinejoin="round" fontSize={g.font - .5}>{s.driver.code}</text>}</g>)}
        {drawn.map(c => at <= c.to && <circle key={'at' + c.compound} cx={x(at)} cy={y(c.rate_s * at)} r="5" className="fill-canvas stroke-ink" strokeWidth="2.5"/>)}
        {drawn.map((c, i) => { const ys = drawn.map(l => y(l.rate_s * l.to)), clash = drawn.some((l, k) => k < i && Math.abs(x(l.to) - x(c.to)) < 46 && Math.abs(ys[k] - ys[i]) < 23)
          return <g key={'n' + c.compound} className={cls(c.compound)} transform={`translate(${x(c.to) + 34} ${ys[i] + (clash ? 24 : 0)})`}><rect x="-22" y="-11" width="44" height="22" rx="11" className="fill-canvas" stroke="var(--compound)" strokeWidth="1.6"/><text y="4" textAnchor="middle" className="fill-ink font-bold" fontSize="11">{TYRE_CODES[c.compound] ?? '?'}</text></g> })}
      </svg>
    </div>
    <Method m={tyresRace} lead="Dots: where each car’s stint ended. Shaded: the 80 % range. Fuel burn and the track getting quicker are taken out." notes={[
      drawn.some(c => c.rate_s < 0) && ['Quicker with age', 'The laps on these tyres came down as they aged. That happens on a drying track, or when the track gains grip faster than the tyres wear.'],
      thin.length > 0 && ['No range', `${thin.map(c => TYRE_NAMES[c.compound] ?? c.compound).join(', ')}: fewer than three stints were measured, too few to say how far off the figure could be.`],
      none.length > 0 && ['Not measured', `${none.map(c => TYRE_NAMES[c.compound] ?? c.compound).join(', ')}: no stint was long enough to be measured on its own.`]]}/>
  </Card>
}
