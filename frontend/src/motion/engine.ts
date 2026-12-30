// The motion of the cards. One engine watches the page: just before a change it notes where things are (a click, or new data
// about to be drawn), and when React has drawn the change it moves everything from there to its new place. Cards and charts
// carry no motion code of their own, so a new card moves like the others.
//
//   a switch, new data   bars, dots, lines and cells move to their new values, rows glide, figures count, the card's height eases
//   a new part of a card it slides in from the side of the choice, the old part leaves on the other side
//   a card scrolled to   it rises, then its data comes in (only then: an unseen card waits)
//
// Opt out with data-own-motion on an element that moves by itself.

type Dir = 'left' | 'right' | 'up' | 'down'
type Box = { x: number; y: number; w: number; h: number }
/** `done`: the lists already sent to their new order since this snapshot. */
type Snap = { units: Map<Element, { h: number; parts: Map<Element, Box> }>; done: Set<Element>; at: number }

const EASE = 'cubic-bezier(.2,.8,.2,1)', MOVE = 460
const OWN = '[data-own-motion], .seg, .skeleton, dialog, [data-leaving], [data-ghost], [data-layer=waiting], [data-layer=leaving]'
const LISTED = 'li, tr, .grid > a, .grid > button'
/** A row of a list, or one of the cards of a grid. */
const listed = (el: Element) => el.matches(LISTED)
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

let snap: Snap | null = null
let dir: Dir = 'up'
let pressed: { el: Element; top: number } | null = null
let wandered = false
let watch: MutationObserver | null = null
let seen: IntersectionObserver | null = null

// ---- what a card is

/** The card an element belongs to; outside the cards, the block of the page. */
const unitOf = (el: Element) => el.closest('.route-panel .card') ?? el.closest('.route-panel main > *, .route-panel [data-layer] > *')
const isUnit = (el: Element) => el.classList.contains('card') ? !el.parentElement?.closest('.card') : !el.querySelector('.card') && !el.hasAttribute('data-layer')
function unitsIn(root: ParentNode): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>('.card, main > *, [data-layer] > *')]
  if (root instanceof HTMLElement && root.matches('[data-layer]')) for (const c of root.children) if (!all.includes(c as HTMLElement)) all.push(c as HTMLElement)
  return all.filter(isUnit)
}
const inView = (b: DOMRect, room = 0) => b.bottom > -room && b.top < innerHeight + room && b.width > 0
const boxIn = (b: DOMRect, o: DOMRect): Box => ({ x: b.left - o.left, y: b.top - o.top, w: b.width, h: b.height })

// ---- before a change

/** Notes where the parts of the visible cards are. Call it just before a change is drawn. */
export function arm() {
  if (!watch) return
  watch.takeRecords()
  if (snap && performance.now() - snap.at < 30) return
  const units: Snap['units'] = new Map()
  for (const u of unitsIn(document)) {
    const b = u.getBoundingClientRect()
    if (!inView(b, 200) || u.closest('[data-layer=waiting]')) continue
    const parts = new Map<Element, Box>()
    const note = (el: Element) => { if (parts.size < 700) parts.set(el, boxIn(el.getBoundingClientRect(), b)) }
    const deep = (el: Element, d: number) => { for (const c of el.children) { note(c); if (d && !(c instanceof SVGElement)) deep(c, d - 1) } }
    deep(u, 3)
    for (const r of u.querySelectorAll(LISTED)) if (!parts.has(r)) note(r)
    units.set(u, { h: b.height, parts })
  }
  snap = { units, done: new Set(), at: performance.now() }
  wandered = false
}

/** Where the next change comes from, when an address changed: later from the right, earlier from the left, deeper from below. */
export function headed(from: string, to: string) {
  const at = (s: string) => {
    const u = new URL(s, location.origin), m = u.pathname.match(/\/(\d{4})(?:\/(\d+))?/)
    return { year: m ? Number(m[1]) : null, round: Number(u.searchParams.get('race') ?? m?.[2] ?? 0) }
  }
  const a = at(from), b = at(to)
  if (a.year == null || b.year == null) dir = 'right'
  else if (!a.round !== !b.round) dir = b.round ? 'up' : 'down'
  else { const d = (b.year - a.year) * 100 + b.round - a.round; if (d) dir = d > 0 ? 'right' : 'left' }
}

