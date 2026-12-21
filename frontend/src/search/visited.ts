/** The pages the reader was on, kept in their own browser: search opens with the latest of them. */
export type Visit = { to: string; title: string; at: number }
const KEY = 'f1stratagem.visited', KEPT = 12

export function visits(): Visit[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter(x => x && typeof x.to === 'string' && typeof x.title === 'string' && typeof x.at === 'number') : [] } catch { return [] }
}
export function remember(title: string) {
  const to = location.pathname + location.search
  if (to === '/' || title.startsWith('Page ')) return
  try { localStorage.setItem(KEY, JSON.stringify([{ to, title, at: Date.now() }, ...visits().filter(v => v.to !== to && v.title !== title)].slice(0, KEPT))) } catch { /* no storage: nothing is remembered */ }
}
