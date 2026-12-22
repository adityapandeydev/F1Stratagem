// The lap in 3D with WebGL: the road with its real height, a wall of light for each of the first two laps as high as the speed,
// cars out of lofted shapes, and a glow. Everything that stands still is built once; a frame moves the cars and the camera.
import { timeAt } from './lapMath'
import { EVERY, lane, type Drawing, type Look, type Spot } from './look'
import { add, cross, dot, norm, rgb, sub, wallColour, type Frame, type Mode, type Road, type V3 } from './road'

/** Triangles or lines in one growing array: place, direction, colour, strength, own light. */
class Mesh {
  a = new Float32Array(1 << 16); n = 0
  v(p: V3, d: V3, c: V3, al = 1, e = 0) {
    if (this.n + 11 > this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b }
    const a = this.a; let n = this.n
    a[n++] = p[0]; a[n++] = p[1]; a[n++] = p[2]; a[n++] = d[0]; a[n++] = d[1]; a[n++] = d[2]; a[n++] = c[0]; a[n++] = c[1]; a[n++] = c[2]; a[n++] = al; a[n++] = e; this.n = n
  }
  quad(a: V3, b: V3, c: V3, d: V3, col: V3, [w, x, y, z]: number[] = ONE) { const v = (p: V3, al: number) => this.v(p, UP, col, al, 1); v(a, w); v(b, x); v(c, y); v(a, w); v(c, y); v(d, z) }
  line(a: V3, b: V3, c: V3, al: number) { this.v(a, UP, c, al, 1); this.v(b, UP, c, al, 1) }
}
const ONE = [1, 1, 1, 1], UP: V3 = [0, 0, 1], WHITE: V3 = [1, 1, 1], ASPHALT: V3 = [.05, .055, .075], GRID: V3 = [.35, .42, .7]
const all = (v: number) => [v, v, v, v]
const lift = (p: V3, z: number): V3 => [p[0], p[1], p[2] + z]
const bright = (c: V3, k = .7): V3 => c.map(v => v * k + 1 - k) as V3

