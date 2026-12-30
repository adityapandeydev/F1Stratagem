// My garage: the driver and the team a reader picked, and whether the site marks them. Kept in the browser; with an account also
// there, so that every device of the reader has the same.
import { useEffect, useSyncExternalStore } from 'react'
import { getJson } from '../api/client'
import type { GarageSide } from '../api/types/garage-side'
import { send, useAccount } from '../account/account'
import { code } from '../analysis/picked'
import { teamCode } from '../theme/teamCodes'
import { teamDisplayName } from '../theme/teamColours'

/** What the badge shows without asking the server: the name, three letters, and the team and season its colour comes from. */
export type Picked = { id: string; name: string; code: string; team: string; season: number }
export type Side = 'driver' | 'team'
/** `owner`: the account the picks belong to; `at`: when names and teams were last read. */
type Garage = { driver: Picked | null; team: Picked | null; mark: boolean; owner: number | null; at: number }
type Kept = { driver: string | null; constructor: string | null; mark: boolean; saved: boolean }

const KEY = 'f1stratagem.garage', DAY = 864e5, NONE: Garage = { driver: null, team: null, mark: false, owner: null, at: 0 }
const pick = (p: unknown): Picked | null => { const x = p as Picked | null
  return x && [x.id, x.name, x.code, x.team].every(v => typeof v === 'string') && /^[\w-]+$/.test(x.id) && typeof x.season === 'number' ? x : null }
function stored(): Garage {
  try { const g = JSON.parse(localStorage.getItem(KEY) ?? ''); return g ? { driver: pick(g.driver), team: pick(g.team), mark: g.mark === true, owner: typeof g.owner === 'number' ? g.owner : null, at: Number(g.at) || 0 } : NONE } catch { return NONE }
}

let garage = stored(), account: number | null = null, changes = 0, failed = false
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
function put(g: Garage, keep = true) {
  garage = g
  if (keep) try { localStorage.setItem(KEY, JSON.stringify(g)) } catch { /* no storage: kept until the page is closed */ }
  listeners.forEach(f => f())
}
addEventListener('storage', e => { if (e.key === KEY || e.key === null) put(stored(), false) })
export const useGarage = () => useSyncExternalStore(subscribe, () => garage)
/** Whether the last change did not reach the account. */
export const useNotSaved = () => useSyncExternalStore(subscribe, () => failed)

export const sidePath = (side: Side, id: string, circuit?: string) =>
  `/api/v1/garage/${side === 'driver' ? 'drivers' : 'constructors'}/${encodeURIComponent(id)}${circuit ? `?circuit=${encodeURIComponent(circuit)}` : ''}`
export function pickOf(side: Side, s: GarageSide): Picked {
  const name = side === 'driver' ? s.family_name || s.name : teamDisplayName(s.name, s.season)
  return { id: s.id, name, code: side === 'driver' ? s.code ?? code(name) : teamCode(name), team: side === 'driver' ? s.team?.name ?? '' : s.name, season: s.season }
}

// one after the other, each with what is picked by then: an earlier choice never overwrites a later one
let saving = Promise.resolve()
function save() {
  if (account == null) return
  const who = account
  saving = saving.then(async () => {
    if (account !== who) return
    const now = changes
    try { await send('PUT', '/api/v1/my-garage', { driver: garage.driver?.id ?? null, constructor: garage.team?.id ?? null, mark: garage.mark }); failed = false }
    catch { failed = now === changes }
    listeners.forEach(f => f())
  })
}
/** Picks a driver or a team (null: none), or turns the marks on or off. */
export function choose(change: Partial<Pick<Garage, 'driver' | 'team' | 'mark'>>) {
  changes++
  put({ ...garage, ...change, owner: account, at: garage.at || Date.now() })
  save()
}

const read = (side: Side, id: string | null, old: Picked | null) => !id ? Promise.resolve(null)
  : getJson<GarageSide>(sidePath(side, id)).then(s => pickOf(side, s)).catch(e => { if (old?.id === id) return old; throw e })

/** Keeps the picks with the account in use, and their names and teams of today. For the header, which every page has. */
export function useGarageSync() {
  const { status, user } = useAccount(), id = status === 'in' ? user!.id : null
  useEffect(() => {
    account = id
    if (status === 'loading') return
    let live = true
    const before = changes, still = () => live && changes === before
    async function sync() {
      const mine = garage.owner == null || garage.owner === id
      const kept = id == null ? null : await getJson<Kept>('/api/v1/my-garage')
      if (!still()) return
      if (kept?.saved) {
        const same = kept.driver === (garage.driver?.id ?? null) && kept.constructor === (garage.team?.id ?? null)
        if (!same || Date.now() - garage.at > DAY) {
          const [driver, team] = await Promise.all([read('driver', kept.driver, garage.driver), read('team', kept.constructor, garage.team)])
          if (still()) put({ driver, team, mark: kept.mark, owner: id, at: Date.now() })
        } else if (kept.mark !== garage.mark || garage.owner !== id) put({ ...garage, mark: kept.mark, owner: id })
        return
      }
      // the first time with this account: it takes the picks of this browser, unless they are another reader's
      if (kept && !mine) return put(NONE)
      if (kept && (garage.driver || garage.team)) { put({ ...garage, owner: id }); save() }
      if ((garage.driver || garage.team) && Date.now() - garage.at > DAY) {
        const [driver, team] = await Promise.all([read('driver', garage.driver?.id ?? null, garage.driver), read('team', garage.team?.id ?? null, garage.team)])
        if (still()) put({ ...garage, driver, team, at: Date.now() })
      }
    }
    sync().catch(() => { /* the picks of this browser stay */ })
    return () => { live = false }
  }, [status, id])
}
