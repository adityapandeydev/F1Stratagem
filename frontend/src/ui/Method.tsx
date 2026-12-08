import type { ReactNode } from 'react'

/** A card's method note, folded: one visible line (optional) and the full text behind "How this is measured". */
export function Method({ lead, children }: { lead?: ReactNode; children: ReactNode }) {
  return <div className="method">
    {lead && <p className="method-lead">{lead}</p>}
    <details><summary>How this is measured</summary><div className="dir-foot">{children}</div></details>
  </div>
}
