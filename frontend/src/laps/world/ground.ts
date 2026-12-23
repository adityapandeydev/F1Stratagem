// The ground: the land with its real height, and the road with what lies beside it. One shader paints both: which ground a place is
// comes out of a picture of the map, its grain out of photographs, and the road's markings are drawn from the metres along and across it.
import * as THREE from 'three'
import type { Course } from './course'
import { KIND, type Flat, type Ground, type Place } from './place'
import { mirror, type Sky } from './sky'

const NEAR = 420
const BASE: Record<Ground, string> = { grass: '#5d6c3a', sand: '#c2a878', paved: '#85858a' }
const TINT: Record<number, string> = { [KIND.grass]: '#5f743a', [KIND.wood]: '#3d4a2b', [KIND.scrub]: '#757347', [KIND.meadow]: '#7f8650', [KIND.paved]: '#8b8a8a' }

export type Painted = { uniforms: Record<string, THREE.IUniform>; box: THREE.Vector4; free: () => void }

const trace = (g: CanvasRenderingContext2D, r: Flat) => { g.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) g.lineTo(r[i], r[i + 1]) }

/** The map as pictures: what kind of ground (red gravel, green tarmac, blue water), the colour of what grows, and the shadows. */
export function paintGround(c: Course, sky: Sky, texture: (name: string) => THREE.Texture, size: number, shadows: (g: CanvasRenderingContext2D, dx: number, dy: number) => void): Painted {
  const p = c.place, { x0, y0, x1, y1 } = c.box, side = Math.max(x1 - x0, y1 - y0) + 2 * NEAR, X = (x0 + x1 - side) / 2, Y = (y0 + y1 - side) / 2, box = new THREE.Vector4(X, Y, 1 / side, 1 / side)
  const sheet = (n: number, fill: string, draw: (g: CanvasRenderingContext2D) => void, colour = false, soft = 0) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = n; const g = cv.getContext('2d')!
    g.fillStyle = fill; g.fillRect(0, 0, n, n); g.setTransform(n / side, 0, 0, n / side, -X * n / side, -Y * n / side); draw(g)
    // blurred once, as a whole: a blur on every shape takes seconds
    if (soft) { const c2 = document.createElement('canvas'); c2.width = c2.height = n; const q = c2.getContext('2d')!; q.filter = `blur(${soft}px)`; q.drawImage(cv, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(c2, 0, 0) }
    const t = new THREE.CanvasTexture(cv); t.flipY = false; t.anisotropy = 4; if (colour) t.colorSpace = THREE.SRGBColorSpace; return t
  }
  const shape = (g: CanvasRenderingContext2D, rings: Flat[], fill: string) => { g.beginPath(); for (const r of rings) { trace(g, r); g.closePath() } g.fillStyle = fill; g.fill('evenodd') }
  const base = p?.ground ?? 'grass', tint = { ...TINT, ...(base === 'sand' ? { [KIND.scrub]: '#a89a68', [KIND.meadow]: '#a89a68' } : {}) }
  const kind = sheet(size, '#000', g => {
    if (!p) return
    for (const a of p.areas) shape(g, a.rings, a.kind === KIND.gravel || a.kind === KIND.sand && base !== 'sand' ? '#f00' : a.kind === KIND.asphalt ? '#0f0' : a.kind === KIND.water ? '#00f' : '#000')
    g.strokeStyle = '#0f0'; g.lineCap = g.lineJoin = 'round'; for (const r of p.roads) { g.lineWidth = r.width; g.beginPath(); trace(g, r.line); g.stroke() }
  })
  const grows = sheet(1024, BASE[base], g => { for (const a of p?.areas ?? []) if (tint[a.kind]) shape(g, a.rings, tint[a.kind]) }, true)
  // the shadows of everything that stands, thrown once; soft, because they are a picture
  const shade = sheet(2048, '#fff', g => { if (sky.high < .05) return; const l = Math.min(4, 1 / Math.tan(sky.high)); g.fillStyle = '#000'; shadows(g, -Math.cos(sky.azimuth) * l, -Math.sin(sky.azimuth) * l) }, false, 1.2)
  const grain = (n: string) => { const t = texture(n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t }
  return { box, free: () => { kind.dispose(); grows.dispose(); shade.dispose() },
    uniforms: { uKind: { value: kind }, uGrows: { value: grows }, uShade: { value: shade }, uAsphalt: { value: grain('asphalt') }, uGrass: { value: grain(base === 'sand' ? 'sand' : base === 'paved' ? 'asphalt' : 'grass') }, uGravel: { value: grain('gravel') }, uBox: { value: box },
      uWet: { value: sky.wet ? 1 : 0 }, uSun: { value: sky.shadow }, uHaze: { value: sky.haze }, uGreen: { value: base === 'grass' ? 1 : 0 }, uHill: { value: base === 'paved' ? 1 : 0 } } }
}

const HEAD = `uniform sampler2D uKind,uGrows,uShade,uAsphalt,uGrass,uGravel;uniform vec4 uBox;uniform float uWet,uSun,uGreen,uHill;uniform vec3 uHaze;varying vec3 vAt;varying float vUp,vSea;
float gRough;float gGloss;
vec3 landColour(vec2 p,out vec3 k){vec2 q=(p-uBox.xy)*uBox.zw;float far=clamp(distance(cameraPosition,vAt)/160.,0.,1.);
 vec3 g1=texture2D(uGrass,p/3.1).rgb,g2=texture2D(uGrass,p.yx/23.7+.31).rgb,g3=texture2D(uGrass,p/151.).rgb;
 vec3 grass=texture2D(uGrows,q).rgb*mix(g1*2.,vec3(1.),far*.75)*(.62+.76*g2.g)*(.66+.68*g3.g);grass*=mix(vec3(1.),vec3(1.22,1.04,.74),uGreen*smoothstep(.42,.62,texture2D(uGrass,p.yx/89.+.7).g*.6+g3.r*.4));
 float steep=uHill*smoothstep(.975,.9,vUp+(g2.g-.5)*.05);grass=mix(grass,mix(vec3(.075,.095,.04),vec3(.30,.27,.21),smoothstep(.62,.86,g3.g*.7+g2.r*.35+(1.-vUp)*.5))*(.6+.8*g2.g),steep);
 float n=(texture2D(uGravel,p/2.3).g-.5)*.55+(g2.g-.5)*.5;vec3 e=texture2D(uKind,q).rgb,w=max(fwidth(e),vec3(.02))+.05;k=smoothstep(.5-w,.5+w,e+n*.6*step(.02,e)*step(e,vec3(.98)));
 vec3 gravel=vec3(.50,.42,.30)*mix(texture2D(uGravel,p/1.7).rgb*2.,vec3(1.),far*.8)*(.72+.56*g3.g);
 vec3 tar=vec3(.165,.168,.175)*mix(texture2D(uAsphalt,p/2.6).rgb*2.,vec3(1.),far*.7)*(.74+.52*texture2D(uAsphalt,p/37.).g)*(.85+.3*g3.g);
 vec3 v=normalize(cameraPosition-vAt);vec3 water=mix(vec3(.035,.07,.085),uHaze,.12+.75*pow(1.-max(v.z,0.),3.));
 vec3 c=mix(grass,gravel,k.r);c=mix(c,tar,k.g);vec2 o=abs(q-.5);c=mix(c,water,mix(k.b,step(.5,vSea),step(.497,max(o.x,o.y))));gRough=.96;return c;}`
const LAND = `vec3 gk;diffuseColor.rgb=landColour(vAt.xy,gk);`
const ROAD = `vec3 gk;vec3 c=landColour(vAt.xy,gk);float e=vE,a=abs(e),out_=a-vHalf,px=fwidth(e)+1e-4,ps=min(fwidth(vS),4.)+1e-4,dist=distance(cameraPosition,vAt),fd=clamp(dist/140.,0.,1.);
 float kerb=e>0.?vKerb.y:vKerb.x,on=1.-smoothstep(-px,px,out_);
 vec3 t1=texture2D(uAsphalt,vec2(e,vS)/2.2).rgb*2.,t2=texture2D(uAsphalt,vec2(e*.5,vS*.06)/3.7).rgb,t3=texture2D(uGrass,vec2(vS,e)/61.).rgb;
 vec3 tar=vec3(.112,.117,.127)*mix(t1,vec3(1.),fd*.8)*(.62+.76*t2.g)*(.8+.4*t3.g);
 float d=(e-vLine),rub=exp(-pow(abs(d)/2.1,2.))*.62+exp(-pow((abs(d)-.78)/.3,2.))*.22;tar*=1.-rub*(.45+.35*vUse)*(.75+.5*t2.r);
 float seam=smoothstep(.05+px,.05,abs(e+.15*vHalf))*.12*(1.-fd);tar*=1.-seam;
 float white=smoothstep(px,-px,abs(out_+.17)-.075);
 float L=vS;float line=smoothstep(ps,-ps,abs(L-.4)-.4)*on;float chk=mod(floor(L/.4)+floor((e+40.)/.4),2.);
 float back=uLap-L,slot=back/8.-.6,id=floor(slot),fs=fract(slot)*8.;float lane=mod(id,2.)<.5?-1.:1.;float gridOn=step(0.,id)*step(id,21.5)*on;
 float bar=smoothstep(ps,-ps,abs(fs-.6)-.07)*smoothstep(px,-px,abs(e-lane*vHalf*.42)-1.25)+smoothstep(px,-px,abs(abs(e-lane*vHalf*.42)-1.25)-.06)*step(.6,fs)*step(fs,2.2);
 white=max(white,min(1.,bar)*gridOn);
 vec3 paint=vec3(.70,.70,.69)*(.8+.4*t1.g*.5);tar=mix(tar,paint,white*.92);tar=mix(tar,mix(vec3(.03),vec3(.75),chk),line);
 float wetk=uWet*(.7+.5*(t3.g-.5));tar*=1.-.42*wetk;gRough=mix(.93,.33,wetk*on);
 c=mix(c,tar,on);
 float kw=1.35,ko=smoothstep(-px,px,out_)*(1.-smoothstep(kw-px,kw+px,out_))*step(.25,kerb);float st=abs(fract(vS/3.)-.5)-.25;float red=smoothstep(-ps/3.,ps/3.,st);
 vec3 kc=mix(vec3(.72,.72,.70),vec3(.50,.022,.025),red)*(.82+.36*t1.g*.5)*(1.-.25*vUse);c=mix(c,kc,ko);
 diffuseColor.rgb=c;`
const SHADE = `{vec2 sq=(vAt.xy-uBox.xy)*uBox.zw;float sh=texture2D(uShade,sq).r;diffuseColor.rgb*=mix(1.,mix(.36,1.,sh),uSun);}`

function material(p: Painted, road: number | null, sky: Sky, picture: THREE.Texture) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, })
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, p.uniforms, { uLap: { value: road ?? 0 } })
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vAt;varying float vUp,vSea;${road != null ? 'attribute vec4 a1;attribute vec4 a2;varying float vS,vE,vHalf,vLine,vUse;varying vec2 vKerb;' : 'attribute float aSea;'}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvAt=position;${road != null ? 'vS=a1.x;vE=a1.y;vHalf=a1.z;vLine=a1.w;vKerb=a2.xy;vUse=a2.z;vUp=normal.z;vSea=0.;' : 'vUp=normal.z;vSea=aSea;'}`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${HEAD}${road != null ? 'uniform float uLap;varying float vS,vE,vHalf,vLine,vUse;varying vec2 vKerb;' : ''}`)
      .replace('#include <map_fragment>', (road != null ? ROAD : LAND) + SHADE).replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gRough;')
  }
  m.customProgramCacheKey = () => road != null ? 'road' : 'land'
  if (road != null && sky.wet) mirror(m, sky, picture)
  return m
}