function clicked(e: Event) {
  const el = e.target instanceof Element ? e.target : null
  if (!el?.closest('.route-panel, #picker-dock')) return
  const b = el.closest('button, a, [role=button], tr, li') ?? el, seg = b.closest('.seg')
  dir = 'up'
  if (seg) {
    const all = [...seg.querySelectorAll('button')], was = all.findIndex(x => x.getAttribute('aria-pressed') === 'true')
    if (was >= 0) dir = all.indexOf(b as HTMLButtonElement) > was ? 'right' : 'left'
  }
  pressed = { el: b, top: b.getBoundingClientRect().top }
  arm()
}

// ---- small movements

// Measuring after a start makes the browser lay the page out again, so movements are planned while measuring and started together.
const plan: (() => void)[] = []
function go(el: Element, frames: Keyframe[], o: KeyframeAnimationOptions) { plan.push(() => el.animate(frames, o)) }
function start() { for (const f of plan.splice(0)) f() }
/** What something else already moves. Asked once for a change: each question costs a whole style pass. */
let moving = new Set<Element>()
function lookAround(moved: Element[]) {
  moving = new Set()
  for (const a of document.getAnimations()) {
    const el = a.effect instanceof KeyframeEffect ? a.effect.target : null
    if (!el || a.playState !== 'running') continue
    if (a instanceof CSSAnimation) {
      // a row put in a new place starts its entrance again: it only glides there
      if (CSS_IN.includes(a.animationName) && moved.some(m => m.contains(el))) a.finish()
    } else if (!(a instanceof CSSTransition)) moving.add(el)
  }
}

const offset = (d: Dir, by: number) => d === 'right' ? `${by}px 0` : d === 'left' ? `${-by}px 0` : d === 'up' ? `0 ${by}px` : `0 ${-by}px`
function slideIn(el: Element, d: Dir, by: number, delay = 0, duration = MOVE) {
  go(el, [{ opacity: 0, translate: offset(d, by) }, { opacity: 1, translate: '0 0' }], { duration, delay, easing: EASE, fill: 'backwards' })
}

const NUMBER = /^([+−-]?)(\d[\d,]*)(\.\d+)?$/
const counting = new Map<Text, { from: number; to: number; plus: boolean; places: number; comma: boolean; end: string; start: number; last: string; ms: number }>()
/** What the counting itself wrote last: not a change of the page. */
const written = new WeakMap<Text, string>()
const numberOf = (s: string) => { const m = s.trim().match(NUMBER); return m ? (m[1] && m[1] !== '+' ? -1 : 1) * Number(m[2].replaceAll(',', '') + (m[3] ?? '')) : null }
function countTo(node: Text, from: number, end: string, ms = 520) {
  const to = numberOf(end)
  if (to == null || to === from || end !== end.trim()) return false
  const places = end.match(/\.(\d+)$/)?.[1].length ?? 0
  const first = !counting.size
  counting.set(node, { from, to, plus: end[0] === '+', places, comma: end.includes(','), end, start: performance.now(), last: end, ms })
  if (first) requestAnimationFrame(count)
  return true
}
function count(now: number) {
  for (const [node, c] of counting) {
    // the page wrote a newer figure, or took it away
    if (!node.isConnected || node.data !== c.last) { counting.delete(node); continue }
    const t = Math.min(1, Math.max(0, (now - c.start) / c.ms)), v = c.from + (c.to - c.from) * (1 - (1 - t) ** 3)
    const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: c.places, maximumFractionDigits: c.places, useGrouping: c.comma })
    const none = Number(abs.replaceAll(',', '')) === 0
    c.last = t === 1 ? c.end : (v < 0 && !none ? '−' : c.plus && !none ? '+' : '') + abs
    node.data = c.last
    written.set(node, c.last)
    if (t === 1) counting.delete(node)
  }
  if (counting.size) requestAnimationFrame(count)
}
/** Figures of this part of the page that are still counting, or a chart in it that still draws itself. */
export const onTheWay = (el: Element) => !!el.querySelector('[data-moving]') || [...counting.keys()].some(n => el.contains(n))

// ---- the data of a chart comes in

const CSS_IN = ['bar-grow', 'standing-enter', 'tile-enter', 'leader-enter']
const cssIn = (el: Element) => CSS_IN.some(n => getComputedStyle(el).animationName.includes(n))
const strokeOnly = (cs: CSSStyleDeclaration) => cs.fill === 'none' && cs.stroke !== 'none'

