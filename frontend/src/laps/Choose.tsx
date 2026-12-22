// The laps in the comparison: every driver of the weekend, every qualifying, sprint and race lap of theirs, and the gap between them.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { EventLapExplorer, ExplorerDriver, ExplorerLap } from '../api/types/event-lap-explorer'
import { Tyre } from '../analysis/Tyre'
import { useLeave } from '../motion/leave'
import { currentMode, explorerColours, teamDisplayName } from '../theme/teamColours'
import { tip } from '../ui/tip'
import { FLAG_NAMES, lapClock, lapFlags, lapLabel, SESSION_NAMES, type Lap } from './lapMath'
import type { Turn } from './road'
import { who } from './Stage'

const OPTION = 'disabled:cursor-default disabled:opacity-40 aria-selected:bg-pressed aria-selected:text-ink [&:not(:disabled)]:hover:bg-surface-hover [&:not(:disabled)]:hover:text-ink'
const QUICKEST = 'text-muted [.is-best>&]:text-(--fastest) [.is-best>&]:font-[650]'

/** A driver's lap to show first: the quickest qualifying lap, else sprint qualifying, else the quickest green race lap. */
export function defaultLap(laps: ExplorerLap[], number: string, taken: string[], session?: string): string | null {
  const mine = laps.filter(l => l.number === number && !taken.includes(l.id) && (!session || l.session === session))
  const green = (l: ExplorerLap) => l.kind === 'race' && !l.pit_in && !l.pit_out && l.track_status === '1' && (l.lap ?? 0) > 1
  for (const pick of [(l: ExplorerLap) => l.session === 'qualifying' && l.kind === 'best', (l: ExplorerLap) => l.session === 'sprint_qualifying' && l.kind === 'best',
    (l: ExplorerLap) => l.session === 'race' && green(l), (l: ExplorerLap) => l.session === 'sprint' && green(l), () => true]) {
    const c = mine.filter(pick).sort((a, b) => a.lap_time_s - b.lap_time_s)
    if (c.length) return c[0].id
  }
  return null
}
/** The same kind of lap of another driver (race lap 23: their lap 23, Q3 run 2: their Q3 run 2), else their default lap. */
function matchingLap(laps: ExplorerLap[], from: ExplorerLap | undefined, number: string, taken: string[]): string | null {
  const same = from && laps.find(l => l.number === number && l.session === from.session && l.kind === from.kind && !taken.includes(l.id)
    && (l.kind === 'best' || (l.kind === 'race' ? l.lap === from.lap : l.segment === from.segment && l.run === from.run)))
  return same ? same.id : defaultLap(laps, number, taken)
}

