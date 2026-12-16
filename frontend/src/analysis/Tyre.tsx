import { tip } from '../ui/tip'
/** Tyre compounds as three-letter labels of one size, outlined in the compound's colour; a used set is hatched. */
export const TYRE_CODES: Record<string, string> = { SOFT: 'SFT', MEDIUM: 'MED', HARD: 'HRD', INTERMEDIATE: 'INT', WET: 'WET' }
export const TYRE_NAMES: Record<string, string> = { SOFT: 'Soft', MEDIUM: 'Medium', HARD: 'Hard', INTERMEDIATE: 'Intermediate', WET: 'Wet' }

export function Tyre({ compound, used }: { compound?: string | null; used?: boolean | null }) {
  const c = (compound ?? '').toUpperCase()
  const known = c in TYRE_CODES
  return <b className={'tyre [&.used]:bg-transparent [&.used]:bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--compound)_45%,transparent)_0_1.5px,transparent_1.5px_5px)] [&.used]:[text-shadow:0_0_3px_var(--surface),0_0_3px_var(--surface),0_0_2px_var(--surface)] c-' + (known ? c.toLowerCase() : 'unknown') + (used ? ' used' : '')}
    {...tip(`${known ? TYRE_NAMES[c] : 'Unknown tyre'}${used ? ', a used set' : used === false ? ', a new set' : ''}`)}>{known ? TYRE_CODES[c] : '?'}</b>
}

/** "1st", "2nd", "11th". */
export const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
/** "1 race", "3 races". */
export const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
