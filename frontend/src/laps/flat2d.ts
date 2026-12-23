// The same lap from above on a plain 2D canvas: the walls of light folded flat onto the ground, as wide as the speed. Riding along,
// the road is painted once, piece by piece, and the pieces move past; the whole lap and a frozen corner are one picture. Only the cars
// are placed anew every time, so it runs on devices that cannot draw the 3D version.
import { timeAt } from './lapMath'
import { EVERY, lane, lane as side, type Drawing, type Look, type Spot } from './look'
import { norm, rgb, sub, wallColour, type Mode, type Road, type V3 } from './road'

type P2 = [number, number]
const BG = [7, 8, 12]
/** A colour of a given strength on the dark ground, opaque so that nothing shows through twice. */
const mix = (c: V3, a: number, b = BG) => `rgb(${c.map((v, i) => Math.round(b[i] + (v * 255 - b[i]) * Math.min(1, a))).join(',')})`
const bright = (c: V3, k = .6): V3 => c.map(v => v * k + 1 - k) as V3

function car(c: CanvasRenderingContext2D, [x, y]: P2, turn: number, k: number, H: V3, al = 1, ghost = false) {
  const col = mix(H, 1), dark = ghost ? mix(H, .55) : '#0b0c11', light = mix(bright(H, .65), 1), dim = mix(H, .55)
  c.save(); c.translate(x, y); c.rotate(turn); c.scale(k, k); c.globalAlpha = al
  const R = (a: number, b: number, w: number, h: number, r: number, f: string) => { c.fillStyle = f; c.beginPath(); c.roundRect(a, b, w, h, r); c.fill() }, P = (p: P2[], f: string) => { c.fillStyle = f; c.beginPath(); p.forEach((q, i) => i ? c.lineTo(...q) : c.moveTo(...q)); c.closePath(); c.fill() }
  if (!ghost) { c.shadowColor = col; c.shadowBlur = 22 }
  for (const s of [-1, 1]) { R(1.4, s * .86 - .17, .72, .34, .1, dark); R(-2.1, s * .84 - .21, .76, .42, .1, dark); if (!ghost) { R(1.46, s * .86 + (s > 0 ? .09 : -.15), .6, .06, .02, '#ff3546'); R(-2.04, s * .84 + (s > 0 ? .13 : -.19), .62, .06, .02, '#ff3546') }
    P([[1.7, s * .2], [1.85, s * .72], [1.78, s * .72], [1.35, s * .22]], dark); P([[-1.6, s * .15], [-1.7, s * .7], [-1.78, s * .7], [-1.9, s * .12]], dark) }
  c.shadowBlur = 0; P([[-2.0, -.55], [.9, -.72], [1.2, -.3], [1.2, .3], [.9, .72], [-2.0, .55]], dark)
  for (const s of [-1, 1]) P([[.62, s * .3], [.6, s * .74], [.1, s * .8], [-.9, s * .62], [-1.6, s * .3], [-1.6, 0], [.4, 0]], s < 0 ? light : col)
  P([[2.75, -.07], [2.75, .07], [1.6, .2], [.5, .33], [-.4, .3], [-1.4, .16], [-2.3, .07], [-2.3, -.07], [-1.4, -.16], [-.4, -.3], [.5, -.33], [1.6, -.2]], col); P([[2.7, -.02], [1.5, -.12], [.6, -.16], [.6, -.04], [2.7, .02]], light)
  P([[2.78, -.98], [2.5, -.98], [2.36, -.3], [2.4, 0], [2.36, .3], [2.5, .98], [2.78, .98], [2.92, .2], [2.92, -.2]], col); R(2.42, -1, .42, .05, 0, dim); R(2.42, .95, .42, .05, 0, dim)
  R(-2.72, -.56, .5, 1.12, .04, col); R(-2.62, -.52, .12, 1.04, 0, dark); R(-2.75, -.6, .6, .06, 0, dim); R(-2.75, .54, .6, .06, 0, dim)
  R(-.35, -.2, .95, .4, .2, dark); if (!ghost) { c.fillStyle = '#f4f5f8'; c.beginPath(); c.arc(.02, 0, .15, 0, 7); c.fill() }
  c.strokeStyle = ghost ? dim : '#2b2e38'; c.lineWidth = .07; c.beginPath(); c.ellipse(.1, 0, .58, .3, 0, 0, 7); c.stroke(); P([[-.4, -.07], [-1.7, -.02], [-1.7, .02], [-.4, .07]], dark); c.restore()
}

