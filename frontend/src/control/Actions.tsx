import { useState, type ReactNode } from 'react'
import { Card } from '../ui/Card'
import { Dialog } from '../ui/InfoDialog'

/** One card of things to start: a line each, what it does under its name and its button at the end. */
export function Actions({ eyebrow, title, actions, children }: { eyebrow: string; title: string; actions?: ReactNode; children: ReactNode }) {
  return <Card className="ctl-actions" eyebrow={eyebrow} title={title} actions={actions}><ul className="m-0 p-0 list-none">{children}</ul></Card>
}

/** Asks before something that takes long or replaces data; closing the window any way but by its button starts nothing. */
export function Confirm({ title, text, yes, onYes, onClose }: { title: string; text: string; yes: string; onYes: () => void; onClose: () => void }) {
  return <Dialog title={title} onClose={onClose} size="w-[min(460px,calc(100%_-_24px))]">
    <p className="m-0 text-muted text-[14px] leading-[1.6]">{text}</p>
    <div className="mt-6 gap-2 flex justify-end">
      <button type="button" className="ctl-btn" onClick={onClose}>Not now</button>
      <button type="button" className="ctl-btn border-(color:--tab-ink) bg-transparent bg-(image:--tab-ink) text-tab-ink-text hover:enabled:border-muted" onClick={() => { onYes(); onClose() }}>{yes}</button>
    </div>
  </Dialog>
}

/** `ask`: what it takes and what it replaces, confirmed before it starts. `closed`: why it cannot be started now, shown in place of what it does. */
export function Action({ name, does, ask, closed, tag, button = 'Start', busy, start }: {
  name: string; does: ReactNode; ask?: string; closed?: string | false; tag?: ReactNode; button?: string; busy?: boolean; start: () => void
}) {
  const [asking, setAsking] = useState(false)
  return <li className="py-3 gap-4 border-t border-t-line grid grid-cols-[minmax(0,1fr)_auto] items-center">
    <div className="gap-0.5 grid min-w-0"><span className="gap-x-2.5 gap-y-1 flex flex-wrap items-center text-[14px] font-semibold">{name}{tag}</span>
      <span className="text-muted text-[12.5px] leading-[1.5]">{closed || does}</span></div>
    <button type="button" className="ctl-btn min-w-24" disabled={!!closed || busy} aria-label={`${button}: ${name}`} onClick={() => ask ? setAsking(true) : start()}>{button}</button>
    {asking && ask && <Confirm title={`${name}?`} text={ask} yes={button} onYes={start} onClose={() => setAsking(false)}/>}
  </li>
}
