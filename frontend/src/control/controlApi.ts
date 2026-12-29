// The control panel's requests: its own session (one password) and CSRF token, separate from site accounts.
import { ApiError, getJson } from '../api/client'
import type { ControlRatingsSeasons } from '../api/types/control-ratings-seasons'
import type { ControlRatingsSeason } from '../api/types/control-ratings-season'
import type { ControlRatingsRace } from '../api/types/control-ratings-race'

let csrf = ''

// The control session can end at any time (12 h, 2 h idle, or a new password ending every session). An answer saying so
// drops the stale token and tells the page, which goes back to the password form.
const ENDED = new Set(['not_signed_in', 'bad_csrf', 'not_admin'])
const ended = new Set<() => void>()

/** Calls `f` whenever a request finds the control session ended; returns the unsubscribe. */
export function onControlEnded(f: () => void): () => void {
  ended.add(f)
  return () => { ended.delete(f) }
}

async function guard<T>(p: Promise<T>): Promise<T> {
  try {
    return await p
  } catch (e) {
    if (e instanceof ApiError && ENDED.has(e.code)) {
      csrf = ''
      ended.forEach(f => f())
    }
    throw e
  }
}

// The server ends a session after 2 h without use, and polling is not use: the panel counts what the owner does (a click, a
// key, a scroll) and the next request after it says so; a request that fails leaves it to the one after.
const USE = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const
let used = 0, told = 0

/** Counts the owner's use of the panel while it is open; returns the stop. */
export function trackControlUse(): () => void {
  const count = () => { used++ }
  USE.forEach(e => window.addEventListener(e, count, { passive: true }))
  return () => USE.forEach(e => window.removeEventListener(e, count))
}

async function withUse<T>(run: (headers: Record<string, string>) => Promise<T>): Promise<T> {
  const now = used
  const r = await run(now > told ? { 'X-Control-Active': '1' } : {})
  told = Math.max(told, now)
  return r
}

const read = <T,>(path: string, signal?: AbortSignal) => withUse(headers => getJson<T>(path, signal, headers))
const get = <T,>(path: string, signal?: AbortSignal) => guard(read<T>(path, signal))

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return guard(request<T>(method, path, body))
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (csrf) headers['X-CSRF-Token'] = csrf
  let res: Response
  try {
    res = await fetch(path, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new ApiError(0, 'network', 'Could not reach the server.')
  }
  if (res.status === 204) return undefined as T
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'http_' + res.status, json?.error?.message ?? res.statusText)
  return json as T
}

export type Job = {
  id: number; command: string; args: Record<string, string> | null; status: string; requested_by: string
  attempt: number; max_attempts: number; progress: { done: number; total: number; message: string } | null
  summary: string | null; error: string | null; requested_at: string; started_at: string | null; finished_at: string | null
}
/** One of a season's two checks of its results; `through` is the last race it covers now, empty while it cannot be made. */
export type SeasonCheck = { season: number; kind: 'summer' | 'year_end'; due: string; closes: string; through: string; recorded_at: string | null
  state: 'waiting' | 'running' | 'failed' | 'done' }
export type SeasonChecks = { checks: SeasonCheck[]; automatic: boolean; finished_season: number }
export const statusName = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export type Runner = { name: string; commands: string[]; started_at: string; last_seen_at: string }

export const STATE = 'predictor.yearly-state'
type Step = 'yearly-values' | 'season-fit' | 'race-settings' | 'calendar-prepare'
/** What of the yearly steps is needed (`predictor.yearly-state`); `why` is a code, `at` when the stored one was made. */
export type YearlyState = { season: number; running: string[]; steps: Record<Step, { state: 'done' | 'needed' | 'waits'; why: string; at: string | null }> }

export const control = {
  async me(): Promise<boolean> {
    const r = await read<{ signed_in: boolean; csrf_token?: string }>('/api/v1/control/me')
    csrf = r.csrf_token ?? ''
    return r.signed_in
  },
  async login(password: string): Promise<void> {
    const r = await request<{ csrf_token: string }>('POST', '/api/v1/control/login', { password })
    csrf = r.csrf_token
  },
  async logout(): Promise<void> {
    await send('POST', '/api/v1/control/logout')
    csrf = ''
  },
  seasons: (signal?: AbortSignal) => get<ControlRatingsSeasons>('/api/v1/control/ratings', signal),
  season: (y: number, signal?: AbortSignal) => get<ControlRatingsSeason>(`/api/v1/control/ratings/${y}`, signal),
  race: (y: number, round: number, signal?: AbortSignal) => get<ControlRatingsRace>(`/api/v1/control/ratings/${y}/${round}`, signal),
  /** Reviews one category of a drive: a reason (its effect is fixed), or 'custom' with a score; an empty reason takes the review back. */
  review: (y: number, round: number, driver: string, category: string, reason: string, score: number | null, note: string) =>
    send<ControlRatingsRace>('PUT', `/api/v1/control/ratings/${y}/${round}/${driver}`, { category, reason, score, note }),
  approve: (y: number, round: number, note: string) => send<ControlRatingsRace>('POST', `/api/v1/control/ratings/${y}/${round}/approval`, { note }),
  withdraw: (y: number, round: number) => send<ControlRatingsRace>('DELETE', `/api/v1/control/ratings/${y}/${round}/approval`),
  jobs: (signal?: AbortSignal) => get<{ jobs: Job[] }>(`/api/v1/admin/jobs?limit=25&without=${STATE}`, signal),
  job: (id: number) => get<Job>(`/api/v1/admin/jobs/${id}`),
  runners: (signal?: AbortSignal) => get<{ runners: Runner[] }>('/api/v1/admin/runners', signal),
  run: (command: string, args: Record<string, string>) => send<{ job: Job; joined: boolean }>('POST', '/api/v1/admin/jobs', { command, args }),
  checks: (signal?: AbortSignal) => get<SeasonChecks>('/api/v1/admin/season-checks', signal),
  startCheck: (season: number, kind: string) => send<SeasonChecks>('POST', '/api/v1/admin/season-checks', { season, kind }),
  cancel: (id: number) => send<Job>('POST', `/api/v1/admin/jobs/${id}/cancel`),
  log: (id: number, after: number) => get<{ lines: { seq: number; stream: string; line: string }[] }>(`/api/v1/admin/jobs/${id}/log?limit=1000&after=${after}`),
}
