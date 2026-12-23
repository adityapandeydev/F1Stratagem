// The lap as a picture: a dark window with the lap in 3D or from above, three cameras, and what the cars do right now over it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Segments } from '../championship/Segments'
import { surname } from '../analysis/picked'
import { indexAt, timeAt, type Lap } from './lapMath'
import type { Clock } from './clock'
import { canDraw3D, type Cam, type Drawing, type Look, type Seat, type Spot } from './look'
import { Flat2D } from './flat2d'
import { RAMP, type Mode, type Road, type Turn } from './road'
import type { Scene } from './world/World'

export type Kind = '2d' | '3d'
const VIEW = 'f1s.laps.view'
const CAMS: [Cam, string][] = [['ride', 'Ride along'], ['ghost', 'Ghost car'], ['whole', 'Whole lap'], ['corner', 'Freeze a corner']]
const MODES: [Mode, string][] = [['faster', 'Faster driver'], ['speed', 'Speed'], ['gear', 'Gear'], ['braking', 'Braking']]
/** A driver's colour for words on the picture: lighter, so that dark red and blue can be read on sky and grass. */
const ink = (c: string) => `color-mix(in oklab, ${c} 62%, white)`

/** The site's switch over values that are not their labels. */
export function Choice<V>({ label, items, value, change, off }: { label: string; items: readonly (readonly [V, string])[]; value: V; change: (v: V) => void; off?: Record<string, string> }) {
  return <Segments label={label} options={items.map(i => i[1])} value={items.find(i => i[0] === value)?.[1] ?? items[0][1]} change={name => change(items.find(i => i[1] === name)![0])} off={off}/>
}
export const code = (laps: Lap[], k: number) => laps[k].who.driver.code + (laps.filter(o => o.who.driver.code === laps[k].who.driver.code).length > 1 ? ` ${k + 1}` : '')
/** A lap's driver by name; the same driver twice: with the number of the lap in the comparison. */
export const who = (laps: Lap[], k: number) => surname(laps[k].who.name) + (laps.filter(o => o.who.driver.code === laps[k].who.driver.code).length > 1 ? ` (lap ${k + 1})` : '')

/** The drawing to show: the reader's own choice, else 3D where a graphics chip draws it. `fall`: this device cannot keep up, for now. */
export function useKind() {
  const [own, setOwn] = useState(() => { const v = localStorage.getItem(VIEW); return v === '2d' || v === '3d' ? v : null }), [can] = useState(canDraw3D), [fell, setFell] = useState(false)
  return { kind: (fell ? '2d' : own ?? (can ? '3d' : '2d')) as Kind, chosen: own != null, chip: can, choose: (k: Kind) => { localStorage.setItem(VIEW, k); setFell(false); setOwn(k) }, fall: () => setFell(true) }
}

type Props = {
  road: Road; laps: Lap[]; colours: string[]; event: string; at: number[]; playing: boolean
  /** the time of every frame, and where the cars are at a time: the picture reads them itself, `at` is for the words around it */
  clock: Clock; places: (t: number) => number[]
  cam: Cam; setCam: (c: Cam) => void; seat: Seat; setSeat: (s: Seat) => void; scene: Scene; turn: number; setTurn: (i: number) => void; follow: number
  mode: Mode; setMode: (m: Mode) => void; view: ReturnType<typeof useKind>
  gap: { ahead: number; metres: number; seconds: number } | null; onScrub: (d: number) => void
}

