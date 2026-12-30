import type { ReactNode } from 'react'
import { usePhone } from './phone'
import { tip, type Tip } from './tip'

/** One place on the car: how it is drawn (in the current colour), the point its label leads to, and which side the label stands on. */
export type Zone = { id: string; name: string; draw: ReactNode; at: [x: number, y: number]; side: 'top' | 'bottom' }
/** What is said about a place: its colour, how bright it shines (0 to 1) and the figure on its label. */
export type Lit = { colour: string; strength: number; value: number | string; tip?: Tip }

const both = (half: ReactNode) => <>{half}<g transform="translate(0,360) scale(1,-1)">{half}</g></>
const bar = (d: string, width: number) => both(<path d={d} fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round"/>)
const area = (d: string) => both(<path d={d}/>)
const LINE = { fill: 'none', stroke: '#0b0d14', strokeOpacity: .5, strokeWidth: 2 } as const

/** Everything a team can change, as the FIA's documents name it. */
export const OUTSIDE: Zone[] = [
  { id: 'floor', name: 'Floor', at: [620, 80], side: 'top', draw: area('M330 100C342 84 372 72 420 70L650 66C678 66 690 84 696 112V180H330Z') },
  { id: 'diffuser', name: 'Diffuser', at: [790, 240], side: 'bottom', draw: <>{area('M700 118L806 106V180H700Z')}{both(<path d="M720 134L804 126M720 154L804 150" {...LINE}/>)}</> },
  { id: 'floor_edge', name: 'Floor edge', at: [560, 300], side: 'bottom', draw: bar('M424 62L652 58', 6) },
  { id: 'floor_fences', name: 'Floor fences', at: [352, 276], side: 'bottom', draw: bar('M332 96L366 76M340 108L378 86M350 118L388 98', 5) },
  { id: 'front_suspension', name: 'Front suspension', at: [208, 236], side: 'bottom', draw: bar('M196 108L238 150M240 108L256 148M206 108L222 154', 5) },
  { id: 'rear_suspension', name: 'Rear suspension', at: [758, 222], side: 'bottom', draw: bar('M722 112L706 168M768 112L748 172M744 112L728 170', 5) },
  { id: 'front_corner', name: 'Front corner', at: [236, 100], side: 'top', draw: both(<rect x="180" y="92" width="74" height="20" rx="6"/>) },
  { id: 'rear_corner', name: 'Rear corner', at: [762, 102], side: 'top', draw: both(<rect x="700" y="94" width="86" height="22" rx="6"/>) },
  { id: 'front_wing', name: 'Front wing', at: [78, 70], side: 'top', draw: <>{area('M30 180C32 146 44 104 64 62H104C94 102 86 142 84 180Z')}{area('M54 52h62v7h-62Z')}{both(<path d="M48 180C50 148 60 108 78 64M66 180C68 146 76 106 92 64" {...LINE}/>)}</> },
  { id: 'nose', name: 'Nose', at: [180, 160], side: 'top', draw: area('M64 180V169Q150 162 266 148V180Z') },
  { id: 'engine_cover', name: 'Engine cover', at: [600, 196], side: 'bottom', draw: <>{area('M404 92C476 86 548 98 606 130C656 156 700 168 762 174V180H404Z')}{both(<path d="M404 152C500 150 600 162 760 176" {...LINE}/>)}</> },
  { id: 'sidepod', name: 'Sidepod', at: [386, 100], side: 'top', draw: area('M388 92Q370 98 370 122L380 140H404V90Z') },
  { id: 'cooling_louvres', name: 'Cooling louvres', at: [500, 108], side: 'top', draw: bar('M470 108h46M478 117h44M488 126h40', 4.5) },
  { id: 'halo', name: 'Halo', at: [336, 203], side: 'bottom', draw: bar('M314 180C326 156 366 150 400 160', 7) },
  { id: 'beam_wing', name: 'Beam wing', at: [821, 236], side: 'bottom', draw: area('M814 116h14v64h-14Z') },
  { id: 'rear_wing', name: 'Rear wing', at: [862, 96], side: 'top', draw: <>{area('M838 92Q852 87 886 92V180H838Z')}{area('M828 82h66v8h-66Z')}<path d="M858 92V268" {...LINE}/></> },
]
/** Everything that can fail, where it sits; from the results' own words for it. */
export const INSIDE: (Zone & { parts: string[] })[] = [
  { id: 'wings', name: 'Wings', parts: ['Wings'], at: [78, 70], side: 'top', draw: <>{area('M30 180C32 146 44 104 64 62H104C94 102 86 142 84 180Z')}{area('M838 92Q852 87 886 92V180H838Z')}</> },
  { id: 'wheels', name: 'Wheels', parts: ['Wheels'], at: [746, 58], side: 'top', draw: both(<><rect x="166" y="36" width="104" height="54" rx="15"/><rect x="688" y="26" width="116" height="66" rx="17"/></>) },
  { id: 'chassis', name: 'Chassis', parts: ['Chassis', 'Seat', 'Steering', 'Safety switch'], at: [300, 200], side: 'bottom', draw: area('M266 148C300 141 318 140 322 140V164C316 170 314 176 314 180H266Z') },
  { id: 'floor', name: 'Floor', parts: ['Floor'], at: [620, 296], side: 'bottom', draw: bar('M424 66L652 62', 7) },
  { id: 'brakes', name: 'Brakes', parts: ['Brakes'], at: [218, 98], side: 'top', draw: both(<><rect x="196" y="92" width="44" height="13" rx="5"/><rect x="722" y="94" width="48" height="13" rx="5"/></>) },
  { id: 'suspension', name: 'Suspension', parts: ['Suspension'], at: [751, 246], side: 'bottom', draw: bar('M199 112L238 150M243 112L257 148M724 114L707 166M769 114L749 170', 6) },
  { id: 'cooling', name: 'Cooling', parts: ['Cooling'], at: [500, 262], side: 'bottom', draw: area('M424 88L560 96L566 124L430 118Z') },
  { id: 'fuel', name: 'Fuel system', parts: ['Fuel system'], at: [418, 158], side: 'top', draw: <rect x="406" y="150" width="24" height="60" rx="6"/> },
  { id: 'hybrid', name: 'Hybrid', parts: ['Hybrid'], at: [450, 166], side: 'top', draw: <rect x="434" y="156" width="32" height="48" rx="7"/> },
  { id: 'engine', name: 'Engine', parts: ['Engine', 'Turbo', 'Ignition', 'Injection', 'Pneumatics', 'Power loss', 'Supercharger'], at: [526, 156], side: 'top', draw: <rect x="472" y="146" width="110" height="68" rx="10"/> },
  { id: 'gearbox', name: 'Gearbox', parts: ['Gearbox', 'Clutch', 'Driveshaft'], at: [650, 164], side: 'top', draw: <path d="M594 152L700 162V198L594 208Z"/> },
  { id: 'electrical', name: 'Electrical', parts: ['Electrical'], at: [438, 222], side: 'bottom', draw: <rect x="412" y="215" width="54" height="14" rx="6"/> },
  { id: 'oil', name: 'Oil', parts: ['Oil'], at: [540, 224], side: 'bottom', draw: <rect x="500" y="218" width="62" height="13" rx="6"/> },
  { id: 'hydraulics', name: 'Hydraulics', parts: ['Hydraulics'], at: [626, 226], side: 'bottom', draw: <rect x="592" y="217" width="70" height="16" rx="7"/> },
  { id: 'exhaust', name: 'Exhaust', parts: ['Exhaust'], at: [738, 180], side: 'top', draw: <rect x="704" y="172" width="62" height="16" rx="6"/> },
]

/** Labels in a row, each as near to its point as the others allow. */
function spread(list: { x: number; w: number }[], low: number, high: number): number[] {
  const xs = list.map(l => Math.min(high - l.w / 2, Math.max(low + l.w / 2, l.x)))
  for (let k = 0; k < 60; k++) for (let i = 1; i < xs.length; i++) {
    const over = (list[i - 1].w + list[i].w) / 2 - (xs[i] - xs[i - 1])
    if (over > 0) { xs[i - 1] = Math.max(low + list[i - 1].w / 2, xs[i - 1] - over / 2); xs[i] = Math.min(high - list[i].w / 2, xs[i] + over / 2 + .01) }
  }
  return xs
}

/** The car from above, nose to the left, with the places something is said about lit up. `quiet`: name the others too, without a figure;
 *  `bare`: the car alone. */
export function CarTop({ zones, lit, picked, pick, quiet, bare, label }: { zones: Zone[]; lit: Map<string, Lit>; picked?: string; pick?: (id: string) => void; quiet?: boolean; bare?: boolean; label: string }) {
  const narrow = usePhone(), phone = narrow || bare, named = zones.filter(z => lit.has(z.id) || quiet)
  const act = (z: Zone) => { const l = lit.get(z.id); return { ...(l && pick && { onClick: () => pick(z.id), className: 'cursor-pointer' }), ...tip(l?.tip) } }
  const row = (side: Zone['side']) => { const list = named.filter(z => z.side === side).sort((a, b) => a.at[0] - b.at[0]), xs = spread(list.map(z => ({ x: z.at[0], w: z.name.length * 7.4 + 20 })), 0, 960); return list.map((z, i) => ({ z, x: xs[i] })) }
  const body = 'fill-[color-mix(in_srgb,var(--text)_8%,var(--surface-2))] stroke-[color-mix(in_srgb,var(--text)_20%,transparent)] [stroke-width:1.5]'
  return <div>
    <svg viewBox={phone ? '16 14 890 332' : '0 -46 960 468'} className={`block w-full h-auto ${bare ? '' : 'bg-[radial-gradient(60%_60%_at_50%_48%,color-mix(in_srgb,#4a5fe0_16%,transparent),transparent_75%)]'}`} role="img" aria-label={label}>
      <g className={body}>{both(<>
        <path d="M330 100C342 84 372 72 420 70L650 66C678 66 690 84 696 112V180H330Z"/><path d="M30 180C32 146 44 104 64 62H104C94 102 86 142 84 180ZM64 180V169Q150 162 266 148V180ZM700 118L806 106V180H700ZM838 92Q852 87 886 92V180H838Z"/>
        <path d="M266 148C310 139 360 137 404 140V180H266ZM404 92C476 86 548 98 606 130C656 156 700 168 762 174V180H404Z"/><path d="M196 108L238 150M240 108L256 148M722 112L706 168M768 112L748 172" strokeWidth="5" strokeLinecap="round"/>
        <rect x="166" y="36" width="104" height="54" rx="15"/><rect x="688" y="26" width="116" height="66" rx="17"/></>)}</g>
      {zones.map(z => { const l = lit.get(z.id); return l && <g key={z.id} {...act(z)} fill="currentColor" opacity={(.34 + .66 * l.strength) * (picked && picked !== z.id ? .45 : 1)}
        style={{ color: l.colour, ...(l.strength > .45 || picked === z.id ? { filter: `drop-shadow(0 0 ${Math.round(5 + 11 * l.strength)}px ${l.colour})` } : {}) }}>{z.draw}</g> })}
      <ellipse cx="350" cy="180" rx="34" ry="17" fill="#0a0c12" stroke="#48506a"/><circle cx="358" cy="180" r="10" fill="#c9cede"/>
      {!phone && (['top', 'bottom'] as const).map(side => row(side).map(({ z, x }) => { const l = lit.get(z.id), top = side === 'top'
        return <g key={z.id} {...act(z)}>
          {l && <><path d={`M${z.at[0]} ${z.at[1]}L${x} ${top ? 6 : 360}`} stroke="var(--text)" strokeOpacity=".3"/><circle cx={z.at[0]} cy={z.at[1]} r="2.8" fill="#fff"/></>}
          <text x={x} y={top ? -27 : 402} textAnchor="middle" fontSize="13.5" className={l ? 'fill-ink font-[650]' : 'fill-quiet'} textDecoration={picked === z.id ? 'underline' : undefined}>{z.name}</text>
          <text x={x} y={top ? -7 : 381} textAnchor="middle" fontSize="18" fontWeight="750" fill={l?.colour ?? 'var(--quiet)'}>{l?.value ?? '–'}</text>
          <rect x={x - z.name.length * 3.7 - 8} y={top ? -44 : 362} width={z.name.length * 7.4 + 16} height="46" fill="transparent"/>
        </g> }))}
    </svg>
    {phone && !bare && <div className="mt-3 gap-1.5 flex flex-wrap">{named.filter(z => lit.has(z.id)).map(z => { const l = lit.get(z.id)!
      return <button key={z.id} type="button" aria-pressed={picked === z.id} onClick={() => pick?.(z.id)} className="px-2.5 h-7.5 rounded-[10px] border border-line text-[12.5px] font-[650] aria-pressed:border-ink">{z.name} <b style={{ color: l.colour }}>{l.value}</b></button> })}</div>}
  </div>
}
