// Everything that stands beside the road: rails, walls and fences, grandstands, buildings, trees, the gantry and the lights.
import * as THREE from 'three'
import type { Course } from './course'
import { isWood } from './ground'
import { KIND, type Flat } from './place'
import type { Sky } from './sky'

/** A calm row of numbers from 0 to 1, the same on every visit. */
export function dice(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }

/** Triangles in one growing list. */
class Pile {
  p: number[] = []; n: number[] = []; u: number[] = []; c: number[] = []; ix: number[] = []
  v(x: number, y: number, z: number, n: number[], u: number, v: number, c: number[]) { this.p.push(x, y, z); this.n.push(n[0], n[1], n[2]); this.u.push(u, v); this.c.push(c[0], c[1], c[2]); return this.p.length / 3 - 1 }
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], uv: number[], col: number[]) { const [u0, v0, u1, v1] = uv, i = this.v(a[0], a[1], a[2], n, u0, v0, col); this.v(b[0], b[1], b[2], n, u1, v0, col); this.v(c[0], c[1], c[2], n, u1, v1, col); this.v(d[0], d[1], d[2], n, u0, v1, col); this.ix.push(i, i + 1, i + 2, i, i + 2, i + 3) }
  mesh(m: THREE.Material) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.ix); return new THREE.Mesh(g, m) }
}
const WHITE = [1, 1, 1], UP = [0, 0, 1]

function picture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t
}
const PICTURES = {
  // 4 m of a steel rail: three beams on posts, open between them
  rail: () => picture(256, 128, g => { g.clearRect(0, 0, 256, 128); for (const x of [30, 158]) { g.fillStyle = '#5d6167'; g.fillRect(x, 0, 9, 128) } for (let k = 0; k < 3; k++) { const y = 6 + k * 41, q = g.createLinearGradient(0, y, 0, y + 33); [['#dfe3e7', 0], ['#a7adb4', .2], ['#6d747c', .42], ['#c3c9cf', .55], ['#9aa1a8', .75], ['#565c64', 1]].forEach(([c, s]) => q.addColorStop(s as number, c as string)); g.fillStyle = q; g.fillRect(0, y, 256, 33); g.fillStyle = '#4b5057'; for (const x of [34, 162]) g.fillRect(x - 2, y + 14, 5, 5) } }),
  // 4 m of concrete blocks
  wall: () => picture(256, 64, g => { g.fillStyle = '#c4c2bd'; g.fillRect(0, 0, 256, 64); const r = dice(4); for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${r() < .5 ? '60,58,54' : '255,255,250'},${r() * .09})`; g.fillRect(r() * 256, r() * 64, 1 + r() * 9, 1 + r() * 4) } g.fillStyle = '#55534f'; g.fillRect(0, 0, 3, 64); g.fillStyle = '#00000030'; g.fillRect(0, 50, 256, 14) }),
  // 4 m of catch fence: a post, cables and mesh
  fence: () => picture(256, 256, g => { g.clearRect(0, 0, 256, 256); g.strokeStyle = 'rgba(176,184,192,.55)'; g.lineWidth = 1.2; g.beginPath(); for (let i = 0; i <= 32; i++) { g.moveTo(i * 8, 0); g.lineTo(i * 8, 256); g.moveTo(0, i * 8); g.lineTo(256, i * 8) } g.stroke(); g.strokeStyle = 'rgba(214,219,224,.95)'; g.lineWidth = 2.4; g.beginPath(); for (let i = 0; i < 6; i++) { g.moveTo(0, 12 + i * 46); g.lineTo(256, 12 + i * 46) } g.stroke(); g.fillStyle = '#878d94'; g.fillRect(0, 0, 9, 256) }),
  // 4 m of tyre stack behind its belt
  tyres: () => picture(256, 96, g => { g.fillStyle = '#121314'; g.fillRect(0, 0, 256, 96); for (let x = 0; x < 8; x++) for (let y = 0; y < 5; y++) { const q = g.createLinearGradient(x * 32, 0, x * 32 + 32, 0); q.addColorStop(0, '#08090a'); q.addColorStop(.45, '#3a3c3f'); q.addColorStop(1, '#08090a'); g.fillStyle = q; g.fillRect(x * 32 + 1, y * 19 + 1, 30, 17) } g.fillStyle = '#d8d8d4'; g.fillRect(0, 34, 128, 30); g.fillStyle = '#b0171f'; g.fillRect(128, 34, 128, 30) }),
  hedge: () => picture(128, 64, g => { g.fillStyle = '#33471f'; g.fillRect(0, 0, 128, 64); const r = dice(9); for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(${40 + r() * 70 | 0},${70 + r() * 75 | 0},${20 + r() * 30 | 0},.7)`; g.fillRect(r() * 128, r() * 64, 2, 2) } }),
  // people on their seats: 20 m wide, 8 rows
  crowd: () => picture(1024, 256, g => { g.fillStyle = '#4c5057'; g.fillRect(0, 0, 1024, 256); const r = dice(77), shirts = ['#d8d9dc', '#c9252c', '#1b2b55', '#ef7d1a', '#1f2125', '#e9e4d2', '#0f6f63', '#a6b4c8', '#7a2430', '#f2c230', '#3c6fb5', '#b9bcc2'], skin = ['#c99a78', '#8a5a3c', '#e2b797', '#6b452e']
    for (let y = 0; y < 8; y++) { g.fillStyle = '#33363c'; g.fillRect(0, y * 32 + 26, 1024, 6); for (let x = 0; x < 42; x++) { const X = x * 24.4 + 4; g.fillStyle = '#6a7078'; g.fillRect(X, y * 32 + 13, 17, 13); if (r() < .16) continue; g.fillStyle = shirts[r() * shirts.length | 0]; const j = r() * 4 - 2; g.fillRect(X + 1 + j, y * 32 + 9, 15, 17); g.fillStyle = r() < .4 ? shirts[r() * shirts.length | 0] : skin[r() * 4 | 0]; g.beginPath(); g.arc(X + 8.5 + j, y * 32 + 5.5, 5, 0, 7); g.fill() } } }),
  // four bays of 4 m, three floors of 3.3 m
  windows: () => picture(256, 192, g => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 192); for (let y = 0; y < 3; y++) { g.fillStyle = '#e6e4df'; g.fillRect(0, y * 64 + 58, 256, 6); for (let x = 0; x < 4; x++) { const q = g.createLinearGradient(0, y * 64 + 14, 0, y * 64 + 50); q.addColorStop(0, '#7f95aa'); q.addColorStop(1, '#3a4653'); g.fillStyle = q; g.fillRect(x * 64 + 10, y * 64 + 14, 44, 36); g.fillStyle = '#d8d8d6'; g.fillRect(x * 64 + 31, y * 64 + 14, 2, 36) } } }),
  lit: () => picture(256, 192, g => { g.fillStyle = '#000'; g.fillRect(0, 0, 256, 192); const r = dice(12); for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) { if (r() < .4) continue; g.fillStyle = ['#ffd9a0', '#ffe9c8', '#cfe0ff'][r() * 3 | 0]; g.globalAlpha = .4 + r() * .6; g.fillRect(x * 64 + 10, y * 64 + 14, 44, 36) } }),
}
const RAIL = 1.02, WALL = 1.08, FENCE = 2.7, TYRES = 1.1