export function Stage(p: Props) {
  const { road, laps, colours, at, cam, turn, follow, mode, scene, view: { kind, choose } } = p, seat: Seat = kind === '2d' ? 'above' : p.seat
  const host = useRef<HTMLDivElement>(null), labels = useRef(new Map<string, HTMLElement>()), drawing = useRef<Drawing | null>(null), dirty = useRef(true)
  const [pedals, setPedals] = useState(true), [spin, setSpin] = useState({ yaw: 0, tilt: 0 }), [slow, setSlow] = useState<string | null>(null), [building, setBuilding] = useState<Build | null>(null), [box, setBox] = useState<Look['inset']>(null)
  useEffect(() => setSpin({ yaw: 0, tilt: 0 }), [cam, turn, road])
  // the ghost nearest to the car the reader sits in; behind it, only a second picture from above can show it
  const ghost = cam === 'ghost' ? at.map((_, k) => k).filter(k => k !== follow).reduce((a, b) => Math.abs(at[b] - at[follow]) < Math.abs(at[a] - at[follow]) ? b : a) : follow, lead = at[ghost] - at[follow]
  const wasBehind = useRef(false); wasBehind.current = cam === 'ghost' && seat === 'onboard' && lead < (wasBehind.current ? 0 : -1.5); const inset = wasBehind.current && kind === '3d' ? box : null
  const look: Look = { cam, at, follow, turn, mode, pedals, seat, inset, ...spin }
  // the switches and the words over the picture, where no name may stand
  const blocks = useRef<Block[]>([]), T = road.turns[turn], next = road.turns.find(x => x.d > at[follow])
  const measure = () => { const o = host.current!.getBoundingClientRect(); blocks.current = [...host.current!.parentElement!.querySelectorAll('[data-over]')].map(e => { const r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top } }).filter(b => b.b > 0) }
  useLayoutEffect(measure, [cam, turn, laps, next?.name, kind, seat, !!inset])
  const now = useRef({ look, playing: p.playing, view: p.view, places: p.places }); now.current = { look, playing: p.playing, view: p.view, places: p.places }
  useLayoutEffect(() => { dirty.current = true })

  // the picture before stays, standing still, until the new one is built
  const shown = useRef(''), before = useRef<(() => void) | null>(null); useEffect(() => () => { before.current?.(); before.current = null }, [])
  useEffect(() => {
    const box = host.current!, cv = document.createElement('canvas'), left = new AbortController; cv.className = 'absolute inset-0 size-full [touch-action:pan-y]'
    const sharp = Math.min(kind === '3d' ? 1.5 : now.current.view.chip ? 2 : 1, devicePixelRatio || 1); let end: (() => void) | null = null
    const start = (d: Drawing) => {
      let moving = sharp, scale = sharp, last = 0, seen: number[] = [], told = false
      before.current?.(); before.current = null; box.prepend(cv); drawing.current = d
      const size = () => { const r = box.getBoundingClientRect(); if (r.width > 1) d.resize(r.width, r.height, scale); const w = Math.min(292, r.width * .44); setBox({ x: r.width - w - (r.width < 700 ? 14 : 20), y: r.width < 700 ? 262 : r.width < 1280 ? 20 : 84, w, h: w * .8 }); measure(); dirty.current = true }
      const ro = new ResizeObserver(size); ro.observe(box); size()
      const paint = () => { const o = now.current, spots = d.frame(o.playing ? { ...o.look, at: o.places(p.clock.now()) } : o.look); put(spots, labels.current, box.clientWidth, now.current.look.cam, kind === '2d', blocks.current) }
      const loop = (time: number) => {
        // standing still it is always as sharp as the screen
        const want = now.current.playing ? moving : sharp; if (want !== scale) { scale = want; size() }
        if (!dirty.current && !now.current.playing) { last = 0; return }
        dirty.current = false; paint()
        // while it plays: too slow for smooth driving = fewer pixels, and when that is not enough the way to the other drawing
        if (!now.current.playing || document.hidden) { last = 0; return }
        if (last) seen.push(time - last)
        last = time
        if (seen.length < 15) return
        const mid = [...seen].sort((a, b) => a - b)[seen.length >> 1]; if (seen.length < 45 && mid < 45) return
        seen = []
        if (mid > 24 && moving > .6) moving = Math.max(.6, moving * .75); else if (mid > 40 && !told && kind === '3d') { told = true; if (!now.current.view.chosen) { now.current.view.fall(); setSlow('3D runs slowly on this device, so this is the 2D version.') } else setSlow('3D runs slowly on this device. 2D shows the same and is lighter.') }
      }
      const stop = p.clock.each(loop), lost = (e: Event) => { e.preventDefault(); now.current.view.fall() }; cv.addEventListener('webglcontextlost', lost)
      end = () => { stop(); ro.disconnect(); cv.removeEventListener('webglcontextlost', lost); drawing.current = null; before.current = () => { d.destroy(); cv.remove() } }
    }
    if (kind === '2d') { setBuilding(null); shown.current = ''; try { start(new Flat2D(cv, road, colours)) } catch { cv.remove() } }
    else { const whole = shown.current !== '3d ' + scene.layout, tell = (step: string, share: number) => { if (!left.signal.aborted) setBuilding({ step, share, whole }) }; tell('Reading the map', .02)
      import('./world/World').then(m => m.openWorld(cv, road, colours, scene, left.signal, tell)).then(d => { if (left.signal.aborted) d.destroy(); else { start(d); shown.current = '3d ' + scene.layout; setBuilding(null) } }).catch(e => { if (left.signal.aborted) return; console.error(e); setBuilding(null); now.current.view.fall() }) }
    return () => { left.abort(); end?.() }
  }, [road, kind, colours, p.clock, scene])

  // near the road: go to that point of the lap; elsewhere: turn the picture (its first and last camera only)
  const drag = useRef<{ x: number; y: number; yaw: number; tilt: number; road: boolean } | null>(null)
  const point = (e: React.PointerEvent) => { const r = host.current!.getBoundingClientRect(); return drawing.current?.near(e.clientX - r.left, e.clientY - r.top) ?? null }
  const down = (e: React.PointerEvent) => { if (cam === 'ride' || cam === 'ghost') return; const s = point(e); drag.current = { x: e.clientX, y: e.clientY, ...spin, road: s != null }; if (s != null) p.onScrub(s); e.currentTarget.setPointerCapture(e.pointerId) }
  const move = (e: React.PointerEvent) => { const g = drag.current; if (!g) return; if (g.road) { const s = point(e); if (s != null) p.onScrub(s) } else setSpin({ yaw: Math.round(g.yaw + (e.clientX - g.x) * .35), tilt: kind === '3d' ? Math.max(-26, Math.min(46, g.tilt + (e.clientY - g.y) * .25)) : 0 }) }

  const label = (id: string, colour: string, children: ReactNode, dashed = false) => <span key={id} ref={el => { if (el) labels.current.set(id, el); else labels.current.delete(id) }} style={{ '--c': colour } as CSSProperties}
    className={`${dashed ? 'border-dashed ' : ''}absolute left-0 top-0 whitespace-nowrap rounded-[10px] border border-(--c) bg-[#07090ed0] px-2.5 py-1 text-[12.5px] font-bold text-white opacity-0 will-change-transform upto-700:px-2 upto-700:py-0.5 upto-700:text-[11px]`}>{children}</span>
  // the names on the turns, the largest gain first: a name that finds no room gives way to it
  const pins = useMemo(() => road.turns.map((x, i) => ({ x, i })).sort((a, b) => b.x.margin - a.x.margin), [road])
  return <section data-aside="" className="lx-stage relative overflow-hidden rounded-[30px] border border-[#ffffff17] bg-[#050608] text-ink upto-700:rounded-[22px]" style={{ '--glow': colours[1] ?? colours[0] } as CSSProperties} aria-label="The lap as a picture">
    <div data-over="" className="z-3 flex flex-wrap justify-end gap-2.5 p-5 upto-1280:justify-start upto-1280:pb-0 upto-700:gap-2 upto-700:p-3.5 upto-700:pb-0 min-[1281px]:absolute min-[1281px]:right-0 min-[1281px]:top-0">
      {cam === 'ghost' ? <Choice label="Seen from" value={seat} change={p.setSeat} items={[['onboard', 'Onboard'], ['above', 'Helicopter']] as const} off={kind === '2d' ? { Onboard: '2D shows the road from above only. Switch to 3D to sit in the car.' } : undefined}/> : cam === 'corner' ? <Choice label="The road shows" value={pedals} change={setPedals} items={[[true, 'Pedals'], [false, MODES.find(m => m[0] === mode)![1]]]}/> : <Choice label="Colour the road by" value={mode} change={p.setMode} items={MODES}/>}
      <Choice label="Camera" value={cam} change={p.setCam} items={road.turns.length ? CAMS : CAMS.slice(0, 2)}/>
      <Choice label="View" value={kind} change={k => { setSlow(null); choose(k) }} items={[['2d', '2D'], ['3d', '3D']] as const}/>
    </div>
    <div ref={host} className={`relative h-[clamp(540px,calc(100vh-150px),800px)] ${cam === 'corner' ? 'upto-700:h-[720px]' : 'upto-700:h-[620px]'} ${cam === 'ride' || cam === 'ghost' ? '' : 'cursor-grab active:cursor-grabbing'}`} role="img" aria-label={`${CAMS.find(c => c[0] === cam)![1]}: ${laps.map((_, k) => who(laps, k)).join(', ')}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      <div className={`pointer-events-none absolute inset-0 ${kind === '3d' ? 'bg-[linear-gradient(#0506088c,transparent_20%,transparent_78%,#05060894)]' : 'bg-[linear-gradient(#050608b0,transparent_20%,transparent_84%,#0506089c)]'}`}/>
      {kind === '2d' && (cam === 'ride' || cam === 'ghost') && <div className="pointer-events-none absolute inset-y-0 left-0 w-107 bg-[linear-gradient(90deg,#050608d0_30%,transparent)] upto-700:hidden"/>}
      {kind === '3d' && <div className="pointer-events-none absolute left-0 top-0 h-60 w-180 bg-[radial-gradient(100%_100%_at_0_0,#050608b8,transparent)] upto-700:w-full"/>}
      <div className="pointer-events-none absolute inset-0 overflow-hidden [text-shadow:0_1px_2px_#000a]">
        {cam !== 'corner' && cam !== 'ghost' && pins.map(({ x, i }) => label('turn' + i, colours[x.who], <>{cam === 'ride' ? 'Turn ' : ''}{x.name}<em className="ml-1.5 not-italic text-(--c)">{code(laps, x.who)} {x.margin.toFixed(3)}</em></>))}
        {laps.slice(0, cam === 'corner' ? 3 : 2).map((_, k) => { const q = (cam === 'corner' ? T : next)?.laps[k], turnAt = (cam === 'corner' ? T : next)?.d ?? 0
          return label('brake' + k, colours[k], <>{code(laps, k)} brakes<em className={`ml-1.5 not-italic ${cam === 'corner' ? 'text-(--c)' : 'text-[#ff6474]'}`}>{q?.brake != null ? metres(turnAt - q.brake) : 0} m before</em></>) })}
        {laps.map((l, k) => label('car' + k, colours[k], <>{code(laps, k)}{cam === 'corner' && ` ${Math.round(l.speed[indexAt(l, at[k])])} km/h`}{cam === 'ghost' && k !== follow && <em className="ml-1.5 not-italic text-(--c)">ghost</em>}</>, cam === 'ghost' && k !== follow))}
      </div>
      <Words {...p} seat={seat} lead={lead} ghost={ghost} T={T} next={next}/>
      {cam === 'ghost' && <Lead laps={laps} colours={colours} me={follow} ghost={ghost} at={at}/>}
      {inset && <div data-over="" className="pointer-events-none absolute z-2 overflow-hidden rounded-[20px] border border-[#ffffff40] shadow-[0_24px_50px_-20px_#000]" style={{ left: inset.x, top: inset.y, width: inset.w, height: inset.h }}><p className="absolute left-3.5 top-2.5 text-[12px] font-semibold [text-shadow:0_1px_3px_#000]">Helicopter</p></div>}
      {cam === 'ride' && <Mini road={road} colours={colours} at={at[follow]}/>}
      {cam === 'corner' ? T && <TurnTable laps={laps} T={T} colours={colours}/>
        : <div className={`${laps.length > 2 ? 'of-3 ' : ''}pointer-events-none absolute inset-x-6.5 upto-700:inset-x-3.5 upto-700:bottom-3.5 upto-700:grid upto-700:grid-cols-[repeat(auto-fit,minmax(0,1fr))] upto-700:gap-3 ${cam === 'ride' || cam === 'ghost' ? kind === '2d' ? 'top-[27%] bottom-6 flex flex-col justify-between upto-700:top-auto' : 'top-[44%] upto-700:top-auto' : 'bottom-5.5'} `}>
          {laps.map((l, k) => <Hud key={l.id + k} lap={l} name={who(laps, k)} colour={colours[k]} d={at[k]} small={cam === 'whole' || laps.length > 2} ghost={cam === 'ghost' && k !== follow} panel={kind === '3d'}
            place={(cam === 'ride' || cam === 'ghost') && kind === '2d' ? laps.length > 2 ? '' : k ? 'mb-[14%]' : '' : k === 1 ? `absolute right-0 ${cam === 'whole' ? 'bottom-0' : 'top-0 [transform:perspective(900px)_rotateY(-20deg)]'}` : k === 2 ? `absolute left-0 ${cam === 'whole' ? 'bottom-34' : 'top-38 [transform:perspective(900px)_rotateY(20deg)]'}` : `absolute left-0 ${cam === 'whole' ? 'bottom-0' : 'top-0 [transform:perspective(900px)_rotateY(20deg)]'}`}/>)}
        </div>}
      {cam === 'ride' && p.gap && <p className="pointer-events-none absolute inset-x-0 bottom-7 text-center [text-shadow:0_0_18px_#000,0_1px_4px_#000] upto-700:bottom-33"><b className="block text-[46px] font-[250] leading-[1.1] tracking-[-.045em] tabular-nums upto-700:text-[32px]">{p.gap.metres.toFixed(p.gap.metres < 100 ? 1 : 0)} m</b>
        <span className="text-[13px] text-[#c6c9d3]"><b style={{ color: ink(colours[p.gap.ahead]) }}>{code(laps, p.gap.ahead)}</b> ahead · {p.gap.seconds.toFixed(3)} s</span></p>}
      {kind === '3d' && <a className="absolute right-6 bottom-1.5 z-2 text-[10.5px] text-[#ffffff9c] no-underline hover:underline [text-shadow:0_1px_2px_#000] upto-700:right-4 upto-700:bottom-0 upto-700:text-[9.5px]" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>}
      <Building now={building} road={road} event={p.event}/>
      {slow && <p className="absolute left-1/2 bottom-4 -translate-x-1/2 z-4 flex items-center gap-3 rounded-2xl border border-line bg-[#0b0d13f0] px-4 py-2.5 text-[13px] upto-700:inset-x-3 upto-700:translate-x-0" role="status">{slow}
        {kind === '3d' && <button type="button" className="font-bold cursor-pointer whitespace-nowrap underline underline-offset-3" onClick={() => { setSlow(null); choose('2d') }}>Show 2D</button>}<button type="button" className="text-muted text-[17px] leading-none cursor-pointer" aria-label="Close" onClick={() => setSlow(null)}>×</button></p>}
    </div>
  </section>
}

/** Braking points and the like: the feed says every 10 m whether the brakes are on. */
const metres = (d: number) => Math.round(d / 10) * 10

type Block = { l: number; r: number; t: number; b: number }
/** Puts the names where the drawing says, none over another: the cars first, then the turns, the largest gain first. A turn's name
 *  that finds no room is left out. Nor does one stand behind the switches or the words: it goes under them, a turn's is left out. */
function put(spots: Spot[], els: Map<string, HTMLElement>, width: number, cam: Cam, flat: boolean, blocks: Block[]) {
  const at = new Map(spots.map(s => [s.id, s])), taken: { x: number; y: number; w: number }[] = []; let turns = 0; const cars = spots.filter(s => s.id.startsWith('car')).length, wide = width > 1240
  const rank = (id: string) => id.startsWith('car') ? 0 : id.startsWith('brake') ? 1 : 2
  for (const [id, el] of [...els].sort((a, b) => rank(a[0]) - rank(b[0]))) {
    const s = at.get(id); let on = !!s?.on
    if (rank(id) === 2 && on && width < 700 && ++turns > 6) on = false
    if (s && on) {
      const w = el.offsetWidth, car = rank(id) === 0, turn = rank(id) === 2, under = !turn && (car ? (cam !== 'ride' || flat) && cars > 1 && id === `car${cars - 1}` : id === 'brake1')
      const x = Math.max(w / 2 + 6, Math.min(width - w / 2 - 6, s.x)), top = cam === 'ride' ? 0 : wide ? x - w / 2 < 600 && !turn ? 148 : 96 : 40
      let first = Math.max(top, s.y + (under ? car ? 48 : 34 : car ? -20 : -8))
      const block = blocks.find(b => x + w / 2 > b.l - 6 && x - w / 2 < b.r + 6 && first > b.t && first - 30 < b.b); if (block) { if (turn) on = false; else first = block.b + 38 }
      const most = turn ? cam === 'whole' ? 52 : 40 : 90; let y = first
      while (on && taken.some(o => Math.abs(o.x - x) < (o.w + w) / 2 + 3 && Math.abs(o.y - y) < 28)) { y += under ? 4 : -4; if (Math.abs(first - y) > most || y < top) on = !turn ? (y = first, true) : false; if (y === first) break }
      if (turn && cam === 'ride' && y < 112) on = false
      if (on) { taken.push({ x, y, w }); el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)` }
    }
    el.style.opacity = on ? '1' : '0'
  }
}

