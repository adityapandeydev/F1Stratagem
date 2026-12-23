// The light over a circuit: a photographed sky turned so that its sun stands where the real one does in that week at that hour.
import * as THREE from 'three'

export type Sky = {
  kind: 'day' | 'dusk' | 'night'; wet: boolean
  /** the sun: its direction in the drawing (radians) and its height over the horizon */
  azimuth: number; high: number
  sun: THREE.Color; power: number; fill: number; haze: THREE.Color; /** how dark shadows are */ shadow: number; exposure: number
}
/** Local solar hours of the main sessions where they are not in the afternoon: raced under lights, or into the dusk. */
const LATE: Record<string, 'dusk' | 'night' | undefined> = { bahrain: 'night', jeddah: 'night', marina_bay: 'night', losail: 'night', vegas: 'night', yas_marina: 'dusk' }

export function skyOf(circuit: string, lat: number, north: number, date: string, wet: boolean): Sky {
  const kind: Sky['kind'] = LATE[circuit] ?? 'day', day = (Date.parse(date) - Date.parse(date.slice(0, 4) + '-01-01')) / 864e5, tilt = -23.44 * Math.PI / 180 * Math.cos(2 * Math.PI * (day + 10) / 365), p = lat * Math.PI / 180, h = (kind === 'day' ? 2.6 : 5.6) * 15 * Math.PI / 180
  const high = Math.asin(Math.sin(p) * Math.sin(tilt) + Math.cos(p) * Math.cos(tilt) * Math.cos(h)), compass = Math.atan2(-Math.cos(tilt) * Math.sin(h), Math.sin(tilt) * Math.cos(p) - Math.cos(tilt) * Math.sin(p) * Math.cos(h))
  const azimuth = north - compass, C = (v: string) => new THREE.Color(v)
  if (kind === 'night') return { kind, wet, azimuth, high: 1.1, sun: C('#eef3ff'), power: 2.2, fill: .5, haze: C('#10141f'), shadow: 0, exposure: 1.05 }
  if (kind === 'dusk') return { kind, wet, azimuth, high: Math.max(.16, high), sun: C('#ffd0a0'), power: 2, fill: 1.35, haze: C('#a593a4'), shadow: .35, exposure: 1.1 }
  if (wet) return { kind, wet, azimuth, high: Math.max(.5, high), sun: C('#eef2f8'), power: .9, fill: 2.1, haze: C('#8d949d'), shadow: .12, exposure: 1 }
  return { kind, wet, azimuth, high: Math.max(.35, high), sun: C(high < .55 ? '#ffe9cb' : '#fff3df'), power: 3.5, fill: 1.25, haze: C('#a9b9cd'), shadow: 1, exposure: 1 }
}

/** Lets a material mirror the photographed sky, blurred as much as it is rough. (The library's own way takes some graphics drivers
 *  ten seconds and more to prepare.) */
export function mirror(m: THREE.MeshStandardMaterial, sky: Sky, picture: THREE.Texture, strong = 1) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey()
  m.onBeforeCompile = (s, r) => {
    before.call(m, s, r); Object.assign(s.uniforms, { uSky: { value: picture }, uTurn: { value: sky.azimuth }, uMirror: { value: strong * (sky.kind === 'night' ? .1 : .7) }, uFloor: { value: sky.haze.clone().multiplyScalar(sky.kind === 'night' ? .5 : .3) }, uLamps: { value: sky.kind === 'night' ? 1 : 0 } })
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
uniform sampler2D uSky;uniform float uTurn,uMirror,uLamps;uniform vec3 uFloor;vec3 skyTo(vec3 d,float rough){float h=asin(clamp(d.z,-1.,1.))/3.14159265,v=clamp((.5-h)*1.96169,0.,.985);vec3 c=textureLod(uSky,vec2((uTurn-atan(d.y,d.x))/6.2831853+.5,1.-v),1.+rough*7.).rgb*uMirror;
 c+=uLamps*vec3(.9,.95,1.05)*smoothstep(.93-.3*rough,.99,sin(atan(d.y,d.x)*7.))*smoothstep(.12,.3,d.z)*smoothstep(.75,.4,d.z)*(1.-rough);return mix(uFloor*uMirror,c,smoothstep(-.12-rough*.4,.04+rough*.3,d.z));}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{vec3 rd=inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);float nv=saturate(dot(normal,geometryViewDir)),q=pow(1.-nv,5.);
 reflectedLight.indirectSpecular+=skyTo(rd,material.roughness)*(material.specularColor+(max(vec3(1.-material.roughness),material.specularColor)-material.specularColor)*q);
#ifdef USE_CLEARCOAT
 reflectedLight.indirectSpecular+=skyTo(rd,.02)*(.04+.55*q);
#endif
}`)
  }
  m.customProgramCacheKey = () => key + 'mirror'
}

/** The dome with the photograph on it, always around the camera. */
export function dome(sky: Sky, picture: THREE.Texture): THREE.Mesh {
  picture.colorSpace = THREE.SRGBColorSpace; picture.wrapS = THREE.RepeatWrapping; picture.minFilter = THREE.LinearMipmapLinearFilter
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { t: { value: picture }, haze: { value: sky.haze }, turn: { value: sky.azimuth }, k: { value: sky.kind === 'night' ? .035 : 1 } },
    vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 d;uniform sampler2D t;uniform vec3 haze;uniform float turn,k;void main(){vec3 n=normalize(d);float a=(turn-atan(n.y,n.x))/6.2831853+.5,h=asin(clamp(n.z,-1.,1.))/3.14159265;float v=clamp((.5-h)*2048./1044.,0.,.985);
 vec3 c=textureLod(t,vec2(a,1.-v),0.).rgb*k;if(k<.5)c*=vec3(.55,.75,1.35);c=mix(haze,c,smoothstep(-.004,.07,h));gl_FragColor=vec4(c,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 }` })
  const o = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), m); o.scale.setScalar(8000); o.renderOrder = -10; o.frustumCulled = false; return o
}
