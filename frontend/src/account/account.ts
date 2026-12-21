// The account: who is signed in, the auth routes, and the account dialog any page can open ("sign in to save").
// Accounts only keep calendars (and, later, run simulations); reading the site needs none.
import { useSyncExternalStore } from 'react'
import { ApiError, getJson } from '../api/client'

export type Account = { id: number; display_name: string; email: string; created_at: string; role: string }
export type AccountState = { status: 'loading' | 'out' | 'in'; user?: Account; csrf?: string }
export type DialogMode = 'in' | 'new' | 'panel' | 'password'
type Dialog = { open: boolean; mode: DialogMode; reason?: string; resolve?: (signedIn: boolean) => void }

let account: AccountState = { status: 'loading' }
let dialog: Dialog = { open: false, mode: 'in' }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(f => f())
const setAccount = (a: AccountState) => { account = a; emit() }
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
let loaded = false

function load() {
  if (loaded) return
  loaded = true
  void me()
}
/** Asks the server who is signed in; true when somebody is. */
const me = () => getJson<{ user: Account; csrf_token: string }>('/api/v1/auth/me')
  .then(r => { setAccount({ status: 'in', user: r.user, csrf: r.csrf_token }); return true }, () => { setAccount({ status: 'out' }); return false })

/** The signed-in account, if any (loaded once). */
export function useAccount(): AccountState {
  load()
  return useSyncExternalStore(subscribe, () => account)
}

export function useAccountDialog(): Dialog {
  return useSyncExternalStore(subscribe, () => dialog)
}
/** Opens the account dialog: sign in (or create an account) when signed out, the account panel when signed in. Resolves
 * true once the user is signed in, false when they close it without. */
export function openAccount(opts: { reason?: string; mode?: DialogMode } = {}): Promise<boolean> {
  dialog.resolve?.(account.status === 'in')
  return new Promise(resolve => {
    dialog = { open: true, mode: opts.mode ?? (account.status === 'in' ? 'panel' : 'in'), reason: opts.reason, resolve }
    emit()
  })
}
export function closeAccount() {
  dialog.resolve?.(account.status === 'in')
  dialog = { ...dialog, open: false, resolve: undefined }
  emit()
}

const SESSION_OVER = ['not_signed_in', 'bad_csrf']
/** Runs a request that needs an account: signs the user in first when they are not, and again when their session has ended. False
 *  when they close the dialog without signing in. */
export async function signedIn<T>(reason: string, run: () => Promise<T>): Promise<T | false> {
  if (account.status !== 'in' && !(await openAccount({ reason }))) return false
  try { return await run() } catch (e) {
    if (!(e instanceof ApiError) || !SESSION_OVER.includes(e.code)) throw e
    // signed in again in another tab: this page only has to learn it
    if (await me()) return run()
    return await openAccount({ mode: 'in', reason: `You were signed out. ${reason}` }) ? run() : false
  }
}

/** A request that changes something: JSON body, the session's CSRF token, the API's error as an ApiError. */
export async function send<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (account.csrf) headers['X-CSRF-Token'] = account.csrf
  let res: Response
  try {
    res = await fetch(path, { method, signal, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'network', 'Could not reach the server. Check the connection and try again.')
  }
  if (res.status === 204) return undefined as T
  const out = await res.json().catch(() => null)
  if (!res.ok) {
    const code = out?.error?.code ?? 'http_' + res.status
    // the session ended on the server (unused too long, a new password, signed out elsewhere) or was replaced in another tab
    if (SESSION_OVER.includes(code) && account.status === 'in') setAccount({ status: 'out' })
    throw new ApiError(res.status, code, out?.error?.message ?? res.statusText)
  }
  return out as T
}

const over = (e: unknown) => { if (!(e instanceof ApiError) || !SESSION_OVER.includes(e.code)) throw e }

type SignedIn = { user: Account; csrf_token: string }
export const auth = {
  login: async (email: string, password: string) => {
    const r = await send<SignedIn>('POST', '/api/v1/auth/login', { email, password })
    setAccount({ status: 'in', user: r.user, csrf: r.csrf_token })
    return r.user
  },
  register: async (email: string, password: string, display_name: string) => {
    const r = await send<SignedIn>('POST', '/api/v1/auth/register', { email, password, display_name })
    setAccount({ status: 'in', user: r.user, csrf: r.csrf_token })
    return r.user
  },
  /** Changes the password; every other device is signed out. */
  changePassword: async (current_password: string, new_password: string) => {
    const r = await send<SignedIn>('POST', '/api/v1/auth/password', { current_password, new_password })
    setAccount({ status: 'in', user: r.user, csrf: r.csrf_token })
  },
  // a session already over is signed out too; any other failure leaves the user signed in, and the panel says so
  logout: async () => { await send('POST', '/api/v1/auth/logout').catch(over); setAccount({ status: 'out' }) },
  logoutAll: async () => { await send('POST', '/api/v1/auth/logout-all').catch(over); setAccount({ status: 'out' }) },
}

/** The password rules the server applies, for the form to show as the user types. */
export function passwordChecks(password: string, email: string, name: string) {
  const lower = password.toLowerCase()
  const local = email.trim().toLowerCase().split('@')[0] ?? ''
  const n = name.toLowerCase().replace(/\s+/g, '')
  return [
    { ok: [...password].length >= 12, text: 'At least 12 characters' },
    { ok: new Set(lower).size >= 5, text: 'At least 5 different characters' },
    { ok: !(local.length >= 4 && lower.includes(local)) && !(n.length >= 4 && lower.replace(/\s+/g, '').includes(n)), text: 'Not your email address or name' },
  ]
}

/** 0-4: how hard the password is to guess, from its length and the kinds of characters in it. */
export function passwordStrength(password: string): number {
  if (!password) return 0
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(r => r.test(password)).length
  const len = [...password].length
  let s = len >= 12 ? 2 : len >= 8 ? 1 : 0
  if (len >= 16) s++
  if (kinds >= 3) s++
  if (new Set(password.toLowerCase()).size < 5) s = 0
  return Math.min(4, s)
}

export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?'
