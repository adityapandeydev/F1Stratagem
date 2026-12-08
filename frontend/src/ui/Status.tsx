/** A card's data status. Provisional after the weekend, swept after the mid-season re-download, final after the season-end
 *  re-download; withdrawn when a correction left no publishable figure. */
export type CardStatus = 'provisional' | 'swept' | 'final' | 'withdrawn'

const label: Record<CardStatus, string> = { provisional: 'Provisional', swept: 'Checked', final: 'Final', withdrawn: 'Withdrawn' }
const hint: Record<CardStatus, string> = {
  provisional: 'From the data available after the weekend; may still be corrected.',
  swept: 'Checked against the mid-season re-download of the source data.',
  final: 'Checked against the season-end re-download of the source data.',
  withdrawn: 'A data correction left no figure that can be published. The reason is shown below.',
}

export function StatusBadge({ status, version }: { status: CardStatus; version?: number }) {
  return (
    <span className={`chip status-${status}`} title={hint[status]}>
      {label[status]}{version && version > 1 ? ` · v${version}` : ''}
    </span>
  )
}

/** Shown only when a card changed after it was first published: a short reason. Nothing otherwise. */
export function UpdatedLine({ version }: { version: number }) {
  return version > 1 ? <p className="dir-foot">Updated with new data.</p> : null
}

/** Why a figure is missing, hidden or not counted: the reader-facing text for the reason code. */
export function ReasonLine({ code, text }: { code: string; text: string }) {
  return <p className="reason" data-code={code}>{text}</p>
}
