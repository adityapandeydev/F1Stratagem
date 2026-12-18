import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link, useLocation } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { otherPoints } from '../methods/history'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import type { PointsSystems, TitleChange, TitleDriver } from '../api/types/points-systems'
import type { PointsEntry, PointsSystem, PointsTable, SeasonPointsSystems } from '../api/types/season-points-systems'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'

const LEAD = 'The same results with other points. Drivers would have raced differently for them.'
const TODAY = '2010'
const bar = 'flex-none w-1 h-4.25 rounded-[3px] bg-(color:--series)'
const h3 = 'mb-3 text-[14.5px] font-[650]'
const h3Small = 'ml-2 text-muted text-[12.5px] font-[450]'
const small = 'text-muted text-[11.5px] tabular-nums'

/** Points with halves as ½ and other fractions (a shared fastest lap) to two decimals. */
const pts = (v: number) => { const whole = Math.trunc(v), rest = Math.abs(v - whole)
  return rest < .005 ? String(whole) : Math.abs(rest - .5) < .005 ? (whole || '') + '½' : v.toFixed(2) }
const scale = (s: PointsSystem) => s.points.join('-') + (s.fastest_lap ? ' + fastest lap' : '')
const under = (t: PointsTable) => t.system.id === TODAY ? "today's points" : `${t.system.label} points`

/** A season's drivers' championship under every era's points system, each with its whole rulebook; the season's own era is the
 *  championship as it was. Opens on the first system that changes the champion. */
