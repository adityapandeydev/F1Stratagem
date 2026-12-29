import type { ReactNode } from 'react'
import { Card } from '../ui/Card'

/** One card of things to start: a line each, what it does under its name and its button at the end. */
export function Actions({ eyebrow, title, actions, children }: { eyebrow: string; title: string; actions?: ReactNode; children: ReactNode }) {
  return <Card className="ctl-actions" eyebrow={eyebrow} title={title} actions={actions}><ul className="m-0 p-0 list-none">{children}</ul></Card>
}

/** `closed`: why it cannot be started now, shown in place of what it does. */
export function Action({ name, does, closed, tag, button = 'Start', busy, start }: {
  name: string; does: ReactNode; closed?: string | false; tag?: ReactNode; button?: string; busy?: boolean; start: () => void
}) {
  return <li className="py-3 gap-4 border-t border-t-line grid grid-cols-[minmax(0,1fr)_auto] items-center">
    <div className="gap-0.5 grid min-w-0"><span className="gap-x-2.5 gap-y-1 flex flex-wrap items-center text-[14px] font-semibold">{name}{tag}</span>
      <span className="text-muted text-[12.5px] leading-[1.5]">{closed || does}</span></div>
    <button type="button" className="ctl-btn min-w-24" disabled={!!closed || busy} aria-label={`${button}: ${name}`} onClick={start}>{button}</button>
  </li>
}