/** A Formula 1 car out of lofted shapes: x forwards, y left, z up, in metres. */
function car(paint: V3): Mesh {
  const M = new Mesh(), K = 20, dark: V3 = [.07, .075, .09], carbon: V3 = [.11, .115, .13], tyre: V3 = [.95, .16, .2]
  const tri = (a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, col: V3, e = 0) => { M.v(a, na, col, 1, e); M.v(b, nb, col, 1, e); M.v(c, nc, col, 1, e) }
  const loft = (S: number[][], col: V3, pw = 2.6) => {
    const R = S.map(([x, y, z, w, h]) => Array.from({ length: K }, (_, i): V3 => { const t = i / K * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t), q = 2 / pw; return [x, y + Math.sign(c) * Math.abs(c) ** q * w, z + Math.sign(s) * Math.abs(s) ** q * h] }))
    const nr = (j: number, i: number) => norm(cross(sub(R[Math.min(R.length - 1, j + 1)][i], R[Math.max(0, j - 1)][i]), sub(R[j][(i + K - 1) % K], R[j][(i + 1) % K])))
    for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < K; i++) { const k = (i + 1) % K, a = R[j][i], b = R[j + 1][i], c = R[j + 1][k], d = R[j][k]; tri(a, b, c, nr(j, i), nr(j + 1, i), nr(j + 1, k), col); tri(a, c, d, nr(j, i), nr(j + 1, k), nr(j, k), col) }
    for (const [j, s] of [[0, -1], [R.length - 1, 1]]) { const [x, y, z] = S[j], n: V3 = [s, 0, 0]; for (let i = 0; i < K; i++) tri([x, y, z], R[j][i], R[j][(i + 1) % K], n, n, n, col) }
  }
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, col: V3, e = 0) => { const q = (a: V3, b: V3, c: V3, d: V3, n: V3) => { tri(a, b, c, n, n, n, col, e); tri(a, c, d, n, n, n, col, e) }
    q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]); q([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1]); q([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [-1, 0, 0])
    q([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]); q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]); q([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]) }
  const tube = (a: V3, b: V3, r: number) => { const c = (i: number): V3 => { const t = i / 8 * 2 * Math.PI; return [0, Math.cos(t) * r, Math.sin(t) * r] }
    for (let i = 0; i < 8; i++) { const o = c(i), q = c(i + 1), A = add(a, o), B = add(b, o), C = add(b, q), D = add(a, q), n = norm(o), m = norm(q); tri(A, B, C, n, n, m, carbon); tri(A, C, D, n, m, m, carbon) } }
  box(-2.0, 1.5, -.78, .78, .05, .11, dark)
  loft([[-2.25, 0, .36, .07, .12], [-1.6, 0, .46, .13, .26], [-.9, 0, .56, .22, .42], [-.35, 0, .6, .27, .46], [-.05, 0, .44, .33, .31], [.55, 0, .42, .31, .27], [1.2, 0, .4, .23, .2], [2.0, 0, .32, .15, .13], [2.75, 0, .22, .09, .07]], paint)
  for (const y of [-1, 1]) { loft([[.62, y * .56, .42, .2, .17], [.2, y * .58, .38, .24, .22], [-.6, y * .5, .32, .2, .19], [-1.5, y * .3, .25, .12, .13]], paint, 3.4); box(.6, .66, y * .56 - .14, y * .56 + .14, .32, .52, dark) }
  loft([[-.62, 0, 1.02, .1, .09], [-.3, 0, 1.03, .11, .1]], dark); loft([[-.05, 0, .78, .08, .08], [.07, 0, .8, .14, .15], [.22, 0, .79, .13, .13], [.32, 0, .76, .06, .07]], [.95, .95, .97], 2)
  const halo = Array.from({ length: 11 }, (_, i): V3 => { const t = -Math.PI / 2 + i / 10 * Math.PI; return [-.25 + Math.cos(t) * .95, Math.sin(t) * .33, .93] })
  for (let i = 0; i < 10; i++) tube(halo[i], halo[i + 1], .035)
  tube([.7, 0, .92], [1.0, 0, .6], .03)
  box(2.45, 2.72, -.95, .95, .1, .14, paint); box(2.28, 2.46, -.93, .93, .18, .21, carbon); for (const y of [-.97, .95]) box(2.2, 2.8, y, y + .02, .08, .32, paint)
  box(-2.55, -2.2, -.5, .5, .86, .9, carbon); box(-2.68, -2.52, -.5, .5, .96, 1.0, paint); for (const y of [-.52, .5]) box(-2.7, -2.1, y, y + .02, .3, 1.02, paint); box(-2.45, -2.25, -.42, .42, .45, .48, carbon)
  box(-2.5, -2.46, -.06, .06, .3, .42, [1, .12, .1], 1)
  for (const [x, w, y] of [[1.72, .29, .8], [-1.75, .38, .76]]) for (const s of [-1, 1]) { const yy = y * s, r = .36, N = 26, black: V3 = [.05, .05, .06]
    for (let i = 0; i < N; i++) { const a = i / N * 2 * Math.PI, b = (i + 1) / N * 2 * Math.PI, p = (t: number, q: number, o: number): V3 => [x + Math.cos(t) * q, yy + o, .36 + Math.sin(t) * q], na: V3 = [Math.cos(a), 0, Math.sin(a)], nb: V3 = [Math.cos(b), 0, Math.sin(b)]
      tri(p(a, r, -w / 2), p(a, r, w / 2), p(b, r, w / 2), na, na, nb, black); tri(p(a, r, -w / 2), p(b, r, w / 2), p(b, r, -w / 2), na, nb, nb, black)
      for (const o of [-w / 2, w / 2]) { const n: V3 = [0, Math.sign(o), 0], d = o * 1.01, ring = (q0: number, q1: number, c: V3, e: number) => { tri(p(a, q0, d), p(a, q1, d), p(b, q1, d), n, n, n, c, e); tri(p(a, q0, d), p(b, q1, d), p(b, q0, d), n, n, n, c, e) }
        ring(0, .2, [.16, .165, .19], 0); ring(.2, .27, black, 0); ring(.27, .31, tyre, .8); ring(.31, r, black, 0) } }
    tube([x, yy * .3, .4], [x + .05, yy * .86, .42], .022) }
  return M
}

