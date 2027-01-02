/* What a card shows right now, read from the page itself: its words, the switches that are on, its chart. */

const CARD = '.card, [data-share]'
/** The name of what is shared: its heading, or the one `data-share` gives when it has none. */
export const nameOf = (card: HTMLElement) => card.dataset.share || words(card.querySelector('h2, h3')) || card.getAttribute('aria-label') || ''
export const cardOf = (el: Element) => el.closest<HTMLElement>(CARD)!
const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
/** The words of a control whose parts stand beside each other without a space. */
const apart = (el: Element | null) => {
  const all: string[] = []
  if (el) for (let w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); w.nextNode();) all.push(w.currentNode.nodeValue ?? '')
  return all.join(' ').replace(/\s+/g, ' ').trim()
}
const mainOf = (el: Element) => el.closest('main') ?? document.body

/** A switch on the page: a row of buttons, a picker, a box to tick. */
export type Switch = { key: string; value: string; words: string; set: (value: string) => void }

function switchOf(el: HTMLElement): Switch | null {
  if (el.matches('.seg')) {
    const label = el.getAttribute('aria-label'), on = el.querySelector('button[aria-pressed=true]')
    if (!label) return null
    // several can be on at once
    if (el.hasAttribute('data-many')) {
      const all = [...el.querySelectorAll<HTMLButtonElement>('button')].filter(b => b.getAttribute('aria-disabled') !== 'true'), isOn = (b: Element) => b.getAttribute('aria-pressed') === 'true', of = all.filter(isOn).map(words)
      return { key: label, value: of.join(', '), words: of.length === all.length ? '' : of.length ? `${label}: ${of.join(', ')}` : `${label}: nothing`, set: v => { const want = v.split(', '); all.filter(b => isOn(b) !== want.includes(words(b))).forEach(b => b.click()) } }
    }
    if (!on) return null
    // a choice for a part that no picture shows is not told in it
    return { key: label, value: words(on), words: el.closest('[data-screen]') ? '' : words(on), set: v => { [...el.querySelectorAll('button')].find(b => words(b) === v && !b.disabled)?.click() } }
  }
  if (el.matches('.round-picker')) {
    const label = el.querySelector('.round-options')?.getAttribute('aria-label'), options = [...el.querySelectorAll<HTMLButtonElement>('.round-options button')]
    const at = options.find(b => b.getAttribute('aria-current') === 'true')
    if (!label || !at) return null
    return { key: label, value: words(at), words: apart(el.querySelector('.round-trigger')), set: v => { options.find(b => words(b) === v)?.click() } }
  }
  const box = el.querySelector<HTMLInputElement>('input[type=checkbox]')
  if (!box) return null
  const label = words(el)
  return { key: label, value: box.checked ? 'on' : 'off', words: box.checked ? label : '', set: v => { if (box.checked !== (v === 'on')) box.click() } }
}

const SWITCHES = '.seg, .round-picker, label:has(> input[type=checkbox])'
/** On the page and seen: not leaving it, and not the one of two controls that belongs to another width. */
const live = (el: Element) => !el.closest('[inert], [data-ghost], [data-leaving], dialog') && el.getClientRects().length > 0
/** The switches of a card, and those of its page that stand outside every card, or in a card that only holds switches (a year or a race in the heading is in the
 *  address already). A part marked `data-aside` has switches of its own that change no card; a card with a part marked `data-alone` is not changed by those of its
 *  page, so they are not told in its picture. */
export function switches(card: HTMLElement): { own: Switch[]; page: Switch[] } {
  const read = (els: Iterable<HTMLElement>) => [...els].filter(live).map(switchOf).filter((s): s is Switch => !!s)
  return { own: read([...card.querySelectorAll<HTMLElement>(SWITCHES)].filter(e => cardOf(e) === card)), page: pageSwitches(mainOf(card)).map(s => card.querySelector('[data-alone]') ? { ...s, words: '' } : s) }
}
export const pageSwitches = (main: Element) =>
  [...main.querySelectorAll<HTMLElement>(SWITCHES)].filter(e => !e.closest('[data-aside]') && !e.closest(CARD)?.querySelector('.card-tools') && !(e.matches('.round-picker') && e.closest('header')) && live(e)).map(switchOf).filter((s): s is Switch => !!s)

/** Every card of a page, in order. */
export const cards = (main: Element) => [...main.querySelectorAll<HTMLElement>(CARD)].filter(c => live(c) && !c.parentElement?.closest(CARD) && !!c.querySelector('.card-tools'))

/** What the page is about: its season or race, then its name. A card about another race than its page says so itself: `data-when`, its parts apart by |. */
function pageWords(main: Element): string[] {
  const h1 = main.querySelector('h1'), own = [...(h1?.childNodes ?? [])].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.nodeValue).join('').trim()
  const eyebrow = words(main.querySelector('header .eyebrow, .eyebrow')).replace(/^(Analysis|History|Calendar|Championship)\s*·\s*|^←\s*/i, '')
  const name = own || words(h1)
  return [eyebrow.toLowerCase() === name.toLowerCase() ? '' : eyebrow, name].filter(Boolean)
}

export type Seen = { title: string; eyebrow: string; when: string[]; filters: string[]; sub: string[]; line: string; method?: string; body: HTMLElement
  /** a list or table that can be shown in part; cut to its first rows already */
  rows: boolean; trimmed: boolean }