/** Every mark of `root` comes in the way its shape is read: bars from their line, lines from left to right, dots as the line
 *  reaches them, an outline along itself, cells in a wave, rows one after the other, headline figures counting. */
function dataIn(root: Element, wait = 0) {
  const here = <T extends Element>(q: string) => [...root.querySelectorAll<T>(q)].filter(el => !el.closest(OWN) && inView(el.getBoundingClientRect(), 60))
  for (const svg of root.matches('svg') ? [root as SVGSVGElement] : here<SVGSVGElement>('svg')) {
    const s = svg.getBoundingClientRect()
    if (s.width < 80 || s.height < 30) continue
    const at = (b: DOMRect) => wait + Math.max(0, Math.min(1, (b.left - s.left) / s.width)) * 560
    const lines = [...svg.querySelectorAll<SVGGeometryElement>('path, polyline')].slice(0, 160)
    for (const p of lines) {
      const cs = getComputedStyle(p), b = p.getBoundingClientRect()
      if (!strokeOnly(cs) || b.width + b.height < 24) continue
      const outline = p.tagName === 'path' && b.width > 60 && b.height > 60 && /z\s*$/i.test(p.getAttribute('d') ?? '')
      if (outline && cs.strokeDasharray === 'none') {
        const l = p.getTotalLength()
        go(p, [{ strokeDasharray: `0 ${l}` }, { strokeDasharray: `${l} 0` }], { duration: 900, delay: wait, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'backwards' })
      } else go(p, [{ clipPath: 'inset(-12px 100% -12px -12px)' }, { clipPath: 'inset(-12px -12px -12px -12px)' }],
        { duration: 160 + 640 * Math.min(1, b.width / s.width), delay: at(b), easing: 'cubic-bezier(.4,.1,.3,1)', fill: 'backwards' })
    }
    for (const c of [...svg.querySelectorAll('circle')].slice(0, 320)) {
      const r = c.r.baseVal.value
      if (r > 16 || !r) continue
      go(c, [{ r: '0px', opacity: 0 }, { r: r * 1.35 + 'px', opacity: 1, offset: .7 }, { r: r + 'px', opacity: 1 }], { duration: 320, delay: at(c.getBoundingClientRect()) + 60, easing: EASE, fill: 'backwards' })
    }
    for (const r of [...svg.querySelectorAll('rect')].slice(0, 260)) {
      const w = r.width.baseVal.value, h = r.height.baseVal.value, cs = getComputedStyle(r), b = r.getBoundingClientRect()
      if (!w || !h || cs.fill === 'none' || cs.fill === 'transparent' || cs.fill === 'rgba(0, 0, 0, 0)' || b.width > s.width * .9 || b.height > s.height * .9) continue
      go(r, w > h ? [{ width: '0px' }, { width: w + 'px' }] : [{ height: '0px', y: r.y.baseVal.value + h + 'px' }, { height: h + 'px', y: r.y.baseVal.value + 'px' }],
        { duration: 480, delay: at(b) * .7, easing: EASE, fill: 'backwards' })
    }
  }
  // bars drawn with a width, unless their own class already grows them
  here<HTMLElement>('[style*="width"]').slice(0, 320).forEach((el, i) => {
    if (el instanceof SVGElement || el.childElementCount || el.textContent?.trim()) return
    const cs = getComputedStyle(el)
    if (el.offsetHeight > 44 || (cs.backgroundImage === 'none' && cs.backgroundColor === 'rgba(0, 0, 0, 0)') || cs.animationName !== 'none') return
    const transformOrigin = el.style.right ? 'right center' : /origin-/.test(el.className) ? cs.transformOrigin : 'left center'
    go(el, [{ scale: '0 1', transformOrigin }, { scale: '1 1', transformOrigin }], { duration: 560, delay: wait + Math.min(i, 26) * 18, easing: EASE, fill: 'backwards' })
  })
  // tables: a heat table fills in a wave, any other comes row by row
  for (const body of [...(root.matches('tbody') ? [root] : []), ...here('tbody')]) {
    const rows = [...body.children].filter(r => inView(r.getBoundingClientRect(), 40)).slice(0, 40)
    const cells = rows.slice(0, 2).flatMap(r => [...r.querySelectorAll<HTMLElement>('td, td > *')]).filter(c => c.style.length)
    if (cells.length > 5) rows.forEach((r, i) => [...r.children].forEach((c, j) => {
      if (c.tagName === 'TD') go(c, [{ opacity: 0, scale: '.82' }, { opacity: 1, scale: '1 1' }], { duration: 300, delay: wait + i * 16 + Math.min(j, 40) * 12, easing: EASE, fill: 'backwards' })
    }))
    else rows.forEach((r, i) => { if (!cssIn(r)) slideIn(r, 'up', 8, wait + i * 22, 340) })
  }
  here('ol, ul').forEach(list => [...list.children].slice(0, 40).forEach((r, i) => { if (!cssIn(r) && r.parentElement!.closest('li') == null) slideIn(r, 'up', 8, wait + i * 20, 340) }))
  here('canvas').forEach(c => go(c, [{ opacity: 0, scale: '.96' }, { opacity: 1, scale: '1' }], { duration: 620, delay: wait, easing: EASE, fill: 'backwards' }))
  for (const f of here('[data-figure]')) {
    const walk = document.createTreeWalker(f, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) if (numberOf(n.data) != null && countTo(n, 0, n.data, 760)) break
  }
}

