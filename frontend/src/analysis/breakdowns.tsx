import type { ReliabilityCount } from '../api/types/season-reliability'

/** What can fail on a car, in the order the bars stack: the colours keep apart for colour-blind readers in both themes. */
export const GROUPS = {
  engine: { label: 'Engine and hybrid', tone: '#d98a00', fill: 'bg-[#d98a00] light:bg-[#e08a00]' },
  systems: { label: 'Cooling, fuel and electrics', tone: '#3987e5', fill: 'bg-[#3987e5] light:bg-[#2a78d6]' },
  drive: { label: 'Gearbox, drive and hydraulics', tone: '#c2478f', fill: 'bg-[#c2478f] light:bg-[#8a2f6b]' },
  chassis: { label: 'Brakes, suspension and body', tone: '#2cb5a5', fill: 'bg-[#2cb5a5] light:bg-[#1baf7a]' },
  unnamed: { label: 'Part not named', tone: '#8b8f9c', fill: 'bg-[#8b8f9c]' },
} as const
export type Group = keyof typeof GROUPS
const ORDER = Object.keys(GROUPS) as Group[]

export const CRASH = 'bg-transparent [box-shadow:inset_0_0_0_1.5px_color-mix(in_srgb,var(--muted)_60%,transparent)]'
export const RAN = 'bg-[color-mix(in_srgb,var(--muted)_13%,transparent)]'
export const h3 = 'mb-3 text-[14.5px] font-[650]'
export const h3Small = 'ml-2 text-muted text-[12.5px] font-[450]'

export const share = (c: ReliabilityCount) => c.starts ? c.broke / c.starts * 100 : 0
export const percent = (c: ReliabilityCount) => share(c).toFixed(1) + '%'

export function Legend({ wall = false, className = '' }: { wall?: boolean; className?: string }) {
  const key = (label: string, fill: string) => <span key={label} className="gap-1.75 inline-flex items-center"><i className={`size-2.75 rounded-[3px] ${fill}`}/>{label}</span>
  return <div className={`gap-x-4.5 gap-y-1.5 flex flex-wrap text-muted text-[12.5px] ${className}`}>
    {ORDER.map(g => key(GROUPS[g].label, GROUPS[g].fill))}
    {wall && <>{key('Crash', CRASH)}{key('Kept running', 'bg-[color-mix(in_srgb,var(--muted)_20%,transparent)]')}</>}
  </div>
}

/** A column's stacked parts, the engine at the bottom, in a box of fixed height: `max` is the value (parts over `of`) that fills it. */
export function Stack({ count, of, max, tight = false }: { count: ReliabilityCount; of: number; max: number; tight?: boolean }) {
  return <>{[...ORDER].reverse().filter(g => count[g] > 0).map((g, i) =>
    <i key={g} className={`block flex-none transition-[height] duration-500 motion-reduce:transition-none ${GROUPS[g].fill} ${i ? '' : tight ? 'rounded-t-[3px] upto-700:rounded-none' : 'rounded-t-sm'}`}
      style={{ height: `calc(${count[g] / of / max * 100}% - ${tight ? 1 : 2}px)` }}/>)}</>
}
