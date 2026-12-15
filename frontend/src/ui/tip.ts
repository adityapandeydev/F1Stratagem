import type { CSSProperties, FocusEvent, MouseEvent, PointerEvent } from 'react'

/** What a tooltip says. A plain string names a mark or a button; the parts below combine into the other designs. */
export type TipParts = {
  /** the heading: a driver, a car, a season, a lap, a column; its team colour comes from the mark itself */
  who?: string
  /** beside the heading, quieter */
  side?: string
  /** why there is no figure, or why a button cannot be used (heading: "Not measured" unless `who` says otherwise) */
  why?: string
  /** sentences under the heading */
  text?: string
  /** the figure, and what it says */
  big?: string
  say?: string
  /** the figure with its range, drawn; nought is marked */
  range?: { at: number; lo: number; hi: number }
  /** two sides: `to` from -1 (b ahead) to 1 (a ahead), 0 level */
  duel?: { a: string; b: string; to: number; tones?: [CSSProperties?, CSSProperties?] }
  /** a compound and what is known of the set */
  tyre?: { compound?: string | null; used?: boolean | null; text?: string }
  /** a flag or a state of the lap */
  flag?: string
  /** from one place or speed to the next */
  steps?: (readonly [value: string, label: string])[]
  /** facts, one to a line; `tone` colours a small square before the label */
  rows?: (readonly [label: string, value?: string | number, tone?: string])[]
  /** what the figure rests on */
  foot?: string
  /** what a click does here, as "compare this season"; on a phone it becomes a button */
  go?: string
  /** a colour other than the mark's team */
  tone?: string
}
export type Tip = string | TipParts

export type Open = { el: Element; tip: Tip; x: number; y: number; sheet: boolean; keyed?: boolean }

let open: Open | null = null
const listeners = new Set<() => void>()
let due: (Open & { timer: number }) | null = null // the box that opens once the pointer has rested on its mark
let closed = 0 // when the last box closed
let on: Open | null = null // the mark the pointer is on, also while its box is shut
const pointer = { x: 0, y: 0 }
const near = (el: Element) => { const b = el.getBoundingClientRect(); return pointer.x >= b.left - 8 && pointer.x <= b.right + 8 && pointer.y >= b.top - 8 && pointer.y <= b.bottom + 8 }
let guard = 0 // asks the browser whether the pointer is still on the mark
const DELAY = 200
const WIDE = 240
const set = (next: Open | null) => {
  if (due) { clearTimeout(due.timer); due = null }
  if (open === next) return
  if (open) closed = performance.now()
  open = next; listeners.forEach(f => f())
  clearInterval(guard)
  // the pointer can leave the page, or the mark move away under it, without an event
  if (next && !next.sheet) guard = window.setInterval(() => { if (!next.el.isConnected || !next.keyed && !(next.el.matches(':hover') && near(next.el))) { on = null; set(null) } }, 100)
}

/** On a wide row only what is drawn counts (a name, a bar, a figure), not the empty space between. */
function drawn(el: Element, x: number, y: number) {
  const size = el.getBoundingClientRect()
  if (el instanceof SVGElement || size.width <= WIDE || size.height < 8) return true
  // a thin bar or a small dot is easier to hit than it is big
  return [[0, 0], [0, -7], [0, 7], [-7, 0], [7, 0]].some(([dx, dy]) => inked(el, x + dx, y + dy))
}
function inked(el: Element, x: number, y: number) {
  const at = document.elementFromPoint(x, y)
  if (!at || !el.contains(at)) return false
  if (at instanceof SVGElement) return true
  for (let n: Element | null = at; n; n = n === el ? null : n.parentElement) {
    const c = getComputedStyle(n)
    if (c.backgroundImage !== 'none' || !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(c.backgroundColor)) return true
  }
  const words = document.createRange()
  return [...at.childNodes].some(n => {
    if (n.nodeType !== Node.TEXT_NODE) return false
    words.selectNodeContents(n)
    return [...words.getClientRects()].some(b => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)
  })
}
/** Opens after a short rest on the mark; at once when the pointer comes straight from another mark. */
const rest = (next: Open) => {
  on = next
  if (!drawn(next.el, next.x, next.y)) return
  if (open || performance.now() - closed < DELAY) return set(next)
  if (due) clearTimeout(due.timer)
  due = { ...next, timer: window.setTimeout(() => { if (due?.el.isConnected) set({ el: due.el, tip: due.tip, x: due.x, y: due.y, sheet: false }) }, DELAY) }
}
/** The keyboard's way in: after the page has scrolled to the mark. */
const reach = (el: Element, t: Tip) => {
  set(null)
  due = { el, tip: t, x: 0, y: 0, sheet: false, keyed: true, timer: window.setTimeout(() => { const [x, y] = middle(el); set({ el, tip: t, x, y, sheet: false, keyed: true }) }, DELAY) }
}
let unwatch: (() => void) | null = null
export const tipStore = {
  // the listeners that open and close the box live exactly as long as something shows it
  subscribe: (f: () => void) => {
    listeners.add(f); unwatch ??= watch()
    return () => { listeners.delete(f); if (!listeners.size) { unwatch?.(); unwatch = null } }
  },
  get: () => open,
  hide: () => set(null),
}