/** The land around, dipping under the road's own strip so that nothing pokes through it. */
export function landMesh(c: Course, p: Painted, sky: Sky, picture: THREE.Texture): THREE.Mesh {
  const { x0, y0, x1, y1 } = c.box, M = 1150, STEP = 12, nx = Math.ceil((x1 - x0 + 2 * M) / STEP) + 1, ny = Math.ceil((y1 - y0 + 2 * M) / STEP) + 1, pos = new Float32Array(nx * ny * 3), sea = new Float32Array(nx * ny), ix = new Uint32Array((nx - 1) * (ny - 1) * 6)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let x = x0 - M + i * STEP, y = y0 - M + j * STEP; const o = 3 * (j * nx + i), q = c.near(x, y); let z = c.height(x, y, q)
    if (q && q.d < Math.min(c.reach[q.side > 0 ? 1 : 0][q.i] < 29 ? 99 : 29, 29)) z = Math.min(z, c.mid[3 * q.i + 2]) - 1.6
    const low = c.cutting(x, y); if (low != null) z = Math.min(z, low - 1.6)
    // the last row runs out to the horizon
    if (i === 0) x -= 6000; if (i === nx - 1) x += 6000; if (j === 0) y -= 6000; if (j === ny - 1) y += 6000
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; sea[o / 3] = c.sea(x, y) ? 1 : 0
  }
  for (let j = 0, k = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i; ix.set([a, a + 1, a + nx + 1, a, a + nx + 1, a + nx], k); k += 6 }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSea', new THREE.BufferAttribute(sea, 1)); g.setIndex(new THREE.BufferAttribute(ix, 1)); g.computeVertexNormals()
  const m = new THREE.Mesh(g, material(p, null, sky, picture)); m.receiveShadow = false; return m
}

