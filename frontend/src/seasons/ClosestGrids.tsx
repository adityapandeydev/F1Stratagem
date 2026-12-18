import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { KindSwitch } from '../analysis/KindSwitch'
import { TEAM_TONE } from '../analysis/picked'
import { closestGrids } from '../methods/history'
import type { GridSeason } from '../api/types/closest-grids'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

/* The closest grids: every season ranked by how far its middle team, or its last one, was behind the quickest. Every figure comes
   from the API. */

const BY = ['Middle team', 'Last team'] as const
const ROWS = 8
const ord = (n: number) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
const could = (lo: number, hi: number) => lo === hi ? String(lo) : `${lo}–${hi}`
const COLS = 'gap-x-4 grid grid-cols-[22px_62px_70px_minmax(0,1fr)_70px] items-center upto-640:gap-x-2.5 upto-640:grid-cols-[18px_46px_minmax(0,1fr)_52px]'

export function ClosestGridsCard() {
  const [kind, setKind] = useState<'qualifying' | 'race'>('qualifying')
  const [by, setBy] = useState<typeof BY[number]>(BY[0])
  const state = useApi(signal => api.closestGrids(kind, signal), [kind])
  const head = { title: 'The closest grids', className: 'upto-700:[&>.card-head]:flex-wrap upto-700:[&_.card-actions]:flex-wrap' }
  if (state.status === 'loading') return <Card {...head}><Loading shape="bars" rows={9}/></Card>
  if (state.status === 'error') return <Card {...head}><ErrorState message="The seasons could not be compared." retry={() => location.reload()}/></Card>
  const all = state.data.seasons, last = by === BY[1], at = (s: GridSeason) => last ? s.last : s.middle
  const order = [...all].sort((a, b) => at(a).rank - at(b).rank || a.season - b.season), top = order.slice(0, ROWS), now = all[all.length - 1]
  const rows = top.includes(now) ? top : [...top, now], far = order[order.length - 1], team = last ? 'the last team' : 'the middle team'
  const most = Math.max(...rows.map(s => s.teams[s.teams.length - 1].pct)), tick = most > 6 ? 2 : 1, X = (v: number) => v / (most * 1.02) * 100
  const ticks = Array.from({ length: Math.floor(most / tick) + 1 }, (_, i) => i * tick)
  const decades = all.filter(s => s.season % 10 === 0)
  const row = (s: GridSeason) => { const p = at(s)
    return <li key={s.season} className={`${COLS} min-h-11.5 px-3 rounded-[13px] upto-640:px-1.5 ${s === now ? 'mt-1.5 bg-surface' : ''}`}>
      <span className="text-muted text-[13px] tabular-nums">{p.rank}</span>
      <Link to={`/history/seasons/${s.season}`} className="text-[23px] font-[760] tracking-[-.03em] hover:underline upto-640:text-[18px]">{s.season}</Link>
      <small className="text-muted text-[12px] leading-[1.25] upto-640:hidden">could be<br/>{could(p.rank_lo, p.rank_hi)}</small>
      <div className="h-11.5 relative">
        {ticks.map(v => <i key={v} aria-hidden="true" className="absolute inset-y-0 w-px bg-line" style={{ left: X(v) + '%' }}/>)}
        <i aria-hidden="true" className="absolute top-1/2 left-0 h-0.5 -translate-y-1/2 bg-line" style={{ width: X(s.teams[s.teams.length - 1].pct) + '%' }}/>
        <i aria-hidden="true" className="absolute top-1/2 w-0.75 h-7.5 -translate-1/2 rounded-sm bg-[#f2a900]" style={{ left: X(p.gap.pct) + '%' }}/>
        {s.teams.map(t => { const x = X(t.pct), name = teamDisplayName(t.team.name, s.season)
          return <button key={t.team.id} type="button" aria-label={`${name}, ${t.pct.toFixed(2)} % behind the quickest team`} style={{ ...colour(t.team.name, s.season), left: x + '%' }}
            className={`${TEAM_TONE} group absolute top-1/2 size-6 -translate-1/2 rounded-full grid place-items-center cursor-default hover:z-10 focus-visible:z-10 focus:z-10`}>
            <i className="size-3.75 rounded-full border-2 border-canvas bg-(--c) transition-transform duration-150 group-hover:scale-130 group-focus:scale-130 upto-640:size-3"/>
            <span aria-hidden="true" className={`absolute bottom-[calc(100%_+_2px)] px-3 py-1.5 rounded-[10px] border border-dialog-line bg-dialog shadow-[0_14px_34px_rgb(0_0_0/.32)] whitespace-nowrap text-[12.5px] text-muted font-medium opacity-0 pointer-events-none transition-opacity duration-150 group-hover:opacity-100 group-focus:opacity-100 ${x > 72 ? 'right-0' : x < 18 ? 'left-0' : 'left-1/2 -translate-x-1/2'}`}>
              <b className="text-ink">{name}</b> · {t.pct === 0 ? 'the quickest' : `+${t.pct.toFixed(2)} %`}</span>
          </button> })}
      </div>
      <b className="text-right text-[17px] tabular-nums upto-640:text-[14.5px]">{p.gap.pct.toFixed(2)} %</b>
    </li> }
  return <Card {...head} eyebrow={`Every season since ${all[0].season} · team pace in ${kind === 'race' ? 'the race' : 'qualifying'}`} table={sheet(order, { Place: s => at(s).rank, 'Place could be from': s => at(s).rank_lo, to: s => at(s).rank_hi, Season: s => s.season, 'Middle team (%)': s => s.middle.gap.pct, 'Last team (%)': s => s.last.gap.pct, 'Quickest to last (s a lap)': s => s.last.seconds, Teams: s => s.teams.length, 'Events counted': s => s.events })}
    actions={<><Segments label="Ranked by" options={BY} value={by} change={setBy}/><KindSwitch kind={kind} set={setKind}/></>}>
    <div className="gap-3.5 grid grid-cols-3 mb-5.5 upto-900:grid-cols-1">
      <Tile label="Closest ever" big={String(order[0].season)}>{team} was {at(order[0]).gap.pct.toFixed(2)} % behind the quickest, {at(order[0]).seconds.toFixed(1)} s on an 80-second lap</Tile>
      <Tile label="This season" big={`${ord(at(now).rank)} of ${all.length}`}>{now.season} · {at(now).rank_lo === at(now).rank_hi ? 'sure of its place' : `could be anywhere from ${ord(at(now).rank_lo)} to ${ord(at(now).rank_hi)}`}</Tile>
      <Tile label="Most spread out" big={String(far.season)}>{team} was {at(far).gap.pct.toFixed(1)} % behind, {at(far).seconds.toFixed(1)} s on that lap</Tile>
    </div>
    <div className={`${COLS} px-3 mb-1 text-muted text-[12px] upto-640:px-1.5`} aria-hidden="true">
      <span/><span/><span className="upto-640:hidden"/>
      <span className="h-4 relative">{ticks.map(v => <span key={v} className={`absolute whitespace-nowrap upto-640:-translate-x-1/2 ${v ? '-translate-x-1/2' : ''}`} style={{ left: X(v) + '%' }}><span className="upto-640:hidden">{v ? `+${v} %` : 'quickest team'}</span><span className="hidden upto-640:inline">{v ? `+${v}` : 0}</span></span>)}</span>
      <span className="text-right whitespace-nowrap">{last ? 'last' : 'middle'}<span className="upto-640:hidden"> team</span></span>
    </div>
    <ol>{rows.map(row)}</ol>
    <p className="gap-x-5 gap-y-2 mt-3.5 flex flex-wrap items-center text-muted text-[12.5px]">
      <span><i className="mr-2 size-3 rounded-full inline-block align-[-1px] bg-muted"/>one team, in its colour: hover or tap for its name</span>
      <span><i className="mr-2 w-0.75 h-4 rounded-sm inline-block align-middle bg-[#f2a900]"/>{team}, which sets the order</span>
      <span className="upto-640:hidden">“could be”: the places the season may hold, given how much its races differed</span></p>
    <p className="eyebrow mt-7.5 mb-2.5">Every season · the taller, the closer its place · click one to open it</p>
    <div className="h-24 gap-0.75 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] items-end upto-700:gap-px" style={{ '--n': all.length } as React.CSSProperties}>
      {all.map(s => <Link key={s.season} to={`/history/seasons/${s.season}`} aria-label={`${s.season}: ${ord(at(s).rank)}`} className="group h-full flex items-end"
        {...tip({ who: String(s.season), side: `${s.teams.length} teams, ${s.events} Grand Prix`, big: ord(at(s).rank), say: `could be ${could(at(s).rank_lo, at(s).rank_hi)}`, foot: `${team} ${at(s).gap.pct.toFixed(2)} % behind`, go: 'open this season' })}>
        <i className={`w-full rounded-[3px] transition-[background] duration-150 group-hover:bg-ink ${s === now ? 'bg-ink' : top.includes(s) ? 'bg-[#f2a900]' : 'bg-[color-mix(in_srgb,var(--muted)_30%,transparent)]'}`}
          style={{ height: 100 - (at(s).rank - 1) / all.length * 92 + '%' }}/></Link>)}</div>
    <div className="relative h-4 mt-1.5 text-muted text-[11.5px]" aria-hidden="true">{decades.filter((_, i) => i % 2 === 0 || innerWidth > 640).map(s => <span key={s.season} className="absolute" style={{ left: all.indexOf(s) / all.length * 100 + '%' }}>{s.season}</span>)}</div>
    <Method m={closestGrids} lead="How far each team's best lap was behind the quickest team's, over the season's middle Grand Prix." notes={[
      ['Places', 'Most places are not certain: read "could be" with the place.'],
      ['Number of teams', `Only teams measured in at least half of the season's Grand Prix count, so early seasons have few: ${all.filter(s => s.teams.length <= 6).map(s => `${s.season} has ${s.teams.length}`).join(', ') || 'none here has six or fewer'}. The middle of four is easier to keep close than the middle of eleven.`],
      kind === 'qualifying' && ['2003–2005', 'One-lap qualifying run in championship order: a weaker measure, so read these places with care.'],
      kind === 'qualifying' && ['1950–1995', 'There is no weather record, so every Grand Prix counts. The Indianapolis 500 is left out: other rules and other cars.'],
      kind === 'race' && ['Before 1996', 'There are no lap times, so race pace starts in 1996. Until 2017 it comes from lap times and stop laps only.']]}/>
  </Card>
}

const Tile = ({ label, big, children }: { label: string; big: string; children: React.ReactNode }) => <div className="px-5 py-4.25 gap-0.75 grid content-start rounded-[18px] border border-line bg-surface-2">
  <small className="text-muted text-[10.5px] font-bold tracking-[.12em] uppercase">{label}</small>
  <b data-figure="" className="text-[34px] font-light tracking-[-.03em] leading-[1.15]">{big}</b><span className="text-muted text-[12.5px] leading-[1.45]">{children}</span></div>
