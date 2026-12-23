// What really stands around a circuit: one file per layout, made by `f1data surroundings build` out of OpenStreetMap, height tiles and
// measured road widths, in the frame of the measured outline (before the map's rotation), lengths in 1/10 m, the road's
// middle and the cars' line in 1/1000 m.
export type Ground = 'grass' | 'sand' | 'paved'
/** The kinds of ground, by their number in the file. */
export const KIND = { grass: 0, wood: 1, gravel: 2, asphalt: 3, water: 4, sand: 5, scrub: 6, meadow: 7, paved: 8 }
type File = {
  circuit: string; lat: number; lon: number; north: number; ground: Ground; street: boolean
  road: { source: string; middle: number[]; width: number[]; line: number[]; reach: number[][]; rail: number[][] }
  areas: [number, number[][]][]; roads: [number, number[]][]; buildings: [number, number, number[]][]; barriers: [number, number[]][]; trees: number[]
  land: { x: number; y: number; step: number; nx: number; ny: number; sea: number | null; dm: string }
}
/** x and y of points, one after the other, in metres of the drawing. */
export type Flat = Float32Array
export type Place = {
  circuit: string; lat: number; ground: Ground; street: boolean
  /** the direction of north in the drawing (radians) */
  north: number
  /** the road's middle every 5 m, its width, the cars' line (to the left of the middle), and to the left and right: how far the ground
   *  belongs to this point, and where a rail stands (0: none) */
  middle: Flat; width: number[]; line: number[]; reach: number[][]; rail: number[][]
  areas: { kind: number; rings: Flat[] }[]; roads: { width: number; line: Flat }[]
  buildings: { stand: boolean; high: number; ring: Flat }[]; barriers: { kind: number; line: Flat }[]; trees: Flat
  land: { x: number; y: number; step: number; nx: number; ny: number; /** the height of the sea, where there is one */ sea: number | null; h: Float32Array; /** from the drawing back to the file's frame */ back: (x: number, y: number) => [number, number] }
}

/** The surroundings of a layout, turned by the map's `rotation` (degrees); null when there is no file for it. */
export async function loadPlace(layout: string, rotation: number, signal: AbortSignal): Promise<Place | null> {
  const r = await fetch(`/surroundings/${layout.replace('/', '-')}.json`, { signal }).catch(e => { if (signal.aborted) throw e; return null })
  if (!r?.ok || !r.headers.get('content-type')?.includes('json')) return null
  const f = await r.json() as File, a = rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), tenth = (v: number[]) => v.map(x => x / 10)
  const flat = (v: number[]): Flat => { const o = new Float32Array(v.length); for (let i = 0; i + 1 < v.length; i += 2) { o[i] = (v[i] * c - v[i + 1] * s) / 10; o[i + 1] = (v[i] * s + v[i + 1] * c) / 10 } return o }
  const raw = Uint8Array.from(atob(f.land.dm), x => x.charCodeAt(0)), h = Float32Array.from(new Int16Array(raw.buffer), v => v / 10)
  return {
    circuit: f.circuit, lat: f.lat, ground: f.ground, street: f.street, north: f.north + a,
    middle: flat(f.road.middle).map(v => v / 100), width: tenth(f.road.width), line: f.road.line.map(v => v / 1000), reach: f.road.reach.map(tenth), rail: f.road.rail.map(tenth),
    areas: f.areas.map(([kind, rings]) => ({ kind, rings: rings.map(flat) })), roads: f.roads.map(([w, l]) => ({ width: w / 10, line: flat(l) })),
    buildings: f.buildings.map(([k, high, ring]) => ({ stand: k === 1, high: high / 10, ring: flat(ring) })), barriers: f.barriers.map(([kind, l]) => ({ kind, line: flat(l) })), trees: flat(f.trees),
    land: { ...f.land, h, back: (x, y) => [x * c + y * s, y * c - x * s] },
  }
}
