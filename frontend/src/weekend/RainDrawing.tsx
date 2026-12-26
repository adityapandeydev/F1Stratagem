import type { CircuitRain } from '../api/types/circuit-rain'
import { tip } from '../ui/tip'

const HIGH = 200, WIDE = 340
// a fixed scatter: the drops of 10 % are among those of 70 %
const DROPS = Array.from({ length: 190 }, (_, i) => { const f = (k: number) => { const v = Math.sin((i + 1) * k) * 43758.5453; return v - Math.floor(v) }
  return { x: 40 + f(12.9898) * (WIDE + 20), y: f(78.233) * HIGH, l: 9 + f(37.719) * 17, o: .3 + f(4.1414) * .55 } })

/** Falling rain behind a session where rain is as likely as not (50 % or more): the higher the chance, the denser. */
export function RainDrawing({ chance }: { chance: number }) {
  if (chance < 50) return null
  const drops = DROPS.slice(0, Math.round(chance * 1.9))
  return <span className="absolute inset-0 overflow-hidden pointer-events-none [mask-image:linear-gradient(90deg,transparent_15%,#000_70%)]" aria-hidden="true" data-own-motion="">
    <i className="absolute inset-0 bg-[linear-gradient(90deg,transparent,#5fb2ff_80%)]" style={{ opacity: chance / 380 }}/>
    <svg className="wk-rain absolute right-0 bottom-0" width={WIDE} height={HIGH * 2} viewBox={`0 0 ${WIDE} ${HIGH * 2}`}>
      {[0, 1].map(k => drops.map((d, i) => <path key={k + ' ' + i} d={`M${d.x - .28 * HIGH * k} ${d.y + HIGH * k}l${-d.l * .28} ${d.l}`} className="stroke-[#8cc8ff] light:stroke-[#3f8fd8]" strokeWidth="1.3" strokeLinecap="round" opacity={d.o}/>))}
    </svg>
  </span>
}

/** "35 % rain" in the drawing's blue, or why there is none. */
export function RainFigure({ rain, small }: { rain: CircuitRain | null | undefined; small?: boolean }) {
  if (!rain) return <b className="relative text-[12.5px] font-normal text-quiet">{rain === null ? 'No weather record for this circuit yet' : ' '}</b>
  return <b className={`relative font-[280] tracking-[-.04em] leading-none text-[#9fd0ff] light:text-[#1d6fb8] tabular-nums ${small ? 'text-[30px]' : 'text-[38px]'}`}
    {...tip(rain.source === 'climate' ? 'How often it rained here at this time of year' : 'The forecast for the hours of the session')}>{rain.chance}<small className="ml-0.75 text-[15px] tracking-normal text-[#7fa9d0] light:text-[#4a7ea8]">% rain</small></b>
}