type Shape = { half: number; out: number; wall: number; step: number; exag: number; edge: number; edgeA: number; under: number; deep: number; crest: number; blade: number; bw: number; fill: number; wallA: number; from: number; to: number; dash?: number; one?: boolean }
/** Everything of a stretch of road that does not depend on what the road is coloured by. */
function walls(road: Road, C: V3[], o: Shape): { solid: Mesh; light: Mesh } {
  const solid = new Mesh, light = new Mesh, n = Math.ceil((o.to - o.from) / o.step), S = Array.from({ length: n + 1 }, (_, i) => Math.min(o.to, o.from + i * o.step)), F = S.map(s => road.at(s, 0, 0, o.exag))
  const P = (f: Frame, y: number, z = 0): V3 => [f.p[0] + f.r[0] * y, f.p[1] + f.r[1] * y, f.p[2] + f.r[2] * y + z], h = o.half
  for (let i = 0; i < n; i++) { const s = S[i], q = S[i + 1], a = F[i], b = F[i + 1], w = road.won(s)
    const A = P(a, -h), B = P(a, h), D = P(b, h), E = P(b, -h)
    solid.quad(A, B, D, E, ASPHALT)
    for (const y of [-h, h]) { light.quad(P(a, y - o.edge, .07), P(a, y + o.edge, .07), P(b, y + o.edge, .07), P(b, y - o.edge, .07), WHITE, all(o.edgeA))
      const p = P(a, y), r = P(b, y); light.quad(p, r, lift(r, -o.deep), lift(p, -o.deep), C[w], [o.under, o.under, 0, 0]) }
    if (o.dash && Math.floor(s / o.step) % Math.round(o.dash / o.step) < Math.round(o.dash * .4 / o.step)) light.quad(P(a, -.12, .06), P(a, .12, .06), P(b, .12, .06), P(b, -.12, .06), WHITE, all(.3))
    for (let k = 0; k < C.length; k++) {
      if (o.one ? w !== k : false) continue
      // the third lap has no side of its own: its speed is a line on the first one's wall
      const line = k === 2 && !o.one, y = (k === 1 ? 1 : -1) * (h + o.out), va = road.speed(k, s) / 300 * o.wall, vb = road.speed(k, Math.min(q, road.L - 1)) / 300 * o.wall, c = wallColour(road, k, s, C[k]), br = road.brake(k, s), al = line ? .8 : o.wallA
      const p = P(a, y), r = P(b, y), e = o.crest, top = bright(c)
      if (!line) light.quad(p, r, lift(r, vb), lift(p, va), c, [.05, .05, .3, .3].map(v => v * al * o.fill * (1 + br * .8)))
      light.quad(lift(p, va - e), lift(r, vb - e), lift(r, vb + e), lift(p, va + e), top, all(.95 * al)); light.quad(P(a, y - e, va), P(b, y - e, vb), P(b, y + e, vb), P(a, y + e, va), top, all(.95 * al))
      if (!line && Math.floor(s / o.step) % Math.max(1, Math.round(o.blade / o.step)) === 0) { const u = add(p, a.f, o.bw); light.quad(p, u, lift(u, va), lift(p, va), c, [.04, .04, .5, .5].map(v => v * al)) }
    }
  }
  return { solid, light }
}
/** The light on the road itself. */
function paint(road: Road, C: V3[], o: Pick<Shape, 'half' | 'step' | 'exag' | 'from' | 'to'>, mode: Mode | 'pedals', strength: number): Mesh {
  const M = new Mesh, h = o.half
  let a = road.at(o.from, 0, .05, o.exag)
  for (let s = o.from; s < o.to; s += o.step) { const b = road.at(Math.min(o.to, s + o.step), 0, .05, o.exag), P = (f: Frame, y: number) => add(f.p, f.r, y)
    for (const k of [0, 1]) { const g = k ? 1 : -1
      if (mode === 'pedals') { const [c, v] = road.pedal(Math.min(k, C.length - 1), s); M.quad(P(a, g * h * .95), P(a, g * .3), P(b, g * .3), P(b, g * h * .95), c, all(v)); continue }
      const [c, v] = road.paint(k, s, mode, C), R = strength * v, mid = mode === 'faster' ? R * .12 : R * .6; M.quad(P(a, g * h * .95), P(a, 0), P(b, 0), P(b, g * h * .95), c, [R, mid, mid, R]) }
    a = b }
  return M
}
/** An arch over the road at a turn. */
function gate(M: Mesh, F: Frame, c: V3, h: number, top: number) {
  const P = (y: number, z: number) => lift(add(F.p, F.r, y), z), w = .16, q = (a: V3, b: V3, n: V3) => M.quad(a, b, add(b, n), add(a, n), c, all(.9)), deep = F.f.map(v => v * w * 2) as V3
  for (const y of [-h, h]) { q(P(y - w, 0), P(y - w, top), sub(P(y + w, 0), P(y - w, 0))); q(P(y, 0), P(y, top), deep) }
  q(P(-h, top), P(h, top), [0, 0, w * 2]); q(P(-h, top), P(h, top), deep); M.quad(P(-h, top - 2.6), P(h, top - 2.6), P(h, top), P(-h, top), c, [.02, .02, .22, .22])
}