export function SeasonPoints({ year }: { year: number }) {
  const state = useApi(signal => getJson<SeasonPointsSystems>(`/api/v1/seasons/${year}/points-systems`, signal), [year])
  const { hash } = useLocation()
  const asked = /^#points(?:-(\d{4}))?$/.exec(hash)  // a title in the Seasons list opens its season here, on the same system
  const [picked, setPicked] = useState(asked?.[1] ?? '')
  const box = useRef<HTMLDivElement>(null)
  const ready = state.status === 'ok'
  // the parts of the page above load in their own time and push the card down: hold it in view until the reader moves
  useEffect(() => {
    if (!ready || !hash.startsWith('#points')) return
    const bring = () => box.current?.scrollIntoView({ block: 'start' })
    const watch = new ResizeObserver(bring), moves = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const
    const stop = () => { watch.disconnect(); clearTimeout(timer); moves.forEach(m => removeEventListener(m, stop)) }
    const timer = setTimeout(stop, 4000)
    moves.forEach(m => addEventListener(m, stop, { passive: true }))
    bring(); watch.observe(document.body)
    return stop
  }, [ready, hash])
  if (state.status !== 'ok') return null
  const d = state.data
  const own = d.systems.find(t => t.own)!, real = own.entries[0]
  const others = d.systems.filter(t => !t.own)
  const t = d.systems.find(x => x.system.id === picked) ?? others.find(x => x.entries[0].driver.id !== real.driver.id) ?? others[0]
  // the team's colour for its best-placed driver of the season, lighter shades for the others
  const step = (e: PointsEntry) => own.entries.filter(x => x.team.id === e.team.id && (x.official ?? 99) < (e.official ?? 99)).length
  const tint = (e: PointsEntry) => colour(e.team.name, year, step(e))
  const first = t.entries[0], changed = first.driver.id !== real.driver.id
  const title = t.own ? `${year} as it was: ${first.family}` : `${year} under ${under(t)}: ${first.family}${changed ? `, not ${real.family}` : d.finished ? ' all the same' : ' still leads'}`
  const notes: (Note | false)[] = [
    !d.finished && ['The season is not over', `The tables run to round ${d.rounds[d.rounds.length - 1].round}.`],
    d.excluded.length > 0 && ['Excluded', `${d.excluded.map(x => x.name).join(', ')} was excluded from this championship, and stays excluded under every system.`],
    d.shared_cars && ['Shared cars', "Drivers shared cars this season. From 1958 a shared car scored for nobody, so under the later systems those results are worth nothing, which can decide the title."],
    d.half_points && ['A race at half points', "It stays at half; today's system uses its own points for a shortened race instead."],
  ]
  return <div ref={box} id="points" className="scroll-mt-20"><Card className="champ-full" eyebrow="Other points systems" title={title} table={sheet(t.entries, { Place: e => e.position, Driver: e => e.driver.name, Team: e => teamDisplayName(e.team.name, year), [`Points, ${t.system.label}`]: e => e.points, Wins: e => e.wins, 'Place as it was': e => e.official })}>
    <div className="gap-2.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] upto-900:grid-cols-2 upto-900:[&>:last-child:nth-child(odd)]:col-span-2" role="group" aria-label="Points system" style={{ '--n': d.systems.length } as CSSProperties}>
      {d.systems.map(x => { const a = x.entries[0], other = a.driver.id !== real.driver.id
        return <button type="button" key={x.system.id} aria-pressed={x === t} onClick={() => setPicked(x.system.id)}
          className="px-3.5 pt-3.5 pb-3.25 gap-0.75 grid content-start min-w-0 rounded-2xl border border-line bg-surface text-left transition-[background,border-color] duration-200 hover:bg-surface-hover aria-pressed:bg-surface-hover aria-pressed:border-ink">
          <b className="text-[13px] font-[650]">{x.system.label}</b>
          <small className={`${small} truncate`} {...tip({ who: x.system.label, text: scale(x.system) })}>{scale(x.system)}</small>
          <small className={small}>{x.counting}</small>
          <strong className="tint mt-2.5 gap-2 flex items-center min-w-0 text-[17px] font-bold" style={tint(a)}><i className={bar}/><span className="truncate">{a.family}</span></strong>
          <small className={small}>{pts(a.points)} to {pts(x.entries[1].points)}</small>
          <em className={`mt-1.5 px-2 py-0.5 justify-self-start rounded-[99px] text-[11px] font-[650] not-italic ${other ? 'bg-[#f2a900] text-[#16120a]' : 'bg-surface-2 text-muted'}`}>
            {x.own ? (d.finished ? `as it was in ${year}` : 'as it is') : other ? (d.finished ? 'new champion' : 'new leader') : d.finished ? 'same champion' : 'same leader'}</em>
        </button> })}
    </div>
    <div className="mt-7 gap-11 grid grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] upto-1000:grid-cols-[minmax(0,1fr)] upto-1000:gap-8">
      <Drivers key={year} t={t} tint={tint}/>
      <Duel d={d} t={t} tint={tint}/>
    </div>
    <Method m={otherPoints} lead={LEAD} notes={notes}/>
  </Card></div>
}

const row = 'gap-3 grid grid-cols-[22px_minmax(0,170px)_minmax(0,1fr)_56px_84px] items-center tabular-nums upto-560:grid-cols-[20px_minmax(0,1fr)_52px_76px] upto-560:gap-2'