// ---- cards scrolled to

/** The card comes into view for the first time: it rises, then its data comes in. */
function firstSeen(u: HTMLElement, i = 0) {
  if (u.hasAttribute('data-seen')) return
  show(u)
  if (reduced()) { go(u, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 }); return }
  go(u, [{ opacity: 0, translate: '0 22px', scale: '.99' }, { opacity: 1, translate: '0 0', scale: '1 1' }], { duration: 560, delay: i * 60, easing: 'cubic-bezier(.18,.82,.22,1)', fill: 'backwards' })
  if (!u.querySelector('.skeleton')) dataIn(u, 140 + i * 60)
}
function follow(root: ParentNode) { for (const u of unitsIn(root)) waitFor(u) }
/** The card stays unseen until it is scrolled to. */
function waitFor(u: HTMLElement) {
  if (u.hasAttribute('data-seen') || !seen) return
  if (u.closest('[data-own-entrance]')) return show(u)
  u.setAttribute('data-wait', '')
  seen.observe(u)
}
const show = (u: Element) => { u.setAttribute('data-seen', ''); u.removeAttribute('data-wait') }

// ---- after a change

type Change = { attrs: Map<Element, Map<string, string | null>>; texts: Map<Text, string>; added: Set<Element>; removed: Set<Element> }

function sort(records: MutationRecord[]): Change {
  const c: Change = { attrs: new Map(), texts: new Map(), added: new Set(), removed: new Set() }
  for (const r of records) {
    if (r.type === 'characterData' && written.get(r.target as Text) === (r.target as Text).data) continue
    const host = r.target instanceof Element ? r.target : r.target.parentElement
    if (!host || host.closest(OWN)) continue
    if (r.type === 'attributes') {
      const m = c.attrs.get(host) ?? new Map<string, string | null>()
      if (!m.has(r.attributeName!)) m.set(r.attributeName!, r.oldValue)
      c.attrs.set(host, m)
    } else if (r.type === 'characterData') { if (!c.texts.has(r.target as Text)) c.texts.set(r.target as Text, r.oldValue ?? '') }
    else {
      r.addedNodes.forEach(n => { if (n instanceof Element) c.added.add(n) })
      r.removedNodes.forEach(n => { if (n instanceof Element && !n.hasAttribute('data-ghost')) c.removed.add(n) })
    }
  }
  return c
}