const VS = `attribute vec3 p,n;attribute vec4 c;attribute float e;uniform mat4 m,o;varying vec3 N,W;varying vec4 C;varying float E;void main(){N=mat3(o)*n;vec4 w=o*vec4(p,1.);W=w.xyz;C=c;E=e;gl_Position=m*w;}`
const FS = `precision highp float;varying vec3 N,W;varying vec4 C;varying float E;uniform vec3 eye;uniform vec2 fog;uniform float add,al;void main(){vec3 v=normalize(eye-W),n=normalize(N);if(dot(n,v)<0.)n=-n;float d=distance(eye,W),f=1.-smoothstep(fog.x,fog.y,d);
 vec3 key=normalize(vec3(-.35,.3,.95));float k=max(dot(n,key),0.),r=pow(1.-max(dot(n,v),0.),3.),s=pow(max(dot(reflect(-key,n),v),0.),38.),sky=.5+.5*n.z;vec3 lit=C.rgb*(.12+.62*k+.22*sky)+vec3(.5,.6,1.)*r*.35+vec3(1.)*s*.45;if(add>.5)lit=C.rgb*(.25+1.9*r);vec3 q=mix(lit,C.rgb*(1.+.25*E),E>.5?1.:0.);
 if(add>.5)gl_FragColor=vec4(q*C.a*al*f,0.);else gl_FragColor=vec4(mix(vec3(.018,.021,.032),q,f),1.);}`
const QUAD = `attribute vec2 p;varying vec2 u;void main(){u=p*.5+.5;gl_Position=vec4(p,0.,1.);}`
const BLUR = `precision mediump float;varying vec2 u;uniform sampler2D t;uniform vec2 d;uniform vec3 k;void main(){vec3 c=texture2D(t,u).rgb*.227;c+=(texture2D(t,u+d*1.385).rgb+texture2D(t,u-d*1.385).rgb)*.316;c+=(texture2D(t,u+d*3.231).rgb+texture2D(t,u-d*3.231).rgb)*.07;gl_FragColor=vec4(max((c-.5)*k.x+.5,0.)*k.y,1.);}`
const SUM = `precision mediump float;varying vec2 u;uniform sampler2D t,a,b;void main(){gl_FragColor=vec4(texture2D(t,u).rgb+texture2D(a,u).rgb*.5+texture2D(b,u).rgb*.38,1.);}`

type Buf = { b: WebGLBuffer; n: number }
type Set3 = { solid?: Buf; light?: Buf; road?: Buf }
type Target = { f: WebGLFramebuffer; t: WebGLTexture; w: number; h: number }

/** Whether this browser draws WebGL2 on a graphics chip. */
export function canDraw3D(): boolean {
  try { const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }); gl?.getExtension('WEBGL_lose_context')?.loseContext(); return !!gl } catch { return false }
}

export class Scene3D implements Drawing {
  private gl: WebGL2RenderingContext
  private main: WebGLProgram; private blur: WebGLProgram; private sum: WebGLProgram
  private u: Record<string, WebGLUniformLocation | null> = {}
  private C: V3[]
  private cars: Buf[]
  private grid: Buf; private square: WebGLBuffer; private moving: WebGLBuffer
  private kept = new Map<string, Buf>()
  private ms: { f: WebGLFramebuffer; c: WebGLRenderbuffer; d: WebGLRenderbuffer } | null = null
  private full: Target | null = null; private glow: Target[] = []
  private w = 1; private h = 1; private dpr = 1
  private col: number[][] = []
  private hits: { s: number; x: number; y: number }[] = []

