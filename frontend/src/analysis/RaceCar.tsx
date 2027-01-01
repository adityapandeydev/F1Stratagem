import { useId, type CSSProperties } from 'react'

/* A Formula 1 car from above, nose at 0 and pointing right, about 115 long and 44 wide: five shapes for five times, painted in the team colour
   (`--series` of the element around it). */

type Era = 'cigar' | 'wings' | 'ground' | 'narrow' | 'halo'
const eraOf = (season: number): Era => season < 1962 ? 'cigar' : season < 1983 ? 'wings' : season < 1998 ? 'ground' : season < 2018 ? 'narrow' : 'halo'

const SIDES = [-1, 1]
const Tyres = ({ x, at, l, w }: { x: number; at: number; l: number; w: number }) => <>{SIDES.map(s => <g key={s}>
  <rect x={x - l / 2} y={s * at - w / 2} width={l} height={w} rx="3.2" fill="#17191f" stroke="#ffffff30" strokeWidth=".7"/>
  <rect x={x - l / 2 + 2.5} y={s * at - w / 2 + 1.4} width={l - 5} height="1.5" rx=".7" fill="#ffffff26"/></g>)}</>
const Arms = ({ x, a, b }: { x: number; a: number; b: number }) => <>{SIDES.map(s => <path key={s} d={`M${x - 5} ${s * a}L${x} ${s * b}M${x + 5} ${s * a}L${x} ${s * b}`} stroke="#9ea2ae" strokeOpacity=".8" strokeWidth="1.1"/>)}</>
const Floor = ({ a, b, h }: { a: number; b: number; h: number }) => <path d={`M${a} ${-h + 4}L${a - 6} ${-h}H${b + 8}L${b} -8V8L${b + 8} ${h}H${a - 6}L${a} ${h - 4}Z`} fill="#14161c" stroke="#ffffff2e" strokeWidth=".7"/>
const Seat = ({ x, r }: { x: number; r: number }) => <><ellipse cx={x} rx={r + 4} ry={r} fill="#08090c"/><circle cx={x - 1} r={r - 1.6} fill="#e8eaf0"/>
  <path d={`M${x} ${-r + 2.4}a${r - 2} ${r - 2} 0 0 1 0 ${2 * r - 4.8}`} fill="#2a2d36"/></>
const EDGE = { stroke: '#ffffff55', strokeWidth: .7 }
const GROUND = 'M-1 0Q-3-3-12-3.6L-40-6Q-47-7-48-12Q-49-14.5-53-14.5L-74-14Q-86-12-91-6L-106-4V4L-91 6Q-86 12-74 14L-53 14.5Q-49 14.5-48 12Q-47 7-40 6L-12 3.6Q-3 3-1 0Z'
const TODAY = 'M0 0Q-1-2.6-10-3L-38-5.4Q-45-6.5-46-11Q-47-14.6-52-14.6Q-70-14.6-80-8.5Q-86-5-96-4.4L-110-3.2V3.2L-96 4.4Q-86 5-80 8.5Q-70 14.6-52 14.6Q-47 14.6-46 11Q-45 6.5-38 5.4L-10 3Q-1 2.6 0 0Z'

