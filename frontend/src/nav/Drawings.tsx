import type { ReactNode, SVGProps } from 'react'

/* The small drawings of the pages, each made of what its page shows, in a box of 66 by 44. */

const RED = '#ef1a34', BLUE = '#1673e6', ORANGE = '#ef8a10', TEAL = '#27a68c', SKY = '#3fa2e0', GOLD = '#ffc648', VIOLET = '#a97bff', GREEN = '#3ba45b'
const INK = 'var(--text)', GREY = '#7d8292', DIM = 'color-mix(in srgb, var(--text) 20%, transparent)'

const R = ({ r = 1.5, ...p }: SVGProps<SVGRectElement> & { r?: number }) => <rect rx={r} {...p}/>
const L = ({ c, w = 2, ...p }: SVGProps<SVGPathElement> & { c: string; w?: number }) => <path fill="none" stroke={c} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" {...p}/>
const Car = ({ x, y, c, k = 1 }: { x: number; y: number; c: string; k?: number }) => <g transform={`translate(${x} ${y}) scale(${k})`}>
  <path fill="#20232b" stroke={DIM} strokeWidth=".4" d="M-9-5.500h4.500v2.600H-9zM-9 2.900h4.500v2.600H-9zM3-5h4v2.300H3zM3 2.700h4V5H3z"/>
  <R x={-11} y={-1.6} width={20} height={3.2} r={1.6} fill={c}/><R x={9} y={-4.5} width={2} height={9} r={.8} fill={c}/><R x={-13} y={-4} width={2.5} height={8} r={.8} fill={c}/><circle cx={-1} r={1.5} fill="#fff"/></g>
const TRACK = 'M12 33C7 29 9 22 15 20L27 14C31 12 28 7 34 7C41 7 42 13 47 13C55 13 59 18 56 23C53 28 45 24 41 28C37 32 41 36 34 37C26 38 18 37 12 33Z'
/** Rows of tiles: the widths of each row, and their colours in turn. */
const rows = (widths: number[][], fills: (row: number, i: number) => string, top: number, step: number, height: number) => widths.map((row, k) => {
  let x = 6
  return row.map((w, i) => { const at = x; x += w; return <R key={`${k}${i}`} x={at} y={top + k * step} width={w - 1.5} height={height} r={2} fill={fills(k, i)}/> })
})

