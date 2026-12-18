import { useState, type ReactNode } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { runs, TEAM_TONE } from '../analysis/picked'
import { careerYears } from '../methods/history'
import type { Career, CareerSeason } from '../api/types/career'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

/* A driver's career, year by year: their speed against the other drivers of each season, beside a typical career. Every figure
   comes from the API. */

const VIEWS = ['Year by year', 'Table'] as const
type Measured = CareerSeason & { gap: NonNullable<CareerSeason['gap']> }
const measured = (s: CareerSeason): s is Measured => !!s.gap
const ord = (n: number) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
const signed = (v: number, digits = 2) => { const t = Math.abs(v).toFixed(digits); return (Number(t) === 0 ? '' : v > 0 ? '+' : '−') + t + ' %' }

export function CareerCard({ id, session }: { id: string; session: 'qualifying' | 'race' }) {
  const state = useApi(signal => api.career(id, session, signal), [id, session])
  const [view, setView] = useState<typeof VIEWS[number]>(VIEWS[0])
  const title = 'Their career, year by year'
  if (state.status === 'loading') return <Card title={title}><Loading shape="lines"/></Card>
  if (state.status === 'error') return <Card title={title}>{state.error.status === 404 ? <Empty>This career is not measured yet.</Empty> : <ErrorState message="The career could not be loaded." retry={() => location.reload()}/>}</Card>
  const d = state.data, known = d.seasons.filter(measured)
  const head = { eyebrow: `Every season against the drivers of that season · ${session === 'race' ? 'race pace' : 'qualifying'}`, title, className: 'upto-700:[&>.card-head]:flex-wrap upto-700:[&_.card-actions]:flex-wrap' }
  // the reasons, each with its seasons
  const why = [...d.seasons.reduce((m, s) => s.reason ? m.set(s.reason, [...(m.get(s.reason) ?? []), s.season]) : m, new Map<string, number[]>())]
  const notes = [
    ['Their best years', `One driver's best years are only known to within about ${session === 'race' ? 'five' : 'three'} years: read "could be anywhere from".`] as const,
    known.length > 0 && d.seasons.some(s => !s.typical) && ['A typical career', 'Drawn from 1980 and up to the 19th year in F1. Before and after that there are too few long careers to place it.'] as const,
    session === 'qualifying' && d.seasons[0]?.season < 1996 && ['Before 1996', "There is no weather record, so every Grand Prix counts, and each gap comes from the drivers' best times of the weekend."] as const,
    ...why.map(([text, ys]) => [runs(ys), text + (text.startsWith('There') ? '' : ' A season needs five.')] as const)]
  if (!known.length) return <Card {...head}><Empty>{why.length === 1 ? why[0][0] : 'No season has five counted comparisons with a teammate.'}</Empty><Method m={careerYears} notes={notes.slice(1)}/></Card>
  const tenth = known.find(s => s.year === 10), s = tenth ?? known[known.length - 1], best = d.best
  return <Card {...head} table={sheet(d.seasons, { Season: s => s.season, 'Year in F1': s => s.year, Team: s => teamDisplayName(s.team.name, s.season), 'Against the drivers of that season (%)': s => s.gap?.pct, '80 % range from (%)': s => s.gap?.lo, 'to (%)': s => s.gap?.hi, 'A typical driver that year (%)': s => s.typical?.pct, 'Comparisons with teammates': s => s.comparisons, 'Why it is not measured': s => s.gap ? null : s.reason })} actions={<Segments label="View" options={VIEWS} value={view} change={setView}/>}>
    <div className="gap-3.5 grid grid-cols-3 mb-4 upto-900:grid-cols-1">
      <Tile label="At their best" big={best ? `Years ${best.first_year}–${best.last_year}` : '–'}>{best ? <>{best.first} to {best.last} · could be anywhere from year {best.year_lo} to {best.year_hi}</>
        : 'Too little to say: it takes four measured seasons, three of them close together, and 40 comparisons with teammates.'}</Tile>
      <Tile label="A typical driver" big={`Year ${d.typical.at}`}>is at their best in their {ord(d.typical.at)} year in F1 · could be the {ord(d.typical.lo)} to the {ord(d.typical.hi)}</Tile>
      <Tile label={tenth ? 'In their 10th year' : `In ${s.season}, their ${ord(s.year)} year`} big={signed(s.gap.pct)}>
        {s.gap.pct >= 0 ? 'quicker' : 'slower'} than the average driver of {s.season}{s.typical && <> · a typical driver: {signed(s.typical.pct)}</>}</Tile>
    </div>
    {view === VIEWS[0] ? <Chart d={d} known={known}/> : <Table d={d}/>}
    <Method m={careerYears} lead="Speed against the other drivers of each season, not results." notes={notes}/>
  </Card>
}

