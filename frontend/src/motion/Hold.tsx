import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { swap } from './engine'

/** Counts what a set of cards still waits for. Null outside a Hold. */
const Waiting = createContext<((by: 1 | -1) => void) | null>(null)

/** Tells the Hold around it, if any, that this part still waits for its data. */
export function useWaiting(waiting: boolean) {
  const report = useContext(Waiting)
  useLayoutEffect(() => {
    if (!waiting || !report) return
    report(1)
    return () => report(-1)
  }, [waiting, report])
}

type Layer = { id: string; node: ReactNode }

/** Keeps the cards of one race (or season, or session) on the page until the cards of the next one have their data, then
 *  swaps them: no empty page, and the reader stays where they were. `id` names what the cards show. */
export function Hold({ id, children }: { id: string; children: ReactNode }) {
  const [shown, setShown] = useState<Layer>({ id, node: children })
  const [leaving, setLeaving] = useState<Layer | null>(null)
  const layers: { layer: Layer; as: 'shown' | 'waiting' | 'leaving' }[] = []
  if (leaving && leaving.id !== id && leaving.id !== shown.id) layers.push({ layer: leaving, as: 'leaving' })
  // the cards on the page keep what they last showed while the next ones load
  layers.push({ layer: shown.id === id ? { id, node: children } : shown, as: 'shown' })
  if (shown.id !== id) layers.push({ layer: { id, node: children }, as: 'waiting' })
  const last = useRef(children)
  useLayoutEffect(() => { if (shown.id === id) last.current = children })
  const nodes = useRef(new Map<string, HTMLDivElement>())
  const done = useRef('')
  const ready = useCallback((which: string) => {
    if (which !== id || shown.id === id || done.current === `${shown.id}>${id}`) return
    done.current = `${shown.id}>${id}`
    const a = nodes.current.get(shown.id), b = nodes.current.get(which)
    if (a && b) swap(a, b)
    setLeaving({ id: shown.id, node: last.current })
    setShown({ id, node: children })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, shown.id])
  useLayoutEffect(() => { if (shown.id === id) done.current = '' }, [shown.id, id])
  useLayoutEffect(() => {
    if (!leaving) return
    const t = setTimeout(() => setLeaving(null), 190)
    return () => clearTimeout(t)
  }, [leaving])
  return <>{layers.map(({ layer, as }) => <LayerBox key={layer.id} id={layer.id} as={as} stale={as === 'shown' && layer.id !== id} ready={ready} nodes={nodes.current}>
    {as === 'shown' && layer.id !== id ? last.current : layer.node}</LayerBox>)}</>
}

/** How long the old cards may stay when the new data is very slow. */
const PATIENCE = 8000

function LayerBox({ id, as, stale, ready, nodes, children }: { id: string; as: 'shown' | 'waiting' | 'leaving'; stale: boolean; ready: (id: string) => void; nodes: Map<string, HTMLDivElement>; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const around = useContext(Waiting)
  const open = useRef(0), now = useRef({ as, ready })
  now.current = { as, ready }
  const check = useCallback(() => queueMicrotask(() => { if (now.current.as === 'waiting' && open.current === 0) now.current.ready(id) }), [id])
  const report = useCallback((by: 1 | -1) => { open.current += by; around?.(by); check() }, [check, around])
  useLayoutEffect(() => { nodes.set(id, box.current!); return () => { nodes.delete(id) } }, [id, nodes])
  useLayoutEffect(() => {
    if (as !== 'waiting') return
    check()
    const t = setTimeout(() => now.current.ready(id), PATIENCE)
    return () => clearTimeout(t)
  }, [as, check, id])
  return <Waiting.Provider value={report}>
    <div ref={box} data-layer={as} data-stale={stale || undefined} inert={as !== 'shown'} aria-hidden={as !== 'shown' || undefined}>{children}</div>
  </Waiting.Provider>
}
