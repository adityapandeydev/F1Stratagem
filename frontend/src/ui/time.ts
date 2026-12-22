// Every time on the site is shown in the viewer's own time zone (the browser's), with its short name, e.g. "18:30 IST".
// Use these helpers for all times; never print UTC or the circuit's local time unless a page says so explicitly.

// The zone's short name ("IST", "CET", "EST", "AEDT") from the first English locale that has one; never a "GMT+5:30"
// offset: where no locale names the zone (e.g. Tokyo), the time is shown without a label (it is still the viewer's time).
const NAMING_LOCALES = [undefined, 'en-US', 'en-GB', 'en-IN', 'en-AU', 'en-CA', 'en-NZ', 'en-IE', 'en-ZA', 'en-SG']
export const zoneName = (d: Date, timeZone?: string) => {
  for (const locale of NAMING_LOCALES) {
    const name = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' }).formatToParts(d).find(p => p.type === 'timeZoneName')?.value ?? ''
    if (name && !/^(GMT|UTC)[+-−]/.test(name)) return name
  }
  return ''
}

/** "18:30 IST"; `timeZone`: another zone than the viewer's, where a page offers the circuit's own time. */
export function clockTime(when: Date | number | string, timeZone?: string): string {
  const d = new Date(when)
  const zone = zoneName(d, timeZone)
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone }) + (zone ? ' ' + zone : '')
}

/** "Sun 18:30 IST"; without the zone when the page names it elsewhere. */
export function dayTime(when: Date | number | string, { timeZone, zone = true, day = 'short' }: { timeZone?: string; zone?: boolean; day?: 'short' | 'long' } = {}): string {
  const d = new Date(when)
  return `${d.toLocaleDateString(undefined, { weekday: day, timeZone })} ${zone ? clockTime(d, timeZone) : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone })}`
}

/** UTC milliseconds of a circuit-local time ("2026-12-05T18:00:00") and its offset from UTC ("04:00:00", "-05:00:00"). */
export function fromCircuitLocal(local: string, offset: string | null): number {
  const neg = offset?.startsWith('-')
  const [h = 0, m = 0] = (offset ?? '0:0').replace('-', '').split(':').map(Number)
  return Date.parse(local + 'Z') - (neg ? -1 : 1) * (h * 60 + m) * 60_000
}

/** "Thu 20:00 to 21:00 IST": one day, the zone named once. */
export function timeRange(start: Date | number | string, end: Date | number | string): string {
  const a = new Date(start)
  return `${a.toLocaleDateString(undefined, { weekday: 'short' })} ${a.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} to ${clockTime(end)}`
}
