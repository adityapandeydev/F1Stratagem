import { useEffect, useState } from 'react'

const lines = new Map<string, Promise<string[]>>()
/** The lines of a layout's drawing (500 by 500), for a chart that draws them itself. */
const linesOf = (id: string) => {
  if (!lines.has(id)) lines.set(id, fetch(`/circuits/f1db/${id}.svg`).then(r => r.ok ? r.text() : Promise.reject(new Error('The outline did not load.')))
    .then(t => [...new DOMParser().parseFromString(t, 'image/svg+xml').querySelectorAll('path')].map(p => p.getAttribute('d') ?? '')))
  return lines.get(id)!.catch(() => { lines.delete(id); return [] })
}
/** The lines of several drawings by id; empty until they are loaded, and for one that does not load. */
export function useOutlines(ids: string[]): Map<string, string[]> {
  const key = ids.join(' '), [got, set] = useState(() => new Map<string, string[]>())
  useEffect(() => {
    let on = true
    Promise.all(key.split(' ').filter(Boolean).map(async id => [id, await linesOf(id)] as const)).then(all => { if (on) set(new Map(all)) })
    return () => { on = false }
  }, [key])
  return got
}

/** F1DB's drawing of a layout (white stroke), painted in the text colour through a mask so it suits both themes. */
export function Drawing({ id, className = '' }: { id?: string | null; className?: string }) {
  if (!id) return <span className={'circuit-drawing none ' + className} aria-hidden="true"/>
  const url = `url(/circuits/f1db/${id}.svg)`
  return <span className={'circuit-drawing ' + className} aria-hidden="true" style={{ maskImage: url, WebkitMaskImage: url }}/>
}