/** What the picture shows, in one large line and one small one. */
function Words({ road, laps, colours, event, at, cam, turn, setTurn, follow, mode, seat, lead, ghost, view: { kind }, T, next }: Props & { lead: number; ghost: number; T?: Turn; next?: Turn }) {
  const light = kind === '3d' ? cam === 'ride' ? 'line' : 'wall' : 'light', name = (k: number) => <b style={{ color: ink(colours[k]) }}>{code(laps, k)}</b>
  let eye: ReactNode, big: ReactNode, small: ReactNode
  const ramp = <i className="mx-1.5 inline-block h-2 w-20 rounded-[3px] align-[-1px]" style={{ background: `linear-gradient(90deg, ${RAMP.join(', ')})` }}/>
  const road_ = kind === '3d' && cam === 'ride' ? 'line' : 'road', key = mode === 'speed' ? <>The {road_} is dark where the car is slow{ramp}and light where it is fast.</> : mode === 'gear' ? <>The {road_}: gear 1{ramp}gear 8.</> : mode === 'braking' ? `The ${road_} is red where the car on ${kind === '3d' ? 'it' : 'that side'} brakes.` : null, near = Math.abs(lead) < 1.5
  if (cam === 'ride') {
    const s = at[follow], to = next?.d ?? road.L, [a, b] = next?.laps ?? [], later = a?.brake != null && b?.brake != null ? metres(a.brake - b.brake) : 0, up = Math.round(road.height(to) - road.height(s))
    eye = 'Next'; big = <>{next ? `Turn ${next.name}` : 'The line'} <span className="text-muted">in {Math.max(0, Math.round(to - s))} m</span></>
    small = key ?? (next && a?.brake != null && b?.brake != null ? <>Where the {light} turns red, they brake: {later ? <>{name(later > 0 ? 0 : 1)} about {Math.abs(later)} m later.</> : 'both at the same point.'}</>
      : next && a && (a.brake != null) !== (b?.brake != null) && b ? <>Only {name(a.brake != null ? 0 : 1)} brakes for it.</> : up >= 12 ? `Up the hill: ${up} m of climb.` : up <= -12 ? `Down the hill: ${-up} m.` : kind === '3d' ? 'The line under each car has the colour of the driver who gains there. Red: braking.' : 'The wider the light, the faster the car. Red: braking.')
  } else if (cam === 'ghost') {
    const to = next?.d ?? road.L, side = seat === 'onboard'
    eye = `${next ? `Turn ${next.name}` : 'The line'} in ${Math.max(0, Math.round(to - at[follow]))} m`
    big = near ? <>{who(laps, ghost)}’s ghost is <span className="text-[#d3d6df]">right with you</span></> : <>{who(laps, ghost)}’s ghost is <span className="text-[#d3d6df]">{lead > 0 ? 'in front of you' : 'behind you'}</span></>
    small = side && lead < -1.5 && kind === '3d' ? 'It can’t be seen from the car, so the helicopter picture opens in the corner. It closes when the ghost is in front again.'
      : side ? next && next.laps.some(l => l.brake != null) ? `Both laps started at the same moment. The lines across the road are where each of them starts to brake for turn ${next.name}.` : 'Both laps started at the same moment, and both cars drive on the same line.'
      : 'Seen from above, so a ghost next to you or behind you stays in the picture. The cars can drive through each other.'
  } else if (cam === 'whole') {
    const ends = laps.map(l => l.t[l.t.length - 1]), best = ends.indexOf(Math.min(...ends)), mine = road.turns.filter(x => x.who === best).sort((x, y) => y.margin - x.margin)[0]
eye = kind === '3d' ? road.climb ? <>{event}, {Math.round(road.climb)} m of climb</> : `${event}` : `${event}, from above`
    big = mine ? `${who(laps, best)} wins it in turn ${mine.name}` : who(laps, best) + ' is quicker'
    small = key ?? `${kind === '3d' ? 'Height' : 'Width'} of the ${light}: speed. Colour: who gained time there. Red: braking.`
  } else if (T) {
    const i = turn, go = (d: number) => setTurn((i + d + road.turns.length) % road.turns.length), arrow = 'pointer-events-auto size-7 rounded-full border border-line text-[15px] leading-none text-muted cursor-pointer hover:text-ink hover:border-muted'
    eye = <span className="inline-flex items-center gap-2"><button type="button" className={arrow} aria-label="The turn before" onClick={() => go(-1)}>‹</button>Turn {T.name}, a car every 0.3 s<button type="button" className={arrow} aria-label="The next turn" onClick={() => go(1)}>›</button></span>
    big = <>{who(laps, T.who)} {T.margin.toFixed(3)} s <span className="text-muted">gained here</span></>
    small = <>Cars close together: slow. Far apart: fast. The road shows the pedals: <b className="text-[#ff5566]">brake</b>, <b className="text-[#2ee07f]">throttle</b>, neither.</>
  }
  return <div data-over="" className="pointer-events-none absolute left-7 top-6 max-w-[620px] upto-700:inset-x-4.5 upto-700:top-4" onPointerDown={e => e.stopPropagation()}><p className="eyebrow [&&]:mb-0 text-muted">{eye}</p><p className="text-[40px] font-[250] leading-[1.1] tracking-[-.045em] tabular-nums [text-shadow:0_0_18px_#000,0_1px_4px_#000] upto-700:text-[27px]">{big}</p><p className={`mt-1 text-[14px] text-[#d6d9e2] upto-700:text-[12.5px] ${cam === 'ride' || cam === 'ghost' ? 'max-w-[400px]' : ''}`}>{small}</p></div>
}

