// Every time on the site is shown in the viewer's own time zone (the browser's), with its short name, e.g. "18:30 IST".
// Use these helpers for all times; never print UTC or the circuit's local time unless a page says so explicitly.

const zoneName = (d: Date) =>
  new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(d).find(p => p.type === 'timeZoneName')?.value ?? ''

/** "18:30 IST" */
export function clockTime(when: Date | number | string): string {
  const d = new Date(when)
  return `${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} ${zoneName(d)}`
}

/** "Sun 18:30 IST" */
export function dayTime(when: Date | number | string): string {
  const d = new Date(when)
  return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${clockTime(d)}`
}

/** UTC milliseconds of a circuit-local time ("2026-12-05T18:00:00") and its offset from UTC ("04:00:00", "-05:00:00"). */
export function fromCircuitLocal(local: string, offset: string | null): number {
  const neg = offset?.startsWith('-')
  const [h = 0, m = 0] = (offset ?? '0:0').replace('-', '').split(':').map(Number)
  return Date.parse(local + 'Z') - (neg ? -1 : 1) * (h * 60 + m) * 60_000
}
