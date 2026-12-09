// The control panel's requests: its own session (one password) and CSRF token, separate from site accounts.
import { ApiError, getJson } from '../api/client'
import type { ControlRatingsSeasons } from '../api/types/control-ratings-seasons'
import type { ControlRatingsSeason } from '../api/types/control-ratings-season'
import type { ControlRatingsRace } from '../api/types/control-ratings-race'

let csrf = ''

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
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
export type Runner = { name: string; commands: string[]; version: string; started_at: string; last_seen_at: string }

export const control = {
  async me(): Promise<boolean> {
    const r = await getJson<{ signed_in: boolean; csrf_token?: string }>('/api/v1/control/me')
    csrf = r.csrf_token ?? ''
    return r.signed_in
  },
  async login(password: string): Promise<void> {
    const r = await send<{ csrf_token: string }>('POST', '/api/v1/control/login', { password })
    csrf = r.csrf_token
  },
  async logout(): Promise<void> {
    await send('POST', '/api/v1/control/logout')
    csrf = ''
  },
  seasons: (signal?: AbortSignal) => getJson<ControlRatingsSeasons>('/api/v1/control/ratings', signal),
  season: (y: number, signal?: AbortSignal) => getJson<ControlRatingsSeason>(`/api/v1/control/ratings/${y}`, signal),
  race: (y: number, round: number, signal?: AbortSignal) => getJson<ControlRatingsRace>(`/api/v1/control/ratings/${y}/${round}`, signal),
  override: (y: number, round: number, driver: string, category: string, score: number | null, note: string) =>
    send<ControlRatingsRace>('PUT', `/api/v1/control/ratings/${y}/${round}/${driver}`, { category, score, note }),
  approve: (y: number, round: number, note: string) => send<ControlRatingsRace>('POST', `/api/v1/control/ratings/${y}/${round}/approval`, { note }),
  withdraw: (y: number, round: number) => send<ControlRatingsRace>('DELETE', `/api/v1/control/ratings/${y}/${round}/approval`),
  jobs: (signal?: AbortSignal) => getJson<{ jobs: Job[] }>('/api/v1/admin/jobs?limit=25', signal),
  runners: (signal?: AbortSignal) => getJson<{ runners: Runner[] }>('/api/v1/admin/runners', signal),
  run: (command: string, args: Record<string, string>) => send<{ job: Job; joined: boolean }>('POST', '/api/v1/admin/jobs', { command, args }),
  cancel: (id: number) => send<Job>('POST', `/api/v1/admin/jobs/${id}/cancel`),
  log: (id: number, signal?: AbortSignal) => getJson<{ lines: { stream: string; line: string }[] }>(`/api/v1/admin/jobs/${id}/log?limit=400`, signal),
}
