// The lap in the world it was driven in: the circuit with its real surroundings, the cars on it, and four cameras. Everything that
// stands still is built once; a frame moves the cars and the camera, and nothing in it swings or springs.
import * as THREE from 'three'
import type { Lap } from '../lapMath'
import { timeAt } from '../lapMath'
import { EVERY, type Drawing, type Look, type Spot } from '../look'
import { add, dot, norm, rgb, RED, sub, type Mode, type Road, type V3 } from '../road'
import { Car, copies, loadCar, matrix } from './cars'
import { Course, type Way } from './course'
import { landMesh, paintGround, roadMesh, type Painted } from './ground'
import { loadPlace } from './place'
import { dome, skyOf, type Sky } from './sky'
import { buildThings, treeMesh, type Things } from './things'

const UP: V3 = [0, 0, 1]
export type Scene = { layout: string; rotation: number; circuit: string; date: string; wet: boolean }
/** Side by side, but never the place a car really took: no feed says that. */
const beside = (k: number, n: number) => n < 3 ? (k ? 1.35 : -1.35) : [-2.5, 0, 2.5][k]

/** Loads all of it; the picture before stays until it is there. */
export async function openWorld(canvas: HTMLCanvasElement, road: Road, colours: string[], scene: Scene, signal: AbortSignal, tell: (step: string, share: number) => void = () => {}): Promise<World> {
  // a moment for the page to show how far it is; a page in the background paints nothing, so it does not wait for that
  const breathe = async () => { await new Promise<void>(r => { const t = setTimeout(r, 80); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r) }) }); if (signal.aborted) throw new DOMException('left', 'AbortError') }
  let come = 0; const got = <T,>(x: Promise<T>) => x.then(v => { tell('Reading the map', .08 + .42 * ++come / 7); return v }); tell('Reading the map', .08)
  const small = Math.min(innerWidth, innerHeight) < 700, pictures = new THREE.TextureLoader(), sky0 = (north: number, lat: number) => skyOf(scene.circuit, lat, north, scene.date, scene.wet)
  const [place, model] = await Promise.all([got(loadPlace(scene.layout, scene.rotation, signal)), got(loadCar())]), sky = sky0(place?.north ?? Math.PI / 2, place?.lat ?? 45), names = ['asphalt', place?.ground === 'sand' ? 'sand' : 'grass', 'gravel', 'trees', `sky-${sky.wet && sky.kind === 'day' ? 'wet' : sky.kind === 'night' ? 'dusk' : sky.kind}`]
  const loaded = new Map(await Promise.all(names.map(async n => [n, await got(pictures.loadAsync(`/world/${n}.webp`))] as const)))
  if (signal.aborted) { for (const t of loaded.values()) t.dispose(); throw new DOMException('left', 'AbortError') }
  tell('Laying the road', .58); await breathe()
  const course = new Course(road, place)
  tell('Putting up stands, buildings and trees', .74); await breathe()
  const w = new World(canvas, road, colours, course, sky, model, loaded, names[4], small)
  // the graphics driver prepares beside the page, which stays usable
  tell('Setting the light', .9); await breathe().catch(e => { w.destroy(); throw e })
  await w.prepare(); tell('Setting the light', 1); return w
}

