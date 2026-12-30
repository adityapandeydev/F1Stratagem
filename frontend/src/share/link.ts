import { cards, nameOf, pageSwitches, slug, switches, type Switch } from './seen'

/* The link of one card: the page's address, then which card it is and how its switches stand. */

const keyOf = (card: HTMLElement) => slug(nameOf(card) || card.querySelector('.eyebrow')?.textContent || 'card').slice(0, 60)

export function linkTo(card: HTMLElement): string {
  const at = cards(card.closest('main') ?? document.body).indexOf(card), { own, page } = switches(card), q = new URLSearchParams()
  q.set('card', `${keyOf(card)}~${at}`)
  for (const s of page) q.append('page.' + s.key, s.value)
  for (const s of own) q.append(s.key, s.value)
  return location.origin + location.pathname + location.search + '#' + q
}

const apply = (have: Switch[], want: [string, string][]) => {
  // one press at a time: a switch can bring or take away another
  for (const [key, value] of want) { const s = have.find(x => x.key === key); if (s && s.value !== value) { s.set(value); return s.key } }
  return null
}

let running = 0
/** Opens the card the address names: its page's switches, then its own, then the page scrolls to it. Stops as soon as the
 *  person does something. */
export function openLinked() {
  const q = new URLSearchParams(location.hash.slice(1)), asked = q.get('card')
  if (!asked) return
  const run = ++running, [name, at] = [asked.replace(/~\d+$/, ''), Number(asked.match(/~(\d+)$/)?.[1] ?? 0)]
  const all = [...q].filter(([k]) => k !== 'card'), page = all.filter(([k]) => k.startsWith('page.')).map(([k, v]): [string, string] => [k.slice(5), v]), own = all.filter(([k]) => !k.startsWith('page.'))
  const numbered = /~\d+$/.test(asked)
  let stopped = false, calm = 0, presses = 0
  const stop = (e: Event) => { if (e.isTrusted) stopped = true }
  const ON = ['pointerdown', 'wheel', 'keydown', 'touchmove'] as const
  ON.forEach(k => addEventListener(k, stop, { passive: true }))
  const until = performance.now() + 20_000
  const end = (card?: HTMLElement) => {
    ON.forEach(k => removeEventListener(k, stop))
    // the card is open: from here on the address follows the page again
    if (run === running) history.replaceState(history.state, '', location.pathname + location.search)
    if (!card) return
    const quiet = matchMedia('(prefers-reduced-motion: reduce)').matches, b = card.getBoundingClientRect(), tall = b.height > innerHeight - 120
    scrollTo({ top: scrollY + b.top - (tall ? 90 : (innerHeight - b.height) / 2), behavior: quiet ? 'auto' : 'smooth' })
    card.classList.add('card-found'); setTimeout(() => card.classList.remove('card-found'), 1700)
  }
  const step = () => {
    if (run !== running) return end()
    if (stopped || performance.now() > until) return end()
    const main = [...document.querySelectorAll('main')].find(m => !m.closest('[inert]'))
    const wait = () => { calm = 0; setTimeout(step, 120) }
    if (!main || main.querySelector('[data-frame], [data-layer=waiting]')) return wait()
    if (presses < 24 && apply(pageSwitches(main), page)) { presses++; return wait() }
    // a link made by hand names a place of the page: the card in it
    const here = cards(main), place = main.querySelector(`#${CSS.escape(name)}`), card = place ? here.find(c => place.contains(c)) : here.find(c => keyOf(c) === name) ?? (numbered ? here[at] : undefined)
    if (!card || card.querySelector('.skeleton')) return wait()
    if (presses < 24 && apply(switches(card).own, own)) { presses++; return wait() }
    if (++calm < 4) return void setTimeout(step, 120) // everything stands as asked, and nothing above it still grows
    end(card)
  }
  step()
}
