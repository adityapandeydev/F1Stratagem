import type { ReactNode } from 'react'
import { getJson } from '../api/client'
import type { CircuitRaces } from '../api/types/circuit-races'
import type { WeekendStakes } from '../api/types/weekend-stakes'
import { useApi, type ApiState } from '../api/useApi'
import { colour, fmt } from '../championship/standings'
import type { Shades } from './shades'
import { Segments } from '../championship/Segments'
import { trackFacts, weekendRain, weekendStakes } from '../methods/other'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Shape } from '../ui/Shape'
import { clockTime, dayTime, fromCircuitLocal, timeRange } from '../ui/time'
import { tip } from '../ui/tip'
import { sessionOver, type NextWeekend } from './calendar'
import { CLOCKS, trackDays, type Clock } from './Hero'
import { isCurrent, isLive, trackState, type LiveSnapshot, type WeekendSoFar } from './live'
import { RainDrawing, RainFigure } from './RainDrawing'
import { rainSource, type Rains } from './rain'
import { partName } from './Stage'

/** "No signal since 18:42 IST" */
const noSignal = (lost: number) => `No signal since ${clockTime(lost)}`

/** The page head while a weekend runs: the Grand Prix, the session with its time, and what is live. */
export function RaceHead({ snap, next, lost, coming }: { snap: LiveSnapshot | null; next: NextWeekend | null; lost: number | null; coming: { name: string; at: number } | null }) {
  const current = !!snap && isCurrent(snap), live = !!snap && isLive(snap), s = snap?.session, ev = current ? snap.event : null, w = next?.weekend
  const start = current && s!.start ? fromCircuitLocal(s!.start, s!.gmt_offset) : null, end = current && s!.end ? fromCircuitLocal(s!.end, s!.gmt_offset) : null
  const round = w ? w.round && `Round ${w.round} of ${next.rounds}` : ev && `Round ${ev.round}${ev.rounds ? ` of ${ev.rounds}` : ''}`
  const line = current ? [s!.name, start && (end ? timeRange(start, end) : dayTime(start))] : coming ? [`Next: ${coming.name}`, dayTime(coming.at)] : ['Every session has been run']
  const flag = live && lost == null ? trackState(snap.track_status.code) : null
  return <header className="gap-6 flex justify-between items-end upto-960:flex-col upto-960:items-start">
    <div><p className="eyebrow">{[round, w?.circuit.name ?? ev?.circuit, (w ? [w.circuit.locality, w.circuit.country] : [ev?.city, ev?.country]).filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</p>
      <h1 className="mt-2.5 bg-none text-ink text-[clamp(40px,4.25vw,64px)] w-auto" id="weekend-title">{w?.name ?? s?.meeting ?? '–'}</h1>
      <p className="mt-2.5 text-muted text-[15px]">{line.filter(Boolean).join(' · ')}</p></div>
    <div className="gap-2.5 flex flex-wrap [&>span]:h-8.5 [&>span]:px-3.75 [&>span]:rounded-pill [&>span]:border [&>span]:border-line [&>span]:text-[13px] [&>span]:font-bold [&>span]:inline-flex [&>span]:items-center [&>span]:gap-2">
      {lost != null && current ? <span role="status">{noSignal(lost)}</span> : live ? <span className="[&&]:border-[rgb(255_70_100/55%)] bg-[rgb(255_60_90/17%)]"><i className="size-2 rounded-circle bg-[#ff4668] shadow-[0_0_12px_#ff4668]"/>Live · {s!.name}</span>
        : <span>{current ? s!.name : coming ? 'Between sessions' : 'Finished'}</span>}
      {live && snap.qualifying && <span>{partName(s!.name, snap.qualifying.part)}</span>}
      {flag && flag[2] !== 'clear' && <span className={flag[2] === 'red' ? '[&&]:border-[#ff375f] text-[#ff6b86] light:text-[#c8102e]' : '[&&]:border-[#ffd60a] text-[#ffd60a] light:text-[#8a6d00]'}>{flag[0]}</span>}
    </div>
  </header>
}

/** A gap in seconds, from "+0.298"; null for "1 LAP" and the like. */
const seconds = (gap: string | null) => { const v = Number.parseFloat((gap ?? '').replace('+', '')); return Number.isFinite(v) && !/lap/i.test(gap!) ? v : null }

/** The running session as the snapshot has it, newer than what the feed's weekend was last asked for. */
function soFarOf(snap: LiveSnapshot, soFar: WeekendSoFar | null): WeekendSoFar['sessions'][number] {
  const out = snap.drivers.filter(d => (d.laps ?? 0) > 0), before = soFar?.sessions.find(x => x.name === snap.session.name)
  return { name: snap.session.name, type: snap.session.type, start: snap.session.start ?? '', air: snap.weather.air, wet: snap.weather.rain || !!before?.wet, drivers: out.length, laps: out.reduce((a, d) => a + (d.laps ?? 0), 0),
    top: snap.drivers.filter(d => d.position >= 1 && d.position <= 3 && (snap.session.type === 'Race' || d.best)).sort((a, b) => a.position - b.position).map(({ code, name, team, best, gap }) => ({ code, name, team, best, gap })) }
}

/** Every session of the weekend: how the finished ones ended, the one that runs, and time and rain of those to come. */
export function Sessions({ next, snap, soFar, rains, shades, now, clock, setClock }: { next: NextWeekend; snap: LiveSnapshot | null; soFar: WeekendSoFar | null; rains: Rains; shades: Shades; now: number; clock: Clock; setClock: (c: Clock) => void }) {
  const { sessions, circuit } = next.weekend, zone = clock === 'Track time' ? circuit.timezone ?? undefined : undefined
  const running = snap && isCurrent(snap) ? snap.session : null, standing = running && soFarOf(snap!, soFar)
  return <section aria-labelledby="sessions-title">
    <header className="mb-4 gap-4 flex flex-wrap items-end justify-between"><div><p className="eyebrow">This weekend</p><h2 id="sessions-title" className="mt-1.5 text-[22px] font-[680] tracking-[-.02em]">Session by session</h2></div>
      <div className="gap-4 flex flex-wrap items-center"><div className="gap-2 flex items-center [&_[data-notes]]:mt-0"><span className="text-muted text-[12.5px]">{rainSource(rains)}</span><Method m={weekendRain}/></div>{circuit.timezone && <Segments label="Times" options={CLOCKS} value={clock} change={setClock}/>}</div></header>
    <div className="card overflow-hidden [&.card]:p-0 grid grid-flow-col auto-cols-fr upto-1080:grid-flow-row">
      {sessions.map((s, i) => {
        const on = running?.name === s.name, got = on && standing ? standing : soFar?.sessions.find(x => x.name === s.name), live = on && isLive(snap!)
        const done = !on && (sessionOver(s, now) || !!got && now > Date.parse(s.start_utc)), rain = rains.get(s.start_utc), race = got?.type === 'Race'
        const gaps = got?.top.map(d => seconds(d.gap)) ?? [], when = dayTime(s.start_utc, { timeZone: zone, zone: false })
        const width = (k: number) => k === 0 ? 100 : gaps[k] == null ? 25 : Math.max(25, 100 - gaps[k]! * (race ? 3 : 57))
        return <div key={s.start_utc} className={`relative min-h-51 px-5 pt-5 pb-4.25 flex flex-col border-line not-first:border-l upto-1080:min-h-0 upto-1080:not-first:border-l-0 upto-1080:not-first:border-t ${on ? 'bg-[linear-gradient(180deg,rgb(255_60_90/17%),rgb(255_60_90/4%))]' : ''}`}>
          {!done && !on && rain && <RainDrawing chance={rain.chance}/>}
          <i className={`absolute inset-x-0 top-0 h-0.75 ${done ? 'bg-ink' : on ? 'bg-[linear-gradient(90deg,#ff4668,#ff8a3a)]' : i === sessions.findIndex(x => !sessionOver(x, now)) && !running ? 'bg-[linear-gradient(90deg,#ff5a2c,#ffb066)]' : 'bg-line'}`} aria-hidden="true"/>
          <div className="relative flex items-center justify-between"><h3 className="text-[18px] font-[680] tracking-[-.02em]">{s.name}</h3>
            <span className={`text-[11.5px] font-bold ${on ? 'text-[#ff7d95] light:text-[#c8102e]' : 'text-muted'}`}>{live ? 'Live' + (snap!.qualifying ? ` · ${partName(s.name, snap!.qualifying.part)}` : '') : on ? 'Starting' : done ? 'Done' : ''}</span></div>
          <p className="relative mt-1 text-muted text-[12px] tabular-nums">{[when, (done || on) && got && got.air != null && `${Math.round(got.air)}°`, (done || on) && got && (got.wet ? 'wet' : 'dry')].filter(Boolean).join(' · ')}</p>
          {got?.top.length && (done || on) ? <ol className="mt-3 [&&]:list-none">{got.top.map((d, k) => <li key={d.code} className="h-6.75 gap-2.25 grid grid-cols-[36px_1fr_64px] items-center text-[12.5px]" {...tip({ who: d.name, big: k && d.gap ? d.gap : d.best ?? undefined })}>
              <b>{d.code}</b><i className="tint h-1.25 rounded-[3px] bg-(--series)" style={{ ...colour(d.team, next.season, shades(d.code)), width: `${width(k)}%` }}/>
              <span className={`text-right tabular-nums ${k || race ? 'text-muted' : 'text-(color:--fastest) font-bold'}`}>{race ? k ? d.gap ?? '–' : live ? 'leads' : 'first' : k ? d.gap ?? '–' : d.best}</span></li>)}</ol>
            : done ? <p className="mt-4 text-quiet text-[12.5px]">The timing feed was not received for this session</p>
            : on ? <p className="mt-4 text-quiet text-[12.5px]">No lap time yet</p>
            : <span className="mt-auto pt-6 flex"><RainFigure rain={rain}/></span>}
          {got?.top.length && (done || on) ? <small className="mt-auto pt-2.5 text-quiet text-[11.5px]">{got.drivers} drivers · {got.laps} laps</small> : null}
        </div> })}
    </div>
  </section>
}

/** The race's day of the week at the circuit. */
export const raceDay = (next: NextWeekend) => new Date(trackDays(next.weekend)[1]).toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' })

/** The race forecast's card with its places, before a forecast is out. */
export function RaceForecast({ day }: { day: string }) {
  const zones = [['Win', 1, 'text-[#ffd66b] light:text-[#8a6d00]', 'bg-ink/8'], ['Podium', 2, '', 'bg-ink/5'], ['Points', 7, '', 'bg-ink/3'], ['No points', 12, '', '']] as const
  return <section className="card"><header className="card-head"><div><p className="eyebrow">Race forecast</p><h2>How {day} could end</h2></div></header>
    <div className="relative mt-2 overflow-hidden">
      <div className="relative grid grid-cols-22 upto-760:w-[200%] pb-2" aria-hidden="true">
        <div className="absolute inset-0 grid grid-cols-22">{zones.map(([t, n, , bg]) => <i key={t} style={{ gridColumn: `span ${n}` }} className={bg}/>)}</div>
        {zones.map(([t, n, ink]) => <div key={t} style={{ gridColumn: `span ${n}` }} className="pt-2 px-1.5"><small className={`block text-[11.5px] font-bold uppercase whitespace-nowrap ${ink || 'text-muted'}`}>{t}</small></div>)}
        <div className="col-span-22 grid grid-cols-22 mt-2">{Array.from({ length: 22 }, (_, i) => <span key={i} className={`text-center text-[12px] ${i < 10 ? 'text-ink' : 'text-quiet'}`}>{i + 1}</span>)}</div>
        {[0, 1, 2, 3].map(r => <div key={r} className="col-span-22 grid grid-cols-22 mt-9 border-b border-line">{Array.from({ length: 22 }, (_, i) => <i key={i} className="mx-0.5 h-0.75 rounded-t-[2px] bg-ink/12"/>)}</div>)}
      </div>
      <Waiting below>Every driver’s chance of every place appears here with the first race forecast.</Waiting>
    </div></section>
}

/** Who takes pole and who becomes champion, before a forecast is out. */
export function SmallForecast({ kind }: { kind: 'pole' | 'title' }) {
  const pole = kind === 'pole'
  return <section className="card flex flex-col"><header className="card-head"><div><p className="eyebrow">{pole ? 'Qualifying forecast' : 'Title forecast'}</p><h2>{pole ? 'Who takes pole' : 'Who becomes champion'}</h2></div></header>
    <div className="relative mt-2 flex-1 grid">
      {pole ? <svg className="w-full h-full min-h-64" viewBox="0 0 600 256" preserveAspectRatio="none" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <rect key={i} x="0" y={i * 52} width="600" height="48" rx="10" className="fill-ink" opacity={.07 - i * .01}/>)}</svg>
        : <div className="content-start gap-5 grid" aria-hidden="true"><i className="h-14.5 rounded-[10px] bg-ink/7"/>{[0, 1, 2, 3].map(i => <i key={i} className="h-6 rounded-[8px] bg-ink/4"/>)}</div>}
      <Waiting>{pole ? 'The chance of pole, session by session, appears here with the first qualifying forecast.' : 'Every driver’s chance of the title, and how each winner here would change it, appears here with the first title forecast.'}</Waiting>
    </div></section>
}

