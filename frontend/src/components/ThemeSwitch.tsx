import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { tip } from '../ui/tip'

type Theme = 'light' | 'dark'
const key = 'f1stratagem.theme'
const system = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

function storedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(key)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

let choice = storedTheme()
function currentTheme(): Theme {
  return choice ?? (system.matches ? 'dark' : 'light')
}

function applyTheme() {
  document.documentElement.dataset.theme = currentTheme()
  listeners.forEach(notify => notify())
}

function syncStorage(event: StorageEvent) {
  if (event.storageArea === localStorage && (event.key === key || event.key === null)) {
    choice = storedTheme()
    applyTheme()
  }
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  system.addEventListener('change', applyTheme)
  window.addEventListener('storage', syncStorage)
  applyTheme()
  return () => {
    listeners.delete(notify)
    if (!listeners.size) {
      system.removeEventListener('change', applyTheme)
      window.removeEventListener('storage', syncStorage)
    }
  }
}

applyTheme()

/** Switches the theme with a soft cross-fade of the whole page (the browser's view transition; without it, the colours
 *  ease over). Only the theme switch fades this way. */
function switchTheme(apply: () => void) {
  const root = document.documentElement
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return apply()
  if (!document.startViewTransition) {
    root.classList.add('theme-easing')
    apply()
    setTimeout(() => root.classList.remove('theme-easing'), 500)
    return
  }
  root.classList.add('theme-fading')
  document.startViewTransition(() => flushSync(apply)).finished.finally(() => root.classList.remove('theme-fading'))
}

/** The theme on the screen now. */
export const useTheme = (): Theme => useSyncExternalStore(subscribe, currentTheme)

/** The stored choice: 'light', 'dark' or null (follow the system). */
export function useThemeChoice(): Theme | null {
  useSyncExternalStore(subscribe, currentTheme)
  return choice
}

/** Sets the theme (null = follow the system), with the same cross-fade as the switch. */
export function setThemeChoice(next: Theme | null) {
  choice = next
  try { if (next) localStorage.setItem(key, next); else localStorage.removeItem(key) } catch { /* Keep this tab's choice. */ }
  switchTheme(applyTheme)
}

export function ThemeSwitch() {
  const theme = useSyncExternalStore(subscribe, currentTheme)
  function toggle() {
    choice = theme === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem(key, choice) } catch { /* Keep this tab's choice. */ }
    switchTheme(applyTheme)
  }
  return (
    <button type="button" className="theme-switch" role="switch" aria-label="Dark mode"
      aria-checked={theme === 'dark'} {...tip(`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`)} onClick={toggle}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.8A9 9 0 0 1 9.2 3.5a9 9 0 1 0 11.3 11.3Z"/></svg>
    </button>
  )
}
