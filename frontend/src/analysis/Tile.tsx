import type { CSSProperties, ReactNode } from 'react'
import { Drawing } from '../ui/Drawing'
import { tip, type Tip } from '../ui/tip'

/** A card's headline figure: what it is, the figure and what it belongs to, with the circuit drawn beside it. `tone`: its colour. */
export function Tile({ label, big, unit, say, tone, drawing, about, className = '' }: { label: string; big: ReactNode; unit?: string; say: ReactNode; tone: string; drawing?: string; about?: Tip; className?: string }) {
  return <div style={{ '--tone': tone } as CSSProperties} {...tip(about)}
    className={`relative min-w-0 px-4 py-3 rounded-[18px] border border-line bg-[radial-gradient(ellipse_120%_120%_at_100%_0,color-mix(in_srgb,var(--tone)_20%,transparent),transparent_65%)] bg-surface-2 ${className}`}>
    <small className="block text-[10.5px] font-bold tracking-[.12em] uppercase text-muted">{label}</small>
    <p className="mt-0.5 text-[36px] font-extralight tracking-[-.045em] leading-[1.15] tabular-nums whitespace-nowrap">{big}{unit && <small className="ml-1 text-[14px] font-normal tracking-normal text-muted">{unit}</small>}</p>
    <p className={`text-[12.5px] leading-[1.35] text-muted ${drawing ? 'pr-11' : ''}`}>{say}</p>
    {drawing && <Drawing id={drawing} className="[&&]:absolute [&&]:right-3.5 [&&]:bottom-3.5 [&&]:m-0 [&&]:w-10.5 [&&]:aspect-square [&&]:bg-(--tone)"/>}
  </div>
}

/** A race's line in a list: its circuit drawn small, then its name. */
export function RaceName({ drawing, children }: { drawing?: string; children: ReactNode }) {
  return <span className="min-w-0 gap-2.5 flex items-center text-[13.5px] font-[650]"><Drawing id={drawing} className="[&&]:w-5.5 [&&]:aspect-square [&&]:m-0 flex-none"/><span className="truncate">{children}</span></span>
}
