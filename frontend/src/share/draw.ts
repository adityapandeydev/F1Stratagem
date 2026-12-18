import { createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { AnyCard, SHAPES, type Shape } from './Picture'
import type { Seen } from './seen'

/* A picture is the page's own markup: it is laid out in a hidden frame that is exactly as large as the picture, with the site's
   styles and the colours asked for, then painted on a canvas. No picture ever leaves the browser. */

export type Colours = 'Dark' | 'Light'
/** Twice the size it is laid out at, so it stays sharp when someone zooms in. */
const DENSITY = 2

/** Every style on the page as text. */
function styles(): string {
  return [...document.styleSheets].map(s => { try { return [...s.cssRules].map(r => r.cssText).join('\n') } catch { return '' } }).join('\n')
}
/** Nothing moves in a picture. */
const STILL = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'

/** An empty page of the picture's size, out of sight. */
function stage(shape: Shape, colours: Colours, css: string): { doc: Document; done: () => void } {
  const [w, h] = SHAPES[shape], frame = document.createElement('iframe')
  Object.assign(frame.style, { position: 'fixed', left: '-9999px', top: '0', width: w + 'px', height: h + 'px', border: '0', visibility: 'hidden' })
  frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1
  document.body.append(frame)
  const doc = frame.contentDocument!
  doc.open(); doc.write(`<!doctype html><html lang="en" data-theme="${colours.toLowerCase()}"><head></head><body style="margin:0"></body></html>`); doc.close()
  const style = doc.createElement('style')
  style.textContent = css + STILL
  doc.head.append(style)
  return { doc, done: () => frame.remove() }
}

/** How much larger the text of an svg is on the page than in its own measures. */
const scaleOf = (svg: SVGSVGElement) => { const b = svg.getBoundingClientRect(), v = svg.viewBox.baseVal; return v?.width ? Math.min(b.width / v.width, b.height / v.height) : 1 }

/** The text of a card at the width it has now: the size of the middle one, in px before the card is scaled, and of the middle one beside its charts; over how many lines
 *  all of it runs (a card squeezed too narrow breaks its words over many); and how many words lie over others. */
function textOf(card: Element, near = 2): { size: number; beside: number; lines: number; clash: number } {
  const sizes: number[] = [], outside: number[] = [], boxed: DOMRect[] = [], scale = new Map<Element, number>(), doc = card.ownerDocument, view = doc.defaultView!, range = doc.createRange()
  const words = doc.createTreeWalker(card, NodeFilter.SHOW_TEXT)
  let lines = 0
  while (words.nextNode() && sizes.length < 500) {
    const el = words.currentNode.parentElement
    if (!el || !words.currentNode.nodeValue?.trim()) continue
    range.selectNodeContents(words.currentNode)
    const boxes = range.getClientRects()
    if (!boxes.length) continue
    lines += boxes.length; boxed.push(boxes[0])
    let k = 1
    const svg = el.closest('svg')
    if (svg) {
      if (!scale.has(svg)) scale.set(svg, scaleOf(svg))
      k = scale.get(svg)!
    }
    const size = parseFloat(view.getComputedStyle(el).fontSize) * k
    sizes.push(size); if (!svg) outside.push(size)
  }
  let clash = 0
  boxed.sort((a, b) => a.left - b.left).forEach((a, i) => {
    for (let k = i + 1; k < boxed.length && boxed[k].left < a.right - near; k++) { const b = boxed[k]; if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3) clash++ }
  })
  const middle = (all: number[]) => all.length ? all.sort((a, b) => a - b)[Math.floor(all.length / 2)] : 12
  return { size: middle(sizes), beside: scale.size ? middle(outside) : 0, lines, clash }
}

/** Does something reach out of the card, or is it cut off, at the width it has now. */
function spills(card: HTMLElement): boolean {
  if (card.scrollWidth > card.clientWidth + 1) return true
  const view = card.ownerDocument.defaultView!, right = card.getBoundingClientRect().right + 1.5
  return [...card.querySelectorAll<HTMLElement>('*')].some(e => {
    if (e.closest('svg') && e.tagName !== 'svg') return false
    const b = e.getBoundingClientRect()
    if (b.width && b.height && b.right > right && view.getComputedStyle(e).position !== 'absolute') return true
    return e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && view.getComputedStyle(e).overflowX !== 'visible'
  })
}

