// The car: one model of our own (see frontend/models/car.py), painted in the colours of every team, its wheels turning as fast as it drives.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Frame } from '../road'
import { mirror, type Sky } from './sky'

export type Model = { near: THREE.Group; far: THREE.Group }
export async function loadCar(): Promise<Model> { const l = new GLTFLoader(), [a, b] = await Promise.all([l.loadAsync('/models/car.glb'), l.loadAsync('/models/car-far.glb')]); return { near: a.scene as THREE.Group, far: b.scene as THREE.Group } }

const BAND: Record<string, string> = { SOFT: '#e3202b', MEDIUM: '#f0c419', HARD: '#e8e8ea', INTERMEDIATE: '#2ea44f', WET: '#2a6fdb', HYPERSOFT: '#f4a6c0', ULTRASOFT: '#8e44ad', SUPERSOFT: '#e3202b', SUPERHARD: '#e67e22' }
const RADIUS = .36
/** Two tones of the team's colour that hold in the sun: never white, never black. */
function tones(hex: string) { const c = new THREE.Color(hex), h = { h: 0, s: 0, l: 0 }; c.getHSL(h); return { paint: new THREE.Color().setHSL(h.h, Math.min(1, h.s * 1.06), Math.max(.13, Math.min(.56, h.l * .84))), accent: h.l > .72 ? new THREE.Color('#1b1d22') : new THREE.Color('#eceef2') } }

function paintOf(name: string, hex: string, compound: string | null, wet: boolean): THREE.MeshStandardMaterial {
  const t = tones(hex), S = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, ...p })
  switch (name) {
    case 'paint': return new THREE.MeshPhysicalMaterial({ vertexColors: true, color: t.paint, roughness: .42, metalness: .18, clearcoat: 1, clearcoatRoughness: .07 })
    case 'accent': return S({ color: t.accent, roughness: .35 })
    case 'helmet': return new THREE.MeshPhysicalMaterial({ vertexColors: true, color: t.accent, roughness: .3, clearcoat: 1, clearcoatRoughness: .05 })
    case 'band': return S({ color: BAND[compound ?? ''] ?? '#8b8e94', roughness: .75, vertexColors: false })
    case 'tyre': return S({ color: '#17181a', roughness: .82 })
    case 'rim': return S({ color: '#24262b', roughness: .35, metalness: .7 })
    case 'visor': return S({ color: '#0b0c10', roughness: .08, metalness: .6 })
    case 'metal': return S({ color: '#8c9096', roughness: .32, metalness: .9 })
    case 'light': return S({ color: '#55070a', emissive: '#ff1522', emissiveIntensity: wet ? 5 : .35 })
    case 'suit': return S({ color: t.paint.clone().multiplyScalar(.7), roughness: .8 })
    case 'dark': return S({ color: '#050506', roughness: 1 })
    default: return S({ color: '#17191d', roughness: .42, metalness: .25 })
  }
}
const each = (o: THREE.Object3D, f: (m: THREE.Mesh) => void) => o.traverse(x => { if ((x as THREE.Mesh).isMesh) f(x as THREE.Mesh) })

/** The number, lying on the nose and standing on both sides of the engine cover. */
function numberOf(text: string, ink: string): THREE.Group {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d')!; g.font = 'italic 800 118px Inter, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = ink; g.fillText(text, 124, 70)
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; const m = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: .5, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.FrontSide }), out = new THREE.Group
  const flat = (w: number, h: number, o: THREE.Vector3, x: THREE.Vector3, y: THREE.Vector3) => { const q = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); q.matrixAutoUpdate = false; q.matrix.makeBasis(x.normalize(), y.normalize(), x.clone().cross(y).normalize()).setPosition(o); out.add(q) }, V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  flat(.3, .15, V(1.62, 0, .592), V(0, -1, 0), V(-.98, 0, .24)); flat(.42, .21, V(-1.78, -.013, .83), V(1, 0, 0), V(0, 0, 1)); flat(.42, .21, V(-1.78, .013, .83), V(-1, 0, 0), V(0, 0, 1)); return out
}