/** React has drawn a change: move what was there to where it is now. */
function play(records: MutationRecord[]) {
  for (const r of records) r.addedNodes.forEach(n => { if (n instanceof Element && n.closest('.route-panel')) { const u = unitOf(n); if (u && isUnit(u)) waitFor(u as HTMLElement); follow(n) } })
  const s = snap
  if (!s || performance.now() - s.at > 1200) return
  // a chart following the pointer is not a change of the card
  if (wandered && records.length < 24 && records.every(r => r.type === 'attributes')) return
  const c = sort(records)
  if (!c.attrs.size && !c.texts.size && !c.added.size && !c.removed.size) return
  const quiet = reduced()

  // an empty card gives its place to the real one: the same card, so it does not rise again
  const frames = [...c.removed].flatMap(r => [...(r.matches('[data-frame]') ? [r] : []), ...r.querySelectorAll('[data-frame]')]).filter(f => f.hasAttribute('data-seen'))
  const arrived = frames.length ? [...c.added].filter(a => a.isConnected).flatMap(a => a.matches('.card') ? [a as HTMLElement] : unitsIn(a)).filter(u => u.matches('.card') && !u.matches('[data-frame]')) : []
  arrived.slice(0, frames.length).forEach((u, i) => {
    if (u.hasAttribute('data-seen')) return
    show(u)
    if (quiet) return
    ease(u, s.units.get(frames[i])?.h)
    dataIn(u, 40)
  })

  const moved = [...c.added].filter(a => c.removed.has(a) && a.isConnected)
  lookAround(quiet ? [] : moved)

  const touched = new Set<Element>()
  for (const el of [...c.attrs.keys(), ...c.added, ...[...c.texts.keys()].map(t => t.parentElement!)]) { const u = el?.isConnected ? unitOf(el) : null; if (u) touched.add(u) }
  for (const u of s.units.keys()) if (u.isConnected) touched.add(u)
  const heights = [...touched].map(u => u.getBoundingClientRect().height)

  if (!quiet) { morph(c); glide(s) }
  const fresh = [...c.added].filter(a => a.isConnected && !c.removed.has(a) && ![...up(a)].some(p => c.added.has(p)))
  for (const u of touched) {
    const was = s.units.get(u)
    if (!was || !u.hasAttribute('data-seen')) continue
    const mine = fresh.filter(a => u.contains(a) && a !== u && !a.closest(OWN))
    if (mine.length) enter(u as HTMLElement, mine, [...c.removed].filter(r => !r.isConnected && was.parts.has(r)), was.parts, [...c.removed].some(r => r.matches('.skeleton') || r.querySelector('.skeleton')), quiet)
  }
  if (!quiet) [...touched].forEach((u, i) => { if (u.matches('.card') && u.hasAttribute('data-seen')) ease(u as HTMLElement, s.units.get(u)?.h, heights[i]) })
  // the next change starts from the height this one ends at
  ;[...touched].forEach((u, i) => { const was = s.units.get(u); if (was && !u.hasAttribute('data-easing')) was.h = heights[i] })
  start()
  hold()
  watch!.takeRecords()
}
function* up(el: Element) { for (let p = el.parentElement; p; p = p.parentElement) yield p }

/** New parts of a card: more rows unroll, a replaced part slides in from the side of the choice while the old one leaves. */
function enter(u: HTMLElement, added: Element[], gone: Element[], was: Map<Element, Box>, loaded: boolean, quiet: boolean) {
  if (quiet) { added.slice(0, 60).forEach(a => go(a, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 })); return }
  const o = u.getBoundingClientRect(), side = dir
  const rows = added.filter(listed), kept = new Set(rows.map(r => r.parentElement!))
  rows.filter(r => inView(r.getBoundingClientRect(), 40)).slice(0, 60).forEach((r, i) => { if (!cssIn(r)) slideIn(r, side === 'up' || side === 'down' ? 'up' : side, side === 'up' || side === 'down' ? 10 : 26, Math.min(i, 24) * 16, 380) })
  const big: Element[] = []
  for (const a of added) {
    if (kept.has(a.parentElement!) && listed(a)) continue
    const b = a.getBoundingClientRect()
    if (!inView(b, 40)) continue
    if (loaded) { dataIn(a, 30); if (!(a instanceof SVGElement)) go(a, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' }) }
    else if (a instanceof SVGElement && !(a instanceof SVGSVGElement)) mark(a)
    else if (b.height > 60 && b.width > o.width * .3) big.push(a)
    else if (!cssIn(a)) slideIn(a, side, 8, 0, 260)
  }
  for (const a of big) { slideIn(a, side, side === 'up' || side === 'down' ? 18 : 44); dataIn(a, 60) }
  if (!big.length) return
  for (const g of gone) {
    const b = was.get(g)!
    if (b.h < 60 || !(g instanceof HTMLElement || g instanceof SVGSVGElement) || g.matches('[data-frame], .skeleton')) continue
    plan.push(() => {
      const ghost = document.createElement('div')
      ghost.setAttribute('data-ghost', ''); ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true
      ghost.style.cssText = `left:${b.x - u.clientLeft}px;top:${b.y - u.clientTop}px;width:${b.w}px;height:${b.h}px`
      ghost.append(g)
      u.setAttribute('data-haunted', '')
      u.append(ghost)
      ghost.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: offset(side, side === 'up' || side === 'down' ? -10 : -36) }], { duration: 170, easing: 'ease-in', fill: 'forwards' })
        .finished.catch(() => {}).finally(() => { ghost.remove(); if (!u.querySelector(':scope > [data-ghost]')) u.removeAttribute('data-haunted') })
    })
  }
}

