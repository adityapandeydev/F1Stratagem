import { useEffect, useState, useSyncExternalStore } from 'react'
import { arm } from '../motion/engine'
import { useWaiting } from '../motion/Hold'
import { ApiError } from './client'

/** `stale`: the data of the previous request, kept on screen while the next one loads (the page stays; only new data moves
 *  in when it arrives). */
export type ApiState<T> =
  | { status: 'loading' }
  | { status: 'error'; error: ApiError }
  | { status: 'ok'; data: T; stale?: boolean }

// requests in flight across the page, for the progress line under the header
let inFlight = 0
const listeners = new Set<() => void>()
const bump = (d: number) => { inFlight += d; listeners.forEach(l => l()) }
export const useRequestsInFlight = () => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, () => inFlight)

/** Loads with `load` whenever `deps` change; a newer load cancels the older one, and only the newest load's result is used
 *  (an older one that still resolves is dropped). */
export function useApi<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]): ApiState<T> {
  const [state, setState] = useState<ApiState<T>>({ status: 'loading' })
  useEffect(() => {
    const ctl = new AbortController()
    let done = false
    const finish = () => { if (!done) { done = true; bump(-1) } }
    bump(1)
    setState(s => s.status === 'ok' ? { ...s, stale: true } : { status: 'loading' })
    load(ctl.signal).then(
      data => { if (!ctl.signal.aborted) { arm(); setState({ status: 'ok', data }) } },
      e => { if (!ctl.signal.aborted) setState({ status: 'error', error: e instanceof ApiError ? e : new ApiError(0, 'unknown', String(e)) }) },
    ).finally(finish)
    return () => { ctl.abort(); finish() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useWaiting(state.status === 'loading')
  return state
}