/** A car with its glow as a picture, painted once per size and colour. */
class Sprites {
  private all = new Map<string, HTMLCanvasElement>()
  put(c: CanvasRenderingContext2D, [x, y]: P2, turn: number, k: number, H: V3, dpr: number) {
    const id = `${H} ${k} ${dpr}`, w = k * 7 + 60, h = k * 3 + 60; let img = this.all.get(id)
    if (!img) { if (this.all.size > 24) this.all.clear(); img = document.createElement('canvas'); img.width = Math.ceil(w * dpr); img.height = Math.ceil(h * dpr); const g = img.getContext('2d')!; g.scale(dpr, dpr); car(g, [w / 2, h / 2], 0, k, H); this.all.set(id, img) }
    c.save(); c.translate(x, y); c.rotate(turn); c.drawImage(img, -w / 2, -h / 2, w, h); c.restore()
  }
}

type View = { angle: number; zoom: number; centre: P2; on: P2; size?: P2 }
/** A piece of the road as two pictures, the light under the road, both around one point of the ground. */
type Piece = { centre: P2; size: P2; light: HTMLCanvasElement; road: HTMLCanvasElement }
const PIECE = 160
type Style = { half: number; out: number; band: number; step: number; soft: number; blade: number; edge: number; crest: number; road: number; from: number; to: number; dash?: boolean; kerbs?: boolean; one?: boolean; mode: Mode | 'pedals'; only?: 'light' | 'road' }

export class Flat2D implements Drawing {
  private x: CanvasRenderingContext2D
  private C: V3[]
  private w = 1; private h = 1; private k = 1
  private ang: number | null = null
  private sprites = new Sprites
  private pieces = new Map<string, Piece>()
  private still: { key: string; img: HTMLCanvasElement } | null = null
  private hits: { s: number; x: number; y: number }[] = []
  constructor(private canvas: HTMLCanvasElement, private road: Road, colours: string[]) { this.x = canvas.getContext('2d', { alpha: false })!; this.C = colours.map(rgb) }
  destroy() { this.still = null; this.pieces.clear() }
  resize(width: number, height: number, scale: number) { this.w = width; this.h = height; this.k = scale; this.canvas.width = Math.round(width * scale); this.canvas.height = Math.round(height * scale); this.still = null; this.pieces.clear() }

  private eye(v: View) {
    const { road } = this, [W, H] = v.size ?? [this.w, this.h], c = Math.cos(v.angle), s = Math.sin(v.angle), to = (p: readonly number[]): P2 => { const x = p[0] - v.centre[0], y = p[1] - v.centre[1]; return [v.on[0] * W + (x * c + y * s) * v.zoom, v.on[1] * H - (-x * s + y * c) * v.zoom] }
    const at = (d: number, y: number) => to(road.at(d, y).p)
    /** `ex` metres outwards from the road's edge, its direction smoothed so a band does not fold in a tight turn */
    const side = (d: number, y: number, ex: number, soft: number): P2 => { const F = road.at(d, y), f = norm(sub(road.at(d + soft).p, road.at(d - soft).p)), g = Math.sign(y); return to([F.p[0] + f[1] * ex * g, F.p[1] - f[0] * ex * g]) }
    const turn = (d: number) => { const a = at(d - 1, 0), b = at(d + 1, 0); return Math.atan2(b[1] - a[1], b[0] - a[0]) }
    return { to, at, side, turn }
  }