const Tile = ({ label, big, children }: { label: string; big: string; children: ReactNode }) => <div className="px-5 py-4.25 gap-0.75 grid content-start rounded-[18px] border border-line bg-surface-2">
  <small className="text-muted text-[10.5px] font-bold tracking-[.12em] uppercase">{label}</small>
  <b data-figure="" className="text-[34px] font-light tracking-[-.03em] leading-[1.15]">{big}</b><span className="text-muted text-[12.5px] leading-[1.45]">{children}</span></div>

/** Seasons in a row, split where `cut` says a new run starts. */
const split = <S extends CareerSeason>(list: S[], cut: (a: S, b: S) => boolean) => list.reduce<S[][]>((r, s) => {
  const l = r[r.length - 1]
  if (l && !cut(l[l.length - 1], s)) l.push(s); else r.push([s])
  return r
}, [])
const apart = (a: CareerSeason, b: CareerSeason) => b.season > a.season + 1

function Chart({ d, known }: { d: Career; known: Measured[] }) {
  const all = d.seasons, first = all[0].season, last = all[all.length - 1].season
  const W = 1240, H = 400, L = 62, R = 24, T = 34, B = 96, room = (W - L - R - 40) / Math.max(1, last - first), step = Math.min(room, 110)
  const X = (y: number) => L + 20 + (W - L - R - 40 - step * (last - first)) / 2 + (y - first) * step
  const typical = all.filter(s => s.typical), shown = [...known.flatMap(s => [s.gap.lo, s.gap.hi]), ...typical.flatMap(s => [s.typical!.lo, s.typical!.hi]), 0]
  const lo = Math.min(...shown), hi = Math.max(...shown), tick = [.1, .2, .5, 1, 2].find(t => (hi - lo) / t <= 6) ?? 5, pad = (hi - lo) * .06
  const Y = (v: number) => T + (hi + pad - v) / (hi - lo + 2 * pad) * (H - T - B)
  const ticks = []; for (let i = Math.ceil((lo - pad) / tick); i * tick <= hi + pad; i++) ticks.push(i * tick)
  const line = (p: [number, number][]) => 'M' + p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')
  const band = (p: [x: number, hi: number, lo: number][]) => line([...p.map(([x, a]) => [x, a] as [number, number]), ...[...p].reverse().map(([x, , b]) => [x, b] as [number, number])]) + 'Z'
  const runsKnown = split(known, apart), usual = split(typical, apart), longest = [...usual].sort((a, b) => b.length - a.length)[0]
  const inBest = (s: CareerSeason) => !!d.best && s.season >= d.best.first && s.season <= d.best.last
  const peak = [...(d.best ? known.filter(inBest) : known)].sort((a, b) => b.gap.pct - a.gap.pct)[0]
  const teams = split(all, (a, b) => apart(a, b) || a.team.id !== b.team.id), half = Math.min(step / 2, 24), mid = d.best ? (X(d.best.first) + X(d.best.last)) / 2 : 0
  const name = (s: CareerSeason) => teamDisplayName(s.team.name, s.season)
  return <>
    <div className="upto-900:overflow-x-auto [overscroll-behavior-x:contain]">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="upto-900:min-w-210 [&_text]:fill-muted [&_text]:text-[11.5px]" role="img" aria-label={`${d.driver.name} against the average driver of each season, ${first} to ${last}`}>
        {d.best && <><rect x={X(d.best.first) - half} y={T - 22} width={X(d.best.last) - X(d.best.first) + 2 * half} height={H - T - B + 22} rx="12" fill="#f2a900" opacity=".1"/>
          <text x={Math.max(L + 70, Math.min(W - 80, mid))} y={T - 6} textAnchor="middle" className="[&&]:fill-[#b87900] [:root:not([data-theme=light])_&&]:fill-[#f2a900] font-bold">their best three seasons</text></>}
        {ticks.map(v => { const zero = Math.abs(v) < 1e-9
          return <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className={zero ? 'stroke-muted' : 'stroke-line'} strokeOpacity={zero ? .6 : 1}/><text x={L - 9} y={Y(v) + 4} textAnchor="end">{zero ? 'average' : signed(v, 1)}</text></g> })}
        {usual.map(run => <g key={run[0].season}>
          <path d={band(run.map(s => [X(s.season), Y(s.typical!.hi), Y(s.typical!.lo)]))} className="fill-muted" opacity=".14"/>
          <path d={line(run.map(s => [X(s.season), Y(s.typical!.pct)]))} fill="none" className="stroke-muted" strokeWidth="2" strokeDasharray="6 5"/></g>)}
        {runsKnown.map(run => run.length === 1
          ? <line key={run[0].season} x1={X(run[0].season)} x2={X(run[0].season)} y1={Y(run[0].gap.hi)} y2={Y(run[0].gap.lo)} style={colour(run[0].team.name, run[0].season)} className={`${TEAM_TONE} stroke-(--c) opacity-30`} strokeWidth="9" strokeLinecap="round"/>
          : run.slice(1).map((s, i) => { const p = run[i]
            return <g key={s.season} style={colour(s.team.name, s.season)} className={TEAM_TONE}>
              <path d={band([[X(p.season), Y(p.gap.hi), Y(p.gap.lo)], [X(s.season), Y(s.gap.hi), Y(s.gap.lo)]])} className="fill-(--c)" opacity=".17"/>
              <line x1={X(p.season)} y1={Y(p.gap.pct)} x2={X(s.season)} y2={Y(s.gap.pct)} className="stroke-(--c)" strokeWidth="3" strokeLinecap="round"/></g> }))}
        {known.map(s => <circle key={s.season} cx={X(s.season)} cy={Y(s.gap.pct)} r={s === peak ? 8 : 5.5} strokeWidth="2" style={colour(s.team.name, s.season)} className={`${TEAM_TONE} fill-(--c) stroke-canvas`}/>)}
        {longest?.length > 2 && (() => { const s = longest[Math.floor(longest.length * .72)], below = !s.gap || s.gap.pct >= s.typical!.pct // the side away from the driver's line
          return <text x={X(s.season)} y={below ? Y(s.typical!.pct) + 18 : Y(s.typical!.hi) - 8} textAnchor="middle" className="font-bold [paint-order:stroke] stroke-canvas stroke-[3px]">a typical career</text> })()}
        <text x={X(peak.season)} y={Y(peak.gap.pct) - 15} textAnchor="middle" className="[&&]:fill-ink font-[650] [paint-order:stroke] stroke-canvas stroke-[3px]">{signed(peak.gap.pct)}</text>
        <text x={L - 9} y={H - B + 26} textAnchor="end">year in F1</text>
        {all.map(s => <g key={s.season}><text x={X(s.season)} y={H - B + 26} textAnchor="middle" className={s.gap ? '[&&]:fill-ink font-[650]' : 'opacity-60'}>{s.year}</text>
          <text x={X(s.season)} y={H - B + 43} textAnchor="middle" className="[&&]:text-[10.5px]">{step < 38 ? String(s.season).slice(2) : s.season}</text>
          <rect x={X(s.season) - step / 2} y={T - 10} width={step} height={H - T + 8} className="fill-transparent hover:fill-ink-5" {...tip({ who: String(s.season), side: `year ${s.year} · ${name(s)}`, ...s.gap ? { big: signed(s.gap.pct), say: 'against the average driver', range: { at: s.gap.pct, lo: s.gap.lo, hi: s.gap.hi } } : { why: s.reason ?? 'No figure for this season.' },
            foot: [s.gap && `80 % range: ${signed(s.gap.lo)} to ${signed(s.gap.hi)} · ${s.comparisons} comparisons with teammates`, s.typical && `A typical driver: ${signed(s.typical.pct)}`].filter(Boolean).join(' · ') || undefined })}/></g>)}
        {teams.map(run => { const a = X(run[0].season) - half * .7, b = X(run[run.length - 1].season) + half * .7, text = name(run[0])
          return <g key={run[0].season} style={colour(run[0].team.name, run[0].season)} className={`${TEAM_TONE} pointer-events-none`}><rect x={a} y={H - 40} width={b - a} height="8" rx="4" className="fill-(--c)"/>
            {text.length * 6.2 < b - a + step * .45 && <text x={(a + b) / 2} y={H - 15} textAnchor="middle" className="font-[650]">{text}</text>}</g> })}
      </svg>
    </div>
    <p className="gap-x-5 gap-y-2 mt-2 flex flex-wrap items-center text-muted text-[12.5px]">
      <span style={colour(peak.team.name, peak.season)} className={TEAM_TONE}><i className="mr-2 w-6 h-0.75 rounded-sm inline-block align-middle bg-(--c)"/>this driver, in the colour of their team</span>
      {typical.length > 0 && <span><i className="mr-2 w-6 inline-block align-middle border-t-2 border-dashed border-muted"/>a typical career of four seasons or more</span>}
      <span>shaded: the 80 % range</span><span>higher: quicker than the average driver of that season, car taken out</span></p>
  </>
}