const DRAWN = {
  'race-pace': [[BLUE, 46], [RED, 40], [ORANGE, 33], [TEAL, 25], [SKY, 17]].map(([c, w], i) => <R key={i} x={9} y={6 + i * 7} width={w} height={4} r={2} fill={c as string}/>),
  'qualifying-pace': <><L d="M21 34A15 15 0 1 1 45 34" c={GREY} w={2.5} opacity=".6"/><L d="M21 34A15 15 0 0 1 28 11" c="#b36bff" w={3}/><L d="M33 25L40 16" c={INK}/><circle cx="33" cy="25" r="2.200" fill={INK}/></>,
  'car-profile': [0, 1, 2, 3].map(x => [0, 1, 2].map(y => <R key={`${x}${y}`} x={7 + x * 13.5} y={6 + y * 11.5} width={11.5} height={9.5} r={2.5} fill={x + y < 3 ? TEAL : '#c2445c'} opacity={.4 + .2 * ((x * 2 + y) % 4)}/>)),
  'circuit-fit': <><L d={TRACK} c={GREY} w={3} opacity=".55"/>{[[27, 14, TEAL], [47, 13, RED], [41, 28, TEAL], [14, 32, ORANGE]].map(([x, y, c]) => <circle key={x} cx={x} cy={y} r="3.500" fill={c as string}/>)}</>,
  'top-speed': <><L d="M6 36C18 35 24 12 38 11L60 9" c={ORANGE} w={2.5}/><L d="M6 38C20 37 27 19 40 17L60 16" c={BLUE} opacity=".8"/><text x="59" y="37" fontSize="11" fontWeight="300" textAnchor="end" fill={INK}>341</text></>,
  reliability: [0, 1, 2, 3, 4, 5].map(i => [0, 1, 2].map(j => <R key={`${i}${j}`} x={8 + i * 8.7} y={7 + j * 11} width={7} height={8.5} r={2} fill={(i * 3 + j) % 7 === 2 ? RED : DIM}/>)),
  'race-story': <><L d="M5 9C18 9 20 20 30 20S46 9 61 9" c={ORANGE}/><L d="M5 21C16 21 18 9 30 9S46 20 61 20" c={BLUE}/><L d="M5 32C20 32 24 27 36 32S52 35 61 31" c={RED}/><L d="M5 38H61" c={GREY} w={1.5} opacity=".6"/></>,
  'fastest-laps': <>{[['#b36bff', 7, 18], ['#32d74b', 27, 15], ['#ffd60a', 44, 15]].map(([c, x, w]) => <R key={x} x={x} y={12} width={w} height={8} r={2.5} fill={c as string}/>)}<text x="33" y="35" fontSize="10" textAnchor="middle" fill={INK}>1:12.689</text></>,
  overtaking: <><L d="M4 31C22 31 26 14 62 14" c={GREY} w={9} opacity=".35"/><Car x={47} y={16} c={BLUE} k={.9}/><Car x={22} y={30} c={RED} k={.9}/><L d="M27 21C31 15 34 12 39 9" c="var(--better)" w={1.8}/></>,
  strategies: rows([[22, 20, 12], [14, 30, 10], [28, 14, 12]], (k, i) => [RED, '#d5d9e0', GREEN][(k + i) % 3], 8, 11, 8),
  tyres: <><circle cx="22" cy="22" r="14" fill="#1b1d24"/><circle cx="22" cy="22" r="12" fill="none" stroke={RED} strokeWidth="3.500" strokeDasharray="54 80" transform="rotate(-90 22 22)"/><circle cx="22" cy="22" r="4.500" fill="#5b606d"/><L d="M41 36C48 33 54 25 60 10" c={INK}/></>,
  teammates: <><path d="M33 5V39" stroke={DIM} strokeDasharray="2 3"/><R x={15} y={7} width={18} height={5} r={2} fill={TEAL}/><R x={33} y={15.5} width={22} height={5} r={2} fill={BLUE}/><R x={25} y={24} width={8} height={5} r={2} fill={RED}/><R x={33} y={32.5} width={13} height={5} r={2} fill={ORANGE}/></>,
  drivers: <>{[8, 17, 26, 35].map((y, i) => <g key={y}><L d={`M7 ${y}H59`} c={DIM} w={1.5}/>{[0, 1, 2, 3, 4].map(k => <circle key={k} cx={12 + (k * 13 + i * 7) % 46} cy={y} r="2.200" fill={GREY}/>)}<circle cx={[49, 38, 54, 30][i]} cy={y} r="3.500" fill={BLUE}/></g>)}</>,
  'cornering-style': <><L d="M8 7C10 26 22 36 58 36" c={GREY} w={8} opacity=".3"/><L d="M8 7C10 26 22 36 58 36" c={RED} w={2.2} strokeDasharray="22 90"/><L d="M27 32.500C36 35.500 46 36 58 36" c="#32b74b" w={2.2}/></>,
  'driver-swap': <><Car x={19} y={14} c={BLUE}/><Car x={47} y={31} c={RED}/><L d="M36 13C45 12 50 15 50 22" c={INK} w={1.5} opacity=".8"/><L d="M30 32C21 33 16 30 16 23" c={INK} w={1.5} opacity=".8"/></>,
  laps: <><defs><linearGradient id="nav-speed"><stop stopColor="#9650ff"/><stop offset=".35" stopColor="#28c8ff"/><stop offset=".65" stopColor="#32e68c"/><stop offset="1" stopColor="#ff7828"/></linearGradient></defs><L d={TRACK} c="#4c5cff" w={8} opacity=".25"/><L d={TRACK} c="url(#nav-speed)" w={3}/><circle cx="34" cy="7" r="3.500" fill={INK}/></>,
  seasons: rows([[18, 12, 22], [30, 12, 10], [12, 12, 28], [26, 14, 12]], (k, i) => [RED, TEAL, BLUE, ORANGE, SKY, VIOLET, GREEN][(k * 3 + i * 2) % 7], 5, 9, 7),
  careers: [[17, BLUE, 23], [33, RED, 20], [49, ORANGE, 23]].map(([x, c, y]) => <g key={x}><path d={`M${Number(x) - 7} ${y}a7 7 0 0 1 14 0v5q-7 4-14 0z`} fill={c as string}/><R x={Number(x) - 4.5} y={Number(y) - 1} width={11.5} height={4.5} r={2} fill="#10131a"/></g>),
  constructors: [[10, RED, 30], [21, ORANGE, 24], [32, SKY, 20], [43, TEAL, 17], [54, BLUE, 14]].map(([x, c, h]) => <R key={x} x={Number(x) - 4} y={38 - Number(h)} width={8} height={h} r={2} fill={c as string}/>),
  engines: <>{[RED, TEAL, BLUE].map((c, i) => <g key={c}><R x={10 + i * 16} y={9} width={12} height={13} r={3} fill={c}/><R x={14.5 + i * 16} y={22} width={3} height={9} r={1} fill={GREY}/></g>)}<L d="M8 36H58" c={GREY} w={3}/></>,
  nations: [[8, '#169b62', '#fff', '#ff883e'], [27, '#ae1c28', '#fff', '#21468b'], [46, '#111', '#dd0000', '#ffce00']].map(([x, ...flag]) => <g key={x}>{flag.map((c, i) => <rect key={i} x={x} y={12 + i * 7} width="14" height="7" fill={c as string}/>)}<rect x={x} y="12" width="14" height="21" fill="none" stroke={DIM} strokeWidth=".7"/></g>),
  circuits: <L d={TRACK} c={INK} w={2.8}/>,
  'across-eras': <><R x={5} y={6} width={27} height={32} r={5} fill={RED} opacity=".6"/><R x={34} y={6} width={27} height={32} r={5} fill={BLUE} opacity=".6"/>{['96', '25'].map((t, i) => <text key={t} x={18.5 + i * 29} y="27" fontSize="14" fontWeight="350" textAnchor="middle" fill={INK}>{t}</text>)}</>,
  champions: [[12, 9], [25, 22], [38, 31], [51, 14]].map(([x, h]) => <g key={x}><R x={x - 5} y={6} width={10} height={32} r={2.5} fill={DIM}/><R x={x - 5} y={38 - h} width={10} height={h} r={2.5} fill={GOLD}/></g>),
  'dominant-cars': <><path d="M0 6.300H66M0 38.300H66" stroke="#c8374a" strokeWidth="2.500"/><Car x={14} y={15} c={ORANGE} k={.75}/><Car x={18} y={29} c={RED} k={.75}/><Car x={52} y={22} c={SKY}/><L d="M31 22H36" c={INK} w={1.5} opacity=".7"/></>,
  rookies: <><path d="M5 41C20 37 30 28 61 26V12C36 14 20 24 5 28Z" fill={INK} opacity=".12"/><L d="M5 34C18 32 24 22 61 19" c={INK}/><L d="M5 27C20 16 36 12 61 10" c={ORANGE}/></>,
  'best-drives': <path d="M33 6l5 11 12 1.300-9 8 2.600 12L33 32l-10.600 6.300 2.600-12-9-8L28 17z" fill={GOLD}/>,
  records: <><path d="M5 41V34H18V24H33V14H48V6H61V41Z" fill={GOLD} opacity=".16"/><L d="M5 34H18" c={TEAL}/><L d="M18 34V24H33" c={RED}/><L d="M33 24V14H48" c={ORANGE}/><L d="M48 14V6H61" c={GOLD}/><circle cx="18" cy="24" r="2.400" fill={INK}/><circle cx="33" cy="14" r="2.400" fill={INK}/><circle cx="48" cy="6" r="2.400" fill={INK}/></>,
  cup: <><path d="M22 8h22v10a11 11 0 0 1-22 0z" fill={GOLD}/><L d="M22 11h-6c0 7 3 9 7 10M44 11h6c0 7-3 9-7 10" c={GOLD} w={2.2}/><path d="M31 28h4v6h6v4H25v-4h6z" fill={GOLD}/></>,
  'without-luck': [[TEAL, 42, 52], [BLUE, 40, 33], [RED, 26, 20]].map(([c, w, was], i) => <g key={i}><path d={`M${Number(was) + 6} ${8 + i * 12}v8`} stroke={GREY} strokeWidth="1.6" strokeDasharray="2 1.6"/><R x={6} y={9 + i * 12} width={w} height={6} r={3} fill={c as string}/></g>),
  championship: [[GOLD, 40, TEAL], [GREY, 31, BLUE], ['#c98a55', 26, '#8fd8c8']].map(([c, w, fill], i) => <g key={i}><text x="11" y={14.5 + i * 11.5} fontSize="10" textAnchor="middle" fontWeight="600" fill={c as string}>{i + 1}</text><R x={18} y={7 + i * 11.5} width={w} height={7} r={2} fill={fill as string}/></g>),
  races: [ORANGE, BLUE, TEAL, RED, BLUE, TEAL].map((c, i) => <R key={i} x={7 + i % 3 * 18} y={7 + (i > 2 ? 16 : 0)} width={16} height={14} r={3} fill={c} opacity=".8"/>),
  calendar: <><circle cx="33" cy="22" r="17" fill="#1c2050"/><L d="M18 26C26 10 40 10 48 20" c={GOLD} w={1.8}/><L d="M20 14C30 26 38 30 47 27" c="#4a90ff" w={1.8}/><circle cx="18" cy="26" r="2.200" fill={GOLD}/><circle cx="48" cy="20" r="2.200" fill="#ff7a50"/><circle cx="47" cy="27" r="2.200" fill="#2ec4a0"/></>,
  build: <>{[0, 1, 2, 3, 4, 5, 6].map(i => <R key={i} x={7 + i * 7.6} y={i === 3 ? 6 : 17} width={6} height={i % 5 === 1 ? 8 : 20} r={2} fill={i % 5 === 1 ? DIM : [GOLD, '#4a90ff', '#4a90ff', RED, TEAL, TEAL, '#ff7a50'][i]}/>)}<path d="M32.800 29v9M28.300 33.500h9" stroke={INK} strokeWidth="1.800" strokeLinecap="round"/></>,
  'car-updates': <g><Car x={34} y={22} c={GREY} k={2.1}/><circle cx="54" cy="16" r="5" fill="var(--better)" opacity=".35"/><circle cx="54" cy="16" r="2.400" fill="var(--better)"/><circle cx="8" cy="22" r="5" fill="var(--better)" opacity=".35"/><circle cx="8" cy="22" r="2.400" fill="var(--better)"/></g>,
  'season-ratings': [30, 24, 19, 27, 14, 21, 9].map((h, i) => <R key={i} x={7 + i * 7.6} y={38 - h} width={5.6} height={h} r={2} fill={i < 2 ? ORANGE : i < 4 ? BLUE : TEAL} opacity={1 - i * .08}/>),
  comebacks: <><path d="M5 35C16 38 28 38 36 33C42 29 43 12 50 9V41H5Z" fill={ORANGE} opacity=".3"/><L d="M5 35C16 38 28 38 36 33C42 29 43 12 50 9" c={ORANGE}/><L d="M5 12C16 9 30 8 38 14C44 19 45 33 50 37" c={GREY} w={1.6} opacity=".7"/><L d="M50 4V41" c={INK} w={1.6}/></>,
  rewatch: <><path d="M12 33C5 26 8 11 20 8C32 5 35 17 44 15C55 12 61 22 55 31C49 40 40 31 31 34C24 36 17 38 12 33Z" fill={VIOLET} opacity=".14"/><L d="M12 33C5 26 8 11 20 8C32 5 35 17 44 15C55 12 61 22 55 31C49 40 40 31 31 34C24 36 17 38 12 33Z" c={TEAL}/><L d="M20 8C32 5 35 17 44 15C55 12 61 22 55 31" c={VIOLET} w={3}/><path d="M28.500 18.500V27.500L36 23Z" fill={INK}/></>,
  'strike-rate': <><path d="M5 41L16 36L25 30L34 18L42 10V41Z" fill={BLUE} opacity=".28"/><path d="M5 41L20 38L30 32L42 25V41Z" fill={RED} opacity=".34"/><L d="M42 25L52 15L61 11" c={DIM} w={1.6}/><L d="M5 41L20 38L30 32L42 25" c={RED}/><L d="M5 41L16 36L25 30L34 18L42 10" c={BLUE}/><L d="M42 4V41" c={INK} w={1.6}/></>,
  'race-ratings': <><L d="M6 24H60" c={DIM} w={1.5}/>{[-14, -9, -16, 6, -11, 9].map((h, i) => <R key={i} x={8 + i * 8.7} y={h < 0 ? 24 + h : 24} width={6.4} height={Math.abs(h)} r={2} fill={h < 0 ? 'var(--better)' : 'var(--worse)'}/>)}</>,
} satisfies Record<string, ReactNode>
export type DrawingId = keyof typeof DRAWN

export const Drawing = ({ id, className }: { id: DrawingId; className?: string }) => <svg viewBox="0 0 66 44" className={className} aria-hidden="true">{DRAWN[id]}</svg>
