import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { fmt } from '../championship/standings'
import type { Season, Championship, Penalty } from '../api/types/season'

const titles: Record<string, string> = { drivers: "Drivers' championship", constructors: "Constructors' championship" }

/** "force_india" -> "Force India" (penalties and differences name the entry by id). */
const named = (id: string) => id.split(/[_-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }

function penalty(p: Penalty): string {
  switch (p.action) {
    case 'exclude': return `excluded from round ${p.from_round}`
    case 'deduct': return `${fmt(p.points)} points deducted from round ${p.from_round}`
    case 'void_round': return `no points at round ${p.from_round}`
    case 'new_entry': return `a new entry from round ${p.from_round}`
    default: return `from round ${p.from_round}`
  }
}

const noteworthy = (c: Championship) => !!c.note || c.penalties.length > 0 || c.differences.length > 0

/** What the season's "?" marks: notes on how its standings were scored, penalties and exclusions, and where our
 *  points differ from the results source, each with its sources. Shown only when the season has one. */
export function SeasonNotes({ year }: { year: number }) {
  const state = useApi(signal => getJson<Season>(`/api/v1/seasons/${year}`, signal), [year])
  if (state.status !== 'ok') return null
  const shown = state.data.championships.filter(noteworthy)
  if (!shown.length) return null
  return <Card className="champ-full season-notes" eyebrow="Notes on the standings" title="How this season was scored">
    <div className="notes-grid">{shown.map(c => <section key={c.championship}>
      <h3>{titles[c.championship] ?? c.championship}</h3>
      <p className="notes-rules">{c.rules}</p>
      {c.note && <p>{c.note}</p>}
      {c.penalties.map((p, i) => <div key={p.id + i} className="notes-item">
        <strong>{named(p.id)} · {penalty(p)}</strong>
        <p>{p.note}</p>
        <Sources urls={p.sources}/>
      </div>)}
      {c.differences.length > 0 && <div className="notes-item">
        <strong>Where these standings differ from the results source</strong>
        <ul>{c.differences.map(d => <li key={d.id}>{named(d.id)}: {fmt(d.ours)} points here, {fmt(d.results_source)} in the results source</li>)}</ul>
      </div>}
      <Sources urls={c.sources}/>
    </section>)}</div>
  </Card>
}

function Sources({ urls }: { urls: string[] }) {
  if (!urls.length) return null
  return <p className="notes-sources">Sources: {urls.map((u, i) => <span key={u}>{i > 0 && ', '}
    <a href={u} target="_blank" rel="noreferrer">{host(u)}</a></span>)}</p>
}
