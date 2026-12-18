import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { SignatureMark, Wordmark } from '../brand/SignatureMark'
import './picture.css'

/** The three shapes a picture comes in, in px. */
export const SHAPES = { Wide: [1200, 630], Square: [1080, 1080], Story: [1080, 1920] } as const
export type Shape = keyof typeof SHAPES

/** What a card shares when it has a picture of its own. `pages` splits it over several pictures (the first 11 drivers, the others);
 *  `only` are the pages saved together. */
export type Picture = {
  title: string; shape?: Shape
  pages?: { label: string; options: readonly string[]; together: readonly string[]; save: string }
  draw: (shape: Shape, page: string) => ReactElement
}

/** The address a picture sends people back to. */
export const here = () => location.host + location.pathname.replace(/\/$/, '')

/** The frame of every shared picture: who made it and when on top, what it says and the way back at the bottom. `team`: the
 *  colour of `colour()` it is lit with, instead of the site's. */
export function Frame({ shape, team, when, line, mid, style, side, children }: {
  shape: Shape; team?: CSSProperties; when: ReactNode[]; line: ReactNode; children: ReactNode; mid?: string; style?: CSSProperties; side?: boolean }) {
  return <div className={`sp ${shape}${team ? ' tint' : ''}`} style={{ ...team, '--tint': team ? 'var(--series)' : '#5c6eff' } as CSSProperties}>
    <div className="sp-head"><span className="sp-brand"><SignatureMark/><Wordmark/></span>
      <span className="sp-when">{when.filter(Boolean).map((w, i) => <span key={i}>{w}</span>)}</span></div>
    <div className={`sp-mid ${mid ?? ''}`} data-side={side ? '' : undefined} style={style}>{children}</div>
    <div className="sp-foot"><span>{line}</span><b>{here()}</b></div>
  </div>
}

/** The frame around any other card: `data-slot` takes the card's own chart. */
export function AnyCard({ shape, when, title, sub, line, side }: { shape: Shape; when: string[]; title: string; sub: string[]; line: string; side: boolean }) {
  return <Frame shape={shape} when={when} line={line} mid="sp-any" side={side}>
    <div><div className="sp-title" style={{ '--t': title.length > 60 ? .5 : title.length > 34 ? .62 : undefined } as CSSProperties}>{title}</div>
      {sub.length > 0 && <div className="sp-sub">{sub.map((s, i) => <div key={i}>{s}</div>)}</div>}</div>
    <div className="sp-slot" data-slot=""/>
  </Frame>
}

/** How far each shape is from the other, for a size that has no name of its own. */
export const by = <T,>(shape: Shape, wide: T, square: T, story: T): T => ({ Wide: wide, Square: square, Story: story })[shape]
