/** Tyre compounds as three-letter labels of one size, outlined in the compound's colour; a used set is hatched. */
export const TYRE_CODES: Record<string, string> = { SOFT: 'SFT', MEDIUM: 'MED', HARD: 'HRD', INTERMEDIATE: 'INT', WET: 'WET' }
export const TYRE_NAMES: Record<string, string> = { SOFT: 'Soft', MEDIUM: 'Medium', HARD: 'Hard', INTERMEDIATE: 'Intermediate', WET: 'Wet' }

export function Tyre({ compound, used }: { compound?: string | null; used?: boolean | null }) {
  const c = (compound ?? '').toUpperCase()
  const known = c in TYRE_CODES
  return <b className={'tyre c-' + (known ? c.toLowerCase() : 'unknown') + (used ? ' used' : '')}
    title={`${known ? TYRE_NAMES[c] : 'Unknown tyre'}${used ? ', a used set' : used === false ? ', a new set' : ''}`}>{known ? TYRE_CODES[c] : '?'}</b>
}
