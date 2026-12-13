import type { ReactNode } from 'react'

/** A card's method note, folded: one visible line (optional) and the full text behind "How this is measured". */
export function Method({ lead, children }: { lead?: ReactNode; children: ReactNode }) {
  return <div className="method mt-3">
    {lead && <p className="mb-1 text-muted text-[12.5px]">{lead}</p>}
    <details><summary className="gap-1.5 cursor-pointer text-muted text-[12px] list-none inline-flex items-center hover:text-ink before:size-3.5 before:rounded-circle before:border before:border-line before:text-[11px] before:inline-grid before:items-center before:content-['+'] before:justify-items-center before:leading-none [details[open]_&]:before:content-['−'] [&::-webkit-details-marker]:hidden">How this is measured</summary><div className="dir-foot">{children}</div></details>
  </div>
}