/** The circuit in small, in the colours of who gained where, with the car on it. */
function Mini({ road, colours, at }: { road: Road; colours: string[]; at: number }) {
  const { paths, to } = useMemo(() => {
    const n = 180, P = Array.from({ length: n + 1 }, (_, i) => road.at(i / n * road.L).p), x = P.map(p => p[0]), y = P.map(p => -p[1]), x0 = Math.min(...x), y0 = Math.min(...y), k = Math.min(124 / (Math.max(...x) - x0), 78 / (Math.max(...y) - y0))
    const to = (s: number) => { const p = road.at(s).p; return [(p[0] - x0) * k + 8, (-p[1] - y0) * k + 8] }
    const paths: { c: string; d: string }[] = []; for (let i = 0; i < n; i++) { const s = i / n * road.L, c = colours[road.won(s)], last = paths.at(-1), p = to(s), q = to(s + road.L / n); if (last?.c === c) last.d += `L${q}`; else paths.push({ c, d: `M${p}L${q}` }) }
    return { paths, to } }, [road, colours]), [x, y] = to(at)
  return <svg className="pointer-events-none absolute left-7 top-33 upto-900:hidden" width="140" height="94" aria-hidden="true">{paths.map((p, i) => <path key={i} d={p.d} fill="none" stroke={p.c} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>)}<circle cx={x} cy={y} r="6.5" fill="#fff" stroke="#07090e" strokeWidth="2.5"/></svg>
}