/** A list that scrolls inside its card stands open in a picture. */
function open(card: HTMLElement) {
  const view = card.ownerDocument.defaultView!
  for (const e of card.querySelectorAll<HTMLElement>('*')) {
    const s = view.getComputedStyle(e)
    if (/auto|scroll/.test(s.overflowY) && !e.querySelector(':scope > table, :scope > svg')) {
      for (let x: HTMLElement | null = e; x && x !== card; x = x.parentElement) {
        const at = view.getComputedStyle(x).position
        x.style.maxHeight = 'none'; x.style.height = 'auto'; x.style.flex = 'none'
        if (at === 'absolute') x.style.position = 'static'
      }
      e.style.overflow = 'visible'
    }
  }
}

/** The labels of a chart that would come out very small are drawn larger, as far as they do not run into each other. */
function enlarge(card: HTMLElement, zoom: number) {
  const view = card.ownerDocument.defaultView!
  for (const svg of card.querySelectorAll('svg')) {
    const texts = [...svg.querySelectorAll('text')].filter(t => t.textContent?.trim())
    if (!texts.length || svg.ownerSVGElement) continue
    const now = texts.map(t => parseFloat(view.getComputedStyle(t).fontSize)), small = [...now].sort((a, b) => a - b)[Math.floor(now.length / 2)] * scaleOf(svg)
    // the page measures a zoomed chart after its zoom in some browsers, before it in others
    const shown = small * (Math.abs((card.getBoundingClientRect().width / card.offsetWidth) - zoom) < .02 ? 1 : zoom)
    const own = texts.map(t => t.style.fontSize)
    for (const k of [1.6, 1.45, 1.3, 1.15]) {
      if (shown * k > 14) continue
      const before = textOf(svg, -2).clash // words that would touch count too
      texts.forEach((t, i) => { t.style.fontSize = now[i] * k + 'px' })
      const edge = svg.getBoundingClientRect(), out = texts.some(t => { const b = t.getBoundingClientRect(); return b.right > edge.right + 2 || b.left < edge.left - 2 })
      if (textOf(svg, -2).clash <= before && !out) break
      texts.forEach((t, i) => { t.style.fontSize = own[i] })
    }
  }
}

type Fit = { width: number; zoom: number; text: number; cut: boolean }
/** The width at which the card reads best in its slot. A list far too long for it keeps its first rows, sooner in the shapes that
 *  are looked at on a phone. */
function fit(slot: HTMLElement, card: HTMLElement, rows: boolean, phone: boolean): Fit {
  const part = phone ? .8 : .62, small = phone ? 10 : 8.5
  open(card)
  const W = slot.clientWidth, H = slot.clientHeight, widths = [340, 400, 460, 520, 600, 680, 760, 860, 980, 1104, 1240, 1400, 1600]
  // a card can say how narrow it may get, and that a part of it alone says nothing
  const least = Math.max(0, ...[...card.querySelectorAll('[data-least]')].map(e => Number(e.getAttribute('data-least'))))
  if (card.querySelector('[data-whole]')) rows = false
  const at = widths.filter(w => w >= least).map(width => {
    card.style.zoom = '1'; card.style.width = width + 'px'
    return { width, ...textOf(card), tall: card.scrollHeight, over: spills(card) }
  })
  const calm = Math.min(...at.slice(-4).map(x => x.lines)), clear = Math.min(...at.map(x => x.clash)) // how it is when there is room
  let best: (Fit & { worth: number }) | null = null
  for (const { width, size, beside, lines, clash, tall, over } of at) {
    const worth = (text: number, zoom: number) => text * (over ? .3 : 1) * Math.min(1, 1.12 * calm / lines) ** 1.5 / (1 + .12 * Math.max(0, clash - clear)) * (.8 + .2 * Math.min(1, width * zoom / W))
    const zoom = Math.min(W / width, H / Math.max(1, tall), 30 / size, beside ? 20 / beside : 9), whole = worth(size * zoom, zoom)
    if (!best || whole > best.worth * 1.02) best = { width, zoom, text: size * zoom, cut: false, worth: whole }
    // the first rows only: the width filled, the rest faded out
    const full = Math.min(W / width, 14 / size)
    if (rows && size * zoom < small && full > zoom * 1.5 && worth(size * full, full) * part > best.worth) best = { width, zoom: full, text: size * full, cut: true, worth: worth(size * full, full) * part }
  }
  const { width, zoom, text, cut } = best!
  card.style.width = width + 'px'; card.style.zoom = String(zoom)
  slot.toggleAttribute('data-cut', cut)
  enlarge(card, zoom)
  return { width, zoom, text, cut }
}