export function RaceCar({ season }: { season: number }) {
  const id = 'car' + useId().replace(/[^a-zA-Z0-9]/g, ''), paint = `url(#${id})`
  const Wing = ({ x, h, t }: { x: number; h: number; t: number }) => <><rect x={x - t} y={-h} width={t} height={2 * h} rx="1.6" fill={paint} {...EDGE}/>
    {SIDES.map(s => <rect key={s} x={x - t} y={s * h - 1} width={t + 3} height="2" fill="#dfe2ea"/>)}</>
  const era = eraOf(season)
  return <g>
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop style={{ stopColor: 'color-mix(in srgb, var(--series) 62%, #fff)' }}/><stop offset=".42" style={{ stopColor: 'var(--series)' }}/>
      <stop offset="1" style={{ stopColor: 'color-mix(in srgb, var(--series) 52%, #000)' }}/></linearGradient></defs>
    {era === 'cigar' ? <><Arms x={-22} a={6} b={16}/><Arms x={-82} a={7} b={16}/><Tyres x={-22} at={18} l={20} w={6}/><Tyres x={-82} at={18} l={22} w={7.5}/>
      <path d="M0 0C-3-6-14-9-30-9.5L-74-10C-94-9-108-5-114 0C-108 5-94 9-74 10L-30 9.5C-14 9-3 6 0 0Z" fill={paint} {...EDGE}/>
      <path d="M-4-4Q-1 0-4 4L-9 5.5Q-6 0-9-5.5Z" fill="#0b0c10"/><path d="M-16 0H-48" stroke="#ffffff66"/><path d="M-36 11H-98" stroke="#aeb2be" strokeWidth="2.2"/><Seat x={-68} r={5.6}/></>
    : era === 'wings' ? <><Arms x={-24} a={5} b={17}/><Arms x={-88} a={8} b={17}/>{season > 1967 && <Wing x={-3} h={19} t={8}/>}<Tyres x={-25} at={19} l={18} w={9}/><Tyres x={-89} at={19} l={23} w={14}/>
      <path d="M-2 0L-12-5L-40-7L-52-15H-82L-94-7H-104V7H-94L-82 15H-52L-40 7L-12 5Z" fill={paint} {...EDGE}/>
      <rect x="-94" y="-6" width="20" height="12" rx="2" fill="#0c0d11"/><path d="M-90-3h13M-90 0h13M-90 3h13" stroke="#8b8f9c" strokeWidth="1.4"/><Seat x={-58} r={5.4}/>{season > 1967 && <Wing x={-102} h={17} t={11}/>}</>
    : era === 'ground' ? <><Arms x={-26} a={4} b={18}/><Arms x={-90} a={7} b={18}/><Wing x={-3} h={20} t={9}/><Tyres x={-28} at={20} l={18} w={9}/><Tyres x={-91} at={20} l={21} w={13}/><Floor a={-46} b={-98} h={15}/>
      <path d={GROUND} fill={paint} {...EDGE}/>
      <path d="M-49-12.5V-8M-49 12.5V8" stroke="#08090c" strokeWidth="3"/><path d="M-66 0H-98" stroke="#ffffff50" strokeWidth="3"/><Seat x={-54} r={5.3}/><Wing x={-105} h={16} t={10}/></>
    : <><Arms x={-27} a={4} b={19}/><Arms x={-94} a={6} b={19}/><Wing x={-2} h={22} t={9}/><path d="M-2-22Q-9-10-3 0Q-9 10-2 22" fill="none" stroke="#ffffff70" strokeWidth="1.2"/>
      <Tyres x={-29} at={21} l={18} w={9.5}/><Tyres x={-96} at={21} l={20} w={12}/><Floor a={-40} b={-104} h={16.5}/>
      <path d={TODAY} fill={paint} {...EDGE}/>
      <path d="M-47-11V-8M-47 11V8" stroke="#08090c" strokeWidth="3"/><path d="M-64 0H-104" stroke="#ffffff66" strokeWidth="2.2"/><Seat x={-53} r={5.2}/>
      {era === 'halo' && <path d="M-43 0H-48M-48 0C-50-7-60-7-65-5M-48 0C-50 7-60 7-65 5" stroke="#14161b" strokeWidth="2.4" fill="none"/>}<Wing x={-109} h={15} t={8}/></>}
  </g>
}

/** The same car as an outline, in the colour of the text around it: where it is not, but could be. From 1983. */
export const CarOutline = ({ season }: { season: number }) => { const old = eraOf(season) === 'ground'
  return <g fill="none" stroke="currentColor" strokeWidth="3.2">
    {[[old ? -28 : -29, 18, 9], [old ? -91 : -96, 20, 12]].map(([x, l, w]) => SIDES.map(s => <rect key={`${x}${s}`} x={x - l / 2} y={s * 21 - w / 2} width={l} height={w} rx="3.2" strokeWidth="2.6"/>))}
    <rect x="-11" y="-22" width="9" height="44" rx="1.6"/><path d={old ? GROUND : TODAY}/><rect x="-117" y="-15" width="8" height="30" rx="1.6"/></g> }

/** The car on its own, `width` wide. */
export const CarPicture = ({ season, className = '', style }: { season: number; className?: string; style?: CSSProperties }) =>
  <svg viewBox="-122 -27 126 54" className={className} style={style} aria-hidden="true"><RaceCar season={season}/></svg>
