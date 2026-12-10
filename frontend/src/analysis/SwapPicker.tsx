import { useEffect, useId, useMemo, useRef, useState } from 'react'

/* The swap's driver and car pickers: a search over every driver (or car) since the first measured season, the picked season's
   grid first and the rest by decade (each decade folded until opened), then a second picker with only that one's seasons. */

export type SearchChoice = { id: string; label: string; detail?: string; last: number; current: boolean }

const decade = (y: number) => Math.floor(y / 10) * 10
const byLast = (name: string) => name.split(' ').slice(-1)[0] + ' ' + name
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function SearchPicker({ label, caption, value, choices, currentLabel, onChange }: {
  label: string; caption: string; value?: string; choices: SearchChoice[]; currentLabel: string; onChange: (id: string) => void
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [unfolded, setUnfolded] = useState<Set<number>>(new Set())
  useEffect(() => {
    if (!open) return
    input.current?.focus({ preventScroll: true })
    const dismiss = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])
  const groups = useMemo(() => {
    const q = fold(query.trim())
    if (q) return [{ key: 0, label: 'Matches', options: choices.filter(c => fold(c.label).includes(q) || fold(c.detail ?? '').includes(q)) }]
    const byDecade = new Map<number, SearchChoice[]>()
    for (const c of choices) if (!c.current) byDecade.set(decade(c.last), [...(byDecade.get(decade(c.last)) ?? []), c])
    return [{ key: 0, label: currentLabel, options: choices.filter(c => c.current) },
      ...[...byDecade.entries()].sort((a, b) => b[0] - a[0]).map(([d, options]) => ({ key: d, label: `Last raced in the ${d}s`, options: [...options].sort((x, y) => byLast(x.label).localeCompare(byLast(y.label))) }))]
  }, [choices, query, currentLabel])
  const pick = (k: string) => { onChange(k); setOpen(false); setQuery('') }
  return <div className="round-picker search-picker" ref={root}
    onKeyDown={e => { if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false) } }}>
    <button className="round-trigger" type="button" aria-controls={id} aria-expanded={open} aria-label={label + ', ' + caption} onClick={() => setOpen(!open)}>
      {caption}
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
    </button>
    <div id={id} className="round-options search-options" data-open={open} inert={!open} role="group" aria-label={label}>
      <input ref={input} type="search" className="search-input" placeholder={`Search ${choices.length} ${label.toLowerCase()}s`} value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && groups[0]?.options[0] && query.trim()) pick(groups[0].options[0].id) }}/>
      <div className="search-list">
        {groups.map(g => {
          const shut = g.key !== 0 && !unfolded.has(g.key)
          return <div key={g.key} className="search-group">
            {g.key === 0 ? <p className="search-head">{g.label}{query && <small> · {g.options.length}</small>}</p>
              : <button type="button" className="search-head fold" aria-expanded={!shut}
                onClick={() => setUnfolded(u => { const n = new Set(u); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n })}>
                {g.label}<small> · {g.options.length}</small><svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
              </button>}
            {!shut && g.options.map(o => <button type="button" key={o.id} aria-current={value === o.id} onClick={() => pick(o.id)}>
              <span>{o.label}</span>{o.detail && <small>{o.detail}</small>}
            </button>)}
            {g.key === 0 && !g.options.length && <p className="search-none">{query ? 'No match.' : 'None.'}</p>}
          </div>
        })}
      </div>
    </div>
  </div>
}
