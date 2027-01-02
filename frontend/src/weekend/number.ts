import { fmt } from '../championship/standings'

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
/** A number inside a sentence, in words as far as twenty. */
export const word = (n: number) => WORDS[n] ?? fmt(n)
export const capital = (s: string) => s[0].toUpperCase() + s.slice(1)
