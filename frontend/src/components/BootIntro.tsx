import { useEffect, useLayoutEffect, useRef } from 'react'
import { EMBER, LINES, OUTER, SECTORS, SLOWEST_SHARE, TIME, arc, tick } from '../brand/signature'
import { Wordmark } from '../brand/SignatureMark'

/* The boot (2.5 s): the bezel's three sector arcs fly in and close; a light drives the Suzuka pole lap at the lap's own
   speed profile, signing the outer line and lighting the slowest corner; the nine inner lines fly in from all round
   the screen and nest; the name reveals; mark and name glide into the top bar; the page rises in behind.
   Plays on the first page load of a browser session only: never on a reload, never while another tab of the site is
   open (each open tab keeps a heartbeat in localStorage), never on in-app navigation. A click or key skips it. */

const ALIVE = 'f1stratagem.alive'
const BEAT = 2000, STALE = 6000

// decided once per page load, before this tab writes its own heartbeat
const showIntro = (() => {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    const last = Number(localStorage.getItem(ALIVE) || 0)
    return nav?.type !== 'reload' && Date.now() - last > STALE
  } catch { return false }
})()
export const shouldShowIntro = () => showIntro
// every open tab marks the site alive, so a second tab never plays the boot
const beat = () => { try { localStorage.setItem(ALIVE, String(Date.now())) } catch { /* storage blocked */ } }
beat()
window.setInterval(beat, BEAT)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') beat() })

const DUR = 2500
/** When the page starts to rise in behind the boot (ms). */
export const REVEAL_AT = 1850
const T = {
  arcs: [0, 280], ticks: [250, 330], enter: [250, 350], lap: [350, 1000], carOut: [1000, 1060], inner: [960, 1340],
  hub: [1270, 1380], flash: [1330, 1520], f1: [1360, 1480], rule: [1400, 1500], name: [1430, 1720], sweep: [1460, 1720],
  glide: [1720, 2150], bgOut: [1800, 2200],
} as const
const n = OUTER.length
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const prog = (t: number, [a, b]: readonly number[]) => clamp((t - a) / (b - a))
const out3 = (x: number) => 1 - Math.pow(1 - x, 3)
const inOut3 = (x: number) => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
const back = (x: number) => 1 + 2.4 * Math.pow(x - 1, 3) + 1.4 * Math.pow(x - 1, 2)