/** The road with its kerbs and what lies beside it, up to 30 m from its middle. */
export function roadMesh(c: Course, p: Painted, sky: Sky, picture: THREE.Texture): THREE.Mesh {
  const { n, mid, right, half, off, curve, reach } = c, SUB = 2, N = n * SUB, W = (i: number) => ((i % n) + n) % n
  // a kerb: where the cars' line comes to the edge of the road in or beside a bend
  const near = (i: number, r: number, f: (k: number) => number) => { let m = 0; for (let d = -r; d <= r; d++) m = Math.max(m, f(W(i + d))); return m }
  const kerb = ([1, -1] as const).map(sign => { const raw = Float32Array.from({ length: n }, (_, i) => near(i, 3, k => sign * off[k] > half[k] - 1.95 ? 1 : 0) * (near(i, 12, k => Math.abs(curve[k])) > .0032 ? 1 : 0)); return Float32Array.from(raw, (_, i) => (raw[W(i - 1)] + 2 * raw[i] + raw[W(i + 1)]) / 4) }) as [Float32Array, Float32Array]
  const OUT = [0, .55, 1.35, 3, 6, 10, 15, 21, 1e3, 2e3], cols = [...OUT.map((_, k) => -k - 1).reverse(), 0, ...OUT.map((_, k) => k + 1)], C = cols.length
  const pos = new Float32Array((N + 1) * C * 3), a1 = new Float32Array((N + 1) * C * 4), a2 = new Float32Array((N + 1) * C * 4), ix: number[] = []
  const spline = (v: (i: number) => number, i: number, t: number) => { const [w, x, y, z] = [v(W(i - 1)), v(W(i)), v(W(i + 1)), v(W(i + 2))]; return .5 * (2 * x + (y - w) * t + (2 * w - 5 * x + 4 * y - z) * t * t + (3 * x - w - 3 * y + z) * t * t * t) }, mix = (v: ArrayLike<number>, i: number, t: number) => v[W(i)] + (v[W(i + 1)] - v[W(i)]) * t
  for (let q = 0; q <= N; q++) {
    const i = Math.floor(q / SUB), t = q / SUB - i, x = spline(k => mid[3 * k], i, t), y = spline(k => mid[3 * k + 1], i, t), z = spline(k => mid[3 * k + 2], i, t)
    let rx = right[2 * W(i)] + (right[2 * W(i + 1)] - right[2 * W(i)]) * t, ry = right[2 * W(i) + 1] + (right[2 * W(i + 1) + 1] - right[2 * W(i) + 1]) * t; const l = Math.hypot(rx, ry) || 1; rx /= l; ry /= l
    const h = mix(half, i, t), line = -mix(off, i, t), s = i >= n ? c.road.L : c.lapAt[i] + ((i + 1 < n ? c.lapAt[i + 1] : c.road.L) - c.lapAt[i]) * t, use = Math.min(1, near(W(i), 8, k => Math.abs(curve[k])) * 90)
    cols.forEach((k, j) => {
      const side = k < 0 ? 0 : 1, sign = k < 0 ? -1 : 1, most = Math.min(30, mix(reach[side], i, t)), kb = mix(kerb[side], i, t); let e = 0, zz = z
      if (k) { const o = OUT[Math.abs(k) - 1]; e = o === 2e3 ? most >= 29 ? most + 18 : most : Math.min(most, o === 1e3 ? most : h + o); const X = x + rx * e * sign, Y = y + ry * e * sign
        zz = o === 2e3 && most >= 29 ? c.far(X, Y) + .02 : c.height(X, Y, { i: W(i), t, d: e, side: sign }); if (kb > .2 && o === .55) zz += .055; if (kb > .2 && o === 1.35) zz += .03 }
      const v = q * C + j; pos.set([x + rx * e * sign, y + ry * e * sign, zz], v * 3); a1.set([s, e * sign, h, line], v * 4); a2.set([mix(kerb[0], i, t), mix(kerb[1], i, t), use, 0], v * 4)
      if (q < N && j < C - 1) ix.push(v, v + 1, v + C + 1, v, v + C + 1, v + C)
    })
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('a1', new THREE.BufferAttribute(a1, 4)); g.setAttribute('a2', new THREE.BufferAttribute(a2, 4)); g.setIndex(ix); g.computeVertexNormals()
  const mesh = new THREE.Mesh(g, material(p, c.road.L, sky, picture)); mesh.receiveShadow = true; return mesh
}
export const isWood = (a: Place['areas'][number]) => a.kind === KIND.wood