/** A circuit's outline is a mask with an address of its own, which a picture cannot fetch: it is drawn as lines of the same colour. */
const outlines = new Map<string, Promise<Element>>()
async function carry(root: Element) {
  const view = root.ownerDocument.defaultView!
  await Promise.all([...root.querySelectorAll<HTMLElement>('.circuit-drawing')].map(async e => {
    const at = e.style.maskImage.match(/url\("?(\/[^")]+)"?\)/)?.[1]
    if (!at) return
    if (!outlines.has(at)) outlines.set(at, fetch(at).then(r => r.ok ? r.text() : Promise.reject(new Error('An outline did not load.')))
      .then(t => new DOMParser().parseFromString(t, 'image/svg+xml').documentElement))
    const drawn = await outlines.get(at)!.catch(() => { outlines.delete(at); return null }), ink = view.getComputedStyle(e).backgroundColor
    e.style.maskImage = 'none'; e.style.setProperty('-webkit-mask-image', 'none'); e.style.background = 'none'
    if (!drawn) return
    const svg = root.ownerDocument.importNode(drawn, true) as unknown as SVGSVGElement
    if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${parseFloat(svg.getAttribute('width')!)} ${parseFloat(svg.getAttribute('height')!)}`)
    svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%'); svg.style.display = 'block'
    for (const line of svg.querySelectorAll<SVGElement>('path, polyline, polygon, line, circle')) line.style.stroke = ink
    e.append(svg)
  }))
}

/** The picture's markup in an image, painted on a canvas. */
async function paint(root: Element, shape: Shape, colours: Colours, css: string): Promise<Blob> {
  const [w, h] = SHAPES[shape]
  await carry(root)
  const markup = new XMLSerializer().serializeToString(root)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" data-theme="${colours.toLowerCase()}"><foreignObject x="0" y="0" width="${w}" height="${h}">`
    + `<style xmlns="http://www.w3.org/1999/xhtml"><![CDATA[${(css + STILL).replaceAll(']]>', '')}]]></style>${markup}</foreignObject></svg>`
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = w * DENSITY; canvas.height = h * DENSITY
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((ok, no) => canvas.toBlob(b => b ? ok(b) : no(new Error('The picture came out empty.')), 'image/png'))
}

const mount = (doc: Document, el: ReactElement) => {
  const host = doc.createElement('div'), root = createRoot(host)
  doc.body.append(host)
  flushSync(() => root.render(el))
  return { host, root }
}

/** A card's own picture. */
export async function drawOwn(el: ReactElement, shape: Shape, colours: Colours): Promise<Blob> {
  await null // the window asks from an effect, where React does not render another tree at once
  const css = styles(), { doc, done } = stage(shape, colours, css)
  const { host, root } = mount(doc, el)
  try { return await paint(host.firstElementChild!, shape, colours, css) } finally { root.unmount(); done() }
}

/** Any other card: its chart with the filters that are on, in the frame. Says how large its text came out. */
export async function drawCard(seen: Seen, shape: Shape, colours: Colours): Promise<{ blob: Blob; text: number }> {
  await null // asked from an effect too
  const css = styles(), { doc, done } = stage(shape, colours, css)
  let pick: { side: boolean; f: Fit } | null = null
  const lay = (side: boolean) => {
    const { host, root } = mount(doc, createElement(AnyCard, { shape, side, when: seen.when, title: seen.title, sub: seen.sub, line: seen.line }))
    const slot = host.querySelector<HTMLElement>('[data-slot]')!, body = doc.importNode(seen.body, true) as HTMLElement
    slot.append(body)
    const f = fit(slot, body, seen.rows, shape !== 'Wide')
    return { host, root, f }
  }
  let last = lay(shape === 'Wide')
  pick = { side: shape === 'Wide', f: last.f }
  if (shape === 'Wide') { // beside the heading, unless the chart reads clearly better under it
    last.root.unmount(); last.host.remove()
    const under = lay(false)
    if (under.f.text * (under.f.cut ? .62 : 1) > pick.f.text * (pick.f.cut ? .62 : 1) * 1.12) { last = under; pick = { side: false, f: under.f } }
    else { under.root.unmount(); under.host.remove(); last = lay(true) }
  }
  if (pick.f.cut || seen.trimmed) last.host.querySelector('.sp-foot span')!.textContent = 'The first rows; the rest is on the site.'
  try { return { blob: await paint(last.host.firstElementChild!, shape, colours, css), text: pick.f.text * (pick.f.cut ? .62 : 1) } } finally { last.root.unmount(); done() }
}