export function BootIntro({ onReveal, onFinish }: { onReveal: () => void; onFinish: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  const mark = useRef<SVGSVGElement>(null)
  const name = useRef<HTMLDivElement>(null)

  // the top-bar logo stays hidden until the boot's copy lands on it
  useLayoutEffect(() => {
    document.documentElement.dataset.boot = ''
    return () => { delete document.documentElement.dataset.boot }
  }, [])

  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const el = root.current!, svg = mark.current!, nm = name.current!
    const q = <E extends Element>(s: string) => Array.from(el.querySelectorAll<E>(s))
    const bg = el.querySelector<HTMLElement>('.boot-bg')!
    const arcs = q<SVGPathElement>('.boot-arc'), ticks = q<SVGLineElement>('.boot-tick'), inner = q<SVGPathElement>('.boot-inner')
    const outer = el.querySelector<SVGPathElement>('.boot-outer')!, trail = el.querySelector<SVGPathElement>('.boot-trail')!
    const car = q<SVGCircleElement>('.boot-car'), hub = el.querySelector<SVGCircleElement>('.boot-hub')!
    const ember = el.querySelector<SVGCircleElement>('.boot-ember')!, emberGlow = el.querySelector<SVGCircleElement>('.boot-ember-glow')!
    const flash = el.querySelector<SVGCircleElement>('.boot-flash')!
    const [f1, rule, word] = Array.from(nm.querySelector('.wordmark')!.children) as HTMLElement[]
    const sweep = nm.querySelector<HTMLElement>('.boot-sweep')!

    // where things start (centre) and end (the top-bar logo)
    const L = { S: 0, ax: 0, ay: 0, nx: 0, ny: 0, nw: 0, nh: 0, D: 0, bm: new DOMRect(), bw: new DOMRect() }
    function layout() {
      const vw = innerWidth, vh = innerHeight, S = Math.min(250, vw * .5)
      L.S = S; L.ax = vw / 2 - S / 2; L.ay = vh / 2 - S / 2 - S * .18
      svg.style.width = svg.style.height = S + 'px'
      nm.style.fontSize = S / 10 + 'px'
      word.style.letterSpacing = ''; word.style.marginRight = ''
      nm.style.transform = ''
      L.nw = nm.offsetWidth; L.nh = nm.offsetHeight; L.nx = vw / 2 - L.nw / 2; L.ny = L.ay + S * 1.17
      L.D = (Math.hypot(vw, vh) / 2 + 120) * 100 / S
      const brand = document.querySelector('.masthead .brand')
      L.bm = brand?.querySelector('svg')?.getBoundingClientRect() ?? new DOMRect(24, 20, 34, 34)
      L.bw = brand?.querySelector('.wordmark')?.getBoundingClientRect() ?? new DOMRect(70, 30, 150, 14)
    }

    const set = (e: Element, k: string, v: string | number) => e.setAttribute(k, String(v))
    function frame(t: number) {
      const D = L.D
      // 1 · the bezel: three sector arcs fly in from three sides and close; the ticks click in
      arcs.forEach((a, j) => {
        const p = out3(prog(t, [T.arcs[0] + j * 35, T.arcs[1]])), m = (SECTORS[j] + 60) * Math.PI / 180, d = D * (1 - p)
        set(a, 'transform', `translate(${Math.cos(m) * d} ${Math.sin(m) * d}) rotate(${(1 - p) * (j === 1 ? 70 : -70)} 50 50)`)
        set(a, 'opacity', p > 0 ? 1 : 0)
      })
      ticks.forEach((k, j) => {
        const p = back(prog(t, [T.ticks[0] + j * 20, T.ticks[1] + j * 20]))
        set(k, 'transform', `translate(50 50) scale(${p}) translate(-50 -50)`); set(k, 'opacity', p > 0 ? 1 : 0)
      })
      // 2 · the lap: the light comes in along a straight, then drives the lap at its real speed profile
      const start = OUTER[0]
      let cx: number, cy: number, idx = -1
      if (t < T.enter[1]) { const p = prog(t, T.enter); cx = start[0] - D * .9 * (1 - p); cy = start[1] }
      else {
        const tt = prog(t, T.lap) * TIME[n]
        let a = 0, b = n
        while (a < b) { const m = (a + b) >> 1; if (TIME[m + 1] < tt) a = m + 1; else b = m }
        idx = Math.min(a, n - 1)
        const span = TIME[idx + 1] - TIME[idx], fr = span > 0 ? clamp((tt - TIME[idx]) / span) : 0
        const p1 = OUTER[idx], p2 = OUTER[(idx + 1) % n]
        cx = p1[0] + (p2[0] - p1[0]) * fr; cy = p1[1] + (p2[1] - p1[1]) * fr
      }
      const carOp = t < T.enter[0] ? 0 : 1 - prog(t, T.carOut)
      car.forEach(c => { set(c, 'cx', cx); set(c, 'cy', cy); set(c, 'opacity', carOp * (c.classList.contains('boot-glow') ? .8 : 1)) })
      if (t >= T.lap[1]) { set(outer, 'd', LINES[9]); set(trail, 'd', '') }
      else if (idx >= 0) {
        let d = `M${OUTER[0][0]} ${OUTER[0][1]}`
        for (let i = 1; i <= idx; i++) d += ` L${OUTER[i][0].toFixed(2)} ${OUTER[i][1].toFixed(2)}`
        set(outer, 'd', `${d} L${cx} ${cy}`)
        const from = Math.max(0, idx - 26)
        let tr = `M${OUTER[from][0]} ${OUTER[from][1]}`
        for (let i = from + 1; i <= idx; i++) tr += ` L${OUTER[i][0]} ${OUTER[i][1]}`
        set(trail, 'd', `${tr} L${cx} ${cy}`)
      } else {
        set(outer, 'd', '')
        set(trail, 'd', t >= T.enter[0] ? `M${Math.max(start[0] - D * .9, cx - 30)} ${cy} L${cx} ${cy}` : '')
      }
      // the slowest corner lights as the light passes it
      const tMin = T.lap[0] + SLOWEST_SHARE * (T.lap[1] - T.lap[0]), pe = prog(t, [tMin, tMin + 160]), lit = t >= tMin
      set(ember, 'opacity', lit ? 1 : 0)
      set(ember, 'transform', `translate(${EMBER[0]} ${EMBER[1]}) scale(${1 + .8 * (1 - out3(pe)) * (lit ? 1 : 0)}) translate(${-EMBER[0]} ${-EMBER[1]})`)
      set(emberGlow, 'opacity', lit ? .35 * (1 - pe) : 0)
      // 3 · the engraving: nine lines fly in from all round the screen and nest inward; the hub lands; one soft flash
      inner.forEach((e, k) => {
        const o = 8 - k, p = out3(prog(t, [T.inner[0] + o * 28, T.inner[0] + o * 28 + 230])), ang = (o * 137.5 + 35) * Math.PI / 180, d = D * (1 - p)
        set(e, 'transform', `translate(${Math.cos(ang) * d} ${Math.sin(ang) * d}) rotate(${(1 - p) * (o % 2 ? -80 : 80)} 50 50)`)
        set(e, 'opacity', p > 0 ? 1 : 0)
      })
      const ph = prog(t, T.hub)
      set(hub, 'transform', `translate(50 50) scale(${t < T.hub[0] ? 0 : 1 + 1.4 * (1 - out3(ph))}) translate(-50 -50)`)
      set(flash, 'opacity', Math.sin(Math.PI * prog(t, T.flash)) * .55)
      // 4 · the name: F1, the rule, STRATAGEM spreading from tight to wide under a sweep of light
      const p1 = out3(prog(t, T.f1))
      f1.style.opacity = String(p1); f1.style.transform = `translateY(${(1 - p1) * 8}px)`
      rule.style.transform = `scaleY(${out3(prog(t, T.rule))})`
      const pn = out3(prog(t, T.name)), ls = .04 + .38 * pn
      word.style.opacity = String(Math.min(1, pn * 2.2)); word.style.letterSpacing = ls + 'em'; word.style.marginRight = -ls + 'em'
      const ps = prog(t, T.sweep)
      sweep.style.left = -30 + ps * 130 + '%'; sweep.style.opacity = ps > 0 && ps < 1 ? '1' : '0'
      // 5 · to the top bar; the background clears and the page rises in behind
      const g = inOut3(prog(t, T.glide)), ms = L.bm.width / L.S
      svg.style.transform = `translate(${L.ax + (L.bm.left - L.ax) * g}px, ${L.ay + (L.bm.top - L.ay) * g}px) scale(${1 + (ms - 1) * g})`
      const ws = L.bw.width / L.nw
      nm.style.left = (g > 0 ? L.nx : innerWidth / 2 - nm.offsetWidth / 2) + 'px'
      nm.style.top = L.ny + 'px'
      nm.style.transform = g > 0 ? `translate(${(L.bw.left - L.nx) * g}px, ${(L.bw.top + L.bw.height / 2 - (L.ny + L.nh * ws / 2)) * g}px) scale(${1 + (ws - 1) * g})` : ''
      bg.style.opacity = String(1 - out3(prog(t, T.bgOut)))
    }

    let raf = 0, done = false, revealed = false
    const timers: number[] = []
    const reveal = () => { if (!revealed) { revealed = true; onReveal() } }
    const finish = () => { if (done) return; done = true; cancelAnimationFrame(raf); reveal(); onFinish() }
    const skip = (event: Event) => { event.preventDefault(); event.stopPropagation(); finish() }
    window.addEventListener('pointerdown', skip, true)
    window.addEventListener('keydown', skip, true)

    if (reduced) {
      // a short fade instead of the motion
      el.classList.add('boot-reduced')
      reveal()
      timers.push(window.setTimeout(finish, 450))
    } else {
      layout()
      const t0 = performance.now()
      const step = (now: number) => {
        const t = now - t0
        if (t >= REVEAL_AT) reveal()
        if (t >= DUR) { finish(); return }
        frame(t)
        raf = requestAnimationFrame(step)
      }
      frame(0)
      raf = requestAnimationFrame(step)
      // the rest of the page may still settle (fonts, data): keep the landing spot current
      const onResize = () => layout()
      window.addEventListener('resize', onResize)
      timers.push(window.setTimeout(layout, 600), window.setTimeout(layout, 1600))
      timers.push(window.setTimeout(finish, DUR + 1500)) // backstop if frames are throttled
      return () => {
        cancelAnimationFrame(raf); timers.forEach(clearTimeout)
        window.removeEventListener('resize', onResize)
        window.removeEventListener('pointerdown', skip, true); window.removeEventListener('keydown', skip, true)
      }
    }
    return () => {
      timers.forEach(clearTimeout)
      window.removeEventListener('pointerdown', skip, true); window.removeEventListener('keydown', skip, true)
    }
  }, [onReveal, onFinish])

  return (
    <div className="boot-intro" ref={root} aria-hidden="true">
      <div className="boot-bg" />
      <svg className="boot-mark" ref={mark} viewBox="0 0 100 100">
        <defs>
          <radialGradient id="boot-flash"><stop offset="0" stopColor="var(--sig-ink)" stopOpacity=".55" /><stop offset="1" stopColor="var(--sig-ink)" stopOpacity="0" /></radialGradient>
          <radialGradient id="boot-glow"><stop offset="0" stopColor="var(--sig-light)" /><stop offset=".35" stopColor="var(--sig-light)" stopOpacity=".5" /><stop offset="1" stopColor="var(--sig-light)" stopOpacity="0" /></radialGradient>
        </defs>
        {SECTORS.map((d, j) => <path key={d} className="boot-arc" d={arc(d + 2.2, SECTORS[(j + 1) % 3] + (j === 2 ? 360 : 0) - 2.2)}
          fill="none" stroke="var(--sig-ink)" strokeOpacity=".3" strokeWidth=".6" opacity="0" />)}
        {SECTORS.map(d => <line key={d} className="boot-tick" {...tick(d)} stroke="var(--sig-ink)" strokeWidth="1.4" opacity="0" />)}
        {LINES.slice(0, 9).map((d, k) => <path key={k} className="boot-inner" d={d} fill="none" stroke="var(--sig-ink)"
          strokeWidth=".55" strokeOpacity={.42 + k * .05} opacity="0" />)}
        <path className="boot-outer" fill="none" stroke="var(--sig-ink)" strokeWidth="1.5" strokeLinejoin="round" />
        <circle className="boot-hub" cx="50" cy="50" r="3.2" fill="var(--sig-ink)" />
        <circle className="boot-ember-glow" cx={EMBER[0]} cy={EMBER[1]} r="7" fill="var(--sig-ember)" opacity="0" />
        <circle className="boot-ember" cx={EMBER[0]} cy={EMBER[1]} r="3.1" fill="var(--sig-ember)" opacity="0" />
        <path className="boot-trail" fill="none" stroke="var(--sig-light)" strokeWidth="2.4" strokeLinecap="round" strokeOpacity=".55" />
        <circle className="boot-car boot-glow" r="7" fill="url(#boot-glow)" opacity="0" />
        <circle className="boot-car" r="1.9" fill="var(--sig-light)" opacity="0" />
        <circle className="boot-flash" cx="50" cy="50" r="58" fill="url(#boot-flash)" opacity="0" />
      </svg>
      <div className="boot-name" ref={name}><Wordmark /><i className="boot-sweep" /></div>
    </div>
  )
}
