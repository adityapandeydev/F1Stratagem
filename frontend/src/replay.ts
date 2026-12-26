// Only in a replay of a past weekend (VITE_REPLAY, development server): the pages live at the clock of the replay's API, and a bar at
// the foot of the page starts, stops and skips it.
const RealDate = Date

type Clock = { now: string; running: boolean; going: string; doing: string; error: string; stops: { name: string; at: string }[] }

/** From here on every "now" of the page is the replay's clock, which stands still or runs second for second. */
export async function start() {
  const call = async (body?: object): Promise<Clock> => (await fetch('/api/v1/clock', body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
  let clock = await call(), at = RealDate.parse(clock.now), read = performance.now()
  const now = () => Math.round(clock.running ? at + performance.now() - read : at)
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args) => args.length ? Reflect.construct(target, args) : new target(now()),
    get: (target, key) => key === 'now' ? now : Reflect.get(target, key),
  })
  const take = (c: Clock, asked: number) => {
    const t = RealDate.parse(c.now), middle = (asked + performance.now()) / 2
    // a small difference is only the way to the server and back: the page's clock is left alone, so nothing jumps
    if (c.running !== clock.running || !c.running || Math.abs(t - (at + middle - read)) > 700) { at = t; read = middle }
    clock = c; draw()
  }
  const ask = (body?: object) => { const asked = performance.now(); return call(body).then(c => { if (c.now) take(c, asked); else { clock = { ...clock, error: 'That did not work.' }; draw() } }, () => {}) }

  const bar = document.createElement('div')
  bar.style.cssText = 'position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:9999;display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;max-width:94vw;padding:8px 14px;border-radius:16px;background:#10131cf2;border:1px solid #ffffff2e;color:#fff;font:600 13px/1.4 system-ui'
  const said = document.createElement('span'), buttons = document.createElement('span')
  said.style.cssText = 'font-variant-numeric:tabular-nums;min-width:15em'; buttons.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap'
  bar.append(said, buttons)
  let drawn = ''
  const draw = () => {
    const time = new RealDate(now()).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    said.textContent = `Replay · ${time}${clock.going ? ` · going to “${clock.going}”` : clock.running ? '' : ' · stopped'}${clock.doing ? ` · working: ${clock.doing}` : ''}${clock.error ? ` · ${clock.error}` : ''}`
    const key = JSON.stringify([clock.going, clock.running, clock.stops.map(s => s.name)])
    if (key === drawn) return
    drawn = key
    const button = (text: string, press: () => void) => {
      const b = document.createElement('button')
      b.textContent = text; b.disabled = !!clock.going; b.onclick = press
      b.style.cssText = `padding:5px 11px;border-radius:10px;border:1px solid #ffffff33;background:#ffffff1a;color:#fff;font:inherit;cursor:pointer;opacity:${clock.going ? .4 : 1}`
      return b
    }
    buttons.replaceChildren(button(clock.running ? 'Stop' : 'Run', () => ask({ run: !clock.running })),
      ...clock.stops.map(s => button(s.name, () => { const to = clock.stops.find(x => x.name === s.name)!; ask({ to: to.at, name: to.name }) })))
  }
  draw()
  const place = () => { document.body.style.paddingBottom = '90px'; document.body.append(bar) }
  if (document.body) place(); else addEventListener('DOMContentLoaded', place)
  setInterval(() => ask(), 1000)
}
