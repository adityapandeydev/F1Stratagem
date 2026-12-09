import { useEffect, useRef, useState, type ReactNode } from 'react'
import './info.css'

/** A card that opens above the page (the page blurred behind it): a button opens it; the close button, Escape or a click
 *  outside closes it. The page's own layout never changes. */
export function InfoDialog({ label, title, eyebrow, children, buttonClass = 'info-open', icon = true }: {
  label: ReactNode; title: ReactNode; eyebrow?: ReactNode; children: ReactNode
  /** the opening button's class (an action button instead of the info link), and whether it shows the info icon */
  buttonClass?: string; icon?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  useEffect(() => { if (open && ref.current && !ref.current.open) ref.current.showModal() }, [open])
  const close = () => {
    if (!ref.current?.open || closing) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    setClosing(true)
    setTimeout(() => { ref.current?.close(); setClosing(false); setOpen(false) }, reduce ? 0 : 180)
  }
  return <>
    <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
      {icon && <svg aria-hidden="true" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4"/>
        <path d="M8 7.2v4M8 4.8v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>}
      {label}
    </button>
    {open && <dialog ref={ref} className="info" data-closing={closing ? '' : undefined}
      onCancel={e => { e.preventDefault(); close() }} onClick={e => { if (e.target === ref.current) close() }}>
      <button type="button" className="info-x" aria-label="Close" onClick={close}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h2>{title}</h2>
      <div className="info-body">{children}</div>
    </dialog>}
  </>
}