const Waiting = ({ children, below }: { children: ReactNode; below?: boolean }) => <p className={`absolute inset-x-0 bottom-0 ${below ? 'top-14' : 'top-0'} px-6 grid place-items-center text-center`}><span className="px-5 py-3 rounded-[14px] border border-line bg-canvas/85 text-muted text-[14px] max-w-[52ch] text-balance">{children}</span></p>

const nth = (n: number) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What the circuit does to a race: where its winners started, the passes, the safety cars and the cost of a stop. */
export function TrackFacts({ circuit, place, day }: { circuit: string; place: string; day: string }) {
  const got = useApi(signal => getJson<CircuitRaces>(`/api/v1/circuits/${circuit}/races`, signal), [circuit])
  const d = got.status === 'ok' ? got.data : null, n = d?.winners.length ?? 0, rows = Math.max(8, ...(d?.winners.map(w => Math.min(w.grid ?? 0, 20)) ?? []))
  const table = d && n ? sheet(d.winners, { Season: w => w.season, Winner: w => w.driver, Team: w => w.team, Started: w => w.grid ?? 'not known' }) : false
  const facts = d ? [
    [`${d.won} of ${d.known}`, 'won from first on the grid', undefined],
    [d.passes == null ? '–' : fmt(Math.round(d.passes)), d.passes == null ? 'passes were not counted here yet' : `passes a race, ${d.place === 1 ? '' : nth(d.place) + ' '}most of ${d.circuits} circuits`, d.measured ? `The average of ${plural(d.measured, 'race')} since 2018` : undefined],
    [d.neutral ? `${d.safety_car} of ${d.neutral}` : '–', d.neutral ? 'races had a safety car' : 'no race here was measured yet', 'Races since 2018'],
    [d.pit_loss_s == null ? '–' : `${d.pit_loss_s.toFixed(1)} s`, d.pit_loss_s == null ? 'a stop here was not measured yet' : 'lost in a pit stop', d.pit_races ? `The middle of the last ${plural(d.pit_races, 'race')} here` : undefined],
  ] as const : []
  const usual = d?.usual
  return <Card className="flex flex-col" eyebrow={`${place} · ${n ? n === 1 ? 'the one race here' : `the last ${n} races here` : 'its races'}`} title="What this track does to a race" table={table}>
    {got.status === 'error' ? <p className="py-10 text-center text-muted text-[14px]">This circuit’s races could not be loaded. Try again in a moment.</p> : !d ? <Shape name="bars" rows={6} label="Loading the circuit's races"/>
      : !n ? <p className="py-10 text-center text-muted text-[14px]">No Grand Prix was run here yet, so there is nothing to show before {day}.</p> : <>
      <p className="mt-1 text-muted text-[12px]">where the winner started</p>
      <ol className="mt-2 gap-1.5 grid [&&]:list-none" style={{ gridTemplateColumns: `repeat(${Math.max(n, 5)}, minmax(0, 58px))`, justifyContent: 'space-between' }}>{d.winners.map(w => <li key={w.event_key} className="grid gap-1 content-start" {...tip({ who: w.driver, side: String(w.season), big: w.grid ? `P${w.grid}` : undefined, say: w.grid ? 'on the grid' : 'place on the grid not known or from the pit lane', rows: [['Team', w.team]] })}>
        {Array.from({ length: rows }, (_, i) => { const on = i + 1 === Math.min(w.grid ?? 0, 20)
          return <i key={i} className={`h-3.25 rounded-[4px] grid place-items-center not-italic text-[10.5px] leading-none font-extrabold text-[#0b0c11] ${on ? w.grid === 1 ? 'bg-[#ffd66b]' : 'bg-[#8d9bff]' : 'bg-ink/5'}`}>{on ? `P${w.grid}` : ''}</i> })}
        <small className="mt-1.5 text-center text-muted text-[11.5px] tabular-nums">{n > 6 ? <><span className="upto-760:hidden">{w.season}</span><span className="min-[761px]:hidden">’{String(w.season).slice(2)}</span></> : w.season}</small></li>)}</ol>
      <div className="mt-5 gap-2.5 grid grid-cols-4 upto-1280:grid-cols-2">{facts.map(([big, what, how]) => <div key={what} className="px-3.75 py-3.25 rounded-[15px] border border-line bg-surface-2" {...tip(how)}><b className="block text-[27px] font-light tracking-[-.03em] tabular-nums">{big}</b><small className="block text-muted text-[12px] leading-[1.35]">{what}</small></div>)}</div>
      <p className="mt-4 text-muted text-[12.5px] leading-normal">{d.turns.length > 0 && <>Most passes: <b className="text-ink">turn {d.turns[0]}</b>{d.turns[1] && <>, then turn {d.turns[1]}</>}. </>}
        {usual && <>Most used tyres in {usual.season}: {usual.compounds.map(c => c.toLowerCase()).join(', then ')} ({usual.cars} of {usual.of} cars).</>}</p></>}
    <span className="mt-auto"/>{d && n > 0 && <Method m={trackFacts}/>}
  </Card>
}