function Table({ d }: { d: Career }) {
  const cols = 'px-2 py-2.25 gap-x-3.5 grid grid-cols-[56px_60px_minmax(0,1.2fr)_110px_minmax(0,1fr)_110px_110px] items-center text-[14px] tabular-nums upto-900:grid-cols-[48px_minmax(0,1fr)_84px_84px] upto-900:text-[13px]'
  const wide = 'upto-900:hidden'
  return <div>
    <div className={`${cols} text-muted text-[10.5px]! font-bold tracking-[.12em] uppercase`}><span>Season</span><span className={wide}>Year</span><span>Team</span><span className="text-right">Speed</span>
      <span className={wide}>80 % range</span><span className="text-right">Typical</span><span className={`text-right ${wide}`}>Comparisons</span></div>
    {d.seasons.map(s => { const best = d.best && s.season >= d.best.first && s.season <= d.best.last
      return <div key={s.season} style={colour(s.team.name, s.season)} className={`${TEAM_TONE} ${cols} border-t border-line ${best ? 'bg-[rgb(242_169_0/9%)]' : ''}`}>
        <b>{s.season}</b><span className={`text-muted ${wide}`}>{ord(s.year)}</span>
        <span className="gap-2.25 flex items-center min-w-0"><i className="w-1 h-4 rounded-[3px] flex-none bg-(--c)"/><span className="truncate">{teamDisplayName(s.team.name, s.season)}</span></span>
        {s.gap ? <><b className="text-right">{signed(s.gap.pct)}</b><span className={`text-muted ${wide}`}>{signed(s.gap.lo)} to {signed(s.gap.hi)}</span></>
          : <><span className="text-right text-muted">–</span><small className={`text-muted text-[12.5px] ${wide}`}>{s.reason}</small></>}
        <span className="text-right text-muted">{s.typical ? signed(s.typical.pct) : '–'}</span><span className={`text-right text-muted ${wide}`}>{s.comparisons}</span></div> })}
    <p className="mt-3 text-muted text-[12.5px]">Speed: % of lap time against the average driver of that season, car taken out; plus is quicker.{d.best && ' Shaded: their best three seasons.'}</p>
  </div>
}