/** One new mark inside a chart that stays. */
function mark(a: SVGElement) {
  if (a.matches('path, polyline') && strokeOnly(getComputedStyle(a)))
    go(a, [{ clipPath: 'inset(-12px 100% -12px -12px)' }, { clipPath: 'inset(-12px -12px -12px -12px)' }], { duration: 620, easing: 'cubic-bezier(.4,.1,.3,1)' })
  else go(a, [{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' })
}

const GEOMETRY = ['cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height']
const letters = (d: string) => d.replace(/[^a-zA-Z]/g, '')
const translateOf = (t: string | null) => { const m = t?.match(/^\s*translate\(\s*([-\d.e]+)(?:[ ,]+([-\d.e]+))?\s*\)\s*$/); return m ? `translate(${m[1]}px,${m[2] ?? 0}px)` : null }

/** Marks that stay move from their old value to the new one. */
function morph(c: Change) {
  const opt = { duration: MOVE, easing: EASE }
  const styled: HTMLElement[] = []
  let marks = 0
  for (const [el, attrs] of c.attrs) {
    if (!el.isConnected || c.added.has(el) || moving.has(el)) continue
    if (el instanceof SVGElement && marks < 700) {
      const from: Record<string, string> = {}, to: Record<string, string> = {}
      const text = el.matches('text, tspan')
      for (const a of GEOMETRY) if (!text && attrs.has(a) && /^-?[\d.e-]+$/.test(attrs.get(a) ?? '')) { const now = el.getAttribute(a); if (now && now !== attrs.get(a)) { from[a] = attrs.get(a) + 'px'; to[a] = now + 'px' } }
      if (attrs.has('transform')) { const a = translateOf(attrs.get('transform')!), b = translateOf(el.getAttribute('transform')); if (a && b && a !== b) { from.transform = a; to.transform = b } }
      if (text && !el.getAttribute('transform') && (attrs.has('x') || attrs.has('y'))) {
        const d = (k: string) => attrs.get(k) != null ? Number(attrs.get(k)) - Number(el.getAttribute(k)) : 0, x = d('x'), y = d('y')
        if (Number.isFinite(x) && Number.isFinite(y) && (x || y)) { from.transform = `translate(${x}px,${y}px)`; to.transform = 'translate(0px,0px)' }
      }
      const was = attrs.get('d'), now = el.getAttribute('d')
      if (was && now && was !== now) {
        if (letters(was) === letters(now) && CSS.supports('d', 'path("M0 0")')) { from.d = `path("${was}")`; to.d = `path("${now}")` } else mark(el)
      } else if (attrs.has('points') && attrs.get('points') !== el.getAttribute('points')) mark(el)
      if (Object.keys(from).length) { go(el, [from, to], opt); marks++ }
    }
    if (attrs.has('style') && el instanceof HTMLElement && attrs.get('style') !== el.getAttribute('style')) styled.push(el)
  }
  // anything placed or coloured by its style: read it with the old style, then with the new one
  if (styled.length && styled.length <= 900) {
    const read = (el: HTMLElement) => { const s = getComputedStyle(el); return { left: s.left, right: s.right, top: s.top, width: s.width, height: s.height, backgroundColor: s.backgroundColor, place: s.position, moves: s.transitionDuration !== '0s' && /all|width|left|transform/.test(s.transitionProperty) } }
    const now = styled.map(el => el.getAttribute('style'))
    styled.forEach(el => { const s = c.attrs.get(el)!.get('style'); if (s == null) el.removeAttribute('style'); else el.setAttribute('style', s) })
    const before = styled.map(read)
    styled.forEach((el, i) => { if (now[i] == null) el.removeAttribute('style'); else el.setAttribute('style', now[i]) })
    const after = styled.map(read)
    styled.forEach((el, i) => {
      const a = before[i], b = after[i]
      if (b.moves) return
      const from: Record<string, string> = {}, to: Record<string, string> = {}
      const px = (k: 'left' | 'right' | 'top' | 'width' | 'height') => { if (a[k] !== b[k] && a[k].endsWith('px') && b[k].endsWith('px')) { from[k] = a[k]; to[k] = b[k] } }
      if (!el.matches('td, th, tr')) {
        if (b.place === 'absolute') { px('width'); px('top'); if (el.style.right && !el.style.left) px('right'); else px('left') } else if (/(^|;)\s*width/.test(now[i] ?? '')) px('width')
        if (/(^|;)\s*height/.test(now[i] ?? '')) px('height')
      }
      if (a.backgroundColor !== b.backgroundColor) { from.backgroundColor = a.backgroundColor; to.backgroundColor = b.backgroundColor }
      if (Object.keys(from).length) go(el, [from, to], opt)
    })
  }
  // figures count to the new one; words fade over
  let n = 0
  const told = new Set<Element>()
  for (const [node, was] of c.texts) {
    const el = node.parentElement
    if (!el || !node.isConnected || node.data === was || counting.has(node) || ++n > 420) continue
    const from = numberOf(was)
    if (from != null && countTo(node, from, node.data)) continue
    if (!told.has(el) && !(el instanceof SVGElement && el.closest('svg')!.getBoundingClientRect().width < 60)) { told.add(el); go(el, [{ opacity: .15 }, { opacity: 1 }], { duration: 280, easing: 'ease-out' }) }
  }
}

/** Rows that stay glide to their new place in the list. */
function glide(s: Snap) {
  for (const [u, was] of s.units) {
    if (!u.isConnected) continue
    const o = u.getBoundingClientRect(), lists = new Map<Element, Element[]>()
    for (const el of was.parts.keys()) if (el.isConnected && listed(el) && u.contains(el) && !el.closest(OWN)) lists.set(el.parentElement!, [...(lists.get(el.parentElement!) ?? []), el])
    for (const [list, rows] of lists) {
      if (s.done.has(list)) continue
      const now = new Map(rows.map(r => [r, boxIn(r.getBoundingClientRect(), o)]))
      const order = (m: Map<Element, Box>) => [...rows].sort((a, b) => m.get(a)!.y - m.get(b)!.y || m.get(a)!.x - m.get(b)!.x)
      const a = order(was.parts), b = order(now)
      // only a new order is a movement: a list that moved as a whole follows its card
      if (rows.some(r => moving.has(r))) { s.done.add(list); continue }
      if (a.every((r, i) => r === b[i])) continue
      s.done.add(list)
      const first = Math.min(...a.map(r => was.parts.get(r)!.y)), top = boxIn(list.getBoundingClientRect(), o).y, start = Math.min(...b.map(r => now.get(r)!.y))
      for (const r of rows) {
        const p = was.parts.get(r)!, q = now.get(r)!, dy = (p.y - first) - (q.y - start), dx = p.x - q.x
        if ((Math.abs(dy) < 1 && Math.abs(dx) < 1) || !Number.isFinite(top)) continue
        go(r, [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: MOVE + 60, easing: EASE })
      }
    }
  }
}

/** The height of a card eases, and the cards under it slide with it. Only as far as the window shows. */
function ease(u: HTMLElement, from?: number, to = u.getBoundingClientRect().height) {
  if (from == null || Math.abs(from - to) < 3 || u.hasAttribute('data-easing')) return
  const b = u.getBoundingClientRect(), room = innerHeight - b.top + 240
  if (b.top > innerHeight || b.top + Math.max(from, to) < 0 || room < 0) return
  const a = Math.min(from, Math.max(room, to)), z = Math.min(to, Math.max(room, from))
  if (Math.abs(a - z) < 3) return
  plan.push(() => {
    u.setAttribute('data-easing', '')
    u.animate([{ height: a + 'px' }, { height: z + 'px' }], { duration: 420, easing: EASE }).finished.catch(() => {}).finally(() => u.removeAttribute('data-easing'))
  })
}

/** The control just clicked stays under the pointer when something above it changed height, unless its page is on the way out. */
function hold() {
  if (!pressed?.el.isConnected || pressed.el.closest('.route-panel[inert]')) return
  const by = pressed.el.getBoundingClientRect().top - pressed.top
  if (Math.abs(by) > 2 && pressed.el.getClientRects().length && !pressed.el.matches('li, tr, li *, tr *')) scrollBy({ top: by, behavior: 'instant' })
  pressed = null
}

// ---- one set of cards gives way to the next (Hold)

/** What a card is about, without the season in its title. */
const titleOf = (u: Element) => (u.querySelector('h2')?.textContent ?? '').replace(/\b(19|20)\d\d\b/g, '').trim()
/** The waiting cards are ready: they take the place of the old ones, and the reader stays at the card they were reading. */
export function swap(old: HTMLElement, next: HTMLElement) {
  const before = unitsIn(old), after = unitsIn(next)
  const reading = before.find(u => u.getBoundingClientRect().bottom > 140 && u.getBoundingClientRect().height)
  const top = reading?.getBoundingClientRect().top ?? 0, i = reading ? before.indexOf(reading) : -1
  const begin = old.firstElementChild?.getBoundingClientRect().top ?? 0, panel = old.closest('.route-panel')!.getBoundingClientRect()
  const place = () => {
    old.style.cssText = `top:${begin - panel.top}px`
    old.setAttribute('data-layer', 'leaving'); old.inert = true
    next.setAttribute('data-layer', 'shown'); next.inert = false
    const same = reading && (after.find(u => titleOf(u) && titleOf(u) === titleOf(reading)) ?? after[i])
    // one level deeper, only the very same card keeps its place
    const by = same && reading && (dir === 'left' || dir === 'right' || titleOf(same) === titleOf(reading)) ? same : undefined
    if (begin < 0) scrollBy({ top: by ? by.getBoundingClientRect().top - Math.max(top, 140 - by.getBoundingClientRect().height) : Math.min(...after.map(u => u.getBoundingClientRect().top)) - 140, behavior: 'instant' })
  }
  const dim = before[0] ? getComputedStyle(before[0]).opacity : 1
  next.getAnimations().forEach(a => a.cancel())
  next.style.cssText = ''
  place()
  const quiet = reduced()
  go(old, [{ opacity: dim, translate: '0 0' }, { opacity: 0, translate: quiet ? '0 0' : offset(dir, -36) }], { duration: quiet ? 90 : 170, easing: 'ease-in', fill: 'forwards' })
  let k = 0
  const far: HTMLElement[] = []
  for (const u of after) {
    const b = u.getBoundingClientRect()
    if (!inView(b)) { far.push(u); continue }
    show(u)
    if (quiet) { go(u, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 }); continue }
    slideIn(u, dir, dir === 'up' || dir === 'down' ? 30 : 64, 40 + k * 55, 480)
    if (!u.querySelector('.skeleton')) dataIn(u, 120 + k++ * 55)
  }
  start()
  for (const u of far) { seen?.unobserve(u); seen?.observe(u) }
  watch?.takeRecords()
}

/** A cell or row lights up as it is picked. */
export function flash(el: Element) {
  if (!reduced()) el.animate([{ outline: '0 solid transparent', scale: '1 1' }, { outline: '2px solid var(--text)', scale: '1.14', offset: .4 }, { outline: '2px solid transparent', scale: '1 1' }], { duration: 420, easing: 'ease-out' })
}
/** Scrolls to the top of the page and resolves on arrival. */
export function toTop() {
  return new Promise<void>(done => {
    if (scrollY < 4) return done()
    const end = () => { removeEventListener('scrollend', end); clearTimeout(late); done() }, late = setTimeout(end, 1100)
    addEventListener('scrollend', end)
    scrollTo({ top: 0, behavior: reduced() ? 'instant' : 'smooth' })
  })
}

export function startMotion(stage: HTMLElement) {
  seen = new IntersectionObserver(list => {
    list.filter(e => e.isIntersecting && e.intersectionRect.height > 0 && !e.target.closest('[data-layer=waiting]')).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left)
      .forEach((e, i) => { seen!.unobserve(e.target); firstSeen(e.target as HTMLElement, Math.min(i, 5)) })
    start()
  }, { rootMargin: '0px 0px -7% 0px', threshold: [0, .01] }) // a card that only touches the edge is asked again
  watch = new MutationObserver(play)
  watch.observe(stage, { subtree: true, childList: true, characterData: true, characterDataOldValue: true, attributes: true, attributeOldValue: true, attributeFilter: ['style', 'd', 'points', 'transform', ...GEOMETRY] })
  follow(stage)
  const moved = () => { wandered = true }
  document.addEventListener('click', clicked, true)
  addEventListener('pointermove', moved, { passive: true })
  addEventListener('popstate', arm)
  return () => {
    document.removeEventListener('click', clicked, true)
    removeEventListener('pointermove', moved)
    removeEventListener('popstate', arm)
    watch?.disconnect(); seen?.disconnect(); document.querySelectorAll('[data-wait]').forEach(u => u.removeAttribute('data-wait')); watch = seen = null
  }
}