/** A list that closes on a click outside or Escape. */
function usePop() {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const dismiss = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }, esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', dismiss); addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', dismiss); removeEventListener('keydown', esc) }
  }, [open])
  return { open, setOpen, root }
}
/** The list itself, under its cell; it opens on what is chosen now. */
function Menu({ right, wide, label, children }: { right: boolean; wide?: boolean; label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLeave(box, 'menu')
  useEffect(() => { const el = box.current, on = el?.querySelector<HTMLElement>('[aria-selected=true]'); if (el && on) el.scrollTop = on.offsetTop - el.clientHeight / 2 }, [])
  return <div ref={box} className={`lx-pop absolute top-[calc(100%_+_8px)] z-30 max-h-[460px] overflow-y-auto rounded-[18px] border border-dialog-line bg-dialog p-3 [box-shadow:0_30px_60px_-20px_#000c] animate-[lx-pop_.18s_ease-out] ${right ? 'right-0' : 'left-0'} ${wide ? 'w-[min(620px,92vw)]' : 'w-[min(560px,92vw)]'} upto-900:inset-x-0 upto-900:w-auto`} role="listbox" aria-label={label}>{children}</div>
}

const CELL = 'relative flex min-w-0 items-center gap-3.5 px-5.5 py-3.5 border-r border-line last:border-r-0 upto-900:border-r-0 upto-900:border-b upto-900:last:border-b-0 upto-700:px-4.5'
const PRESS = 'min-w-0 cursor-pointer rounded-lg hover:text-ink [&:hover_u]:text-ink'

export function Choose({ laps, d, turns, pick }: { laps: Lap[]; d: EventLapExplorer; turns: Turn[]; pick: (k: number, id: string | null) => void }) {
  const chosen = laps.map(l => l.id), ends = laps.map(l => l.t[l.t.length - 1]), order = ends.map((v, k) => [v, k]).sort((a, b) => a[0] - b[0]), [best, next] = order
  const won = laps.map((_, k) => turns.filter(t => t.who === k).length)
  return <section className={`mb-3.5 grid rounded-[24px] border border-line bg-(image:--glass) upto-900:grid-cols-1 ${laps.length > 2 ? 'min-[901px]:grid-cols-[minmax(0,1fr)_minmax(150px,210px)_minmax(0,1fr)_minmax(0,1fr)]' : 'min-[901px]:grid-cols-[minmax(0,1fr)_minmax(180px,250px)_minmax(0,1fr)_150px]'}`} aria-label="The laps compared">
    {laps[0] ? <Cell lap={laps[0]} k={0} d={d} chosen={chosen} pick={pick}/> : <Add k={0} d={d} chosen={chosen} pick={pick}/>}
    <div className={`${CELL} flex-col justify-center gap-0! text-center`}>{next ? <>
      <b className="text-[31px] font-[250] leading-[1.15] tracking-[-.045em] tabular-nums" style={{ color: laps[best[1]].colour }}>{(next[0] - best[0]).toFixed(3)} s</b>
      <small className="text-[12px] text-muted">{who(laps, best[1])} quicker{turns.length > 0 && (laps.length > 2 ? <> · turns {won.map((w, k) => <span key={k}>{k > 0 && ' : '}<b style={{ color: laps[k].colour }}>{w}</b></span>)}</> : ` · ${won[best[1]]} turns to ${won[next[1]]}`)}</small></> : <small className="text-[12.5px] text-muted">Pick a second lap to compare.</small>}</div>
    {laps[1] ? <Cell lap={laps[1]} k={1} d={d} chosen={chosen} pick={pick}/> : <Add k={1} d={d} chosen={chosen} pick={pick}/>}
    {laps[2] ? <Cell lap={laps[2]} k={2} d={d} chosen={chosen} pick={pick}/> : laps.length === 2 && <Add k={2} d={d} chosen={chosen} pick={pick}/>}
  </section>
}
type Side = { k: number; d: EventLapExplorer; chosen: string[]; pick: (k: number, id: string | null) => void }

function Cell({ lap, k, d, chosen, pick }: Side & { lap: Lap }) {
  const people = usePop(), list = usePop(), i = lap.info, flags = lapFlags(i), code = lap.who.driver.code
  return <div className={CELL}>
    <i className="h-9.5 w-1.25 flex-none rounded-[3px]" style={{ background: lap.colour }}/>
    <div ref={people.root} className="min-w-0"><button type="button" className={`${PRESS} block w-full text-left`} aria-expanded={people.open} aria-label={`${lap.who.name}: another driver`} onClick={() => people.setOpen(o => !o)}>
      <b className="block truncate text-[19px] leading-tight tracking-[-.02em] upto-1100:text-[16.5px]">{lap.who.name}</b><small className="block truncate text-[12px] text-muted">{teamDisplayName(lap.who.driver.team.name, d.event.season)} <u className="no-underline text-[10px] text-quiet" aria-hidden="true">▾</u></small></button>
      {people.open && <Drivers k={k} d={d} on={lap.who.driver.number} choose={n => { const id = matchingLap(d.laps, i, n, chosen.filter(c => c !== lap.id)); if (id) pick(k, id); people.setOpen(false) }}/>}</div>
    <div ref={list.root} className="ml-auto flex-none"><button type="button" className={`${PRESS} text-right`} aria-expanded={list.open} aria-label={`${code}, ${lapLabel(i)}, ${lapClock(i.lap_time_s)}: another lap`} onClick={() => list.setOpen(o => !o)}>
      <b className="block text-[27px] font-[270] leading-[1.15] tracking-[-.04em] tabular-nums upto-1100:text-[22px]">{lapClock(i.lap_time_s)}</b>
      <small className="flex items-center justify-end gap-1.5 text-[11.5px] font-medium text-muted">{i.compound && <span className="-my-1 origin-right scale-75"><Tyre compound={i.compound}/></span>}{flags.map(f => <span key={f} className={'lx-flag f-' + f.toLowerCase()} {...tip(FLAG_NAMES[f])}>{f}</span>)}{lapLabel(i)} <u className="no-underline text-[10px] text-quiet" aria-hidden="true">▾</u></small></button>
      {list.open && <Laps lap={lap} k={k} d={d} chosen={chosen} choose={id => { pick(k, id); list.setOpen(false) }}/>}</div>
    {k === 2 && <button type="button" className="absolute -right-2 -top-2 grid size-6 cursor-pointer place-items-center rounded-circle border border-line bg-dialog leading-none text-muted hover:text-ink" aria-label={`Take ${code}'s lap out`} onClick={() => pick(k, null)}>×</button>}
  </div>
}
function Add({ k, d, chosen, pick }: Side) {
  const { open, setOpen, root } = usePop()
  return <div className={`${CELL} justify-center`}><div ref={root}><button type="button" className={`${PRESS} text-[13px] font-semibold text-muted`} aria-expanded={open} onClick={() => setOpen(o => !o)}>+ {['First', 'Second', 'Third'][k]} driver</button>
    {open && <Drivers k={k} d={d} choose={n => { const from = d.laps.find(l => l.id === chosen[0]), id = matchingLap(d.laps, from, n, chosen); if (id) pick(k, id); setOpen(false) }}/>}</div></div>
}

function Drivers({ k, d, on, choose }: { k: number; d: EventLapExplorer; on?: string; choose: (number: string) => void }) {
  const colour = (x: ExplorerDriver) => explorerColours([x.driver.team.name], d.event.season, currentMode())[0]
  return <Menu right={k > 0} label="Drivers of the weekend">
    <p className="eyebrow">Drivers · qualifying and race result</p>
    {d.drivers.map(x => <button key={x.driver.number} type="button" role="option" aria-selected={on === x.driver.number} className={`lx-pop-driver fl-num ${OPTION}`} onClick={() => choose(x.driver.number)}>
      <i className="size-2.5 rounded-circle" style={{ background: colour(x) }}/><b>{x.driver.code}</b><span className="truncate text-muted">{x.name}</span>
      <span className="truncate text-muted">{x.quali_position ? `Q P${x.quali_position}` : ''}</span><span className="truncate text-muted">{x.race_position ? `Race P${x.race_position}` : ''}</span></button>)}
  </Menu>
}

function Laps({ lap, k, d, chosen, choose }: { lap: Lap; k: number; d: EventLapExplorer; chosen: string[]; choose: (id: string) => void }) {
  const mine = d.laps.filter(l => l.number === lap.info.number), taken = (id: string) => chosen.includes(id) && lap.id !== id
  const used = (id: string) => tip(taken(id) && { who: 'Already in the comparison', why: 'Pick another lap to compare it with.' })
  return <Menu right={k > 0} wide label={`${lap.who.driver.code}'s laps`}>
    {d.sessions.map(x => {
      const here = mine.filter(l => l.session === x.session), wet = x.wet ? ' · wet' : ''
      if (!here.length) return null
      if (x.session === 'qualifying' || x.session === 'sprint_qualifying') {
        const best = here.find(l => l.kind === 'best'), runs = here.filter(l => l.kind === 'run')
        return <div key={x.session} className="lx-pop-group">
          <p className="eyebrow">{SESSION_NAMES[x.session]}{wet} · quickest lap and runs from the pits</p>
          <div className="flex items-center gap-2 border-t border-t-line py-0.75">
            {best && <button type="button" className={`lx-pop-best fl-num ${OPTION}`} role="option" aria-selected={lap.id === best.id} disabled={taken(best.id)} {...used(best.id)} onClick={() => choose(best.id)}>
              <b>Quickest</b><span className="text-muted">{best.position ? `P${best.position}` : ''}</span><span className="text-muted">{lapClock(best.lap_time_s)}</span></button>}
            <span className="lx-pop-runs flex flex-wrap gap-1">{runs.map(r => <button key={r.id} type="button" role="option" aria-selected={lap.id === r.id} disabled={taken(r.id)}
              className={`fl-num ${OPTION}`} {...tip({ who: `${r.segment ?? 'Run'} run ${r.run}`, big: lapClock(r.lap_time_s), tyre: r.compound ? { compound: r.compound } : undefined, flag: r.traffic ? 'Another car within 2 s ahead' : undefined })}
              onClick={() => choose(r.id)}>{r.segment ?? 'R'}·{r.run} {lapClock(r.lap_time_s).slice(2)}{r.traffic ? '*' : ''}</button>)}</span>
          </div>
        </div>
      }
      const fastest = Math.min(...here.map(l => l.lap_time_s))
      return <div key={x.session} className="lx-pop-group">
        <p className="eyebrow">{SESSION_NAMES[x.session]}{wet} · every lap · position at the end of the lap</p>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-x-2 gap-y-0.5 border-t border-t-line pt-1">{here.map(l => {
          const f = lapFlags(l)
          return <button key={l.id} type="button" role="option" aria-selected={lap.id === l.id} disabled={taken(l.id)} className={`${OPTION} lx-race-lap fl-num` + (l.lap_time_s === fastest ? ' is-best' : '')} onClick={() => choose(l.id)}
            {...tip({ who: `Lap ${l.lap}`, big: lapClock(l.lap_time_s), say: l.lap_time_s === fastest ? 'the driver\'s quickest' : undefined, tyre: { compound: l.compound }, flag: f.map(x => FLAG_NAMES[x]).join(', ') || undefined })}>
            <b>L{l.lap}</b><span className={QUICKEST}>{lapClock(l.lap_time_s)}</span><Tyre compound={l.compound}/><span className="text-[12px] text-muted">{l.tyre_life ?? ''}</span>
            <span className="text-muted">{l.position ? `P${l.position}` : ''}</span><span className="lx-flags flex gap-0.75 overflow-hidden">{f.map(x => <i key={x} className={'lx-flag f-' + x.toLowerCase()}>{x}</i>)}</span></button>
        })}</div>
      </div>
    })}
    {mine.some(l => l.traffic) && <p className="mx-1.5 mt-2 mb-0.5 text-[11.5px] text-quiet">* another car within 2 s ahead on that lap</p>}
  </Menu>
}
