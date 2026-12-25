import { useEffect, useState } from 'react'
import { arm } from '../motion/engine'
import { ApiError } from '../api/client'

/* The simulated part of a driver swap. Every driver of a season in every car of it is there; any other swap is simulated when it is
   first looked at: asked for once, then looked up again until it is there. */

type Status = { status: string; reason: string | null }
export type Simulated<T> = { data: T | null; stale: boolean; again: () => void }

const EVERY = 1500
const wait = (ms: number, signal: AbortSignal) => new Promise<void>(done => {
  const t = setTimeout(done, ms)
  signal.addEventListener('abort', () => { clearTimeout(t); done() })
})

/** `key` names what is looked at (null: nothing); `data` keeps the previous one, `stale`, until the new one is there. `after`: something
 *  else is simulated first, so it is looked up but not asked for yet. */
export function useSimulated<T extends Status>(key: string | null, get: (signal: AbortSignal) => Promise<T>, ask: (signal: AbortSignal) => Promise<Status>, after = false): Simulated<T> {
  const [got, setGot] = useState<{ key: string; data: T | null } | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (key == null) return
    const ctl = new AbortController(), { signal } = ctl
    const follow = async () => {
      let asked = false
      for (let shown = ''; !signal.aborted;) {
        let data = await get(signal)
        const held = after && data.status === 'ask'
        if (held) data = { ...data, status: 'waiting' }
        if ((data.status === 'ask' || (data.status === 'failed' && tries > 0)) && !asked) {
          asked = true
          data = { ...data, ...await ask(signal) }
          // it was finished in between
          if (data.status === 'ready') continue
        }
        if (signal.aborted) return
        // the cards move only when there is something new to show
        const now = JSON.stringify(data)
        if (now !== shown) { arm(); setGot({ key, data }); shown = now }
        if (held || (data.status !== 'waiting' && data.status !== 'running')) return
        await wait(EVERY, signal)
      }
    }
    follow().catch(e => {
      if (signal.aborted) return
      const reason = e instanceof ApiError && e.code === 'rate_limited' ? 'Many swaps asked for in a short time. Try again in a few seconds.' : 'The simulation could not be loaded.'
      setGot({ key, data: { status: 'failed', reason } as T })
    })
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tries, after])
  return { data: got?.data ?? null, stale: got?.key !== key, again: () => setTries(n => n + 1) }
}