let touch = false   // the last press came from a finger
let passing = false // a click the sheet's button hands on to the mark
let taken: Event | null = null // the innermost mark under the pointer has answered this event

/** Runs what a click on the mark does, from the button of its sheet. */
export function passClick(el: Element) {
  tipStore.hide()
  passing = true
  try { el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })) } finally { passing = false }
}

/** The whole tooltip as one line, for screen readers. */
export function said(t: Tip): string {
  if (typeof t === 'string') return t
  return [[t.who, t.side].filter(Boolean).join(', '), t.why, t.text, [t.big, t.say].filter(Boolean).join(' '), t.tyre?.text, t.flag,
    t.steps?.map(([v, l]) => `${l} ${v}`).join(', '), t.rows?.map(([l, v]) => v == null ? l : `${l} ${v}`).join(', '), t.foot].filter(Boolean).join('. ')
}

/** The mark names itself: a text that is cut off says the whole of it, an icon button its label. */
function plain(at: Element): { el: Element; tip: string } | null {
  const button = at.closest('button[aria-label], a[aria-label]')
  if (button && !/[\p{L}\p{N}]/u.test(button.textContent ?? '')) return { el: button, tip: button.getAttribute('aria-label')! }
  for (let el: Element | null = at, up = 0; el && up < 3; el = el.parentElement, up++) {
    if (el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).textOverflow !== 'ellipsis') continue
    const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), text: string[] = []
    while (words.nextNode()) text.push(words.currentNode.nodeValue ?? '')
    return { el, tip: text.join(' ').replace(/\s+/g, ' ').trim() }
  }
  return null
}

const middle = (el: Element) => { const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top] as const }

function handlers(t: Tip) {
  const show = (el: Element, x: number, y: number, sheet: boolean) => set({ el, tip: t, x, y, sheet })
  return {
    'data-tip': '',
    onPointerOver: (e: PointerEvent) => {
      if (e.pointerType === 'touch' || taken === e.nativeEvent) return
      taken = e.nativeEvent
      if ((open ?? due)?.el !== e.currentTarget || (open ?? due)?.tip !== t) rest({ el: e.currentTarget, tip: t, x: e.clientX, y: e.clientY, sheet: false })
    },
    onFocus: (e: FocusEvent) => {
      if (e.target !== e.currentTarget || touch || !e.currentTarget.matches(':focus-visible')) return
      taken = e.nativeEvent
      reach(e.currentTarget, t)
    },
    // a greyed-out button sends no click
    onPointerUp: (e: PointerEvent) => { if (e.pointerType === 'touch' && e.currentTarget.matches(':disabled')) show(e.currentTarget, e.clientX, e.clientY, true) },
    onBlur: (e: FocusEvent) => { if ((open ?? due)?.el === e.currentTarget && !open?.sheet) set(null) },
    onClickCapture: (e: MouseEvent) => {
      const el = e.currentTarget
      if (!touch || passing || (e.target as Element).closest('[data-tip]') !== el) return
      const acts = el.closest('a, button') ?? (el.matches('[role=button], [aria-selected]') ? el : null)
      if (typeof t === 'object' && t.go) { e.preventDefault(); e.stopPropagation() }
      else if (acts && !acts.matches('[aria-disabled=true]')) return // links and buttons keep doing their job
      show(el, e.clientX, e.clientY, true)
    },
  }
}

