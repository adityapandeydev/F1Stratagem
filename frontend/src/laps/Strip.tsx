// Under the picture: play, and the lap as one bar per turn (who gained there, and how much) over the height of the road.
import { useRef, type PointerEvent } from 'react'
import { useWidth } from '../ui/width'
import { tip } from '../ui/tip'
import { timeAt, type Lap } from './lapMath'
import type { Turn } from './road'
import { Choice, code, who } from './Stage'

const H = 104, MID = 46

export function Strip({ laps, turns, length, height, d, frozen, playing, play, go, nudge, rate, setRate, follow, setFollow, ride }: {
  laps: Lap[]; turns: Turn[]; length: number; height: ((m: number) => number) | null; d: number; frozen: number | null; playing: boolean; play: () => void
  /** to a point of the lap (m); a frozen corner: to the turn there */
  go: (d: number) => void; nudge: (seconds: number) => void; rate: number; setRate: (r: number) => void; follow: number; setFollow: (k: number) => void; ride: 'with' | 'behind'
}) {
  const [box, W] = useWidth<HTMLDivElement>(240, 1400), drag = useRef(false), x = (m: number) => m / length * W
  const most = Math.max(.001, ...turns.map(t => t.margin)), at = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(); return Math.max(0, Math.min(length, (e.clientX - r.left) / r.width * length)) }
  const hs = height ? Array.from({ length: 141 }, (_, i) => height(i / 140 * length)) : [], high = Math.max(...hs, 1), here = frozen ?? turns.findIndex(t => d >= t.from && d < t.to), X = x(frozen == null ? d : turns[frozen].d)
  return <section data-aside="" className="mt-3.5 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-2.5 rounded-[26px] border border-line bg-(image:--glass) px-5.5 pt-5 pb-3.5 upto-700:gap-x-3.5 upto-700:rounded-[22px] upto-700:px-4" aria-label="Playback">
    <button type="button" className="grid size-13.5 cursor-pointer place-items-center rounded-circle bg-(image:--tab-ink) text-tab-ink-text shadow-(--tab-ink-shadow) transition-transform active:scale-94 upto-700:size-11.5" aria-label={playing ? 'Pause' : 'Play'} onClick={play}>
      {playing ? <svg className="fill-current" width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><rect x="1" y="1" width="5" height="16" rx="1.5"/><rect x="10" y="1" width="5" height="16" rx="1.5"/></svg>
        : <svg className="ml-0.5 fill-current" width="18" height="20" viewBox="0 0 20 22" aria-hidden="true"><path d="M2 1 19 11 2 21Z"/></svg>}
    </button>
    <div ref={box} className="min-w-0 cursor-pointer select-none rounded-lg [touch-action:pan-y]" role="slider" tabIndex={0} aria-label="Place on the lap" aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(d)} aria-valuetext={`${Math.round(d)} m${turns[here] ? `, turn ${turns[here].name}` : ''}`}
      onPointerDown={e => { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); go(at(e)) }} onPointerMove={e => { if (drag.current) go(at(e)) }} onPointerUp={() => { drag.current = false }} onPointerCancel={() => { drag.current = false }}
      onKeyDown={e => { const s = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0; if (!s) return; e.preventDefault(); if (frozen == null) nudge(s * .5); else go(turns[(frozen + s + turns.length) % turns.length].d) }}>
      <svg className="block w-full overflow-visible" viewBox={`0 0 ${W} ${H}`} height={H} preserveAspectRatio="none" aria-hidden="true">
        {height && <path d={`M0 ${H}${hs.map((v, i) => `L${(i / 140 * W).toFixed(1)} ${(H - 3 - v / high * 24).toFixed(1)}`).join('')}L${W} ${H}Z`} className="fill-surface stroke-line"/>}
        <path d={`M0 ${MID}H${W}`} className="stroke-line"/>
        {turns.map((t, i) => { const a = x(t.from), w = x(t.to) - a, h = Math.max(2, t.margin / most * 34), up = t.who === 0
          return <g key={t.name} {...tip({ who: `Turn ${t.name}`, big: `${t.margin.toFixed(3)} s`, say: `${who(laps, t.who)} gained here`, foot: frozen == null ? 'Click to go there' : 'Click to freeze it' })}>
            <rect x={a} y={0} width={w} height={H} fill="transparent"/>
            <rect x={a + 1.5} y={up ? MID - h : MID} width={Math.max(1, w - 3)} height={h} rx={Math.min(4, h / 2)} fill={laps[t.who].colour} opacity={i === here ? 1 : .68}/>
            {w > t.name.length * 7 + 5 && <text x={a + w / 2} y={up ? MID + 15 : MID - 7} textAnchor="middle" className={i === here ? 'fill-ink text-[11px] font-bold' : 'fill-muted text-[11px] font-semibold'}>{t.name}</text>}</g> })}
        <g className="fill-ink stroke-ink"><path d={`M${X} -4V${H}`} strokeWidth="2"/><circle cx={X} cy={-4} r={6} stroke="none"/></g>
      </svg>
    </div>
    <div className="col-span-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 text-[12.5px] text-muted min-[701px]:pl-18.5">
      <span className="min-w-0 flex-1 basis-80 leading-normal">{turns.length ? <>Every turn of the lap: <b style={{ color: laps[0].colour }}>up, {who(laps, 0)} gains</b>; {laps.slice(1).map((l, k) => <span key={l.id}>{k > 0 && ' or '}<b style={{ color: l.colour }}>{k ? '' : 'down, '}{who(laps, k + 1)}</b></span>)}<b style={{ color: laps.length > 2 ? undefined : laps[1].colour }}> gains</b>.{height && ' Below: the height of the road.'}</> : `${timeAt(laps[0], d).toFixed(1)} s into the lap`}</span>
      <span className="flex flex-wrap gap-2.5"><Choice label="Playback speed" value={rate} change={setRate} items={[[.5, '½×'], [1, '1×'], [2, '2×']]}/>
        {<Choice label={ride === 'with' ? 'The car to ride with' : 'Ride behind'} value={follow} change={setFollow} items={laps.map((_, k) => [k, `${ride === 'with' ? 'Ride with' : 'Behind'} ${code(laps, k)}`] as const)}/>}</span>
    </div>
  </section>
}
