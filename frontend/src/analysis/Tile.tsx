import type { CSSProperties, ReactNode } from 'react'
import { Drawing } from '../ui/Drawing'
import { tip, type Tip } from '../ui/tip'

/** A card's headline figure: what it is, the figure and what it belongs to, with the circuit drawn, or an icon, beside it. `tone`: its colour. */
export function Tile({ label, big, unit, say, tone, drawing, icon, about, className = '', style }: { label: string; big: ReactNode; unit?: string; say: ReactNode; tone: string; drawing?: string; icon?: ReactNode; about?: Tip; className?: string; style?: CSSProperties }) {
  return <div style={{ ...style, '--tone': tone } as CSSProperties} {...tip(about)}
    className={`relative min-w-0 px-4 py-3 rounded-[18px] border border-line bg-[radial-gradient(ellipse_120%_120%_at_100%_0,color-mix(in_srgb,var(--tone)_20%,transparent),transparent_65%)] bg-surface-2 ${className}`}>
    <small className="block text-[10.5px] font-bold tracking-[.12em] uppercase text-muted">{label}</small>
    <p data-figure="" className="mt-0.5 text-[36px] font-extralight tracking-[-.045em] leading-[1.15] tabular-nums whitespace-nowrap">{big}{unit && <small className="ml-1 text-[14px] font-normal tracking-normal text-muted">{unit}</small>}</p>
    <p className={`text-[12.5px] leading-[1.35] text-muted ${drawing || icon ? 'pr-11' : ''}`}>{say}</p>
    {drawing && <Drawing id={drawing} className="[&&]:absolute [&&]:right-3.5 [&&]:bottom-3.5 [&&]:m-0 [&&]:w-10.5 [&&]:aspect-square [&&]:bg-(--tone)"/>}
    {icon && <svg viewBox="0 0 48 48" aria-hidden="true" className="absolute right-3.5 bottom-3.5 size-11 fill-none stroke-[color-mix(in_srgb,var(--tone)_85%,var(--text))] text-[color-mix(in_srgb,var(--tone)_85%,var(--text))] [stroke-width:2.6] [stroke-linecap:round] [stroke-linejoin:round] upto-560:hidden">{icon}</svg>}
  </div>
}

export const CUP = <path d="M15 7h18v11a9 9 0 0 1-18 0zM15 11H8c0 7 3 10 8 11M33 11h7c0 7-3 10-8 11M24 27v8M16 41h16M19 35h10v6H19z"/>
export const FLAG = <><path d="M11 43V7M11 9h26v18H11"/><path d="M11 9h8.7v6H11zM28.4 9H37v6h-8.6zM19.7 15h8.7v6h-8.7zM11 21h8.7v6H11zM28.4 21H37v6h-8.6z" fill="currentColor" stroke="none"/></>

/** A race's line in a list: its circuit drawn small, then its name. */
export function RaceName({ drawing, children }: { drawing?: string; children: ReactNode }) {
  return <span className="min-w-0 gap-2.5 flex items-center text-[13.5px] font-[650]"><Drawing id={drawing} className="[&&]:w-5.5 [&&]:aspect-square [&&]:m-0 flex-none"/><span className="truncate">{children}</span></span>
}
