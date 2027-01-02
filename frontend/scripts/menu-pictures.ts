/** The pictures of the site's menu (public/menu): a part of every page, photographed on the running site in both themes.
 *  `bun scripts/menu-pictures.ts [id …]`, all of them or only those named; SITE is the site's address, CHROME the browser. */
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { menuOf, tabs } from '../src/nav/places'

/** Which part: `on` a selector (`n`: which of them), `x` and `y` from its corner, `w` how wide; `wait`: until a slow drawing is there. Without one: the first card's top. */
type Part = { on?: string; n?: number; x?: number; y?: number; w?: number; wait?: number }
const PART: Record<string, Part> = {
  'season-championship': { y: 40, w: 620 }, 'season-without-luck': { y: 78, w: 760, wait: 1200 }, 'season-races': { y: 90, w: 600 }, 'season-calendar': { w: 640, wait: 3500 },
  'analysis-race-pace': { y: 215, w: 560 }, 'analysis-qualifying-pace': { y: 215, w: 560 }, 'analysis-car-profile': { w: 640 }, 'analysis-circuit-fit': { y: 10, w: 640 },
  'analysis-top-speed': { y: 210, w: 560 }, 'analysis-reliability': { y: 18, w: 600 }, 'analysis-race-story': { n: 1, y: 80, w: 560 }, 'analysis-fastest-laps': { w: 620 },
  'analysis-overtaking': { y: 70, w: 560 }, 'analysis-strategies': { y: 80, w: 560 }, 'analysis-tyres': { x: 340, y: 60, w: 560 }, 'analysis-teammates': { x: 250, y: 80, w: 560 },
  'analysis-drivers': { x: 440, y: 90, w: 600 }, 'analysis-cornering-style': { y: 82, w: 540 }, 'analysis-driver-swap': { y: 80, w: 640 }, 'analysis-laps': { on: 'main canvas', x: 260, y: 120, w: 620 },
  'ratings-season-ratings': { on: 'main', x: 290, y: 130, w: 520 }, 'ratings-race-ratings': { on: 'main', x: 290, y: 130, w: 520 }, 'ratings-head-to-head': { on: '#head-to-head', w: 600 },
  'ratings-all-time': { x: 380, y: 70, w: 700 }, 'ratings-best-drives': { x: 380, y: 78, w: 600 },
  'history-seasons': { y: 80, w: 640 }, 'history-drivers': { y: 70, w: 700 }, 'history-constructors': { y: 88, w: 700 }, 'history-engines': { y: 70, w: 700 }, 'history-nations': { y: 70, w: 700 }, 'history-circuits': { y: 70, w: 540 },
  'history-champions': { n: 1, y: 78, w: 640 }, 'history-comebacks': { y: 590, w: 760 }, 'history-dominant-cars': { y: 80, w: 640 }, 'history-rookies': { n: 1, x: 40, y: 200, w: 640 }, 'history-strike-rate': { n: 1, x: 330, y: 392, w: 640 },
  'history-record-drivers': { n: 1, y: 100, w: 700, wait: 2600 }, 'history-record-constructors': { n: 1, y: 100, w: 700, wait: 2600 }, 'history-record-engines': { n: 1, y: 100, w: 700, wait: 2600 }, 'history-record-nations': { n: 1, y: 100, w: 700, wait: 2600 },
  'history-record-rewatch': { y: 78, w: 620, wait: 1500 },
  'community-fan-calendars': { on: '#co-fans', w: 560 }, 'community-car-updates': { on: '#co-updates', w: 600 },
}
const WIDTH = 720, HEIGHT = 576, WINDOW = { width: 1180, height: 3700 }, PORT = 9388

const site = process.env.SITE ?? 'http://localhost:5173', chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const out = join(import.meta.dir, '../public/menu'), profile = join(tmpdir(), `menu-pictures-${process.pid}`), only = process.argv.slice(2)
const rest = (ms: number) => new Promise(r => setTimeout(r, ms))

async function openTab() {
  const at = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json(), socket = new WebSocket(at.webSocketDebuggerUrl)
  await new Promise(r => { socket.onopen = r })
  let n = 0
  const waiting = new Map<number, (r: any) => void>()
  socket.onmessage = e => { const m = JSON.parse(String(e.data)); waiting.get(m.id)?.(m.result) }
  const send = (method: string, params = {}) => new Promise<any>(r => { waiting.set(++n, r); socket.send(JSON.stringify({ id: n, method, params })) })
  const run = async (expression: string) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Page.enable')
  return { send, run }
}

const pages = tabs.flatMap(t => menuOf(t.id, { year: Number(process.env.YEAR ?? 2026), round: Number(process.env.ROUND ?? 21) }).flatMap(g => g.places.map(p => ({ name: `${t.id}-${p.id}`, to: p.to })))).filter(p => !only.length || only.includes(p.name))
mkdirSync(out, { recursive: true })
const browser = Bun.spawn([chrome, '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' })
try {
  for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${PORT}/json/version`); break } catch (e) { if (i > 40) throw e; await rest(250) } }
  await Promise.all([0, 1, 2, 3].map(async () => {
    const { send, run } = await openTab()
    for (let p = pages.shift(); p; p = pages.shift()) {
      const part = PART[p.name] ?? {}, width = part.w ?? 600
      await send('Emulation.setDeviceMetricsOverride', { ...WINDOW, deviceScaleFactor: WIDTH / width, mobile: false })
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: site + p.to })
      await rest(1200)
      await run(`document.querySelector('.boot-intro')?.click()`)
      await rest(2600)
      for (let i = 0; i < 40 && await run(`!!document.querySelector('main .skeleton') || !document.querySelector('main h1')`); i++) await rest(250)
      await rest(part.wait ?? 900)
      for (const theme of ['dark', 'light']) {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
        // drawn anew: moving groups of a drawing would keep the colours of the other theme in the picture
        if (theme === 'light') await run(`(() => { const m = document.querySelector('main'); m.style.display = 'none'; void m.offsetHeight; m.style.display = '' })()`)
        await rest(theme === 'light' ? 2000 : 0)
        const box = await run(`(() => { const r = document.querySelectorAll(${JSON.stringify(part.on ?? 'main .card')})[${part.n ?? 0}]?.getBoundingClientRect(); return r && [r.x + scrollX, r.y + scrollY] })()`)
        if (!box) { console.error(`${p.name}: nothing to photograph`); break }
        const clip = { x: box[0] + (part.x ?? 0), y: box[1] + (part.y ?? 0), width, height: width * HEIGHT / WIDTH, scale: 1 }
        await Bun.write(join(out, `${p.name}-${theme}.webp`), Buffer.from((await send('Page.captureScreenshot', { format: 'webp', quality: 84, clip })).data, 'base64'))
      }
    }
  }))
} finally {
  browser.kill()
  await browser.exited
  await rest(500)
  rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 })
}
process.exit()
