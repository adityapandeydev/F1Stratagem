import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Frame, by, type Picture, type Shape } from '../share/Picture'
import { CATS, chipStyle, code, step, two, whole, type CardStats, type FieldRow, type Scores } from './RatingsViews'

/** A driver's rating: the overall large, the seven categories as bars. */
export function ratingPicture({ name, team, year, overall, rank, of, scores, stats, strong, weak, when }: {
  name: string; team: string; year: number; overall: number | null; rank: number; of: number; scores: Scores; stats: CardStats
  strong: string | null; weak: string | null; when: string[] }): Picture {
  const parts = name.split(' '), last = parts.pop(), race = when.length > 1 && /Round/.test(when[0])
  return { title: name, draw: shape => {
    const who = <div className="flex items-center" style={{ gap: by(shape, 24, 24, 34) }}>
      <div className="relative flex-none text-white [background:linear-gradient(160deg,var(--series),color-mix(in_srgb,var(--series)_62%,#000))]" style={{ width: by(shape, 118, 118, 170), height: by(shape, 132, 132, 190), borderRadius: by(shape, 24, 24, 34) }}>
        <small className="absolute left-[13%] top-[9%] font-[750] tracking-[.04em]" style={{ fontSize: by(shape, 19, 19, 27) }}>{code(name)}</small>
        <b className="absolute right-[13%] bottom-[5%] font-[780] leading-none" style={{ fontSize: by(shape, 60, 60, 88) }}>{rank}</b></div>
      <div className="sp-title">{parts.join(' ')}<br/>{last}</div></div>
    const figure = <div><div className="sp-thin -ml-[.05em]" style={{ fontSize: by(shape, 190, 250, 270) }}>{overall == null ? '–' : two(overall)}</div>
      <div className="sp-sub">{rank === 1 ? `Best ${race ? 'drive of the race' : 'of the season'}` : `No. ${rank} of ${of}`}, out of 10</div></div>
    const bars = <div className="sp-bars">{CATS.map(([k, label]) => <div key={k} className="sp-bar" style={{ '--v': `${Math.min(100, (scores[k] ?? 0) / 1.2)}%`, ...(k === strong ? { '--c': 'var(--series)' } : k === weak ? { '--c': 'var(--weak)' } : {}) } as object}>
      {label}<b className="font-bold">{whole(scores[k])}</b><i/></div>)}</div>
    return <Frame shape={shape} team={colour(team, year)} when={when} line="90 is what the car was good for; more is beyond it."
      mid={TONES + ' ' + by(shape, 'grid-cols-[minmax(0,1fr)_470px]', 'grid-rows-[auto_minmax(0,1fr)]', 'grid-rows-[auto_auto_minmax(0,1fr)_auto]')}>
      {shape === 'Wide' ? <div className="grid content-between">{who}{figure}</div> : shape === 'Square' ? <div className="flex justify-between items-center">{who}<div className="text-right">{figure}</div></div> : <>{who}{figure}</>}
      {bars}
      {shape === 'Story' && <div className="sp-facts">{stats.map(s => <span key={s.label}><b>{s.value}</b>{s.label}</span>)}</div>}
    </Frame>
  } }
}

/** The site's two colours of the ratings, also where a picture is drawn. */
const TONES = '[--chip:#6f78ff] [--weak:#ff9f0a] light:[--chip:#4f58e6] light:[--weak:#d97706]'
const SHORT = { qualifying: 'QUA', race_pace: 'PACE', racecraft: 'CRAFT', consistency: 'CONS', result: 'RES', overtaking: 'OVT', defending: 'DEF' }
/** "Andrea Kimi Antonelli" is too long beside seven scores. */
const shorter = (name: string) => { const w = name.split(' '); return name.length > 18 && w.length > 2 ? w.slice(1).join(' ') : name }

