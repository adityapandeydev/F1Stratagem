import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import './info.css'

/** A window above the page (the page blurred behind it): the close button, Escape or a click outside closes it, and it goes the
 *  way it came. The page's own layout never changes. */
export function Dialog({ title, eyebrow, children, onClose, size = 'w-[min(640px,calc(100%_-_24px))] max-h-[min(80vh,760px)]' }: {
  title: ReactNode; eyebrow?: ReactNode; children: ReactNode; onClose: () => void; size?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [closing, setClosing] = useState(false)
  useLayoutEffect(() => { if (ref.current && !ref.current.open) ref.current.showModal() }, [])
  const close = useCallback(() => setClosing(true), [])
  useEffect(() => {
    if (!closing) return
    const t = setTimeout(() => { ref.current?.close(); onClose() }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing])
  return <dialog ref={ref} className={`info px-7.5 pt-6.5 pb-6 gap-1.5 overflow-hidden rounded-[26px] fixed box-border grid grid-rows-[auto_auto_minmax(0,1fr)] [box-shadow:0_30px_80px_rgb(0_0_0/.45),0_0_0_1px_var(--dialog-line)] open:animate-[info-in_.26s_cubic-bezier(.2,.9,.25,1.05)] backdrop:[backdrop-filter:blur(8px)] open:backdrop:animate-[info-fade_.22s_ease-out] [&&]:data-closing:animate-[info-out_.18s_ease-in_forwards] motion-reduce:open:[animation-duration:.01ms] motion-reduce:backdrop:[animation-duration:.01ms] [&&]:data-closing:backdrop:animate-[info-fade_.18s_ease-in_reverse_forwards] motion-reduce:data-closing:[animation-duration:.01ms] ${size}`} data-closing={closing ? '' : undefined}
      onCancel={e => { e.preventDefault(); close() }} onClick={e => { if (e.target === ref.current) close() }}>
    <button type="button" className="right-4 top-4 size-8.5 rounded-circle border border-line absolute bg-surface text-muted grid items-center justify-items-center cursor-pointer transition-[background,color,transform] hover:bg-surface-hover hover:text-ink hover:transform-[rotate(90deg)] enabled:cursor-pointer" aria-label="Close" onClick={close}>
      <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
    </button>
    {eyebrow && <p className="eyebrow">{eyebrow}</p>}
    <h2 className="mr-10 mb-2 text-[24px]">{title}</h2>
    <div className="info-body pr-1 overflow-y-auto [scrollbar-width:thin] [scrollbar-color:var(--line)_transparent]">{children}</div>
  </dialog>
}

/** A button that opens a window. */
export function InfoDialog({ label, title, eyebrow, children, buttonClass = 'info-open', icon = true }: {
  label: ReactNode; title: ReactNode; eyebrow?: ReactNode; children: ReactNode
  /** the opening button's class (an action button instead of the info link), and whether it shows the info icon */
  buttonClass?: string; icon?: boolean
}) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
      {icon && <svg className="size-3.75" aria-hidden="true" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4"/>
        <path d="M8 7.2v4M8 4.8v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>}
      {label}
    </button>
    {open && <Dialog title={title} eyebrow={eyebrow} onClose={() => setOpen(false)}>{children}</Dialog>}
  </>
}