export type Things = { group: THREE.Group; shadows: (g: CanvasRenderingContext2D, dx: number, dy: number) => void; trees: Tree[]; free: () => void }
type Tree = { x: number; y: number; high: number; cell: number; tone: number }

/** Which trees grow at a circuit: shares of the pictures in trees.webp (oak, lime, ash, fir, fir2, palm, cypress, bush). */
const BROAD = [4, 4, 3, 0, 0, 0, 0, .4], PALMS = [.6, .4, 0, 0, 0, 5, 0, .8], SOUTH = [3, 2, 1, .4, .3, 0, 2, .6]
const GROWS: Record<string, number[]> = { spa: [2, 2, 2, 3, 3, 0, 0, .2], red_bull_ring: [1, 1.5, 1, 4, 4, 0, 0, .2], hockenheimring: [2, 2, 2, 2, 2, 0, 0, .3], nurburgring: [2, 2, 2, 3, 2, 0, 0, .3], suzuka: [3, 3, 2, 1.5, 1, 0, 0, .4], bahrain: PALMS, jeddah: PALMS, losail: PALMS, yas_marina: PALMS, miami: PALMS, marina_bay: [3, 2, 0, 0, 0, 3, 0, .5], vegas: PALMS, baku: SOUTH, monaco: [2, 1, 0, 0, 0, 2, 2, .8], catalunya: SOUTH, ricard: SOUTH, imola: SOUTH, mugello: SOUTH, monza: [5, 4, 4, 0, 0, 0, .3, .3], istanbul: SOUTH, portimao: SOUTH, sepang: [3, 3, 0, 0, 0, 5, 0, .6] }
/** Metres a picture's cell is high for each kind, and how much of that varies. */
const HIGH = [13, 14, 16, 15, 13, 9, 10, 3.2]