/** Spread on any mark, cell, heading or button: its designed tooltip on hover and focus, a sheet when tapped. */
export function tip(t: Tip | null | undefined | false) {
  return t ? { ...handlers(t), 'aria-description': said(t) } : {}
}

/** Page-wide listeners of the one tooltip. */
function watch() {
  const press = (e: globalThis.PointerEvent) => { touch = e.pointerType === 'touch'; away() }
  const over = (e: globalThis.PointerEvent) => { pointer.x = e.clientX; pointer.y = e.clientY; const now = open ?? due ?? on; if (now && !now.sheet && !now.keyed && !now.el.contains(e.target as Node)) away() }
  const move = (e: globalThis.PointerEvent) => {
    pointer.x = e.clientX; pointer.y = e.clientY
    if (due) { due.x = e.clientX; due.y = e.clientY }
    if (!on || open?.sheet || e.pointerType === 'touch') return
    const ink = drawn(on.el, e.clientX, e.clientY)
    if (!ink && (open || due)) set(null)
    else if (ink && !open && !due) rest({ ...on, x: e.clientX, y: e.clientY })
  }
  const name = (e: globalThis.PointerEvent) => {
    const p = e.pointerType === 'touch' || taken === e ? null : plain(e.target as Element)
    if (p && (open ?? due)?.el !== p.el) rest({ ...p, x: e.clientX, y: e.clientY, sheet: false })
  }
  const focus = (e: globalThis.FocusEvent) => {
    const el = e.target as Element, p = touch || taken === e || !el.matches?.(':focus-visible') ? null : plain(el)
    if (p?.el === el) reach(el, p.tip)
  }
  const blur = (e: globalThis.FocusEvent) => { if ((open ?? due)?.el === e.target && !open?.sheet) set(null) }
  const key = (e: KeyboardEvent) => { touch = false; if (e.key === 'Escape') { on = null; set(null) } }
  const away = () => { if (!open?.sheet && !due?.keyed) { on = null; set(null) } }
  // a finger beside a small mark takes the nearest one
  const tap = (e: globalThis.MouseEvent) => {
    const at = e.target as Element
    if (!touch || passing || open || at.closest('[data-tip], a, button, input, label, textarea, [role=dialog]')) return
    const p = plain(at)
    if (p) return set({ ...p, x: e.clientX, y: e.clientY, sheet: true })
    let best: Element | null = null, near = 22
    at.closest('svg, .card')?.querySelectorAll('[data-tip]:not(a, button)').forEach(m => {
      const b = m.getBoundingClientRect()
      const d = Math.hypot(Math.max(b.left - e.clientX, 0, e.clientX - b.right), Math.max(b.top - e.clientY, 0, e.clientY - b.bottom))
      if (d < near) { near = d; best = m }
    })
    ;(best as Element | null)?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }))
  }
  document.addEventListener('pointerdown', press, true); document.addEventListener('pointerover', over, true); document.addEventListener('pointermove', move)
  document.addEventListener('pointerover', name); document.addEventListener('focusin', focus); document.addEventListener('focusout', blur)
  document.addEventListener('keydown', key, true); document.addEventListener('scroll', away, true)
  document.addEventListener('click', tap); document.documentElement.addEventListener('pointerleave', away); window.addEventListener('blur', away)
  return () => {
    document.removeEventListener('pointerdown', press, true); document.removeEventListener('pointerover', over, true); document.removeEventListener('pointermove', move)
    document.removeEventListener('pointerover', name); document.removeEventListener('focusin', focus); document.removeEventListener('focusout', blur)
    document.removeEventListener('keydown', key, true); document.removeEventListener('scroll', away, true)
    document.removeEventListener('click', tap); document.documentElement.removeEventListener('pointerleave', away); window.removeEventListener('blur', away)
  }
}
