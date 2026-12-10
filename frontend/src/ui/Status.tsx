/** Shown only when a card changed after it was first published: a short reason. Nothing otherwise. */
export function UpdatedLine({ version }: { version: number }) {
  return version > 1 ? <p className="dir-foot">Updated with new data.</p> : null
}