/** The table under the chosen system, with each driver's place as it was. */
function Drivers({ t, tint }: { t: PointsTable; tint: (e: PointsEntry) => CSSProperties }) {
  const [all, setAll] = useState(false)
  const top = Math.max(1, t.entries[0].points), shown = all ? t.entries : t.entries.slice(0, 10)
  return <section>
    <h3 className={h3}>Drivers {t.own ? 'as it was' : `under ${under(t)}`}<small className={h3Small}>{t.counting === 'every race' ? 'every race counted' : `${t.counting} results counted`}</small></h3>
    <div className={`${row} min-h-6.5 text-muted text-[10.5px] font-bold tracking-[.08em] uppercase`}><span/><span>Driver</span><span className="upto-560:hidden"/><span className="text-right">Points</span><span className="text-right whitespace-nowrap">As it was</span></div>
    <ol>{shown.map(e => { const move = e.position != null && e.official != null ? e.official - e.position : 0
      return <li key={e.driver.id} className={`tint ${row} min-h-9 border-t border-t-line text-[13.5px]`} style={tint(e)} {...tip(e.gross - e.points > .005 && { who: e.driver.name, rows: [['Scored', pts(e.gross)], ['Dropped', pts(e.gross - e.points)]] })}>
        <span className="text-muted">{e.position ?? '–'}</span>
        <span className="gap-2.25 flex items-center min-w-0 font-[650]"><i className={bar}/><span className="truncate">{e.driver.name}</span></span>
        <span className="rounded-md h-2.25 bg-surface-2 upto-560:hidden"><i className="rounded-md block h-full bg-(color:--series) transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${e.points / top * 100}%` }}/></span>
        <b className="text-right">{pts(e.points)}</b>
        <span className="text-right text-muted">{e.position == null ? 'excluded' : t.own ? '–' : e.official == null ? '–' : move === 0 ? 'same'
          : <><b className={move > 0 ? 'text-[#2fae6a]' : 'text-[#e5555a]'}>{move > 0 ? '▲' : '▼'}{Math.abs(move)}</b> was {e.official}</>}</span>
      </li> })}</ol>
    {t.entries.length > 10 && <button type="button" className="mt-3 px-3.5 py-1.5 rounded-[99px] border border-line bg-surface text-muted text-[12.5px] font-semibold transition-[color,background] duration-200 hover:bg-surface-hover hover:text-ink"
      aria-expanded={all} onClick={() => setAll(v => !v)}>{all ? 'First 10 only' : `All ${t.entries.length} drivers`}</button>}
  </section>
}

const W = 620, H = 230, L = 36, R = 10, TOP = 20, BOTTOM = 28

/** The first driver of the table against the real champion (or the runner-up): the points between them after each race, and
 *  what their seasons were worth. */