  private ground(c: CanvasRenderingContext2D, v: View, cell: number) {
    c.fillStyle = `rgb(${BG})`; c.fillRect(0, 0, this.w, this.h); c.strokeStyle = '#8fa4ff'; c.globalAlpha = .055; c.lineWidth = 1; c.beginPath()
    const d = cell * v.zoom, cs = Math.cos(v.angle), sn = Math.sin(v.angle), x0 = v.on[0] * this.w - (v.centre[0] * cs + v.centre[1] * sn) * v.zoom, y0 = v.on[1] * this.h + (-v.centre[0] * sn + v.centre[1] * cs) * v.zoom
    for (let x = ((x0 % d) + d) % d; x < this.w; x += d) { c.moveTo(x, 0); c.lineTo(x, this.h) } for (let y = ((y0 % d) + d) % d; y < this.h; y += d) { c.moveTo(0, y); c.lineTo(this.w, y) }
    c.stroke(); c.globalAlpha = 1
  }

  /** The road and its light between two points of the lap. */
  private strip(c: CanvasRenderingContext2D, v: View, o: Style) {
    const { road, C } = this, E = this.eye(v), S = [o.from]; for (let s = (Math.floor(o.from / o.step) + 1) * o.step; s < o.to; s += o.step) S.push(s); S.push(o.to)
    const N = S.length, h = o.half, lerp = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    /** runs of one colour, each reaching one point into the next */
    const runs = (key: (i: number) => string | null) => { const out: { a: number; b: number; key: string }[] = []; for (let i = 0; i < N - 1; i++) { const k = key(i), last = out.at(-1); if (k == null) continue; if (last && last.key === k && last.b === i) last.b = i + 1; else out.push({ a: i, b: i + 1, key: k }) } return out }
    const area = (A: P2[], B: P2[], a: number, b: number, fill: string) => { c.fillStyle = fill; c.beginPath(); for (let i = a; i <= b; i++) c.lineTo(A[i][0], A[i][1]); for (let i = b; i >= a; i--) c.lineTo(B[i][0], B[i][1]); c.closePath(); c.fill() }
    const line = (A: P2[], a: number, b: number) => { c.beginPath(); for (let i = a; i <= b; i++) c.lineTo(A[i][0], A[i][1]); c.stroke() }
    const col = (k: number, s: number) => wallColour(road, k, s, C[k])
    c.lineJoin = 'round'
    if (o.band && o.only !== 'road') for (let k = 0; k < C.length; k++) {
      const third = k === 2 && !o.one, y = (o.one ? -road.outside : k === 1 ? 1 : -1) * (h + o.out), shown = (i: number) => !o.one || road.won(S[i]) === k
      const wide = (s: number) => road.speed(k, Math.min(s, o.to === road.L ? road.L - 1 : s)) / 300 * o.band, I = S.map(s => E.side(s, y, 0, o.soft)), O = S.map(s => E.side(s, y, wide(s), o.soft))
      const cols = S.map(s => col(k, s)), R = runs(i => shown(i) ? cols[i].map(q => q.toFixed(2)).join() : null)
      if (!third) {
        const J = 14; for (let j = 0; j < J; j++) { const t = j / J, a = t < .6 ? .09 + t * .25 : .24 + (t - .6) * .85, L = I.map((p, i) => lerp(p, O[i], t)); for (const r of R) area(L, O, r.a, r.b, mix(cols[r.a], a)) }
        c.lineWidth = Math.max(1, o.edge * .5)
        // the blades of one colour in two strokes, the outer half stronger
        const every = Math.max(1, Math.round(o.blade / o.step)), blades = new Map<string, number[]>(); for (let i = 0; i < N; i++) if (!(Math.round(S[i] / o.step) % every) && shown(Math.min(i, N - 2))) { const c = mix(cols[i], .8), at = blades.get(c); if (at) at.push(i); else blades.set(c, [i]) }
        for (const [strong, at] of blades) for (const [a, b, colour] of [[0, .5, mix(cols[at[0]], .3)], [.5, 1, strong]] as const) { c.strokeStyle = colour; c.beginPath(); for (const i of at) { const p = lerp(I[i], O[i], a), q = lerp(I[i], O[i], b); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]) } c.stroke() }
      }
      c.lineCap = 'round'; c.globalCompositeOperation = 'lighter'
      for (const [w, a] of [[9, .05], [5, .08], [2.6, .14]]) { c.lineWidth = o.crest * w; for (const r of R) { c.strokeStyle = mix(cols[r.a], 1); c.globalAlpha = a * (third ? .5 : 1); line(O, r.a, r.b) } }
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.lineWidth = o.crest; for (const r of R) { c.strokeStyle = mix(bright(cols[r.a]), 1); line(O, r.a, r.b) } c.lineCap = 'butt'
    }
    if (o.only === 'light') return
    for (const k of [0, 1]) { const g = k ? 1 : -1, rows = o.mode === 'pedals' ? 1 : 6, edge = S.map(s => E.at(s, g * h)), mid = S.map(s => E.at(s, 0))
      const p = S.map(s => o.mode === 'pedals' ? road.pedal(Math.min(k, C.length - 1), s) : road.paint(k, s, o.mode, C)), R = runs(i => p[i][0].map(q => q.toFixed(2)).join() + p[i][1].toFixed(2))
      for (let j = 0; j < rows; j++) { const t = j / rows, A = edge.map((q, i) => lerp(q, mid[i], t)); for (const r of R) { const [q, v0] = p[r.a]; area(A, mid, r.a, r.b, mix(q, o.mode === 'pedals' ? v0 * 1.35 : o.road * v0 * (o.mode === 'faster' ? 1 - .72 * t : 1 - .3 * t), [15, 16, 22])) } } }
    c.lineWidth = o.edge; c.strokeStyle = '#eef0f6'; for (const y of [-h, h]) line(S.map(s => E.at(s, y)), 0, N - 1)
    if (o.dash) { c.lineWidth = o.edge * .8; c.strokeStyle = '#ffffff66'; c.beginPath(); for (let s = Math.ceil(o.from / 9) * 9; s < o.to; s += 9) { c.moveTo(...E.at(s, 0)); c.lineTo(...E.at(s + 4.6, 0)) } c.stroke() }
    // kerbs on the inside of a turn
    if (o.kerbs) for (const { d } of road.turns) { if (d < o.from || d >= o.to) continue; const a = road.at(d - 15).f, b = road.at(d + 15).f, z = a[0] * b[1] - a[1] * b[0]; if (Math.abs(z) < .12) continue
      c.lineWidth = o.edge * 3; for (let j = -4; j < 4; j++) { c.strokeStyle = j % 2 ? '#e9ebf2' : '#e2243b'; c.beginPath(); for (let q = 0; q <= 4; q++) c.lineTo(...E.at(d + j * 4 + q, (z > 0 ? -1 : 1) * (h + .5))); c.stroke() } }
  }

  frame(o: Look): Spot[] { const c = this.x; c.setTransform(this.k, 0, 0, this.k, 0, 0); if (o.cam !== 'ride' && o.cam !== 'ghost') this.ang = null; return o.cam === 'ride' || o.cam === 'ghost' ? this.ride(o) : o.cam === 'whole' ? this.whole(o) : this.corner(o) }

  private ride(o: Look): Spot[] {
    const { road, C, w, h, x: c } = this, s = o.at[o.follow], n = C.length, ghost = (k: number) => o.cam === 'ghost' && k !== o.follow, lane = (k: number, n: number) => o.cam === 'ghost' ? 0 : side(k, n), small = w < 700, zoom = small ? 2.1 : Math.max(2.6, Math.min(4.2, w / 395)), half = Math.max(7, Math.min(12.5, road.tight * .8))
    // the road ahead points to the right; the direction follows a tight turn with a little delay
    const f = sub(road.at(s + 70).p, road.at(s - 40).p), want = Math.atan2(f[1], f[0]), d = this.ang == null ? 0 : ((want - this.ang + 3 * Math.PI) % (2 * Math.PI)) - Math.PI
    this.ang = this.ang == null || Math.abs(d) > 1.2 ? want : this.ang + d * .12
    const v: View = { angle: this.ang, zoom, centre: [road.at(s).p[0], road.at(s).p[1]], on: small ? [.3, .46] : [.36, .5] }, E = this.eye(v)
    this.ground(c, v, 50)
    const look = { half, out: 1.6, band: small ? 40 : Math.min(47, h * .21 / zoom), step: 4, soft: 30, blade: 8, edge: small ? 1.8 : 2.6, crest: small ? 2 : 3, road: .5, dash: true, kerbs: true, mode: o.mode }
    const last = Math.ceil(road.L / PIECE), first = Math.floor((s - w * v.on[0] / zoom - 40) / PIECE), end = Math.floor((s + w * (1 - v.on[0]) / zoom + 330) / PIECE), list = Array.from({ length: end - first + 1 }, (_, i) => this.piece(((first + i) % last + last) % last, zoom, look, 10 + end - first)), show = [...new Set(list)].filter(p => { const [x, y] = E.to(p.centre), m = Math.hypot(...p.size) / 2; return x > -m && x < w + m && y > -m && y < h + m })
    for (const layer of ['light', 'road'] as const) for (const p of show) { const [x, y] = E.to(p.centre); c.save(); c.translate(x, y); c.rotate(v.angle); c.drawImage(p[layer], -p.size[0] / 2, -p.size[1] / 2, p.size[0], p.size[1]); c.restore() }
    const at = o.at.map((q, k) => E.at(q, lane(k, n) * half)), size = (n > 2 ? 2.9 : 4.3) * half / 12.5
    at.forEach((_, k) => { c.strokeStyle = mix(C[k], 1); c.lineWidth = Math.max(1.5, zoom * .5); for (let q = 0; q < 70; q += 5) { c.globalAlpha = .7 * (1 - q / 70); c.beginPath(); for (const e of [-.8, .8]) { c.moveTo(...E.at(o.at[k] - q, lane(k, n) * half + e * size)); c.lineTo(...E.at(o.at[k] - q - 5, lane(k, n) * half + e * size)) } c.stroke() } }); c.globalAlpha = 1
    // a ghost is see-through and lies under the car the reader follows
    at.map((p, k) => ({ p, k })).sort((a, b) => +ghost(b.k) - +ghost(a.k)).forEach(({ p, k }) => { c.globalAlpha = ghost(k) ? .45 : 1; this.sprites.put(c, p, E.turn(o.at[k]), size * zoom, C[k], this.k) }); c.globalAlpha = 1; this.hits = []
    const inside = ([x, y]: P2, m = 0) => x > -m && x < w + m && y > -m && y < h + m, next = road.turns.findIndex(t => t.d > s)
    // of three cars the middle one has its name in front of it: over it is another car
    return [...at.map((p, k) => { const ahead = n > 2 && k === 1 && !small; return { id: 'car' + k, x: p[0] + (ahead ? size * zoom * 3 + 34 : 0), y: p[1] + (ahead ? 34 : 0), on: inside(p) } }),
      ...road.turns.map((t, i) => { const p = E.side(t.d, -half, 58, 30); return { id: 'turn' + i, x: Math.min(w - 64, p[0]), y: Math.max(116, Math.min(h - 40, p[1])), on: t.d > s + 20 && inside(E.at(t.d, 0)) } }),
      ...(road.turns[next]?.laps ?? []).map((q, k) => { const p = q.brake == null ? null : E.side(q.brake, (k === 1 ? 1 : -1) * (half + 1.6), 50, 30); return { id: 'brake' + k, x: p?.[0] ?? 0, y: p?.[1] ?? 0, on: !!p && k < 2 && q.brake! > s - 10 && inside(p, 20) } })]
  }

  /** One piece of the road of the ride, painted when it is first needed; the ones longest not used are let go. */
  private piece(i: number, zoom: number, look: Omit<Style, 'from' | 'to'>, keep: number): Piece {
    const id = `${i} ${look.mode} ${zoom}`, had = this.pieces.get(id); if (had) { this.pieces.delete(id); this.pieces.set(id, had); return had }
    const { road } = this, from = i * PIECE, to = Math.min(road.L, from + PIECE + 1), P = Array.from({ length: 33 }, (_, q) => road.at(from + (to - from) * q / 32).p), x = P.map(p => p[0]), y = P.map(p => p[1]), room = look.half + look.out + look.band + 22
    const size: P2 = [(Math.max(...x) - Math.min(...x) + 2 * room) * zoom, (Math.max(...y) - Math.min(...y) + 2 * room) * zoom], centre: P2 = [(Math.max(...x) + Math.min(...x)) / 2, (Math.max(...y) + Math.min(...y)) / 2], v: View = { angle: 0, zoom, centre, on: [.5, .5], size }
    const draw = (only: 'light' | 'road') => { const cv = document.createElement('canvas'); cv.width = Math.ceil(size[0] * this.k); cv.height = Math.ceil(size[1] * this.k); const g = cv.getContext('2d')!; g.scale(this.k, this.k); this.strip(g, v, { ...look, from, to, only }); return cv }
    const made = { centre, size, light: draw('light'), road: draw('road') }; this.pieces.set(id, made); while (this.pieces.size > keep) this.pieces.delete(this.pieces.keys().next().value!)
    return made
  }

  /** The still picture of a view, painted once with its glow. */
  private keep(key: string, make: (c: CanvasRenderingContext2D) => void) {
    const id = `${key} ${this.canvas.width} ${this.canvas.height}`
    if (this.still?.key !== id) {
      const one = document.createElement('canvas'), two = document.createElement('canvas'); one.width = two.width = this.canvas.width; one.height = two.height = this.canvas.height
      const a = one.getContext('2d')!, b = two.getContext('2d')!; a.scale(this.k, this.k); make(a); b.drawImage(one, 0, 0); b.globalCompositeOperation = 'lighter'
      for (const [f, q, al] of [['contrast(1.4) brightness(.8)', 6, .45], ['contrast(1.6) brightness(.8)', 24, .3]] as const) { b.filter = `${f} blur(${q * this.k}px)`; b.globalAlpha = al; b.drawImage(one, 0, 0) }
      this.still = { key: id, img: two }
    }
    const c = this.x; c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(this.still.img, 0, 0); c.restore()
  }
  /** As close as shows all points inside a part of the screen (shares of its size: left, right, top, bottom). */
  private fit(points: readonly (readonly number[])[], angle: number, [l, r, t, b]: number[]): View {
    const c = Math.cos(angle), s = Math.sin(angle), q = points.map(p => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]), X = q.map(p => p[0]), Y = q.map(p => p[1]), x = [Math.min(...X), Math.max(...X)], y = [Math.min(...Y), Math.max(...Y)], u = (x[0] + x[1]) / 2, v = (y[0] + y[1]) / 2
    return { angle, zoom: Math.min((r - l) * this.w / (x[1] - x[0]), (b - t) * this.h / (y[1] - y[0])), centre: [u * c - v * s, u * s + v * c], on: [(l + r) / 2, (t + b) / 2] }
  }

  private whole(o: Look): Spot[] {
    const { road, C, x: c } = this, r = road.size, small = this.w < 700, half = r / (small ? 60 : 92), out = r / 300, band = r * .125, angle = (small ? road.long - Math.PI / 2 : 0) - o.yaw * Math.PI / 180
    const rim = Array.from({ length: 160 }, (_, i) => { const s = i / 160 * road.L, F = road.at(s), f = norm(sub(road.at(s + 70).p, road.at(s - 70).p)), g = -road.outside; return [F.p[0] + f[1] * band * 1.15 * g, F.p[1] - f[0] * band * 1.15 * g] })
    const v = this.fit(rim, angle, small ? [.08, .92, .24, .8] : [.2, .8, .15, .95]), E = this.eye(v)
    this.keep(`whole ${o.mode} ${o.yaw}`, a => { this.ground(a, v, r / 6); this.strip(a, v, { half, out, band, step: road.L / 1150, soft: 70, blade: road.L / 290, edge: 1.1, crest: 2.2, road: .85, from: 0, to: road.L, one: true, mode: o.mode }) })
    const at = o.at.map((s, k) => E.at(s, lane(k, C.length) * half)); at.forEach((p, k) => this.sprites.put(c, p, E.turn(o.at[k]), Math.max(5, r / 46 * v.zoom), C[k], this.k))
    this.hits = Array.from({ length: 240 }, (_, i) => { const s = i / 240 * road.L, p = E.at(s, 0); return { s, x: p[0], y: p[1] } })
    return [...at.map((p, k) => ({ id: 'car' + k, x: p[0], y: p[1], on: true })), ...road.turns.map((t, i) => { const p = E.side(t.d, -road.outside * (half + out), road.speed(t.who, t.d) / 300 * band + r * .045, 70); return { id: 'turn' + i, x: p[0], y: p[1] + 10, on: true } })]
  }

  private corner(o: Look): Spot[] {
    const { road, C, x: c } = this, T = road.turns[o.turn], w = road.corner(o.turn), n = C.length, half = 8, small = this.w < 700, size = n > 2 ? 1.3 : 1.7
    // the turn points to the right, the way in comes from the top
    const A = road.at(w.from).p, B = road.at(w.to).p, apex = road.at(T.d).p; let q: V3 = [apex[0] - (A[0] + B[0]) / 2, apex[1] - (A[1] + B[1]) / 2, 0]; if (Math.hypot(...q) < 12) q = [B[0] - A[0], B[1] - A[1], 0]
    let angle = Math.atan2(q[1], q[0]); const up = -(A[0] - B[0]) * Math.sin(angle) + (A[1] - B[1]) * Math.cos(angle); if (up < 0) angle += Math.PI
    const pts = Array.from({ length: 40 }, (_, i) => road.at(w.from + (w.to - w.from) * i / 39).p), room = small ? [.12, .88, .27, .58] : [.12, .8, .28, .86]
    // a long sweep lies across the window instead, where there is much more room for it
    if (this.fit(pts, angle + Math.PI / 2, room).zoom > this.fit(pts, angle, room).zoom * 1.35) angle += Math.PI / 2
    const v = this.fit(pts, angle - o.yaw * Math.PI / 180, room); v.zoom = Math.min(v.zoom, 6.5); const E = this.eye(v), t0 = timeAt(road.laps[0], T.d), mode = o.pedals ? 'pedals' : o.mode
    this.keep(`corner ${o.turn} ${mode} ${o.yaw}`, a => { this.ground(a, v, 25); this.strip(a, v, { half, out: 0, band: 0, step: 1, soft: 10, blade: 10, edge: 2.4, crest: 2, road: .7, ...w, kerbs: true, mode })
      for (let i = -30; i <= 30; i++) road.together(o.turn, t0 + i * EVERY).forEach((s, k) => { if (s > w.from + 5 && s < w.to - 5) car(a, E.at(s, lane(k, n) * half), E.turn(s), size * v.zoom, bright(C[k], .8), .8, true) }) })
    const at = o.at.map((s, k) => E.at(s, lane(k, n) * half)), here = (k: number) => o.at[k] >= w.from + 3 && o.at[k] <= w.to - 3
    at.forEach((p, k) => { if (here(k)) this.sprites.put(c, p, E.turn(o.at[k]), size * 1.15 * v.zoom, C[k], this.k) })
    this.hits = Array.from({ length: 60 }, (_, i) => { const s = w.from + (w.to - w.from) * i / 59, p = E.at(s, 0); return { s, x: p[0], y: p[1] } })
    return [...at.map((p, k) => ({ id: 'car' + k, x: p[0], y: p[1], on: here(k) })), ...T.laps.map((b, k) => { const p = E.at(b.brake ?? T.d, k === 1 ? 10 : -10); return { id: 'brake' + k, x: p[0], y: p[1], on: b.brake != null && b.brake > w.from } })]
  }
  near(x: number, y: number) { let best = null as number | null, d = 26; for (const h of this.hits) { const q = Math.hypot(h.x - x, h.y - y); if (q < d) { d = q; best = h.s } } return best }
}