export class Car {
  readonly body = new THREE.Group
  readonly ghost = new THREE.Group
  private wheels: THREE.Object3D[]; private spun: { o: THREE.Object3D; front: boolean }[]; private mats: THREE.Material[] = []
  private turned = 0; private last = 0; private hull: THREE.Object3D; private film: THREE.Object3D[]; private shade: THREE.Mesh
  constructor(model: Model, hex: string, number: string, compound: string | null, sky: Sky, picture: THREE.Texture) {
    const kept = new Map<string, THREE.MeshStandardMaterial>(), get = (n: string) => { let m = kept.get(n); if (!m) { m = paintOf(n, hex, compound, sky.wet); if (n !== 'tyre' && n !== 'dark' && n !== 'suit' && n !== 'band') mirror(m, sky, picture); kept.set(n, m); this.mats.push(m) } return m }
    const hull = this.hull = model.near.clone(true); each(hull, m => { m.material = get((m.material as THREE.Material).name); m.castShadow = true; m.receiveShadow = true })
    hull.add(numberOf(number, tones(hex).accent.getStyle())); this.body.add(hull)
    this.wheels = this.wheelsOf(hull)
    // the ghost: only its nearest surface, see-through, brighter at its edges
    const deep = new THREE.MeshBasicMaterial({ colorWrite: false }), c = new THREE.Color(hex), film = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth, uniforms: { c: { value: c.lerp(new THREE.Color('#ffffff'), .12) }, day: { value: sky.kind === 'night' ? .75 : 1 } },
      vertexShader: 'varying vec3 n,v;void main(){vec4 p=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-p.xyz;gl_Position=projectionMatrix*p;}',
      fragmentShader: `varying vec3 n,v;uniform vec3 c;uniform float day;void main(){vec3 m=normalize(n),e=normalize(v);float r=pow(1.-abs(dot(m,e)),1.6);vec3 k=mix(c*(.75+.45*abs(m.y)),vec3(1.),r*.55)*day;gl_FragColor=vec4(k,.2+.66*r);
 #include <colorspace_fragment>
 }` })
    this.mats.push(deep, film); const one = model.near.clone(true), two = model.near.clone(true); each(one, m => { m.material = deep; m.renderOrder = 20 }); each(two, m => { m.material = film; m.renderOrder = 21 }); this.ghost.add(one, two); this.film = [one, two]
    this.spun = [...this.wheels, ...this.wheelsOf(one), ...this.wheelsOf(two)].map(o => ({ o, front: /_f/.test(o.name) }))
    // a soft shadow under it at any hour
    const s = document.createElement('canvas'); s.width = 64; s.height = 32; const g = s.getContext('2d')!; g.filter = 'blur(3px)'; g.fillStyle = '#000'; g.fillRect(7, 8, 50, 16); const map = new THREE.CanvasTexture(s), sm = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, opacity: sky.shadow > .5 ? .55 : .8, polygonOffset: true, polygonOffsetFactor: -3 }); this.mats.push(sm)
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.9), sm); this.shade.position.z = .045; this.shade.renderOrder = 4; this.body.add(this.shade)
    for (const o of [this.body, this.ghost]) o.matrixAutoUpdate = false
  }
  private wheelsOf(o: THREE.Object3D) { const out: THREE.Object3D[] = []; o.traverse(x => { if (/^wheel_[fr][lr]$/.test(x.name)) out.push(x) }); return out }
  /** Puts it at a place of the road; `way`: metres driven, `steer`: how much the road bends there. */
  put(f: Frame, way: number, steer: number, as: 'solid' | 'ghost' | 'none', size = 1) {
    this.body.visible = as === 'solid'; this.ghost.visible = as === 'ghost'; if (as === 'none') return
    const o = as === 'solid' ? this.body : this.ghost, k = size; o.matrix.set(f.f[0] * k, -f.r[0] * k, f.u[0] * k, f.p[0], f.f[1] * k, -f.r[1] * k, f.u[1] * k, f.p[1], f.f[2] * k, -f.r[2] * k, f.u[2] * k, f.p[2], 0, 0, 0, 1); o.matrixWorldNeedsUpdate = true
    this.turned = (this.turned + (way - this.last) / RADIUS) % (2 * Math.PI); this.last = way; const a = Math.max(-.3, Math.min(.3, Math.atan(steer * 3.5) * 1.5))
    for (const { o: w, front } of this.spun) { w.rotation.order = 'ZYX'; w.rotation.set(0, this.turned, front ? a : 0) }
  }
  /** The driver's own view hides nothing of the car, but its helmet would fill the picture's foot. */
  free() { for (const m of this.mats) m.dispose(); void this.hull; void this.film }
}

/** Many small copies of the car, for a frozen corner and the whole lap. */
export function copies(model: Model, hex: string, count: number, opacity: number): THREE.InstancedMesh[] {
  const out: THREE.InstancedMesh[] = []; each(model.far, m => { const p = paintOf((m.material as THREE.Material).name, hex, null, false); p.transparent = opacity < 1; p.opacity = opacity; const o = new THREE.InstancedMesh(m.geometry, p, count); o.frustumCulled = false; o.renderOrder = opacity < 1 ? 6 : 0; out.push(o) }); return out
}
export const matrix = (f: Frame, k: number, m = new THREE.Matrix4) => m.set(f.f[0] * k, -f.r[0] * k, f.u[0] * k, f.p[0], f.f[1] * k, -f.r[1] * k, f.u[1] * k, f.p[1], f.f[2] * k, -f.r[2] * k, f.u[2] * k, f.p[2], 0, 0, 0, 1)
