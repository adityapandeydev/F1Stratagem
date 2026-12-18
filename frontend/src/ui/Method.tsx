import { useLeave } from '../motion/leave'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import type { MethodDef } from '../methods/method'
import { NotesTools } from '../share/Tools'
import { tip } from './tip'

/** A special case on screen, or why a figure is missing: a short title and a line. */
export type Note = readonly [title: string, text: ReactNode]

const OPEN = 'card-notes:open'  // one pop-up at a time: opening one closes the others

/** A card's notes at its bottom left: ? opens how the card is measured; ! (only when there is something) opens the special cases
 *  and the reasons for missing figures. A line that keeps the card from being misread stays visible beside them. A click outside
 *  or Esc closes the pop-up. */
export function Method<C extends object>({ m, c = {}, lead, notes = [] }: { m?: MethodDef<C>; c?: Partial<C>; lead?: ReactNode; notes?: readonly (Note | false | null | undefined)[] }) {
  const shown = notes.filter((n): n is Note => !!n)
  const [open, setOpen] = useState<'?' | '!' | null>(null)
  const id = useId(), q = useRef<HTMLButtonElement>(null), x = useRef<HTMLButtonElement>(null)
  useEffect(() => { const other = (e: Event) => (e as CustomEvent).detail !== id && setOpen(null); addEventListener(OPEN, other); return () => removeEventListener(OPEN, other) }, [id])
  const toggle = (k: '?' | '!') => { if (open !== k) dispatchEvent(new CustomEvent(OPEN, { detail: id })); setOpen(open === k ? null : k) }
  if (!m && !shown.length && !lead) return null
  const btn = 'size-7.5 flex-none rounded-circle border grid place-items-center text-[14px] font-bold leading-none cursor-pointer transition-[background,color,border-color] duration-150'
  return <div className="mt-4 gap-2 flex items-center" data-notes="" data-method={m?.id}>
    {m && <button ref={q} type="button" aria-expanded={open === '?'} aria-label="How this is measured" {...tip('How this is measured')} onClick={() => toggle('?')}
      className={`${btn} ${open === '?' ? 'bg-ink text-dialog border-ink' : 'bg-surface text-muted border-line hover:text-ink hover:bg-surface-hover'}`}>?</button>}
    {shown.length > 0 && <button ref={x} type="button" aria-expanded={open === '!'} aria-label="Special cases here" {...tip('Special cases here')} onClick={() => toggle('!')}
      className={`${btn} ${open === '!' ? 'bg-[#f2a900] text-[#16120a] border-[#f2a900]' : 'bg-[rgb(242_169_0/12%)] border-[rgb(242_169_0/55%)] text-[#b87900] [:root:not([data-theme=light])_&]:text-[#f7bd3a] hover:bg-[rgb(242_169_0/22%)]'}`}>!</button>}
    {lead && <p className="ml-1.5 text-muted text-[12.5px] leading-normal">{lead}</p>}
    <NotesTools/>
    {open && <Pop at={open === '?' ? q : x} close={() => setOpen(null)} title={open === '?' ? 'How this is measured' : 'Special cases here'} eyebrow={m?.card}
      link={open === '?' && m ? `/methods#${m.id}` : undefined}>
      {open === '?' ? m!.parts(c).map(([label, text]) => <p key={label} className="mb-2.25 last:mb-0"><b className="text-ink font-[650]">{label}.</b> {text}</p>)
        : shown.map(([t, text]) => <div key={t} className="py-2.75 border-t border-line first:border-t-0 first:pt-0 last:pb-0"><b className="block mb-0.5 text-ink font-[650]">{t}</b>{text}</div>)}
    </Pop>}
  </div>
}

/** The pop-up above its button (below it when there is no room above); a sheet from the bottom on a phone. */
function Pop({ at, close, title, eyebrow, link, children }: { at: React.RefObject<HTMLButtonElement | null>; close: () => void; title: string; eyebrow?: string; link?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number; arrow: number; below: boolean } | null>(null)
  const [phone] = useState(() => matchMedia('(max-width: 640px)').matches)
  const all = useRef<HTMLDivElement>(null)
  useLeave(phone ? all : box, phone ? 'sheet' : 'pop')
  useLayoutEffect(() => {
    if (phone) return
    const set = () => { const b = at.current?.getBoundingClientRect(), p = box.current; if (!b || !p) return
      const w = p.offsetWidth, h = p.offsetHeight, left = Math.max(12, Math.min(b.left, innerWidth - w - 12)), below = b.top - h - 14 < 8
      setPlace({ left: left + scrollX, top: (below ? b.bottom + 12 : b.top - h - 12) + scrollY, arrow: b.left + b.width / 2 - left, below }) }
    set(); addEventListener('resize', set); return () => removeEventListener('resize', set)
  }, [at, phone])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); at.current?.focus() } }
    const down = (e: PointerEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !at.current?.contains(t)) close() }
    addEventListener('keydown', key); addEventListener('pointerdown', down)
    return () => { removeEventListener('keydown', key); removeEventListener('pointerdown', down) }
  }, [at, close])
  const body = <>
    {eyebrow && <p className="eyebrow mb-1">{eyebrow}</p>}
    <h3 className="mb-2.5 text-[18px] font-bold">{title}</h3>
    <div className="text-[13.5px] leading-[1.58] text-muted">{children}</div>
    {link && <Link to={link} onClick={close} className="inline-block mt-3 text-[13px] font-[650] text-ink hover:underline">All methods and the glossary →</Link>}
  </>
  if (phone) return createPortal(<div ref={all} className="fixed inset-0 z-50 bg-[rgb(0_0_0/.45)] animate-[info-fade_.18s_ease-out]">
    <div ref={box} role="dialog" aria-label={title} className="absolute inset-x-2 bottom-2 max-h-[80vh] overflow-y-auto px-5.5 pt-3 pb-5.5 rounded-[24px] border border-dialog-line bg-dialog shadow-[0_30px_70px_rgb(0_0_0/.38)] animate-[acct-in_.24s_cubic-bezier(.2,.9,.25,1.05)]
      before:content-[''] before:block before:w-9.5 before:h-1 before:rounded-[9px] before:bg-line before:mx-auto before:mb-4">{body}</div></div>, document.body)
  return createPortal(<div ref={box} role="dialog" aria-label={title} style={{ left: place?.left ?? -9999, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden' }}
    className="absolute z-50 w-[min(460px,calc(100vw_-_24px))] box-border px-5.5 pt-5 pb-4.5 rounded-[20px] border border-dialog-line bg-dialog shadow-[0_30px_70px_rgb(0_0_0/.38)] text-left animate-[acct-in_.2s_cubic-bezier(.2,.9,.25,1.05)]">
    {body}
    {place && <i aria-hidden="true" style={{ left: place.arrow - 7 }} className={`absolute size-3.25 bg-dialog border-dialog-line border-solid rotate-45 ${place.below ? '-top-1.75 border-t border-l' : '-bottom-1.75 border-r border-b'}`}/>}
  </div>, document.body)
}