function plantTrees(c: Course, most: number): Tree[] {
  const p = c.place; if (!p) return []
  const r = dice(p.circuit.length * 7919 + c.n), share = GROWS[p.circuit] ?? BROAD, all = share.reduce((a, b) => a + b, 0), out: Tree[] = []
  const pick = () => { let q = r() * all; for (let k = 0; k < 8; k++) { q -= share[k]; if (q <= 0) return k } return 0 }
  // no tree on a road, a car park, in the water or inside a house
  const { x0, y0, x1, y1 } = c.box, CELL = 2, X = x0 - 420, Y = y0 - 420, w = Math.ceil((x1 - x0 + 840) / CELL), h = Math.ceil((y1 - y0 + 840) / CELL), taken = document.createElement('canvas'); taken.width = w; taken.height = h
  const g = taken.getContext('2d', { willReadFrequently: true })!; g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.setTransform(1 / CELL, 0, 0, 1 / CELL, -X / CELL, -Y / CELL)
  const path = (f: Flat) => { g.moveTo(f[0], f[1]); for (let i = 2; i < f.length; i += 2) g.lineTo(f[i], f[i + 1]) }, fill = (rings: Flat[], colour: string) => { g.fillStyle = colour; g.beginPath(); for (const f of rings) { path(f); g.closePath() } g.fill('evenodd') }
  for (const a of p.areas) fill(a.rings, isWood(a) ? '#f00' : a.kind === KIND.scrub ? '#0f0' : a.kind === KIND.grass || a.kind === KIND.meadow ? '#000' : '#00f')
  g.strokeStyle = '#00f'; g.lineJoin = 'round'; for (const a of p.roads) { g.lineWidth = a.width + 4; g.beginPath(); path(a.line); g.stroke() }
  for (const a of p.buildings) fill([a.ring], '#00f')
  const px = g.getImageData(0, 0, w, h).data, at = (x: number, y: number, k: number) => px[4 * (Math.min(h - 1, Math.max(0, Math.floor((y - Y) / CELL))) * w + Math.min(w - 1, Math.max(0, Math.floor((x - X) / CELL)))) + k] > 127
  const put = (x: number, y: number, cell = pick(), size = 1) => { if (at(x, y, 2)) return; const q = c.near(x, y); if (q && q.d < c.half[q.i] + (cell === 7 ? 4.5 : 7)) return
    if (q) { const rail = p.rail[q.side > 0 ? 1 : 0][q.i]; if (rail && q.d < rail + 1.8) return } out.push({ x, y, cell, high: HIGH[cell] * size * (.78 + .45 * r()), tone: r() }) }
  for (let i = 0; i < p.trees.length; i += 2) put(p.trees[i], p.trees[i + 1])
  // the woods: dense at the track, thinner where only their tops show
  const spots: [number, number, number][] = []
  for (let y = Y; y < Y + h * CELL; y += 7) for (let x = X; x < X + w * CELL; x += 7) { const a = x + (r() - .5) * 6.5, b = y + (r() - .5) * 6.5, wood = at(a, b, 0); if (!wood && !(at(a, b, 1) && r() < .22)) continue; const q = c.near(a, b); if (!q && r() > .55) continue; spots.push([a, b, wood ? 1 : 0]) }
  const keep = Math.min(1, (most - out.length) / Math.max(1, spots.length)); for (const [x, y, wood] of spots) if (r() < keep) put(x, y, wood ? pick() : 7, wood ? 1 : .8)
  return out.slice(0, most)
}

