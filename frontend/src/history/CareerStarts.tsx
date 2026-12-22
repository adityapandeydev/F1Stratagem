import { useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { Count } from '../api/types/champion-driver'
import type { DriverStart } from '../api/types/driver-starts'
import { useApi } from '../api/useApi'
import { FiguresTable, raceLabel, seasonsIn, spanOf, SPANS, type SpanKey } from '../analysis/Champions'
import { TEAM_TONE, TONE, tone, type Picked } from '../analysis/picked'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { careerStarts } from '../methods/history'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { ErrorState, Loading } from '../ui/States'
import { tip } from '../ui/tip'

const GOLD = 'bg-[linear-gradient(120deg,#ffd66b,#dd9a1c)]'
/** How a start ended, best first: its word and its tile (`--c` is the team's colour). */
const ENDS: Record<string, { word: string; tile: string }> = {
  won: { word: 'Won', tile: GOLD }, podium: { word: 'Podium', tile: 'bg-(--c)' }, points: { word: 'Points', tile: 'bg-[color-mix(in_srgb,var(--c)_38%,transparent)]' },
  finished: { word: 'No points', tile: 'bg-pressed' }, disqualified: { word: 'Disqualified', tile: 'bg-pressed' }, out: { word: 'Did not finish', tile: 'shadow-[inset_0_0_0_1.3px_color-mix(in_srgb,var(--text)_22%,transparent)]' } }
const RANK = Object.keys(ENDS)
const share = (c: Count) => c.share == null ? '' : ` · ${(c.share * 100).toFixed(1)} %`

/** Every Grand Prix of a career as one tile, season by season, with the figures of the chosen seasons above it. */
export function CareerStarts({ pick, span }: { pick: Picked; span: SpanKey }) {
  const id = pick.d.driver.id, state = useApi(signal => api.driverStarts(id, signal), [id])
  const [order, setOrder] = useState<'By result' | 'In race order'>('By result'), [view, setView] = useState<'Chart' | 'Table'>('Chart')
  // the same races the other cards count
  const starts = useMemo(() => state.status === 'ok' ? state.data.starts.filter(x => x.event_key <= pick.d.as_of_event) : [], [state, pick])
  const s = spanOf(pick, span), chosen = new Set(seasonsIn(pick, span).map(x => x.season)), all = pick.d.seasons
  const big = s ? [[s.starts, 'starts', ` · in ${s.seasons} season${s.seasons === 1 ? '' : 's'}`], [s.titles, s.titles === 1 ? 'title' : 'titles', ` · ${s.team_titles} for their team${s.teams.length > 1 ? 's' : ''}`],
    [s.wins.n, 'wins', share(s.wins)], [s.podiums.n, 'podiums', share(s.podiums)], [s.poles.n, 'poles', share(s.poles)], [s.retirements.n, 'did not finish', share(s.retirements)]] as const : []
  const from = s ? [['Pole', s.pole_wins], ['Second', s.second_wins], ['Third or lower', s.back_wins]] as const : []
  return <Card eyebrow={`${pick.d.driver.name} · ${span === 'career' ? (s?.first === s?.last ? s?.first : `${s?.first} to ${s?.last}`) : SPANS[span].toLowerCase()}`} title="Every start of a career" className="upto-700:[&_.card-actions]:w-full"
    actions={<>{view === 'Chart' && <Segments label="Order" options={['By result', 'In race order'] as const} value={order} change={setOrder}/>}<Segments label="Show as" options={['Chart', 'Table'] as const} value={view} change={setView}/></>}
    table={view === 'Table' ? undefined : sheet(starts.filter(x => chosen.has(x.season)), { Season: x => x.season, Round: x => x.round, Race: x => x.race, Team: x => teamDisplayName(x.team.name, x.season), Grid: x => x.grid, Finish: x => x.position, Result: x => ENDS[x.outcome].word, Laps: x => x.laps })}>
    {view === 'Table' ? <FiguresTable picks={[pick]} span={span}/> : !s?.starts ? <p className="py-10 text-center text-muted text-[14px]">No seasons here.</p> : <>
      <div className="mt-1 mb-6 gap-x-6 gap-y-5 flex flex-wrap justify-between upto-700:grid upto-700:grid-cols-2">{big.map(([n, what, more]) => <p key={what} className="text-[13.5px] text-muted">
        <b className="block mb-1.5 text-ink text-[clamp(38px,4vw,56px)] font-[230] tracking-[-.05em] leading-none tabular-nums">{n}</b><b className="text-ink font-[680]">{what}</b>{more}</p>)}</div>
      {state.status === 'loading' ? <Loading shape="figure"/> : state.status === 'error' ? <ErrorState message="The starts could not be loaded." retry={() => location.reload()}/>
        : <Tiles starts={starts} pick={pick} chosen={chosen} byResult={order === 'By result'}/>}
      <div className="mt-5 gap-5 grid grid-cols-[1.25fr_1fr] upto-900:grid-cols-1">
        <section className="px-5 py-4.5 rounded-[20px] border border-line bg-surface-2"><h3 className="mb-3 text-[15px] font-[680]">How often they won from each place on the grid</h3>
          {from.map(([what, c]) => <div key={what} className="h-9.5 gap-3.5 grid grid-cols-[108px_minmax(0,1fr)_126px] items-center text-[13.5px] upto-700:grid-cols-[84px_minmax(0,1fr)_104px] upto-700:gap-2"><b className="font-[650]">{what}</b>
            <span className="h-3 rounded-[4px] bg-ink-5 overflow-hidden"><i className={`${TONE} block h-full rounded-[4px] bg-(--c)`} style={{ ...tone(pick), width: `${(c.share ?? 0) * 100}%` }}/></span>
            <span className="text-right text-muted tabular-nums"><b className="text-ink font-[680]">{c.share == null ? '–' : `${(c.share * 100).toFixed(1)} %`}</b> · {c.n} of {c.of}</span></div>)}</section>
        <section className="px-5 py-4.5 rounded-[20px] border border-line bg-surface-2"><h3 className="mb-3.5 flex justify-between text-[15px] font-[680]">Seasons in the quickest car<span className="text-muted font-medium">{s.fastest_car.of ? `${s.fastest_car.n} of ${s.fastest_car.of}` : 'not measured'}</span></h3>
          <div className="gap-1 grid" style={{ gridTemplateColumns: `repeat(${all.length}, minmax(0, 1fr))` }}>{all.map(x => { const k = x.car?.rank
            return <i key={x.season} className={`h-9 rounded-lg max-w-12 ${k === 1 ? GOLD : k ? 'bg-ink-5' : 'shadow-[inset_0_0_0_1.3px_var(--line)]'} ${chosen.has(x.season) ? '' : 'opacity-25'}`}
              {...tip(k ? { who: teamDisplayName(x.team.name, x.season), side: String(x.season), big: k === 1 ? 'The quickest car' : `${x.car!.gap.pct.toFixed(2)} %`, say: k === 1 ? undefined : 'to the quickest car' } : { who: `${teamDisplayName(x.team.name, x.season)} ${x.season}`, why: x.car_why ?? 'The car was not ranked.' })}/> })}</div>
          <p className="mt-3.5 text-muted text-[13.5px] leading-normal">{s.avg_gap_pct == null ? 'No ranked car in these seasons.' : <>On average their car was <b className="text-ink font-[650]">{s.avg_gap_pct.toFixed(2)} %</b> off the quickest one on {pick.d.session === 'race' ? 'race' : 'one-lap'} pace{pick.d.basis === 'car' ? ', with the drivers taken out' : ', as driven'}.</>}</p></section>
      </div></>}
    <Method m={careerStarts} lead={view === 'Chart' ? 'One tile is one Grand Prix: press it to open the result.' : undefined} notes={[
      all[all.length - 1]?.season === Number(pick.d.as_of_event.slice(0, 4)) && ['Still racing', `Counted to ${raceLabel(pick.d.as_of_event)}, the latest race measured.`],
      starts.some(x => x.outcome === 'disqualified') && ['Disqualified', 'Drawn as a start without points; the result is named when you point at it.']]}/>
  </Card>
}

function Tiles({ starts, pick, chosen, byResult }: { starts: DriverStart[]; pick: Picked; chosen: Set<number>; byResult: boolean }) {
  const cols = pick.d.seasons.map(x => { const list = starts.filter(r => r.season === x.season)
    return { x, list: byResult ? [...list].sort((a, b) => RANK.indexOf(a.outcome) - RANK.indexOf(b.outcome) || (a.position ?? 99) - (b.position ?? 99) || a.round - b.round) : list } })
  // seasons in a row with one team share a line under the years
  const teams = cols.reduce<{ name: string; year: number; n: number }[]>((all, { x }, i) => { const last = all[all.length - 1], name = teamDisplayName(x.team.name, x.season)
    if (last?.name === name && cols[i - 1].x.season === x.season - 1) last.n++; else all.push({ name, year: x.season, n: 1 }); return all }, [])
  const grid = { gridTemplateColumns: `repeat(${cols.length}, minmax(0, 120px))` } as CSSProperties, tall = Math.max(...cols.map(c => c.list.length))
  const kinds = RANK.filter(k => k !== 'disqualified' && starts.some(r => r.outcome === k))
  return <>
    <div className="gap-x-[clamp(2px,.55vw,8px)] grid items-end" style={grid}>{cols.map(({ x, list }) => <div key={x.season} className={`gap-0.75 flex flex-col-reverse justify-start transition-opacity duration-200 upto-700:gap-0.5 ${chosen.has(x.season) ? '' : 'opacity-20'}`}>
      {list.map(r => <Link key={r.event_key} tabIndex={-1} to={`/history/seasons/${r.season}/${r.round}`} style={colour(r.team.name, r.season)} aria-label={`${r.race} ${r.season}: ${ENDS[r.outcome].word}`}
        className={`${TEAM_TONE} ${ENDS[r.outcome].tile} block rounded-[4px] hover:outline-2 hover:outline-ink upto-700:rounded-[2px] ${tall > 24 ? 'h-2.25' : 'h-2.75'} upto-700:h-2`}
        {...tip({ who: r.race, side: String(r.season), big: r.outcome === 'won' ? 'Won' : r.outcome === 'out' || r.outcome === 'disqualified' ? ENDS[r.outcome].word : r.position ? `P${r.position}` : 'Not classified',
          rows: [['Started', r.grid ? `P${r.grid}` : 'pit lane, or no place recorded'], ['Team', teamDisplayName(r.team.name, r.season)], ['Laps', r.laps], ...(r.outcome === 'out' ? [['Reason', r.status] as const] : [])], go: 'open the result' })}/>)}</div>)}</div>
    <div className="mt-2.5 gap-x-[clamp(2px,.55vw,8px)] grid text-center text-[12.5px] font-[650] tabular-nums upto-700:text-[9.5px]" style={grid}>{cols.map(({ x }) => <span key={x.season} className={x.champion ? 'text-[#b87900] [:root:not([data-theme=light])_&]:text-[#f7bd3a]' : 'text-muted'} {...(x.champion ? tip(`Champion of ${x.season}`) : {})}>
      {x.champion && <em className="not-italic upto-700:block upto-700:leading-none">★</em>}<span className="upto-700:hidden">{x.champion && ' '}</span>{String(x.season).slice(2)}</span>)}</div>
    <div className="mt-1.75 gap-x-[clamp(2px,.55vw,8px)] grid" style={grid}>{teams.map(t => <span key={t.year} className={`${TEAM_TONE} min-w-0`} style={{ ...colour(t.name, t.year), gridColumn: `span ${t.n}` } as CSSProperties} {...tip(t.name)}>
      <i className="block h-1 rounded-[2px] bg-(--c)"/><b className="mt-1.5 block truncate text-center text-[12.5px] font-[650] upto-700:hidden">{t.name}</b></span>)}</div>
    <p className={`${TEAM_TONE} mt-3.5 gap-x-5 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]`} style={colour(cols[cols.length - 1].x.team.name, cols[cols.length - 1].x.season)}>
      {kinds.map(k => <span key={k} className="gap-1.75 inline-flex items-center"><i className={`${ENDS[k].tile} size-3 rounded-[4px]`}/>{ENDS[k].word.toLowerCase()}</span>)}
      {cols.some(c => c.x.champion) && <span className="text-[#b87900] [:root:not([data-theme=light])_&]:text-[#f7bd3a]">★ champion</span>}
      <span className="hidden upto-700:contents">{[...new Map(teams.map(t => [t.name, t])).values()].map(t => <span key={t.name} className={`${TEAM_TONE} gap-1.75 inline-flex items-center`} style={colour(t.name, t.year)}><i className="w-3 h-1 rounded-[2px] bg-(--c)"/>{t.name}</span>)}</span></p>
  </>
}