  constructor(private canvas: HTMLCanvasElement, private road: Road, colours: string[]) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' }); if (!gl) throw new Error('no 3D drawing in this browser')
    this.gl = gl; this.C = colours.map(rgb)
    this.main = this.program(VS, FS, ['p', 'n', 'c', 'e']); this.blur = this.program(QUAD, BLUR, ['p']); this.sum = this.program(QUAD, SUM, ['p'])
    for (const k of ['m', 'o', 'eye', 'fog', 'add', 'al']) this.u[k] = gl.getUniformLocation(this.main, k)
    this.cars = this.C.map(c => this.upload(car(c.map(v => Math.max(0, v * 1.08 - .04)) as V3)))
    const g = new Mesh; for (let i = -60; i <= 60; i++) { g.line([i, -60, 0], [i, 60, 0], GRID, 1); g.line([-60, i, 0], [60, i, 0], GRID, 1) }
    this.grid = this.upload(g); this.moving = gl.createBuffer()!; this.square = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.square); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  }
  private program(vs: string, fs: string, names: string[]) { const gl = this.gl, p = gl.createProgram()!
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) { const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x) }
    names.forEach((n, i) => gl.bindAttribLocation(p, i, n)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? 'shader'); return p }
  private upload(m: Mesh): Buf { const gl = this.gl, b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, m.a.subarray(0, m.n), gl.STATIC_DRAW); return { b, n: m.n / 11 } }
  private once(key: string, make: () => Mesh | Record<string, Mesh>): void { if (this.kept.has(key) || this.kept.has(key + '.solid')) return; const m = make(); if (m instanceof Mesh) this.kept.set(key, this.upload(m)); else for (const [k, v] of Object.entries(m)) this.kept.set(k ? `${key}.${k}` : key, this.upload(v)) }

  resize(width: number, height: number, scale: number) {
    const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale)); this.dpr = w / width
    if (w === this.w && h === this.h && this.full) return
    const gl = this.gl; this.w = w; this.h = h; this.canvas.width = w; this.canvas.height = h; this.free()
    const c = gl.createRenderbuffer()!, d = gl.createRenderbuffer()!, f = gl.createFramebuffer()!, samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number)
    gl.bindRenderbuffer(gl.RENDERBUFFER, c); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, c); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d); this.ms = { f, c, d }
    this.full = this.target(w, h); this.glow = [4, 4, 12, 12].map(k => this.target(Math.max(2, Math.round(w / k)), Math.max(2, Math.round(h / k))))
  }
  private target(w: number, h: number): Target { const gl = this.gl, t = gl.createTexture()!, f = gl.createFramebuffer()!; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { f, t, w, h } }
  private free() { const gl = this.gl; if (this.ms) { gl.deleteFramebuffer(this.ms.f); gl.deleteRenderbuffer(this.ms.c); gl.deleteRenderbuffer(this.ms.d); this.ms = null } for (const x of [this.full, ...this.glow]) if (x) { gl.deleteFramebuffer(x.f); gl.deleteTexture(x.t) } this.full = null; this.glow = [] }
  destroy() { this.free(); for (const b of this.kept.values()) this.gl.deleteBuffer(b.b); this.kept.clear(); this.gl.getExtension('WEBGL_lose_context')?.loseContext() }

  /** Starts a picture from `eye` towards `look`. `shift` moves it on the screen, in halves of its size. */
  private begin(eye: V3, look: V3, fov: number, near: number, fog: [number, number], shift: [number, number]) {
    const gl = this.gl, f = 1 / Math.tan(fov * Math.PI / 360), n = near, F = 9000, z = norm(sub(eye, look)), x = norm(cross(UP, z)), y = cross(z, x), a = f * this.h / this.w, [sx, sy] = shift
    const R = [[x[0] * a, x[1] * a, x[2] * a, -dot(x, eye) * a], [y[0] * f, y[1] * f, y[2] * f, -dot(y, eye) * f], [z[0], z[1], z[2], -dot(z, eye)]], zz = (F + n) / (n - F), zw = 2 * F * n / (n - F)
    this.col = [0, 1, 2, 3].map(j => [R[0][j] - R[2][j] * sx, R[1][j] - R[2][j] * sy, R[2][j] * zz + (j === 3 ? zw : 0), -R[2][j]])
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ms!.f); gl.viewport(0, 0, this.w, this.h); gl.clearColor(.018, .021, .032, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.useProgram(this.main)
    gl.uniformMatrix4fv(this.u.m, false, this.col.flat()); gl.uniform3fv(this.u.eye, eye); gl.uniform2fv(this.u.fog, fog)
  }
  private place(F: Frame | null, k = 1) { const o = F ? [...F.f.map(v => v * k), 0, ...F.r.map(v => -v * k), 0, ...F.u.map(v => v * k), 0, ...F.p, 1] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; this.gl.uniformMatrix4fv(this.u.o, false, o) }
  private mode(light: boolean, al = 1) { const gl = this.gl; gl.uniform1f(this.u.add, light ? 1 : 0); gl.uniform1f(this.u.al, al); if (light) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE) } else gl.disable(gl.BLEND); gl.depthMask(!light) }
  private draw(b: Buf | undefined, lines = false) { if (!b?.n) return; const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, b.b); [[3, 0], [3, 12], [4, 24], [1, 40]].forEach(([n, o], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 44, o) }); gl.drawArrays(lines ? gl.LINES : gl.TRIANGLES, 0, b.n) }
  private ground(at: V3, cell: number, al: number) { this.place({ p: [Math.round(at[0] / cell) * cell, Math.round(at[1] / cell) * cell, at[2]], f: [cell, 0, 0], r: [0, -cell, 0], u: [0, 0, 1] }); this.mode(true, al); this.draw(this.grid, true) }
  /** Ends it: the edges smoothed, the bright parts glowing. */
  private end() {
    const gl = this.gl, { w, h } = this, [a, b, c, d] = this.glow
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.ms!.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.full!.f); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); for (let i = 1; i < 4; i++) gl.disableVertexAttribArray(i); gl.bindBuffer(gl.ARRAY_BUFFER, this.square); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.useProgram(this.blur); const D = gl.getUniformLocation(this.blur, 'd'), K = gl.getUniformLocation(this.blur, 'k'); gl.activeTexture(gl.TEXTURE0)
    const pass = (from: Target, to: Target, dx: number, dy: number, contrast = 1, k = 1) => { gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.viewport(0, 0, to.w, to.h); gl.bindTexture(gl.TEXTURE_2D, from.t); gl.uniform2f(D, dx / to.w, dy / to.h); gl.uniform3f(K, contrast, k, 0); gl.drawArrays(gl.TRIANGLES, 0, 3) }
    pass(this.full!, a, 1, 0, 1.5, .9); pass(a, b, 0, 1); pass(b, a, 2, 0); pass(a, b, 0, 2); pass(b, c, 1, 0, 1.15, 1); pass(c, d, 0, 1); pass(d, c, 2.2, 0); pass(c, d, 0, 2.2)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.useProgram(this.sum); [this.full!, b, d].forEach((x, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, x.t); gl.uniform1i(gl.getUniformLocation(this.sum, 'tab'[i]), i) }); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0)
  }
  private spot(id: string, p: V3, on = true): Spot { const q = [0, 1, 3].map(i => this.col[0][i] * p[0] + this.col[1][i] * p[1] + this.col[2][i] * p[2] + this.col[3][i]); return { id, x: (q[0] / q[2] * .5 + .5) * this.w / this.dpr, y: (.5 - q[1] / q[2] * .5) * this.h / this.dpr, on: on && q[2] > .5 } }
  private set(key: string, mode: string): Set3 { return { solid: this.kept.get(key + '.solid'), light: this.kept.get(key + '.light'), road: this.kept.get(`${key}.${mode}`) } }
  /** The world and the cars: solid things first, then everything that is light. */
  private world(x: Set3, cars: { F: Frame; k: number; size: number }[], grid: [V3, number, number]) {
    this.place(null); this.mode(false); this.draw(x.solid); for (const c of cars) { this.place(c.F, c.size); this.draw(this.cars[c.k]) }
    this.ground(...grid); this.place(null); this.mode(true); this.draw(x.road); this.draw(x.light)
  }

  frame(look: Look): Spot[] { return this.gl.isContextLost() || !this.ms ? [] : look.cam === 'ride' ? this.ride(look) : look.cam === 'whole' ? this.whole(look) : this.corner(look) }

  private ride(o: Look): Spot[] {
    const { road, C } = this, E = 1.6, shape: Shape = { half: 7, out: 1.2, wall: 6, step: 2, exag: E, edge: .09, edgeA: .5, under: .075, deep: 25, crest: .055, blade: 10, bw: .14, fill: .75, wallA: 1, dash: 12, from: 0, to: road.L }
    this.once('ride', () => { const m = walls(road, C, shape); for (const t of road.turns) gate(m.light, road.at(t.d, 0, 0, E), C[t.who], 7.6, 9); return m })
    this.once('ride.' + o.mode, () => paint(road, C, shape, o.mode, .34))
    const s = o.at[o.follow], n = C.length, aspect = this.w / this.h, aside = aspect > 1.2 ? -.1 : lane(o.follow, n) * 4.5, eye = add(road.at(s - 9.6, aside, 0, E).p, UP, 3.7), to = add([12, 26, 40, 55, 55].reduce((t, d) => add(t, road.at(s + d, 0, 0, E).p, .2), [0, 0, 0] as V3), UP, 1.5), fov = aspect > 1.2 ? 56 : Math.min(84, 2 * Math.atan(Math.tan(33 * Math.PI / 180) / aspect) * 180 / Math.PI)
    const F = o.at.map((d, k) => road.at(d, lane(k, n) * 7, 0, E)), under = road.at(s, 0, 0, E).p
    this.begin(eye, to, fov, .5, [250, 1300], [0, aspect > 1.2 ? .1 : .02])
    this.world(this.set('ride', o.mode), F.map((f, k) => ({ F: f, k, size: 1 })), [lift(under, -25), 60, .2])
    // the light behind the wheels
    const m = new Mesh; F.forEach((_, k) => { for (let d = 4; d < 44; d += 2) for (const e of [-.72, .72]) { const y = lane(k, n) * 7 + e, a = road.at(o.at[k] - d, y, .08, E), b = road.at(o.at[k] - d - 2, y, .08, E); m.quad(add(a.p, a.r, -.09), add(a.p, a.r, .09), add(b.p, b.r, .09), add(b.p, b.r, -.09), C[k], all(.55 * (1 - d / 46))) } })
    const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.moving); gl.bufferData(gl.ARRAY_BUFFER, m.a.subarray(0, m.n), gl.DYNAMIC_DRAW); this.draw({ b: this.moving, n: m.n / 11 })
    this.end(); this.hits = []
    return [...F.map((f, k) => this.spot('car' + k, add(f.p, UP, 1.6), Math.abs(o.at[k] - s) < 260)), ...road.turns.map((t, i) => { const far = (t.d - s + road.L) % road.L; return this.spot('turn' + i, add(road.at(t.d, 0, 0, E).p, UP, 9), far > 14 && far < 480) })]
  }

  private whole(o: Look): Spot[] {
    const { road, C } = this, r = road.size, half = r / 92, E = this.tall(), wall = r * .15
    const shape: Shape = { half, out: 0, wall, step: Math.max(4, road.L / 1150), exag: E, edge: r * .0009, edgeA: .6, under: .2, deep: Math.max(30, r * .06), crest: r * .00125, blade: road.L / 290, bw: r * .0013, fill: .95, wallA: 1, one: true, from: 0, to: road.L }
    this.once('whole', () => ({ ...walls(road, C, shape) })); this.once('whole.' + o.mode, () => paint(road, C, shape, o.mode, .5))
    const upright = this.w < this.h, a = (upright ? road.long + (road.long > 0 ? Math.PI : 0) : -118 * Math.PI / 180) + o.yaw * Math.PI / 180, t = Math.max(12, Math.min(85, 40 + o.tilt)) * Math.PI / 180, aspect = this.w / this.h, D = r * 2.45 * (upright ? Math.max(1, 1.35 / aspect * Math.min(1, road.slim + .12)) : Math.max(1, 1.45 / aspect)), c: V3 = [road.mid[0], road.mid[1], road.climb * E * .4]
    this.begin(add(c, [Math.cos(a) * Math.cos(t) * D, Math.sin(a) * Math.cos(t) * D, Math.sin(t) * D]), c, 38, 20, [D * 1.1, D * 3], [0, -.06])
    const F = o.at.map((d, k) => road.at(d, lane(k, C.length) * half, 0, E))
    this.world(this.set('whole', o.mode), F.map((f, k) => ({ F: f, k, size: r / 42 })), [[road.mid[0], road.mid[1], -shape.deep], r / 7, .12]); this.end()
    this.hits = Array.from({ length: 240 }, (_, i) => { const s = i / 240 * road.L, q = this.spot('', road.at(s, 0, 0, E).p); return { s, x: q.x, y: q.y } })
    return [...F.map((f, k) => this.spot('car' + k, f.p)), ...road.turns.map((q, i) => this.spot('turn' + i, add(road.at(q.d, 0, 0, E).p, UP, road.speed(q.who, q.d) / 300 * wall)))]
  }
  /** How many times the height is drawn over the whole lap, so that a climb shows. */
  tall() { const { climb, size } = this.road; return climb ? Math.max(1, Math.min(8, Math.round(.27 * size / climb))) : 1 }

  private corner(o: Look): Spot[] {
    const { road, C } = this, T = road.turns[o.turn], w = road.corner(o.turn), n = C.length, E = 1.6, key = 'corner' + o.turn, size = n > 2 ? 1 : 1.25
    if (!this.kept.has(key + '.solid')) for (const [k, b] of this.kept) if (k.startsWith('corner')) { this.gl.deleteBuffer(b.b); this.kept.delete(k) }
    // from the side the turn does not point to, the way in at the back; as close as shows all of it
    const A = road.at(w.from, 0, 0, E).p, B = road.at(w.to, 0, 0, E).p, apex = road.at(T.d, 0, 0, E).p, half: V3 = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, apex[2]]
    let q = sub(apex, half); q[2] = 0; if (Math.hypot(...q) < 12) q = sub(B, A); q[2] = 0; q = norm(q)
    let l: V3 = [-q[1], q[0], 0]; if (dot(sub(A, half), l) < 0) l = [-l[0], -l[1], 0]
    const pts = Array.from({ length: 25 }, (_, i) => road.at(w.from + (w.to - w.from) * i / 24, 0, 0, E).p), c = pts.reduce((t, p) => add(t, p, 1 / 25), [0, 0, 0] as V3), wide = this.w / this.h > 1.2, aspect = this.w / this.h, f = 1 / Math.tan(25 * Math.PI / 180)
    const view = (yaw: number, tilt: number) => { const a = yaw * Math.PI / 180, t = tilt * Math.PI / 180, back: V3 = [-(l[0] * Math.cos(a) - l[1] * Math.sin(a)) * Math.cos(t), -(l[0] * Math.sin(a) + l[1] * Math.cos(a)) * Math.cos(t), Math.sin(t)]
      for (let D = 45; ; D *= 1.04) { const eye = add(c, back, D), z = norm(sub(eye, c)), x = norm(cross(UP, z)), y = cross(z, x), q = pts.map(p => { const v = sub(p, eye), d = -dot(v, z); return [d, dot(v, x) * f / aspect / d, dot(v, y) * f / d] }), X = q.map(v => v[1]), Y = q.map(v => v[2]), lo = [Math.min(...X), Math.min(...Y)], hi = [Math.max(...X), Math.max(...Y)], tall = hi[1] - lo[1]
        if (D > 900 || q.every(v => v[0] > 8) && hi[0] - lo[0] < 1.55 && tall < (wide ? 1.35 : .74)) return { D, eye, shift: [-(lo[0] + hi[0]) / 2 - (wide && tall > .9 ? .08 : 0), -(lo[1] + hi[1]) / 2 - (!wide ? -.14 : tall > .9 ? .1 : -.04)] as [number, number] } } }
    // a long sweep is seen from beside it instead, where the window shows much more of it
    const [plain, ...beside] = [0, 90, -90].map(y => ({ y, D: view(y, 38).D })), near = beside.reduce((a, b) => b.D < a.D ? b : a), side = near.D < plain.D * .75 ? near : plain
    const { D, eye, shift } = view(side.y + o.yaw, Math.max(14, Math.min(85, 38 + o.tilt)))
    const shape: Shape = { half: 7, out: 1.2, wall: 6, step: 1, exag: E, edge: Math.max(.12, side.D * .0011), edgeA: .6, under: .2, deep: 26, crest: Math.max(.07, side.D * .0008), blade: 10, bw: .12, fill: .55, wallA: .35, ...w }, mode = o.pedals ? 'pedals' : o.mode
    this.once(key, () => ({ ...walls(road, C, shape) })); this.once(`${key}.${mode}`, () => paint(road, C, shape, mode, .45))
    this.begin(eye, c, 50, .5, [D * 1.6, D * 6], shift)
    const F = o.at.map((s, k) => ({ F: road.at(s, lane(k, n) * 7, 0, E), k, size, s })), here = F.filter(x => x.s >= w.from + 3 && x.s <= w.to - 3)
    this.world(this.set(key, mode), here, [lift(apex, -26), 50, .2])
    // a car every 0.3 s, all laps at the same moments
    this.mode(true, .5); const t0 = timeAt(road.laps[0], T.d)
    for (let i = -30; i <= 30; i++) road.together(o.turn, t0 + i * EVERY).forEach((s, k) => { if (s > w.from + 4 && s < w.to - 4 && Math.abs(s - o.at[k]) > 5) { this.place(road.at(s, lane(k, n) * 7, 0, E), size); this.draw(this.cars[k]) } })
    this.end(); this.hits = Array.from({ length: 60 }, (_, i) => { const s = w.from + (w.to - w.from) * i / 59, p = this.spot('', road.at(s, 0, 0, E).p); return { s, x: p.x, y: p.y } })
    return [...F.map(x => this.spot('car' + x.k, add(x.F.p, UP, 1.5), here.includes(x))), ...T.laps.map((q, k) => this.spot('brake' + k, road.at(q.brake ?? T.d, k === 1 ? 8.2 : -8.2, 0, E).p, q.brake != null && q.brake > w.from))]
  }
  near(x: number, y: number) { let best = null as number | null, d = 26; for (const h of this.hits) { const q = Math.hypot(h.x - x, h.y - y); if (q < d) { d = q; best = h.s } } return best }
}