/** Trees as pictures that turn to the camera, one draw for all of them. */
export function treeMesh(c: Course, trees: Tree[], sky: Sky, sheet: THREE.Texture): THREE.Mesh {
  sheet.colorSpace = THREE.SRGBColorSpace; sheet.anisotropy = 4
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = trees.length
  const at = new Float32Array(trees.length * 4), look = new Float32Array(trees.length * 2); trees.forEach((t, i) => { at.set([t.x, t.y, c.height(t.x, t.y) - .25, t.high], 4 * i); look.set([t.cell, t.tone], 2 * i) })
  g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4)); g.setAttribute('look', new THREE.InstancedBufferAttribute(look, 2))
  const day = sky.kind === 'day', m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, alphaToCoverage: true, uniforms: { t: { value: sheet }, sun: { value: new THREE.Vector3(Math.cos(sky.azimuth) * Math.cos(sky.high), Math.sin(sky.azimuth) * Math.cos(sky.high), Math.sin(sky.high)) }, key: { value: sky.sun.clone().multiplyScalar(sky.kind === 'night' ? .3 : sky.wet ? .5 : day ? 1.75 : .7) }, fill: { value: sky.haze.clone().multiplyScalar(sky.kind === 'night' ? 6 : sky.wet ? 1.5 : 1.05) }, haze: { value: sky.haze }, fog: { value: .0004 } },
    vertexShader: `attribute vec4 at;attribute vec2 look;varying vec2 u;varying vec3 n;varying float tone,d;void main(){vec3 to=cameraPosition-at.xyz;float flat_=length(to.xy);vec2 q=to.xy/max(flat_,.01);vec3 r=vec3(-q.y,q.x,0.);float up=clamp(to.z/max(length(to),.01),0.,1.);
 vec3 h=normalize(vec3(-q*smoothstep(.35,.95,up)*1.4,1.));float flip=fract(look.y*7.)>.5?1.:-1.;vec3 p=at.xyz+(r*position.x*flip+h*position.y)*at.w;u=vec2((mod(look.x,4.)+position.x+.5)/4.,1.-(floor(look.x/4.)+1.-position.y)/2.);
 n=normalize(r*position.x*flip*1.7+vec3(q,0.)*.55+vec3(0.,0.,position.y*1.5-.35));tone=look.y;vec4 v=viewMatrix*vec4(p,1.);d=-v.z;gl_Position=projectionMatrix*v;}`,
    fragmentShader: `varying vec2 u;varying vec3 n;varying float tone,d;uniform sampler2D t;uniform vec3 sun,key,fill,haze;uniform float fog;void main(){vec4 c=texture2D(t,u);vec2 dx=dFdx(u)*2048.,dy=dFdy(u)*1024.;float mip=max(0.,.5*log2(max(dot(dx,dx),dot(dy,dy))));float a=c.a*(1.+mip*.3);a=clamp((a-.5)/max(fwidth(a),.001)+.5,0.,1.);if(a<.05)discard;
 vec3 b=pow(c.rgb,vec3(1.))*mix(vec3(.72,.82,.62),vec3(1.22,1.12,.92),tone);vec3 l=b*(fill*(.55+.45*n.z)+key*max(0.,dot(normalize(n),sun)*.75+.25));l=mix(haze,l,exp(-fog*fog*d*d));gl_FragColor=vec4(l,a);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 }` })
  const o = new THREE.Mesh(g, m); o.frustumCulled = false; return o
}