/** What the weekend can change in the championship: points today and with a full weekend, and who can take the lead. */
export function Stakes({ got, shades, season, day }: { got: ApiState<WeekendStakes>; shades: Shades; season: number; day: string }) {
  const d = got.status === 'ok' ? got.data : null, can = d?.drivers.filter(x => x.can_lead) ?? []
  const shown = d ? d.drivers.slice(0, Math.min(6, Math.max(4, can.length))) : [], lo = shown.at(-1)?.points ?? 0, hi = (shown[0]?.points ?? 0) + (d?.most ?? 0), span = Math.max(1, hi - lo)
  const x = (v: number) => 4 + (v - lo) / span * 92
  const list = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
  const place = (p: number) => p > 10 ? 'outside the points' : ['', '', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][p] + ' or lower'
  const family = (name: string) => name.split(' ').slice(1).join(' ') || name
  const lines: [string, ReactNode][] = !d || !can.length ? [] : [
    ...can.slice(0, 5).map((c): [string, ReactNode] => [family(c.name), c.position === 1 ? <><b>Keeps the lead</b> with a win{c.can_decide && ', and can be champion'}.</>
      : c.if_wins ? <><b>Takes the lead</b> with a win{c.if_wins.length > 0 && <> if {list(c.if_wins.map(f => `${family(f.name)} is ${place(f.place)}`))}</>}{c.can_decide && ', and can be champion'}.</>
      : <><b>Can take the lead</b>: {fmt(d.most)} points are open with the sprint.</>]),
    ...(d.drivers.length > can.length ? [['The others', <><b>Cannot lead after {day}</b>, even with a win.</>] as [string, ReactNode]] : [])]
  return <Card className="flex flex-col" eyebrow={`Drivers’ championship${d ? ` · ${d.left === 1 ? 'the last round' : `${d.left} rounds left with this one`}` : ''}`} title={`What ${day} can change`}
    actions={d ? <span className="chip">{d.sprint ? `${fmt(d.most)} points to win` : `${fmt(d.win)} points to win`}</span> : undefined}
    table={shown.length ? sheet(d!.drivers, { Place: s => s.position, Driver: s => s.name, Team: s => s.team, Points: s => s.points, 'Points with a full weekend': s => s.points + d!.most, 'Can lead after it': s => s.can_lead }) : false}>
    {got.status === 'error' ? <p className="py-10 text-center text-muted text-[14px]">The standings after this race are on the Championship page.</p> : !d ? <Shape name="bars" rows={4} label="Loading the standings"/>
      : !shown.length ? <p className="my-auto py-10 text-center text-muted text-[14px]">The championship starts here: every driver has 0 points, and a win brings {fmt(d.win)}.</p> : <>
      <ol className="mt-3 gap-3.5 grid [&&]:list-none">{shown.map(s => <li key={s.id} className="gap-3.5 grid grid-cols-[104px_minmax(0,1fr)] items-start text-[14px]" {...tip({ who: s.name, side: s.team, steps: [[fmt(s.points), 'today'], [fmt(s.points + d.most), d.sprint ? 'with sprint and race' : 'with a win']] })}>
        <b className="truncate leading-5.5">{family(s.name)}</b>
        <div className="tint relative h-10" style={colour(s.team, season, shades(s.code))}>
          <i className="absolute top-0 h-5.5 rounded-[11px] bg-(--series) opacity-28" style={{ left: `${x(s.points)}%`, width: `${x(s.points + d.most) - x(s.points)}%` }}/>
          <i className="absolute -top-0.25 -ml-3 size-6 rounded-circle bg-(--series)" style={{ left: `${x(s.points)}%` }}/>
          <span className="absolute top-6.25 -translate-x-1/2 text-[12px] font-bold tabular-nums" style={{ left: `${x(s.points)}%` }}>{fmt(s.points)}</span>
          <span className="absolute top-6.25 -translate-x-full text-muted text-[12px] tabular-nums" style={{ left: `${x(s.points + d.most)}%` }}>{fmt(s.points + d.most)}</span>
        </div></li>)}</ol>
      <p className="mt-3 mb-3 text-muted text-[12.5px]">From today’s points to {d.sprint ? 'a win in the sprint and the race' : 'a win'}.</p>
      {lines.map(([who, what]) => <div key={who} className="py-3 gap-3.5 grid grid-cols-[106px_minmax(0,1fr)] items-baseline border-t border-line"><b className="text-[15px] truncate">{who}</b><p className="text-muted text-[13px] leading-[1.45] [&_b]:text-ink">{what}</p></div>)}</>}
    <span className="mt-auto"/>{shown.length > 0 && <Method m={weekendStakes}/>}
  </Card>
}
