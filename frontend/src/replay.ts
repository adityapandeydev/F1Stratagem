// Only in a replay of a past weekend (VITE_REPLAY, development server): the pages live at the clock of the replay's API.
const RealDate = Date

/** From here on every "now" of the page is the replay's clock, which stands still until the replay moves it. */
export async function start() {
  const read = async () => RealDate.parse((await (await fetch('/api/v1/clock')).json() as { now: string }).now)
  let now = await read()
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args) => args.length ? Reflect.construct(target, args) : new target(now),
    get: (target, key) => key === 'now' ? () => now : Reflect.get(target, key),
  })
  setInterval(() => { read().then(t => { now = t }, () => {}) }, 2000)
}