export function buildThings(c: Course, sky: Sky, most: number): Things {
  const group = new THREE.Group(), p = c.place, night = sky.kind === 'night', maps: THREE.Texture[] = [], mats: THREE.Material[] = []
  const look = (name: keyof typeof PICTURES, more: THREE.MeshLambertMaterialParameters = {}) => { const map = PICTURES[name](); maps.push(map); const m = new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide, ...more }); mats.push(m); return m }
  const plain = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); mats.push(plain)
  const rail = new Pile, wall = new Pile, fence = new Pile, tyres = new Pile, hedge = new Pile, solid = new Pile, houses = new Pile, crowd = new Pile
  type Pt = [number, number]
  /** An upright band along a line, `foot` over the ground. */
  const band = (to: Pile, line: Pt[], high: number, foot = 0, colour = WHITE, thick = 0) => {
    let u = 0
    for (let i = 0; i + 1 < line.length; i++) { const [a, b] = [line[i], line[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < .05) continue; const n = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l, .15], za = c.height(...a) + foot, zb = c.height(...b) + foot, v = u + l / 4
      to.quad([...a, za - (foot ? 0 : .25)], [...b, zb - (foot ? 0 : .25)], [...b, zb + high], [...a, za + high], n, [u, 0, v, 1], colour)
      if (thick) { const o = [n[0] * thick, n[1] * thick]; to.quad([a[0] + o[0], a[1] + o[1], za - .25], [b[0] + o[0], b[1] + o[1], zb - .25], [b[0] + o[0], b[1] + o[1], zb + high], [a[0] + o[0], a[1] + o[1], za + high], n, [u, 0, v, 1], colour); to.quad([...a, za + high], [...b, zb + high], [b[0] + o[0], b[1] + o[1], zb + high], [a[0] + o[0], a[1] + o[1], za + high], UP, [u, .9, v, 1], colour) }
      u = v }
  }
  /** A mapped line, with a point at least every 8 m, so that it follows the ground. */
  const fine = (f: Flat): Pt[] => { const out: Pt[] = []; for (let i = 0; i + 3 < f.length; i += 2) { const l = Math.hypot(f[i + 2] - f[i], f[i + 3] - f[i + 1]), k = Math.max(1, Math.ceil(l / 8)); for (let q = 0; q < k; q++) out.push([f[i] + (f[i + 2] - f[i]) * q / k, f[i + 1] + (f[i + 3] - f[i + 1]) * q / k]) } out.push([f[f.length - 2], f[f.length - 1]]); return out }
  if (p) {
    for (const b of p.barriers) { const l = fine(b.line)
      if (b.kind === 0) band(rail, l, RAIL); else if (b.kind === 1) band(wall, l, WALL, 0, WHITE, .35); else if (b.kind === 2) band(fence, l, FENCE); else if (b.kind === 3) band(tyres, l, TYRES, 0, WHITE, .8); else band(hedge, l, 1.6, 0, WHITE, 1) }
    const stands = p.buildings.filter(b => b.stand).map(b => [b.ring[0], b.ring[1]])
    p.rail.forEach((d, side) => { const sign = side ? 1 : -1, at = (i: number, more = 0): Pt => { const k = ((i % c.n) + c.n) % c.n; return [c.mid[3 * k] + c.right[2 * k] * sign * (d[k] + more), c.mid[3 * k + 1] + c.right[2 * k + 1] * sign * (d[k] + more)] }
      for (let i = 0; i < c.n; i++) { const j = (i + 1) % c.n; if (!d[i] || !d[j]) continue; const l = [at(i), at(j)], close = stands.some(s => Math.hypot(s[0] - l[0][0], s[1] - l[0][1]) < 140)
        band(p.street ? wall : rail, l, p.street ? WALL : RAIL, 0, WHITE, p.street ? .35 : 0); if (p.street || close) band(fence, [at(i, .25), at(j, .25)], FENCE, WALL - .1)
        // tyres where a car would arrive fast: outside a tight bend and just after it
        let tight = 0; for (let k = -2; k < 9; k++) tight = Math.max(tight, sign * c.curve[((i - k) % c.n + c.n) % c.n]); if (tight > .014) band(tyres, [at(i, -.5), at(j, -.5)], TYRES, 0, WHITE, 0) } })
    const r = dice(5), walls = p.ground === 'sand' ? ['#d9c9a8', '#cbb893', '#e4dccb', '#b9ab92'] : ['#d6d3cc', '#c2bdb3', '#b7a493', '#a8adb2', '#e0ddd6', '#9d8f83'], rgb = (h: string) => { const q = new THREE.Color(h); return [q.r, q.g, q.b] }
    for (const b of p.buildings) {
      const f = b.ring, n = f.length / 2, mx = f.reduce((t, v, i) => i % 2 ? t : t + v / n, 0), my = f.reduce((t, v, i) => i % 2 ? t + v / n : t, 0); let low = 1e9; for (let i = 0; i < n; i++) low = Math.min(low, c.height(f[2 * i], f[2 * i + 1]))
      if (b.stand) { stand(f, b.high, mx, my, low); continue }
      const colour = rgb(walls[r() * walls.length | 0]), k = .8 + r() * .3, col = colour.map(v => v * k), top = low + b.high; let u = 0, area = 0
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += f[2 * i] * f[2 * j + 1] - f[2 * j] * f[2 * i + 1] }
      const turn = area > 0 ? 1 : -1
      for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = [f[2 * i], f[2 * i + 1]], e = [f[2 * j], f[2 * j + 1]], l = Math.hypot(e[0] - a[0], e[1] - a[1]); if (l < .05) continue; const nn = [turn * (e[1] - a[1]) / l, -turn * (e[0] - a[0]) / l, 0], v = u + Math.max(.25, Math.round(l / 4) / 4)
        houses.quad([...a, low - 1.5], [...e, low - 1.5], [...e, top], [...a, top], nn, [u, 0, v, Math.max(1, Math.round((b.high + 1.5) / 3.3)) / 3], col); u = v }
      const ring = Array.from({ length: n }, (_, i) => new THREE.Vector2(f[2 * i], f[2 * i + 1])), start = solid.p.length / 3, roof = col.map(v => v * .72); for (const q of ring) solid.v(q.x, q.y, top, UP, 0, 0, roof); for (const t of THREE.ShapeUtils.triangulateShape(ring, [])) solid.ix.push(start + t[0], start + t[1], start + t[2])
    }
  }
  /** A grandstand: rows of people rising away from the track, a back and, when it is high enough, a roof. */
  function stand(f: Flat, high: number, mx: number, my: number, low: number) {
    const n = f.length / 2; let ax = 1, ay = 0, best = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n, dx = f[2 * j] - f[2 * i], dy = f[2 * j + 1] - f[2 * i + 1], l = Math.hypot(dx, dy); if (l > best) { best = l; ax = dx / l; ay = dy / l } }
    let bx = -ay, by = ax, d = 1e9, tx = 0, ty = 0; for (let i = 0; i < c.n; i += 2) { const q = (c.mid[3 * i] - mx) ** 2 + (c.mid[3 * i + 1] - my) ** 2; if (q < d) { d = q; tx = c.mid[3 * i] - mx; ty = c.mid[3 * i + 1] - my } } if (bx * tx + by * ty > 0) { bx = -bx; by = -by }
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (let i = 0; i < n; i++) { const x = f[2 * i] - mx, y = f[2 * i + 1] - my, u = x * ax + y * ay, v = x * bx + y * by; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v) }
    // a bent stand is built of slices that follow its real outline, and none of it over the road
    const inUV: [number, number][] = Array.from({ length: n }, (_, i) => { const x = f[2 * i] - mx, y = f[2 * i + 1] - my; return [x * ax + y * ay, x * bx + y * by] })
    let area = 0; for (let i = 0; i < n; i++) { const [q, w] = [inUV[i], inUV[(i + 1) % n]]; area += (q[0] * w[1] - w[0] * q[1]) / 2 }
    const clear = (a: number, b: number, c0: number, d0: number) => { for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) { const u = a + (b - a) * i / 4, v = c0 + (d0 - c0) * j / 4, x = mx + ax * u + bx * v, y = my + ay * u + by * v, q = c.near(x, y); if (q && q.d < c.half[q.i] + 2) return false } return true }
    if ((u1 - u0) * (v1 - v0) < Math.abs(area) * 1.25 && clear(u0, u1, v0, v1)) { part(u0, u1, v0, v1); return }
    const count = Math.max(1, Math.round((u1 - u0) / 9)), wide = (u1 - u0) / count
    for (let k = 0; k < count; k++) { const a = u0 + k * wide, m = a + wide / 2, cut: number[] = []
      for (let i = 0; i < n; i++) { const [q, w] = [inUV[i], inUV[(i + 1) % n]]; if ((q[0] > m) !== (w[0] > m)) cut.push(q[1] + (w[1] - q[1]) * (m - q[0]) / (w[0] - q[0])) }
      cut.sort((x, y) => x - y); for (let i = 0; i + 1 < cut.length; i += 2) if (cut[i + 1] - cut[i] > 3 && clear(a, a + wide, cut[i], cut[i + 1])) part(a, a + wide, cut[i], cut[i + 1]) }
    function part(u0: number, u1: number, v0: number, v1: number) {
    const P = (u: number, v: number, z: number) => [mx + ax * u + bx * v, my + ay * u + by * v, low + z], H = Math.max(6, Math.min(high, 24)), deep = v1 - v0, rows = Math.max(4, Math.round(deep / .85)), step = Math.min(.5, (H - 3) / rows), rise = 1.6 + rows * step, grey = [.36, .37, .4], light = [.7, .72, .75], L = u1 - u0
    // the seats in flights of eight rows, a gangway every 20 m
    for (let q = 0; q < rows; q += 8) { const e = Math.min(rows, q + 8), k = (e - q) / 8, a = v0 + deep * q / rows, b = v0 + deep * e / rows, nn = [-bx * .5, -by * .5, .85]; crowd.quad(P(u0, a, 1.6 + q * step), P(u1, a, 1.6 + q * step), P(u1, b, 1.6 + e * step), P(u0, b, 1.6 + e * step), nn, [q * .137, 0, q * .137 + L / 20, k], WHITE) }
    for (let u = u0 + 20; u < u1 - 4; u += 20) solid.quad(P(u - .6, v0, 1.7), P(u + .6, v0, 1.7), P(u + .6, v1, rise + .12), P(u - .6, v1, rise + .12), UP, [0, 0, 1, 1], light)
    solid.quad(P(u0, v0, -1.5), P(u1, v0, -1.5), P(u1, v0, 1.9), P(u0, v0, 1.9), [-bx, -by, 0], [0, 0, 1, 1], light); solid.quad(P(u0, v1, -1.5), P(u1, v1, -1.5), P(u1, v1, H), P(u0, v1, H), [bx, by, 0], [0, 0, 1, 1], grey)
    for (const [u, s] of [[u0, -1], [u1, 1]]) { const i = solid.v(...P(u, v0, -1.5) as [number, number, number], [ax * s, ay * s, 0], 0, 0, grey); solid.v(...P(u, v1, -1.5) as [number, number, number], [ax * s, ay * s, 0], 0, 0, grey); solid.v(...P(u, v1, rise) as [number, number, number], [ax * s, ay * s, 0], 0, 0, grey); solid.v(...P(u, v0, 1.9) as [number, number, number], [ax * s, ay * s, 0], 0, 0, grey); solid.ix.push(i, i + 1, i + 2, i, i + 2, i + 3) }
    if (H > 8.5 && deep > 6) { const z = H + 2.2, R = [.86, .87, .89]; solid.quad(P(u0, v0 + deep * .12, z + .9), P(u1, v0 + deep * .12, z + .9), P(u1, v1 + .6, z), P(u0, v1 + .6, z), UP, [0, 0, 1, 1], R); solid.quad(P(u0, v0 + deep * .12, z + .3), P(u1, v0 + deep * .12, z + .3), P(u1, v0 + deep * .12, z + .95), P(u0, v0 + deep * .12, z + .95), [-bx, -by, 0], [0, 0, 1, 1], R)
      for (let u = u0 + .4; u <= u1; u += Math.max(8, (L - .8) / Math.max(1, Math.round(L / 14)))) solid.quad(P(u - .2, v1, rise - 1), P(u + .2, v1, rise - 1), P(u + .2, v1, z), P(u - .2, v1, z), [-bx, -by, 0], [0, 0, 1, 1], light) }
    }
  }
  // the gantry over the line, and its five lights
  const box = (x: number, y: number, z: number, a: number[], b: number[], s: number[], col: number[]) => { const q = (i: number, j: number, k: number) => [x + a[0] * s[0] * i + b[0] * s[1] * j, y + a[1] * s[0] * i + b[1] * s[1] * j, z + s[2] * k]
    for (const [e, f, g, h, n] of [[[-1, -1], [1, -1], 0, 0, [-b[0], -b[1], 0]], [[1, 1], [-1, 1], 0, 0, [b[0], b[1], 0]], [[1, -1], [1, 1], 0, 0, [a[0], a[1], 0]], [[-1, 1], [-1, -1], 0, 0, [-a[0], -a[1], 0]]] as [number[], number[], number, number, number[]][]) { void g; void h; solid.quad(q(e[0], e[1], 0), q(f[0], f[1], 0), q(f[0], f[1], 1), q(e[0], e[1], 1), n, [0, 0, 1, 1], col) }
    solid.quad(q(-1, -1, 1), q(1, -1, 1), q(1, 1, 1), q(-1, 1, 1), UP, [0, 0, 1, 1], col); solid.quad(q(-1, -1, 0), q(1, -1, 0), q(1, 1, 0), q(-1, 1, 0), [0, 0, -1], [0, 0, 1, 1], col) }
  { const i = 1, m = c.mid, R = [c.right[2 * i], c.right[2 * i + 1]], F = [-R[1], R[0]], z = m[3 * i + 2], W = c.half[i] + 3, dark = [.1, .105, .12]; for (const s of [-1, 1]) box(m[3 * i] + R[0] * W * s, m[3 * i + 1] + R[1] * W * s, z - .5, R, F, [.28, .28, 7.6], dark); box(m[3 * i], m[3 * i + 1], z + 6.4, R, F, [W, .35, 1.1], dark)
    for (let k = -2; k <= 2; k++) box(m[3 * i] + R[0] * k * 1.5 - F[0] * .4, m[3 * i + 1] + R[1] * k * 1.5 - F[1] * .4, z + 5.55, R, F, [.42, .12, .85], [.02, .02, .022]) }
  // a bridge where the lap crosses itself: the deck, its walls, and the walls that hold the banks on both sides
  for (const b of c.bridges) {
    const m = c.mid, n = c.n, floor = m[3 * b.low + 2] - 1.8, K = Math.ceil((b.span + 24) / 5), grey = [.52, .52, .5], light = [.66, .66, .64], P = (k: number, side: number, out: number, z?: number): number[] => { const a = Math.floor(k), t = k - a, i = (b.up + a + n) % n, j = (i + 1) % n, q = (o: number) => { const d = side * (c.half[o] + out); return [m[3 * o] + c.right[2 * o] * d, m[3 * o + 1] + c.right[2 * o + 1] * d, m[3 * o + 2]] }, u = q(i), v = q(j), p = u.map((x, w) => x + (v[w] - x) * t); if (z != null) p[2] = z; return p }
    const up = (p: number[], z: number) => [p[0], p[1], p[2] + z], e = b.span / 5, cuts = [-K, ...Array.from({ length: 2 * K }, (_, q) => q - K + 1), -e, e].sort((x, y) => x - y)
    for (const side of [-1, 1]) { const R = c.right, w = b.up, N = [R[2 * w] * side, R[2 * w + 1] * side, 0], I = [-N[0], -N[1], 0]
      for (let q = 0; q + 1 < cuts.length; q++) { const [a, z] = [cuts[q], cuts[q + 1]]; if (z - a < .01) continue; const open = Math.abs((a + z) / 2) < e, A = P(a, side, 1.75), Z = P(z, side, 1.75), a1 = P(a, side, 1.4), z1 = P(z, side, 1.4), low = (p: number[]) => open ? up(p, -1.3) : [p[0], p[1], floor]
        solid.quad(low(A), low(Z), up(Z, 1), up(A, 1), N, [0, 0, 1, 1], open ? light : grey); solid.quad(up(a1, -.2), up(z1, -.2), up(z1, 1), up(a1, 1), I, [0, 0, 1, 1], light); solid.quad(up(a1, 1), up(z1, 1), up(Z, 1), up(A, 1), UP, [0, 0, 1, 1], light)
        if (open && side > 0) solid.quad(up(P(a, -1, 1.75), -1.3), up(P(z, -1, 1.75), -1.3), up(Z, -1.3), up(A, -1.3), [0, 0, -1], [0, 0, 1, 1], grey) } }
    for (const k of [-e, e]) solid.quad(P(k, -1, 1.75, floor), P(k, 1, 1.75, floor), up(P(k, 1, 1.75), -1.3), up(P(k, -1, 1.75), -1.3), [m[3 * b.low] - P(k, 0, 0)[0], m[3 * b.low + 1] - P(k, 0, 0)[1], 0].map(v => v / b.span), [0, 0, 1, 1], grey)
  }
  // masts with floodlights where it is raced in the dark
  const glows: number[] = []
  if (night) { for (let s = 0, k = 0; s < c.n; s += 11, k++) { const side = k % 2 ? 1 : -1, d = c.half[s] + (p?.street ? 4.5 : 13), x = c.mid[3 * s] + c.right[2 * s] * side * d, y = c.mid[3 * s + 1] + c.right[2 * s + 1] * side * d, z = c.height(x, y), R = [c.right[2 * s], c.right[2 * s + 1]], F = [-R[1], R[0]]; const q = c.near(x, y); if (q && q.d < c.half[q.i] + 2) continue; box(x, y, z, R, F, [.16, .16, 13], [.2, .21, .23]); box(x - R[0] * side * .8, y - R[1] * side * .8, z + 12.6, R, F, [1.1, 1.5, .35], [.16, .17, .19]); glows.push(x - R[0] * side, y - R[1] * side, z + 12.4) } }
  const add = (q: Pile, m: THREE.Material, order = 0) => { if (!q.ix.length) return; const o = q.mesh(m); o.renderOrder = order; group.add(o) }
  add(rail, look('rail', { alphaTest: .45 })); add(wall, look('wall')); add(tyres, look('tyres')); add(hedge, look('hedge')); add(crowd, look('crowd')); add(solid, plain)
  { const lit = night || sky.kind === 'dusk' ? PICTURES.lit() : null; if (lit) maps.push(lit); add(houses, look('windows', lit ? { emissiveMap: lit, emissive: new THREE.Color('#ffffff'), emissiveIntensity: night ? .75 : .35 } : {})) }
  add(fence, look('fence', { transparent: true, depthWrite: false }), 2)
  if (glows.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(glows, 3)); const map = picture(64, 64, q => { const l = q.createRadialGradient(32, 32, 0, 32, 32, 32); l.addColorStop(0, '#ffffff'); l.addColorStop(.14, '#f4f8ffd0'); l.addColorStop(.4, '#cfe0ff38'); l.addColorStop(1, '#cfe0ff00'); q.fillStyle = l; q.fillRect(0, 0, 64, 64) }); maps.push(map); const m = new THREE.PointsMaterial({ map, size: 11, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }); mats.push(m); const o = new THREE.Points(g, m); o.renderOrder = 3; group.add(o) }
  const trees = plantTrees(c, most)
  return { group, trees, free: () => { for (const o of group.children) (o as THREE.Mesh).geometry.dispose(); for (const m of mats) m.dispose(); for (const t of maps) t.dispose() },
    shadows: (g, dx, dy) => {
      for (const b of p?.buildings ?? []) { const f = b.ring, h = Math.min(b.high, 40) + (b.stand ? 2 : 0), ox = dx * h, oy = dy * h; g.beginPath(); for (let i = 0; i < f.length; i += 2) { const j = (i + 2) % f.length, q = [f[i], f[i + 1], f[j], f[j + 1], f[j] + ox, f[j + 1] + oy, f[i] + ox, f[i + 1] + oy], turn = (q[2] - q[0]) * (q[5] - q[1]) - (q[3] - q[1]) * (q[4] - q[0]) > 0, o = turn ? [0, 1, 2, 3] : [3, 2, 1, 0]; o.forEach((k, w) => w ? g.lineTo(q[2 * k], q[2 * k + 1]) : g.moveTo(q[2 * k], q[2 * k + 1])); g.closePath() } g.fill('nonzero'); g.beginPath(); for (let i = 0; i < f.length; i += 2) if (i) g.lineTo(f[i] + ox, f[i + 1] + oy); else g.moveTo(f[i] + ox, f[i + 1] + oy); g.fill() }
      const l = Math.hypot(dx, dy) || 1, a = Math.atan2(dy, dx); for (const t of trees) { const w = t.high * (t.cell === 6 ? .1 : t.cell === 3 || t.cell === 4 ? .2 : .3), m = t.high * .52; g.beginPath(); g.ellipse(t.x + dx * m, t.y + dy * m, w * Math.max(1, l * .8), w, a, 0, 7); g.fill() }
      g.lineWidth = 1.1 * l; g.strokeStyle = '#000'
    } }
}
