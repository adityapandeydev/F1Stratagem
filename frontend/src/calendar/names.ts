// Names and colours of the venues, as the builder and the fan calendars show them.
import type { Venue } from './builderApi'
import { ZONE_COLOUR, tileSize, zone } from './CalendarViews'

// a region rather than a town (Kyalami is in Midrand, Long Beach in California): the circuit's own name reads better
const REGIONISH = new Set(['Midrand', 'Nevada', 'California', 'Florida', 'Kent', 'Ontario', 'Quebec', 'Styria', 'Eastern Cape Province', 'New York State', 'Uttar Pradesh', 'Oyama'])
/** A circuit's name without the generic words: "Circuit de Pedralbes" -> "Pedralbes", "Las Vegas Strip Street Circuit" -> "Las Vegas Strip". */
const clean = (n: string) => n
  .replace(/^(Autódromo|Autodromo|Circuito|Circuit)( (Internacional|Internazionale|Nazionale|Park|de|do|da|di|del|of the))*\s+/i, '')
  .replace(/\s+(International\s+)?(Street\s+|Motor\s+)?(Grand Prix Circuit|Circuit|Raceway|Speedway|Park|Autodrome|Autodrom)$/i, '')
const town = (v: Venue) => REGIONISH.has(v.locality) ? clean(v.name) : v.locality || clean(v.name)
let LABELS = new Map<string, string>()
/** Names every venue once per list so each name is unique: the venue raced most recently keeps its town ("Barcelona", "Las Vegas",
 *  "Madrid"); an older venue in the same town goes by its circuit ("Montjuïc", "Pedralbes", "Jarama"), with its last season added
 *  if even that is taken ("Las Vegas (1982)"). */
export function nameVenues(list: Venue[]) {
  const out = new Map<string, string>(), used = new Set<string>()
  for (const v of [...list].sort((a, b) => b.last_season - a.last_season || b.races - a.races)) {
    let n = town(v)
    if (used.has(n)) n = clean(v.name)
    if (used.has(n)) n = `${town(v)} (${v.last_season})`
    used.add(n); out.set(v.id, n)
  }
  LABELS = out
}
/** A venue's short, unique name (see nameVenues). */
export const short = (v?: Venue, fallback = '') => !v ? fallback : LABELS.get(v.id) ?? town(v)
/** A name for a narrow vertical tile: the short name, or the circuit's own name where that is shorter ("Jerez" for Jerez de la
 *  Frontera), and a font size that fits it. */
export function tileName(v: Venue | undefined, fallback: string): { text: string; size: string } {
  let text = short(v, fallback)
  if (v && text.length > 12) { const c = clean(v.name); if (c.length < text.length) text = c }
  return { text, size: tileSize(text) }
}
export const vColour = (v?: Venue) => v ? ZONE_COLOUR[zone(v.country)] : '#5b6170'
