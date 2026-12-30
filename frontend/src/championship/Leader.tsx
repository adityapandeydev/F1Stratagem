import type { ReactNode } from 'react'
import { surname } from '../analysis/picked'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Method } from '../ui/Method'
import { titleLeader } from '../methods/championship'
import { tip } from '../ui/tip'
import { Counter } from './Counter'
import { raceCode, type ComingRace, type Round } from './season'
import { about, colour, FAR_AHEAD, fmt, teammateSteps, type Division, type Entry, type Odds } from './standings'

const grows = 'bg-(color:--series) transition-[width] duration-440 ease-[cubic-bezier(.23,.75,.22,1)] [&&]:motion-reduce:transition-none'
const gp = (name: string) => name.replace(/Grand Prix$/, 'GP')
const plural = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`
/** How many rows "Who can still win it" has. */
const ROWS = 4

function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return <section><h3 className="mb-2 gap-3 flex items-baseline justify-between text-[13px] font-bold">{title}{note && <span className="text-muted text-[12px] font-medium text-right">{note}</span>}</h3>{children}</section>
}

/** The leader of the standings: the figures of their season, the title chances, who can still win it, and every race so far. */
export function Leader({ entries, rounds, coming, division, year, loading, odds, simulated }: { entries: Entry[]; rounds: Round[]; coming: ComingRace[]; division: Division; year: number; loading: boolean
  odds?: Odds[]; /** how many ends of the season the chances come from */ simulated?: number }) {
  const leader = entries[0]
  const open = (r?: Round) => division === 'Drivers' ? r?.titleDrivers : division === 'Constructors' ? r?.titleConstructors : null
  const race = open(rounds.at(-1)), decided = race?.can_win.length === 1
  const at = decided ? rounds.find(r => open(r)?.can_win.length === 1) : undefined
  const left = coming.length
  const steps = teammateSteps(entries), style = (e: Entry) => colour(e.team, year, steps.get(e.id) ?? 0)
  const byId = new Map(entries.map(e => [e.id, e]))
  const alive = decided ? [] : race?.can_win.flatMap(c => { const e = byId.get(c.id); return e ? [{ e, most: c.most }] : [] }) ?? []
  const top = alive[0]?.most ?? 1, chance = (e: Entry) => odds?.find(o => o.id === e.id)
  // one of them far ahead: a bar would show one colour, so the chance itself stands there
  const best = odds?.[0], far = !decided && best && best.percent > FAR_AHEAD * 100 ? best : null
  const boxes = { wins: leader?.wins, podiums: leader?.stats?.podiums, poles: leader?.stats?.poles, 'fastest laps': leader?.stats?.fastest_laps }
  return <Card className="champ-leader flex flex-col [&.card]:p-(--card-pad) upto-780:min-h-0" eyebrow={(decided ? 'Champion' : 'Leader') + (left ? ` · ${plural(left, 'race')} left` : '')}>
    {loading ? <Loading shape="figure"/> : !leader ? <Empty>No leader published.</Empty> : <div className="gap-4 flex flex-col flex-1 justify-between">
      <div key={leader.id} className="tint pl-3.5 border-l-5 border-l-(color:--series) animate-[leader-enter_520ms_cubic-bezier(.2,.8,.2,1)_both] [&&]:motion-reduce:animate-none" style={style(leader)}>
        <strong className="text-[clamp(22px,1.75vw,26px)] font-[700] leading-[1.12] tracking-[-.03em] block">{leader.name}</strong><small className="text-muted text-[13px]">{[leader.teamName !== leader.name && leader.teamName, leader.number && '#' + leader.number, leader.country].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="gap-3 flex items-center justify-between flex-wrap">
        <p className="leader-score text-[clamp(64px,5.3vw,84px)] font-[250] leading-[.92] tracking-[-.055em]"><Counter value={leader.points}/><span>pts</span></p>
        <div className="leader-margins gap-2 grid">{entries.slice(1, 3).map(r => <span key={r.id} className="chip">
          <b className="text-ink">+<Counter value={leader.points - r.points}/></b> over {r.number ? surname(r.name) : r.name}</span>)}</div>
      </div>
      <dl className="rounded-2xl border border-line bg-surface-2 grid grid-cols-4 divide-x divide-line">{Object.entries(boxes).map(([label, value]) =>
        <div className="px-1 py-2 min-w-0 flex flex-col-reverse text-center" key={label}><dt className="text-muted text-[11px]">{label}</dt><dd className="text-[21px] font-[680] leading-tight"><Counter value={value}/></dd></div>)}</dl>
      <div data-screen={odds?.length || decided ? undefined : ''}><Part title={decided ? 'The title' : 'Title chances'}>
        {far ? <p className="tint gap-3 flex items-center" style={colour(far.team, year, far.step)}><i className="w-1 self-stretch rounded-xs bg-(--series)" aria-hidden="true"/><b className="text-[30px] font-light tracking-[-.03em] leading-none tabular-nums whitespace-nowrap">{far.text} %</b>
            <span className="text-muted text-[12.5px] leading-snug"><b className="text-ink">{far.label}</b>, champion in {far.seasons.toLocaleString()}{simulated ? ` of ${simulated.toLocaleString()}` : ''} simulated seasons</span></p>
          : !decided && <div className="gap-0.5 overflow-hidden rounded-lg bg-(color:--progress) flex h-3.25" aria-hidden="true">{odds?.map(o => <i key={o.id} className={`tint h-full ${grows}`} style={{ ...colour(o.team, year, o.step), width: o.percent + '%' }}/>)}</div>}
        <p className="mt-2 text-muted text-[12.5px]">{decided ? <>Decided at the <b className="text-ink">{gp(at!.event.name)}</b>{open(at)!.races ? `, with ${plural(open(at)!.races, 'race')} left.` : ', the last race.'}</>
          : odds?.length ? odds.filter(o => o !== far && o.percent >= .5 && !alive.slice(0, ROWS).some(a => a.e.id === o.id)).map(o => `${o.label} ${o.text} %`).join(' · ') : 'No title forecast published.'}</p>
      </Part></div>
      {alive.length > 1 && <Part title="Who can still win it" note={<>dashed: {fmt(leader.points)} · pale: points left</>}>
        <ul className="grid">{alive.slice(0, ROWS).map(({ e, most }) => <li key={e.id} {...about(division, e.id)} className={`tint gap-2 h-6.5 grid ${far ? 'grid-cols-[84px_1fr_56px]' : 'grid-cols-[84px_1fr_46px]'} items-center text-[13px]`} style={style(e)}
          {...tip({ who: e.name, big: fmt(most), say: 'points with everything still to come won' })}>
          <b className="truncate font-[680]">{e.short}</b>
          <span className="relative h-5.5" aria-hidden="true">
            <i className={`rounded-xs absolute left-0 inset-y-1.5 opacity-30 ${grows}`} style={{ width: most / top * 100 + '%' }}/>
            <i className={`rounded-xs absolute left-0 inset-y-1.5 ${grows}`} style={{ width: e.points / top * 100 + '%' }}/>
            <i className="absolute inset-y-0 border-l border-dashed border-l-ink" style={{ left: leader.points / top * 100 + '%' }}/></span>
          <span className="text-right tabular-nums">{chance(e) === undefined ? <span className="text-muted"><Counter value={most}/></span> : <b>{chance(e)!.text} %</b>}</span></li>)}</ul>
        {alive.length > ROWS && <p className="mt-1 text-muted text-[12px]">and {alive.length - ROWS} more</p>}
      </Part>}
      <Part title={left ? 'Every race so far' : 'Every race'} note="gold: won">
        <ol className="gap-0.75 grid grid-cols-12">{rounds.map((r, i) => { const f = leader.finishes[i], n = Number(f)
          return <li key={r.event.event_key} className={`rounded-md h-5.5 grid place-items-center text-[11px] font-bold tabular-nums ${n === 1 ? 'text-[#191204] bg-[linear-gradient(160deg,#ffd564,#d9971a)]' : n > 1 && n < 4 ? 'bg-pressed' : 'bg-surface text-muted'}`}
            {...tip({ who: gp(r.event.name), side: 'R' + r.event.round, big: !f ? 'Did not race' : n ? 'P' + f : f === 'R' ? 'Did not finish' : f })}>{f === 'R' ? '×' : f ?? '–'}</li> })}
          {coming.map(c => <li key={'c' + c.round} className="rounded-md h-5.5 border border-dashed border-[color-mix(in_srgb,var(--text)_18%,transparent)] grid place-items-center text-quiet text-[8.5px] font-bold" {...tip({ who: gp(c.name), side: 'R' + c.round, text: 'Still to come.' })}>{raceCode({ circuit_code: c.code, name: c.name })}</li>)}</ol>
      </Part>
    </div>}
    {!loading && leader && (division === 'Drivers' || division === 'Constructors') && <Method m={titleLeader} notes={[!race && entries.length > 0 && ['Who can still win it', "Not worked out before 1991, when only a driver's best results counted."]]}/>}
  </Card>
}
