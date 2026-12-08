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

/** A card's status as one plain line under the figures: what it means, and whether it changed since first published. */
export function StatusLine({ status, version }: { status: CardStatus; version: number }) {
  return <p className="dir-foot"><span className={`status-${status}`}>{label[status]}</span>: {hint[status]}
    {version > 1 ? ` Updated ${version - 1} ${version === 2 ? 'time' : 'times'} since first published.` : ''}</p>
}

/** Why a figure is missing, hidden or not counted: the reader-facing text for the reason code. */
export function ReasonLine({ code, text }: { code: string; text: string }) {
  return <p className="reason" data-code={code}>{text}</p>
}