type Build = { step: string; share: number; /** nothing of this circuit is on the screen yet */ whole: boolean }
/** While a circuit is built: its outline is driven once round as the work goes on. When only the laps change, the picture before stays
 *  in view and a small note says that the new one is coming. */
function Building({ now, road, event }: { now: Build | null; road: Road; event: string }) {
  const [last, setLast] = useState<Build | null>(now); useEffect(() => { if (now) { setLast(now); return } const t = setTimeout(() => setLast(null), 450); return () => clearTimeout(t) }, [now])
  const [d, box] = useMemo(() => { const P = Array.from({ length: 240 }, (_, i) => road.at(i / 240 * road.L).p), x = P.map(p => p[0]), y = P.map(p => -p[1]), x0 = Math.min(...x), y0 = Math.min(...y), k = 400 / Math.max(Math.max(...x) - x0, (Math.max(...y) - y0) * 1.7); return [`M${P.map(p => `${((p[0] - x0) * k).toFixed(1)} ${((-p[1] - y0) * k).toFixed(1)}`).join('L')}Z`, `-12 -12 ${(Math.max(...x) - x0) * k + 24} ${(Math.max(...y) - y0) * k + 24}`] }, [road])
  const b = now ?? last; if (!b) return null
  const share = now ? b.share : 1, bar = { role: 'progressbar', 'aria-label': `Building the circuit: ${b.step}`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(share * 100) } as const
  const fade = `transition-opacity duration-400 motion-reduce:transition-none ${now ? 'opacity-100' : 'opacity-0'}`, glide = 'transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none'
  if (!b.whole) return <div {...bar} className={`${fade} pointer-events-none absolute left-1/2 top-[42%] z-2 -translate-x-1/2 rounded-2xl border border-[#ffffff1f] bg-[#07090ed9] px-5 py-3 text-center text-[13px] font-semibold text-white`}>Bringing the cars to the track
    <span className="mt-2.5 block h-1 w-52 overflow-hidden rounded-full bg-[#ffffff26]"><i className="block h-full origin-left rounded-full bg-white transition-transform duration-500 ease-out motion-reduce:transition-none" style={{ transform: `scaleX(${share})` }}/></span></div>
  return <div {...bar} className={`${fade} pointer-events-none absolute inset-0 z-2 grid place-content-center justify-items-center gap-7 bg-[radial-gradient(70%_70%_at_50%_45%,#12151d,#050608)] px-6 text-center`}>
    <svg viewBox={box} className="h-auto max-h-[300px] w-[min(400px,70vw)] overflow-visible" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} stroke="#ffffff1c" strokeWidth="7"/><path className={glide} d={d} pathLength={100} stroke="#fff" strokeWidth="3" strokeDasharray="100 100" strokeDashoffset={100 - share * 100}/><path className={glide} d={d} pathLength={100} stroke="var(--glow)" strokeWidth="13" strokeDasharray="0.01 200" strokeDashoffset={-share * 99.9}/></svg>
    <div><p className="text-[30px] font-[250] leading-tight tracking-[-.03em] text-white upto-700:text-[24px]">{event}</p><p className="mt-2 text-[14px] text-[#b9bdc9]">{b.step}</p></div>
  </div>
}