/** Every driver with the overall and the seven categories, in two pages or all on one. */
export function fieldPicture({ rows, year, when, range }: { rows: FieldRow[]; year: number; when: string[]; range: [number, number] }): Picture | undefined {
  const n = rows.length, half = Math.ceil(n / 2), first = `1–${half}`, rest = `${half + 1}–${n}`, all = `All ${n}`
  if (!n) return undefined
  const split = n > 12, [lo, hi] = range
  const draw = (shape: Shape, page: string) => {
    const one = split && page === all, from = page === rest ? half : 0, list = !split || one ? rows : rows.slice(from, from + half)
    const chips = !one && shape !== 'Story', two_ = one && shape !== 'Story'
    const f = one ? by(shape, 17, 21, 30) : by(shape, 17, 25, 33), team = shape === 'Story' || (shape === 'Wide')
    const cols = chips ? '1.5em minmax(0,1fr) 2.9em repeat(7,2.35em)' : '1.5em minmax(0,1fr) 2.9em', gap = chips ? '.42em' : '.5em'
    const row = (r: FieldRow) => { const i = rows.indexOf(r)
      return <div key={r.id} className="tint grid items-center" style={{ ...colour(r.team, year), gridTemplateColumns: cols, gap, padding: `0 ${f * .6}px`, borderRadius: f * .55, background: i === 0 && r.overall != null ? 'color-mix(in srgb,var(--series) 34%,transparent)' : 'var(--surface)' }}>
        <span className="text-quiet">{i + 1}</span>
        <span className="flex items-center gap-[.5em] min-w-0 whitespace-nowrap"><i className="flex-none w-[.2em] h-[1.25em] rounded-[3px] bg-(color:--series)"/><b className="font-[680] truncate">{shorter(r.name)}</b>
          {team && !(two_ && shorter(r.name).length > 17) && <small className="text-[.72em] text-muted">{teamDisplayName(r.team, year)}</small>}</span>
        <b className="text-right leading-none tracking-[-.04em]" style={r.overall == null ? { fontSize: '.8em', fontWeight: 650 } : { fontSize: '1.42em', fontWeight: 300 }}>{r.overall == null ? r.status ? 'DNF' : '–' : two(r.overall)}</b>
        {chips && CATS.map(([k]) => { const v = r.scores[k]
          return v == null || r.overall == null ? <span key={k} className="text-center text-quiet">–</span>
            : <span key={k} className={`rt-chip grid place-items-center [&&]:min-w-0 [&&]:p-0 h-[2.1em] [&&]:rounded-[.5em] ${step(v, lo, hi) > .55 ? 'text-white' : ''}`} style={{ ...chipStyle(step(v, lo, hi)), fontSize: f * .72 }}>{whole(v)}</span> })}
      </div> }
    const stack = (xs: FieldRow[], of: number) => <div className="grid min-h-0" style={{ gridTemplateRows: `${chips ? 'auto ' : ''}repeat(${of},minmax(0,1fr))`, gap: one ? 4 : by(shape, 3, 6, 10), fontSize: f }}>
      {chips && <div className="grid text-quiet font-bold tracking-[.06em]" style={{ gridTemplateColumns: cols, gap, padding: `0 ${f * .6}px` }}><span/><span/><small className="text-[.5em] text-right">OVERALL</small>{CATS.map(([k]) => <small key={k} className="text-[.5em] text-center">{SHORT[k]}</small>)}</div>}
      {xs.map(row)}</div>
    return <Frame shape={shape} team={colour(rows[0].team, year)} when={when} line="Out of 10. What each driver did with the car they had."
      mid={`${TONES} grid-rows-[auto_minmax(0,1fr)]`} style={{ gap: by(shape, 10, 22, 40), padding: by(shape, '10px 0 12px', '30px 0 24px', '50px 0 34px') }}>
      <div className="flex justify-between items-end"><div className="sp-title" style={shape === 'Wide' ? { fontSize: 42 } : undefined}>Driver ratings</div>
        {split && <span className="sp-tag mb-[.2em]">{one ? `All ${n}` : `${from + 1} – ${from + list.length} of ${n}`}</span>}</div>
      {two_ ? <div className="grid grid-cols-2 gap-6.5">{stack(list.slice(0, half), half)}{stack(list.slice(half), half)}</div> : stack(list, list.length)}
    </Frame>
  }
  return { title: 'Driver ratings', shape: 'Square', draw,
    pages: split ? { label: 'Drivers', options: [first, rest, all], together: [first, rest], save: 'Save both pages' } : undefined }
}