export class World implements Drawing {
  private r: THREE.WebGLRenderer; private s = new THREE.Scene; private cam = new THREE.PerspectiveCamera(50, 1, .3, 14000); private eye2 = new THREE.PerspectiveCamera(46, 1, 1, 9000)
  private C: V3[]; private laps: Lap[]; private cars: Car[]; private strobes: THREE.InstancedMesh[][]; private marks: THREE.InstancedMesh[][]
  private painted: Painted; private things: Things; private dome: THREE.Mesh; private sun: THREE.DirectionalLight
  private lines = new Map<string, THREE.Object3D>(); private trail: THREE.Mesh[]; private fog: THREE.FogExp2; private treesFog: THREE.IUniform
  private w = 1; private h = 1; private ready = false; private hits: { s: number; x: number; y: number }[] = []
  constructor(canvas: HTMLCanvasElement, private road: Road, private colours: string[], readonly course: Course, readonly sky: Sky, model: Awaited<ReturnType<typeof loadCar>>, private pictures: Map<string, THREE.Texture>, dome_: string, small: boolean) {
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = sky.exposure; r.autoClear = false
    this.C = colours.map(rgb); this.laps = road.laps; const s = this.s; s.matrixWorldAutoUpdate = true
    this.fog = new THREE.FogExp2(sky.haze, .0004); s.fog = this.fog
    const photo = pictures.get(dome_)!; this.dome = dome(sky, photo); s.add(this.dome)
    const from = new THREE.Vector3(Math.cos(sky.azimuth) * Math.cos(sky.high), Math.sin(sky.azimuth) * Math.cos(sky.high), Math.sin(sky.high)); this.from = from
    const sun = this.sun = new THREE.DirectionalLight(sky.sun, sky.power); sun.castShadow = sky.shadow > .2; sun.shadow.mapSize.set(1024, 1024); const c = sun.shadow.camera; c.left = c.bottom = -9; c.right = c.top = 9; c.near = 1; c.far = 60; sun.shadow.bias = -.0006; sun.shadow.normalBias = .02; sun.shadow.radius = 2.2; s.add(sun, sun.target)
    s.add(new THREE.HemisphereLight(sky.haze.clone().lerp(new THREE.Color('#ffffff'), .35), new THREE.Color(sky.kind === 'night' ? '#20242c' : '#6d6a5c'), sky.fill))
    this.things = buildThings(course, sky, small ? 5000 : 16000); s.add(this.things.group)
    this.painted = paintGround(course, sky, n => pictures.get(n) ?? pictures.get('sand') ?? pictures.get('grass')!, small ? 2048 : Math.min(4096, r.capabilities.maxTextureSize), this.things.shadows)
    s.add(landMesh(course, this.painted, sky, photo), roadMesh(course, this.painted, sky, photo)); const t = treeMesh(course, this.things.trees, sky, pictures.get('trees')!); this.treesFog = (t.material as THREE.ShaderMaterial).uniforms.fog; t.renderOrder = 1; s.add(t)
    this.cars = this.laps.map((l, k) => new Car(model, colours[k], l.who.driver.number, l.info.compound, sky, photo)); for (const x of this.cars) s.add(x.body, x.ghost)
    this.strobes = colours.map(h => copies(model, h, 61, .78)); this.marks = colours.map(h => copies(model, h, 1, 1)); for (const x of [...this.strobes, ...this.marks].flat()) { x.visible = false; s.add(x) }
    this.trail = colours.map(h => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(2 * 28 * 4 * 3), 3)); const al = new Float32Array(2 * 28 * 4 * 4), q = new THREE.Color(h), ix: number[] = []; for (let i = 0; i < 56; i++) for (let v = 0; v < 4; v++) al.set([q.r, q.g, q.b, .34 * (1 - ((i % 28) + (v > 1 ? 1 : 0)) / 28)], (i * 4 + v) * 4); for (let i = 0; i < 56; i++) ix.push(4 * i, 4 * i + 1, 4 * i + 3, 4 * i, 4 * i + 3, 4 * i + 2)
      g.setAttribute('color', new THREE.BufferAttribute(al, 4)); g.setIndex(ix); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5 })); m.frustumCulled = false; m.renderOrder = 7; s.add(m); return m })
    for (const o of [this.things.group, ...this.things.group.children]) { o.matrixAutoUpdate = false; o.updateMatrix() }
  }
  private from: THREE.Vector3
  async prepare() { this.sun.castShadow = this.sky.shadow > .2; await this.r.compileAsync(this.s, this.cam) }
  resize(width: number, height: number, scale: number) { this.w = width; this.h = height; this.r.setPixelRatio(scale); this.r.setSize(width, height, false); this.ready = true }
  destroy() { for (const c of this.cars) c.free(); for (const o of this.lines.values()) o.traverse(x => { (x as THREE.Mesh).geometry?.dispose() }); this.things.free(); this.painted.free(); for (const t of this.pictures.values()) t.dispose(); this.s.traverse(x => { const m = x as THREE.Mesh; m.geometry?.dispose(); for (const q of [m.material].flat()) q?.dispose() }); this.r.dispose(); this.r.forceContextLoss() }

  /** A line on the road for every lap: what the reader has chosen to see, red where the car brakes. */
  private line(key: string, way: Way, opt: { side: (k: number) => number; half: number; up: number; mode: Mode | 'pedals'; from: number; to: number; step: number; alpha: number; walls?: number }) {
    for (const [k, o] of this.lines) o.visible = k === key || k === key + '!'
    if (this.lines.has(key)) return
    // a corner's lines are kept only while it is looked at
    if (key.startsWith('corner')) for (const [k, o] of this.lines) if (k.startsWith('corner')) { (o as THREE.Mesh).geometry.dispose(); this.s.remove(o); this.lines.delete(k) }
    const { road } = this, p: number[] = [], c: number[] = [], ix: number[] = [], wall = opt.walls ?? 0
    const strip = (k: number, a: (s: number) => [V3, V3], paint: (s: number) => [V3, number, number]) => { let before = -1; for (let s = opt.from; s <= opt.to + .01; s += opt.step) { const [x, y] = a(Math.min(s, opt.to)), [q, al, be] = paint(s), i = p.length / 3; p.push(...x, ...y); const L = new THREE.Color().setRGB(q[0], q[1], q[2], THREE.SRGBColorSpace); c.push(L.r, L.g, L.b, al, L.r, L.g, L.b, be); if (before >= 0) ix.push(before, before + 1, i + 1, before, i + 1, i); before = i } void k }
    this.laps.forEach((_, k) => {
      const mode = opt.mode, red = (s: number, q: V3): V3 => { const b = Math.min(1, Math.max(0, road.brake(k, s))); return q.map((v, i) => v + (RED[i] - v) * b) as V3 }
      const colour = (s: number): [V3, number, number] => { if (mode === 'pedals') { const [q, a] = road.pedal(k, s); return [q, Math.min(.6, a * 1.6), Math.min(.6, a * 1.6)] } const [q, a] = road.paint(k, s, mode, this.C); return [mode === 'faster' ? red(s, q) : q, opt.alpha * Math.max(.45, a), opt.alpha * Math.max(.45, a)] }
      if (!wall || k < 2) strip(k, s => { const f = way.at(s, opt.side(k), opt.up); return [add(f.p, f.r, -opt.half), add(f.p, f.r, opt.half)] }, colour)
      if (wall && k < 2) { const tall = (s: number) => road.speed(k, s) / 300 * wall
        strip(k, s => { const f = way.at(s, opt.side(k) * 1.6); return [f.p, add(f.p, UP, tall(s))] }, s => [red(s, this.C[k]), .1, .62]); strip(k, s => { const f = way.at(s, opt.side(k) * 1.6), t = tall(s); return [add(f.p, UP, t), add(f.p, UP, t + wall * .03)] }, s => [red(s, this.C[k]), 1, 1]) }
    })
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 4)); g.setIndex(ix)
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: !wall, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); m.frustumCulled = false; m.renderOrder = 5; this.lines.set(key, m); this.s.add(m)
  }
  private aim(cam: THREE.PerspectiveCamera, eye: V3, to: V3, fov: number, near: number, aspect: number, shift: [number, number] = [0, 0]) {
    cam.fov = fov; cam.near = near; cam.aspect = aspect; cam.up.set(0, 0, 1); cam.position.set(...eye); cam.lookAt(...to); cam.updateProjectionMatrix(); const e = cam.projectionMatrix.elements; e[8] -= shift[0]; e[9] -= shift[1]; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); cam.updateMatrixWorld()
  }
  private spot(id: string, p: V3, on = true): Spot { const v = new THREE.Vector3(...p).applyMatrix4(this.cam.matrixWorldInverse), z = -v.z; v.applyMatrix4(this.cam.projectionMatrix); return { id, x: (v.x * .5 + .5) * this.w, y: (.5 - v.y * .5) * this.h, on: on && z > .5 } }
  private shadowAt(p: V3) { const t = this.sun.target.position.set(...p); this.sun.position.copy(t).addScaledVector(this.from, 30); this.sun.target.updateMatrixWorld() }
  private thick(v: number) { this.fog.density = v; this.treesFog.value = v }
  private shoot(cam: THREE.PerspectiveCamera) { this.dome.position.copy(cam.position); this.dome.scale.setScalar(cam.far * .6); this.dome.updateMatrixWorld(); this.r.render(this.s, cam) }

  frame(o: Look): Spot[] {
    if (!this.ready || this.r.getContext().isContextLost()) return []
    for (const x of [...this.strobes, ...this.marks].flat()) x.visible = false
    for (const t of this.trail) t.visible = false
    this.r.setScissorTest(false); this.r.setViewport(0, 0, this.w, this.h); this.r.clear()
    return o.cam === 'ride' ? this.ride(o) : o.cam === 'ghost' ? this.ghost(o) : o.cam === 'whole' ? this.whole(o) : this.corner(o)
  }
  private put(o: Look, way: Way, side: (k: number) => number, as: (k: number) => 'solid' | 'ghost' | 'none', size = 1) { return o.at.map((s, k) => { const f = way.at(s, side(k)); this.cars[k].put(f, s, way.bend(s + 1.6), as(k), size); return f }) }
  private tail(k: number, way: Way, s: number, side: number) {
    const m = this.trail[k], a = m.geometry.getAttribute('position') as THREE.BufferAttribute; m.visible = true; let n = 0
    for (const e of [-.78, .78]) for (let i = 0; i < 28; i++) for (const d of [2.2 + i, 3.2 + i]) { const f = way.at(s - d, side + e, .03); for (const w of [-.07, .07]) { a.setXYZ(n++, f.p[0] + f.r[0] * w, f.p[1] + f.r[1] * w, f.p[2] + f.r[2] * w) } }
    a.needsUpdate = true
  }

  private ride(o: Look): Spot[] {
    const { road, course: { calm } } = this, n = this.laps.length, L = road.L, s = o.at[o.follow], aspect = this.w / this.h, wide = aspect > 1.2, side = (k: number) => beside(k, n)
    this.line('ride.' + o.mode, calm, { side, half: .11, up: .035, mode: o.mode, from: 0, to: L, step: 2, alpha: .92 })
    const F = this.put(o, calm, side, () => 'solid'), aside = wide ? -.1 : side(o.follow) * .8
    const eye = add(calm.at(s - 8.6, aside).p, UP, 2.75), ahead = add([10, 20, 32, 45, 45].reduce((t, d) => add(t, calm.at(s + d).p, .2), [0, 0, 0] as V3), UP, 1.05), fov = wide ? 54 : Math.min(80, 2 * Math.atan(Math.tan(31 * Math.PI / 180) / aspect) * 180 / Math.PI)
    // it looks down the road, but never so far round a hairpin that the car it follows leaves the picture
    const car = calm.at(s).p, way = Math.atan2(car[1] - eye[1], car[0] - eye[0]), turn = Math.atan2(ahead[1] - eye[1], ahead[0] - eye[0]) - way, most = wide ? .35 : .16, a = way + most * Math.tanh(Math.atan2(Math.sin(turn), Math.cos(turn)) / most), far = Math.hypot(ahead[0] - eye[0], ahead[1] - eye[1], 10), to: V3 = [eye[0] + Math.cos(a) * far, eye[1] + Math.sin(a) * far, ahead[2]]
    this.thick(this.haze()); this.aim(this.cam, eye, to, fov, .5, aspect, [0, wide ? .1 : .02]); this.shadowAt(calm.at(s + 3).p); F.forEach((_, k) => this.tail(k, calm, o.at[k], side(k))); this.shoot(this.cam); this.hits = []
    return [...F.map((f, k) => this.spot('car' + k, add(f.p, UP, 1.35), Math.abs(o.at[k] - s) < 260)), ...road.turns.map((t, i) => { const far = (t.d - s + L) % L; return this.spot('turn' + i, add(calm.at(t.d).p, UP, 7), far > 14 && far < 420) })]
  }
  private haze() { return this.sky.kind === 'night' ? .0016 : this.sky.wet ? .0011 : .00042 }

  /** One solid car, the others see-through, all on the same line: from the car itself or from above. */
  private ghost(o: Look): Spot[] {
    const { road, course: { line } } = this, me = o.follow, s = o.at[me], aspect = this.w / this.h, wide = aspect > 1.2, T = road.turns.find(t => t.d > s + 5) ?? road.turns[0], onboard = o.seat === 'onboard'
    const rest = o.at.map((_, k) => k).filter(k => k !== me), g = rest.reduce((a, b) => Math.abs(o.at[b] - s) < Math.abs(o.at[a] - s) ? b : a, rest[0])
    for (const x of this.lines.values()) x.visible = false
    const F = this.put(o, line, () => 0, k => k === me ? 'solid' : 'ghost'), A = F[me]; this.brakes(T); for (const k of rest) this.tail(k, line, o.at[k], 0)
    this.thick(this.haze()); this.shadowAt(line.at(s + 2).p)
    const above = (cam: THREE.PerspectiveCamera, asp: number, shift: [number, number]) => { const h = norm(sub(line.at(s + 16).p, line.at(s - 8).p)), B = line.at(s + Math.max(-60, Math.min(60, o.at[g] - s))).p, M = add(A.p, B, 1).map(v => v / 2) as V3, far = 1 + Math.min(60, Math.abs(o.at[g] - s)) / 26; this.aim(cam, add(add(M, h, -15.5 * far), UP, 9.5 * far), add(M, h, 6), asp > 1.2 ? 42 : 56, 1, asp, shift) }
    if (onboard) { const e = add(add(A.p, A.f, -.3), A.u, 1.27), to = add([8, 14, 22].reduce((t, d) => add(t, line.at(s + d).p, 1 / 3), [0, 0, 0] as V3), UP, .62); this.aim(this.cam, e, to, wide ? 62 : 78, .16, aspect, [0, -.02]) } else above(this.cam, aspect, [0, -.1])
    this.shoot(this.cam)
    const spots = [...F.map((f, k) => this.spot('car' + k, add(f.p, UP, 1.4), !(onboard && k === me) && Math.abs(o.at[k] - s) < 300)), ...(T?.laps.map((q, k) => this.spot('brake' + k, line.at(q.brake ?? 0, k ? 2.6 : -2.6).p, onboard && q.brake != null && q.brake - s > 6 && q.brake - s < 260)) ?? [])]
    if (o.inset && onboard) { const { x, y, w, h } = o.inset, b = this.h - y - h; this.r.setViewport(x, b, w, h); this.r.setScissor(x, b, w, h); this.r.setScissorTest(true); this.r.clear(); above(this.eye2, w / h, [0, -.05]); this.shoot(this.eye2); this.r.setScissorTest(false) }
    this.hits = []; return spots
  }
  private stops: THREE.Mesh[] | null = null; private stopsAt = ''
  /** Across the road, in each lap's colour, where it starts to brake for the next turn. */
  private brakes(T: Road['turns'][number] | undefined) {
    const line = this.course.line, c = this.course; this.stops ??= this.colours.map((h, k) => { const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: h, toneMapped: false, transparent: true, opacity: .92, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6 })); m.renderOrder = 6; m.frustumCulled = false; m.name = 'stop' + k; this.s.add(m); this.lines.set('stop' + k, m); return m })
    this.stops.forEach((m, k) => { m.visible = T?.laps[k]?.brake != null }); if (!T || this.stopsAt === T.name) return
    this.stopsAt = T.name; T.laps.forEach((q, k) => { if (q.brake == null) return; const p: number[] = []; for (const d of [0, .55]) { const f = line.at(q.brake + d, 0, .04), i = c.near(f.p[0], f.p[1]); const h = i ? c.half[i.i] - .3 : 6, e = i ? i.side : 0; p.push(...add(f.p, f.r, -h - e), ...add(f.p, f.r, h - e)) } this.stops![k].geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); this.stops![k].geometry.setIndex([0, 1, 3, 0, 3, 2]) })
  }

  private whole(o: Look): Spot[] {
    const { road, course: { calm } } = this, r = road.size, n = this.laps.length, half = Math.max(5, r / 150), wall = r * .11
    this.line('whole.' + o.mode, calm, { side: k => (n < 3 ? (k ? .5 : -.5) : [-.67, 0, .67][k]) * half, half: n < 3 ? half * .5 : half * .33, up: r * .0016 + .3, mode: o.mode, from: 0, to: road.L, step: Math.max(4, road.L / 1150), alpha: .95, walls: wall })
    const upright = this.w < this.h, a = (upright ? road.long + (road.long > 0 ? Math.PI : 0) : -118 * Math.PI / 180) + o.yaw * Math.PI / 180, t = Math.max(12, Math.min(85, 40 + o.tilt)) * Math.PI / 180, aspect = this.w / this.h, D = r * 2.45 * (upright ? Math.max(1, 1.35 / aspect * Math.min(1, road.slim + .12)) : Math.max(1, 1.45 / aspect)), c: V3 = [road.mid[0], road.mid[1], road.climb * .4]
    this.thick(this.sky.kind === 'night' ? .00006 : .00008); this.aim(this.cam, add(c, [Math.cos(a) * Math.cos(t) * D, Math.sin(a) * Math.cos(t) * D, Math.sin(t) * D]), c, 38, 25, aspect, [0, -.06])
    const F = this.put(o, calm, () => 0, () => 'none'), size = r / 62; this.shadowAt(F[0].p); F.forEach((_, k) => { const f = calm.at(o.at[k], (n < 3 ? (k ? 1 : -1) : [-1.4, 0, 1.4][k]) * half, .5); for (const m of this.marks[k]) { m.visible = true; m.setMatrixAt(0, matrix(f, size)); m.instanceMatrix.needsUpdate = true } })
    this.shoot(this.cam); this.hits = Array.from({ length: 240 }, (_, i) => { const s = i / 240 * road.L, q = this.spot('', calm.at(s).p); return { s, x: q.x, y: q.y } })
    return [...F.map((f, k) => this.spot('car' + k, f.p)), ...road.turns.map((q, i) => this.spot('turn' + i, add(calm.at(q.d).p, UP, road.speed(q.who, q.d) / 300 * wall)))]
  }

  private corner(o: Look): Spot[] {
    const { road, course: { calm } } = this, T = road.turns[o.turn], w = road.corner(o.turn), n = this.laps.length, side = (k: number) => beside(k, n)
    // from the side the turn does not point to, the way in at the back; as close as shows all of it
    const A = calm.at(w.from).p, B = calm.at(w.to).p, apex = calm.at(T.d).p, half: V3 = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, apex[2]]
    let q = sub(apex, half); q[2] = 0; if (Math.hypot(...q) < 12) q = sub(B, A); q[2] = 0; q = norm(q)
    let l: V3 = [-q[1], q[0], 0]; if (dot(sub(A, half), l) < 0) l = [-l[0], -l[1], 0]
    const pts = Array.from({ length: 25 }, (_, i) => calm.at(w.from + (w.to - w.from) * i / 24).p), c = pts.reduce((t, p) => add(t, p, 1 / 25), [0, 0, 0] as V3), aspect = this.w / this.h, wide = aspect > 1.2, f = 1 / Math.tan(25 * Math.PI / 180)
    const view = (yaw: number, tilt: number) => { const a = yaw * Math.PI / 180, t = tilt * Math.PI / 180, back: V3 = [-(l[0] * Math.cos(a) - l[1] * Math.sin(a)) * Math.cos(t), -(l[0] * Math.sin(a) + l[1] * Math.cos(a)) * Math.cos(t), Math.sin(t)]
      for (let D = 45; ; D *= 1.04) { const eye = add(c, back, D), z = norm(sub(eye, c)), x = norm([-z[1], z[0], 0]), y: V3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]], q = pts.map(p => { const v = sub(p, eye), d = -dot(v, z); return [d, dot(v, x) * f / aspect / d, dot(v, y) * f / d] }), X = q.map(v => v[1]), Y = q.map(v => v[2]), lo = [Math.min(...X), Math.min(...Y)], hi = [Math.max(...X), Math.max(...Y)], tall = hi[1] - lo[1]
        if (D > 900 || q.every(v => v[0] > 8) && hi[0] - lo[0] < 1.55 && tall < (wide ? 1.35 : .74)) return { D, eye, shift: [-(lo[0] + hi[0]) / 2 - (wide && tall > .9 ? .08 : 0), -(lo[1] + hi[1]) / 2 - (!wide ? -.14 : tall > .9 ? .1 : -.04)] as [number, number] } } }
    // a long sweep is seen from beside it instead, where the window shows much more of it
    const [plain, ...others] = [0, 90, -90].map(y => ({ y, D: view(y, 38).D })), near = others.reduce((a, b) => b.D < a.D ? b : a), from = near.D < plain.D * .75 ? near : plain, { D, eye, shift } = view(from.y + o.yaw, Math.max(14, Math.min(85, 38 + o.tilt)))
    const mode = o.pedals ? 'pedals' : o.mode; this.line(`corner${o.turn}.${mode}`, calm, { side, half: n > 2 ? .95 : 1.3, up: .035, mode, from: w.from, to: w.to, step: 1, alpha: .6 })
    const here = o.at.map(s => s >= w.from + 3 && s <= w.to - 3), size = Math.max(1, Math.min(1.7, D / 95)), F = this.put(o, calm, side, k => here[k] ? 'solid' : 'none', size)
    // a car every 0.3 s, all laps at the same moments
    const t0 = timeAt(this.laps[0], T.d), count = this.laps.map(() => 0); for (let i = -30; i <= 30; i++) road.together(o.turn, t0 + i * EVERY).forEach((s, k) => { if (s > w.from + 4 && s < w.to - 4 && Math.abs(s - o.at[k]) > 5) { const m = matrix(calm.at(s, side(k)), size); for (const x of this.strobes[k]) x.setMatrixAt(count[k], m); count[k]++ } })
    this.strobes.forEach((x, k) => { for (const m of x) { m.count = count[k]; m.visible = count[k] > 0; m.instanceMatrix.needsUpdate = true } })
    this.thick(this.haze() * .6); this.aim(this.cam, eye, c, 50, 1.5, aspect, shift); this.shadowAt(F[0].p); this.shoot(this.cam)
    this.hits = Array.from({ length: 60 }, (_, i) => { const s = w.from + (w.to - w.from) * i / 59, p = this.spot('', calm.at(s).p); return { s, x: p.x, y: p.y } })
    return [...F.map((x, k) => this.spot('car' + k, add(x.p, UP, 1.5 * size), here[k])), ...T.laps.map((q, k) => this.spot('brake' + k, calm.at(q.brake ?? T.d, k === 1 ? 7.6 : -7.6).p, q.brake != null && q.brake > w.from))]
  }
  near(x: number, y: number) { let best = null as number | null, d = 26; for (const h of this.hits) { const q = Math.hypot(h.x - x, h.y - y); if (q < d) { d = q; best = h.s } } return best }
}