/** How far the ghost is in front or behind, in metres and in the seconds that takes. */
function Lead({ laps, colours, me, ghost, at }: { laps: Lap[]; colours: string[]; me: number; ghost: number; at: number[] }) {
  const m = at[ghost] - at[me], front = m > 0 ? ghost : me, back = m > 0 ? me : ghost, seconds = Math.abs(timeAt(laps[back], at[front]) - timeAt(laps[back], at[back]))
  return <div className="pointer-events-none absolute left-1/2 top-21 -translate-x-1/2 rounded-[18px] border border-[#ffffff14] bg-[#07090e8c] px-5 pt-1.5 pb-3.5 text-center upto-1280:top-6 upto-900:top-34 upto-900:left-3.5 upto-900:translate-x-0 upto-900:px-3.5 upto-900:text-left"><b className="block text-[50px] font-[250] leading-[1.08] tracking-[-.045em] tabular-nums upto-700:text-[36px]">{Math.abs(m).toFixed(Math.abs(m) < 100 ? 1 : 0)} m</b>
    <span className="text-[13.5px] text-[#d0d3dc]"><b style={{ color: ink(colours[front]) }}>{code(laps, front)}</b> ahead · {seconds.toFixed(3)} s</span>
    <span className="relative mx-auto mt-2.5 block h-1.5 w-75 rounded-[4px] bg-[#ffffff33] upto-900:mx-0 upto-700:w-50" aria-hidden="true"><i className="absolute left-1/2 -top-1 -ml-px h-3.5 w-0.5 bg-white"/><i className="absolute top-0 h-1.5 rounded-[4px]" style={{ [m > 0 ? 'left' : 'right']: '50%', width: `${Math.min(50, Math.abs(m) * 2.5)}%`, background: colours[ghost] }}/></span></div>
}