const CONTROLS = `${SWITCHES}, button.info-open, input, select, textarea, dialog, .card-tools, [data-notes], [data-ghost], [data-leaving], .skeleton, [data-screen], [aria-label=Zoom]`
/** What only helps someone at the page: how to open more, what a click does. */
const MORE = /^(show (all|the|less|fewer|first)|all \d+|first \d+|only the first|the other \d+|\d[\d,]* more)\b/i, HINT = /(^|[.·;:]\s*)(click|drag|tap|pick|scroll)\b[^.·;]*/gi

/** The card without its heading and its switches, inside empty copies of what it stands in, so every style still applies. */
function bodyOf(card: HTMLElement): HTMLElement {
  const copy = card.cloneNode(true) as HTMLElement
  const paints = [...card.querySelectorAll('canvas')]
  copy.querySelectorAll('canvas').forEach((c, i) => {
    const img = document.createElement('img')
    img.src = paints[i].toDataURL(); img.className = c.className; img.style.cssText = c.style.cssText + `;width:${paints[i].clientWidth}px;height:${paints[i].clientHeight}px`
    c.replaceWith(img)
  })
  /** Take something out, and what stands empty without it. */
  const drop = (e: Element) => {
    const up = e.parentElement
    e.remove()
    if (up && up !== copy && !up.matches('td, th, .card-head, .card-actions') && !up.childElementCount && !words(up)) drop(up)
  }
  copy.querySelectorAll(CONTROLS).forEach(e => drop(e.parentElement?.matches('label') ? e.parentElement : e))
  copy.querySelectorAll('button, a').forEach(b => { if (MORE.test(words(b)) || (b.tagName === 'A' && /[→↗]$/.test(words(b)))) drop(b) })
  const bare: Element[] = [] // left without a word
  for (let w = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT); w.nextNode();) {
    const said = w.currentNode.nodeValue ?? '', left = said.replace(HINT, '')
    if (left !== said) { w.currentNode.nodeValue = /^\s*[.·;]/.test(said) ? left : left.replace(/^\s*[.·;]\s*/, ''); if (!left.replace(/[.·;\s]/g, '')) bare.push(w.currentNode.parentElement!) }
  }
  for (const e of bare) if (e !== copy && !e.childElementCount && !words(e)) drop(e)
  const head = copy.querySelector('.card-head')
  if (head) { // a legend or a note beside the heading stays; the heading is written large
    const beside = head.querySelector('.card-actions')
    if (beside && words(beside)) { beside.querySelectorAll('button:not(:has(*))').forEach(drop); head.replaceWith(beside) } else head.remove()
  }
  for (const e of [copy, ...copy.querySelectorAll('[data-wait]')]) e.removeAttribute('data-wait')
  let box = copy
  for (let up: HTMLElement | null = card.parentElement; up && up !== document.body; up = up.parentElement) {
    const around = up.cloneNode(false) as HTMLElement
    around.removeAttribute('inert'); around.removeAttribute('id'); around.style.cssText += ';display:contents!important;opacity:1;transform:none'
    around.append(box); box = around
    if (up.tagName === 'MAIN') break
  }
  const fit = document.createElement('div')
  fit.append(box)
  return fit
}

/** Rows past this many are never readable in one picture. */
const MOST = 45
function trim(body: HTMLElement): boolean {
  let some = false
  for (const list of body.querySelectorAll('tbody, ul, ol, div:has(> a:nth-child(20))')) [...list.children].slice(MOST).forEach(r => { r.remove(); some = true })
  return some
}

/** The line that keeps the card from being misread, when it is short enough for a picture. */
function lineOf(card: HTMLElement): string {
  const lead = words(card.querySelector('[data-notes] p')), first = lead.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? lead
  return first && first.length <= 96 && !/^(click|drag|tap|pick)\b/i.test(first) ? first : 'Every figure with its method, on the site.'
}

export function see(card: HTMLElement): Seen {
  const eyebrow = words(card.querySelector('.card-head .eyebrow, .eyebrow')), { own, page } = switches(card), when = card.querySelector<HTMLElement>('[data-when]')?.dataset.when?.split('|') ?? pageWords(mainOf(card))
  const title = nameOf(card) || eyebrow || when[1]
  const plain = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, ' ').trim()} `, told = plain([title, eyebrow, ...when].join(' '))
  const filters = [...new Set([...own, ...page].map(s => s.words).filter(w => w && !told.includes(plain(w))))]
  const body = bodyOf(card), trimmed = trim(body), rows = !body.querySelector('img') && [...body.querySelectorAll('*')].some(e => { // the same kind of thing again and again
    const first = e.children[1]
    return e.children.length > 6 && !e.closest('svg') && [...e.children].filter(c => c.tagName === first.tagName && c.className === first.className).length > 5 })
  return { title, eyebrow, when, filters, sub: [eyebrow !== title ? eyebrow : '', filters.join(' · ')].filter(Boolean), line: lineOf(card),
    method: card.dataset.method ?? card.querySelector<HTMLElement>('[data-method]')?.dataset.method, body, rows, trimmed }
}

/** Words as part of a file name or an address. */
export const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export const fileName = (s: Pick<Seen, 'title' | 'when' | 'filters'>, last = '') =>
  slug([s.title, s.when[0] ?? '', ...s.filters, last].join(' ')).slice(0, 110).replace(/-$/, '')