function Duel({ d, t, tint }: { d: SeasonPointsSystems; t: PointsTable; tint: (e: PointsEntry) => CSSProperties }) {
  const a = t.entries[0], b = t.entries.find(e => e.driver.id === t.rival)
  if (!b) return null
  const n = t.gaps.length, high = Math.max(0, ...t.gaps), low = Math.min(0, ...t.gaps), room = (high - low || 1) * .12
  const hi = high + room, lo = low - room
  const x = (i: number) => n < 2 ? (L + W - R) / 2 : L + i * (W - L - R) / (n - 1), y = (v: number) => TOP + (hi - v) / (hi - lo) * (H - TOP - BOTTOM), zero = y(0)
  const line = t.gaps.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const area = `${line}L${x(n - 1)},${zero}L${x(0)},${zero}Z`
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find(s => (hi - lo) / s <= 5) ?? 500
  const ticks = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v)
  const last = t.gaps[n - 1], crowded = n > 18
  const id = `duel-${d.season}`
  const side = (e: PointsEntry, clip: string, fill: number) => <g className="tint" style={tint(e)} clipPath={`url(#${id}-${clip})`}>
    <path d={area} fill="var(--series)" opacity={fill}/><path d={line} fill="none" stroke="var(--series)" strokeWidth="2.4" strokeLinejoin="round"/></g>
  const label = 'fill-(color:--series) text-[12.5px] font-bold'
  const dropped = t.counting !== 'every race'
  const rows: [string, number, number][] = [['Wins', a.wins, b.wins], ['Second places', a.seconds, b.seconds],
    ...(dropped ? [['Points scored', a.gross, b.gross], [`Dropped (${t.counting} count)`, a.points - a.gross, b.points - b.gross]] as [string, number, number][] : []),
    [dropped ? 'Points counted' : 'Points', a.points, b.points]]
  const cell = (v: number, best: boolean) => <span className={`text-right ${best ? 'font-[750]' : 'text-muted'}`}>{v < 0 ? '−' + pts(-v) : pts(v)}</span>
  const cols = 'py-2 grid grid-cols-[minmax(0,1fr)_112px_112px] text-[13.5px] tabular-nums upto-560:grid-cols-[minmax(0,1fr)_84px_84px]'
  return <section>
    <h3 className={h3}>{a.family} against {b.family}, race by race<small className={h3Small}>points between them</small></h3>
    <svg className="block w-full h-auto overflow-visible" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${a.family} ${last >= 0 ? 'ahead by' : 'behind by'} ${pts(Math.abs(last))} points after the last race`}>
      <defs><clipPath id={`${id}-up`}><rect x="0" y="-20" width={W} height={zero + 20}/></clipPath><clipPath id={`${id}-down`}><rect x="0" y={zero} width={W} height={H}/></clipPath></defs>
      {ticks.map(v => <g key={v}><line x1={L} x2={W - R + 6} y1={y(v)} y2={y(v)} className={v === 0 ? 'stroke-muted' : 'stroke-line'} strokeOpacity={v === 0 ? .7 : 1}/>
        <text x={L - 8} y={y(v) + 4} textAnchor="end" className="fill-muted text-[11px]">{Math.abs(v)}</text></g>)}
      {side(a, 'up', .2)}{low < 0 && side(b, 'down', .35)}
      <g className="tint" style={tint(a)}><text x={L + 8} y={zero - 7} className={label}>{a.family} ahead</text></g>
      {low < 0 && <g className="tint" style={tint(b)}><text x={L + 8} y={zero + 17} className={label}>{b.family} ahead</text></g>}
      {t.gaps.map((v, i) => <g key={i} className="tint" style={tint(v < 0 ? b : a)}><circle cx={x(i)} cy={y(v)} r="3" fill="var(--series)"/>
        <circle cx={x(i)} cy={y(v)} r="12" fill="transparent" {...tip({ who: d.rounds[i].name, big: v === 0 ? 'Level' : pts(Math.abs(v)), say: v === 0 ? undefined : `${(v < 0 ? b : a).family} ahead` })}/></g>)}
      {d.rounds.map((r, i) => (!crowded || i % 2 === 0) && <text key={r.round} x={x(i)} y={H - 4} textAnchor="middle" className="fill-muted text-[9.5px]">{r.code}</text>)}
      <text x={x(n - 1)} y={y(last) - 10} textAnchor="end" className="fill-ink text-[12.5px] font-bold">{last === 0 ? 'level' : `+${pts(Math.abs(last))}`}</text>
    </svg>
    <div className="mt-5">
      <div className={`${cols} text-[12px] font-[650]`}><span/>{[a, b].map(e => <span key={e.driver.id} className="tint gap-2 flex items-center justify-end min-w-0" style={tint(e)}><i className={bar}/><span className="truncate">{e.family}</span></span>)}</div>
      {rows.map(([name, p, q]) => <div key={name} className={`${cols} border-t border-t-line`}><span className="text-muted">{name}</span>{cell(p, p > q)}{cell(q, q > p)}</div>)}
    </div>
  </section>
}

/** On the Seasons list: every drivers' title another era's rules would give to someone else. */
export function TitlesCard() {
  const state = useApi(signal => getJson<PointsSystems>('/api/v1/history/points-systems', signal), [])
  const [label, setLabel] = useState('')
  if (state.status !== 'ok') return null
  const { seasons, systems } = state.data
  const s = systems.find(x => x.system.label === label) ?? systems[0]
  const changed = new Set(s.changes.map(c => c.season)), y0 = seasons[0], n = seasons.length
  const count = s.system.of ? `the best ${s.system.best} of ${s.system.of} results` : 'every race'
  const eraSeasons = { 2010: [2010, 9999], 2003: [2003, 2009], 1991: [1991, 2002], 1961: [1961, 1990], 1950: [1950, 1959] }[Number(s.system.id)] ?? [0, 0]
  const own = (y: number) => y >= eraSeasons[0] && y <= eraSeasons[1]
  return <Card className="champ-full upto-700:[&>.card-head]:flex-wrap" eyebrow="Other points systems" title="Titles that would change hands" table={sheet(systems.flatMap(x => x.changes.map(c => ({ x, c }))), { System: r => r.x.system.label, Season: r => r.c.season, 'Champion under it': r => r.c.champion.driver.name, 'Their points': r => r.c.champion.points, 'The real champion': r => r.c.real.driver.name, 'The real champion\'s points': r => r.c.real.points, 'Decided on wins': r => r.c.on_wins })}
    actions={<Segments label="Points system" options={systems.map(x => x.system.label)} value={s.system.label} change={setLabel}/>}>
    <p className="mb-4 text-muted text-[14px]">With <b className="text-ink font-[650]">{scale(s.system)}</b> and {count} counted, <b className="text-ink font-[650]">{s.changes.length} of {n}</b> drivers' titles go to someone else. Click one to open its season.</p>
    <div className="mb-1.5 gap-0.75 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] upto-700:gap-px" style={{ '--n': n } as CSSProperties} aria-hidden="true">
      {seasons.map(y => <i key={y} {...tip({ who: String(y), text: own(y) ? 'Its own era, as it was.' : changed.has(y) ? 'A new champion.' : 'The same champion.' })}
        className={`h-7.5 rounded-[3px] ${changed.has(y) ? 'bg-[#f2a900]' : own(y) ? 'bg-[color-mix(in_srgb,var(--muted)_52%,transparent)]' : 'bg-[color-mix(in_srgb,var(--muted)_22%,transparent)]'}`}/>)}</div>
    <div className="relative h-4 text-muted text-[11.5px]" aria-hidden="true">{seasons.filter(y => y % 10 === 0).map(y => <span key={y} className="absolute" style={{ left: `${(y - y0) / n * 100}%` }}>{y}</span>)}</div>
    <p className="mt-2 gap-x-5 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]">
      {[['bg-[#f2a900]', 'a new champion'], ['bg-[color-mix(in_srgb,var(--muted)_22%,transparent)]', 'the same champion'], ['bg-[color-mix(in_srgb,var(--muted)_52%,transparent)]', 'its own era, as it was']].map(([c, text]) =>
        <span key={text} className="gap-2 inline-flex items-center"><i className={`size-2.5 rounded-[3px] ${c}`}/>{text}</span>)}</p>
    <ol className="mt-4.5 gap-2.5 grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))]">{s.changes.map(c => <li key={c.season}><Title c={c} system={s.system.id}/></li>)}</ol>
    <Method m={otherPoints} lead={LEAD} notes={[changed.has(1956) && ['1956', "Fangio won the title partly in cars he took over from teammates. From 1958 a shared car scored for nobody, so under the later systems he loses those points."]]}/>
  </Card>
}

function Title({ c, system }: { c: TitleChange; system: string }) {
  const who = (d: TitleDriver, real: boolean) => <span className={`tint gap-2.25 flex items-center min-w-0 ${real ? 'text-muted text-[12.5px] font-medium' : 'text-[14.5px] font-[650]'}`} style={colour(d.team.name, c.season)}>
    <i className={`${bar} ${real ? 'opacity-45' : ''}`}/><span className="truncate">{real && 'not '}{d.driver.name}</span></span>
  return <Link to={`/history/seasons/${c.season}#points-${system}`} className="px-4 py-3.25 gap-x-3 gap-y-1 grid grid-cols-[62px_minmax(0,1fr)_auto] items-center rounded-2xl border border-line bg-surface transition-[border-color,background] duration-200 hover:bg-surface-hover hover:border-muted">
    <b className="row-span-2 text-[23px] font-[760] tracking-[-.03em]">{c.season}</b>
    {who(c.champion, false)}<span className="text-right text-[13.5px] font-bold tabular-nums">{pts(c.champion.points)}</span>
    {who(c.real, true)}<span className="text-right text-muted text-[12.5px] tabular-nums">{pts(c.real.points)}{c.on_wins && ' · on wins'}</span>
  </Link>
}