/** What a car does right now: speed, gear and pedals. */
function Hud({ lap, name, colour, d, small, ghost, panel, place }: { lap: Lap; name: string; colour: string; d: number; small: boolean; ghost: boolean; panel: boolean; place: string }) {
  const k = indexAt(lap, d), thr = Math.round(Math.max(0, Math.min(100, lap.throttle[k]))), gear = lap.gear[k], bar = 'block h-1.75 overflow-hidden rounded-[5px] bg-[#ffffff1c]'
  return <div className={`${place} ${small ? 'w-56' : 'w-73'} ${panel ? 'rounded-[18px] border border-[#ffffff14] bg-[#07090ea8] px-3.5 py-3 upto-700:rounded-[15px] upto-700:px-2.5 upto-700:py-2' : ''} [text-shadow:0_0_14px_#000c,0_1px_3px_#000a] upto-700:static upto-700:w-auto upto-700:[transform:none] upto-700:m-0`}>
    <p className="flex items-center gap-2 text-[14px] font-bold upto-700:text-[12.5px]"><i className={ghost ? 'h-4.25 w-1.75 rounded-[2px] border-[1.5px] border-dashed' : 'h-4.25 w-1 rounded-[2px]'} style={ghost ? { borderColor: colour } : { background: colour }}/><span className="truncate">{name}</span>{ghost && <i className="rounded-[7px] border border-[#ffffff40] px-2 py-0.5 text-[10.5px] font-bold not-italic uppercase tracking-[.08em] text-[#b0b3bf] upto-700:px-1.5 upto-700:text-[9px]">Ghost</i>}</p>
    <p className="flex items-end gap-2"><b className={`${small ? 'text-[56px]' : 'text-[78px]'} font-extralight leading-[.98] tracking-[-.065em] tabular-nums upto-700:text-[42px] ${ghost ? 'text-transparent [-webkit-text-stroke:1.6px_#ffffffe0] [text-shadow:none] upto-700:[-webkit-text-stroke-width:1px]' : ''}`}>{Math.round(lap.speed[k])}</b><small className="pb-2.5 text-[12.5px] text-muted upto-700:pb-1 upto-700:text-[11px]">km/h</small>
      {gear != null && <span className={`ml-auto ${small ? 'text-[24px]' : 'text-[34px]'} pb-1 font-light leading-none tabular-nums upto-700:text-[20px]`}><small className="mr-1.5 text-[10.5px] font-bold tracking-[.12em] text-muted upto-700:mr-1 upto-700:text-[9px] upto-700:tracking-[.06em] [.of-3_&]:upto-700:hidden">GEAR</small>{gear}</span>}</p>
    <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-muted"><p><span className={bar}><i className="block h-full rounded-[5px] bg-[#2ee07f]" style={{ width: `${thr}%` }}/></span>throttle<span className="upto-700:hidden"> {thr} %</span></p><p><span className={bar}><i className="block h-full rounded-[5px] bg-[#ff3b4e]" style={{ width: lap.brake[k] ? '100%' : 0 }}/></span>brake</p></div>
  </div>
}

/** A frozen turn in figures. */
function TurnTable({ laps, T, colours }: { laps: Lap[]; T: Turn; colours: string[] }) {
  const rows: [string, (number | null)[], string, boolean, string][] = [['Brakes before the turn', T.laps.map(l => l.brake == null ? null : metres(T.d - l.brake)), 'm', true, 'no brake'], ['Slowest point', T.laps.map(l => Math.round(l.slow)), 'km/h', false, ''],
    ['Back on the throttle', T.laps.map(l => l.throttle == null ? null : metres(l.throttle - T.d)), 'm', true, T.laps.every(l => !l.flat && l.throttle == null) ? 'later' : 'stays on it'], ['Time through it', T.laps.map(l => l.time), 's', true, '']]
  const cols = { gridTemplateColumns: `minmax(0,1fr) repeat(${laps.length}, minmax(68px, 88px))` }
  return <div className="absolute right-7 bottom-6.5 w-95 max-w-[calc(100%-28px)] rounded-[20px] border border-[#ffffff1c] bg-[#0a0c12cc] px-4.5 pt-3.5 pb-2 upto-700:inset-x-3.5 upto-700:bottom-3.5 upto-700:w-auto" onPointerDown={e => e.stopPropagation()}>
    <p className="grid pb-2 text-[12px] font-bold" style={cols}><span className="text-muted">Turn {T.name}</span>{laps.map((_, k) => <span key={k} className="text-right" style={{ color: colours[k] }}>{code(laps, k)}</span>)}</p>
    {rows.map(([name, v, unit, low, none]) => { const has = v.filter((x): x is number => x != null), best = low ? Math.min(...has) : Math.max(...has)
      return <p key={name} className="grid border-t border-[#ffffff1c] py-2 text-[13.5px]" style={cols}><span className="text-muted">{name}</span>{v.map((x, k) => <b key={k} className="text-right tabular-nums whitespace-nowrap" style={{ color: colours[k], opacity: x === best ? 1 : .72 }}>{x == null ? none : unit === 's' ? `${x.toFixed(3)} s` : unit === 'm' ? x < 0 ? `${-x} m before` : `${x} m` : `${x} ${unit}`}</b>)}</p> })}
  </div>
}
