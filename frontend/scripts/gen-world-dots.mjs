// Builds the calendar map's land dots from Natural Earth 1:110m land (public domain):
// one dot every STEP degrees whose centre is on land, latitudes 60 S to 80 N; a coarse set (1.5 degrees, the flat map and
// the whole globe) and a fine one (0.75 degrees, the zoomed globe, loaded only when zoomed).
// bun scripts/gen-world-dots.mjs  (reads ../data/external/naturalearth/ne_110m_land.geojson)
import { readFileSync, writeFileSync } from 'node:fs'

const land = JSON.parse(readFileSync(new URL('../../data/external/naturalearth/ne_110m_land.geojson', import.meta.url)))
const rings = land.features.flatMap(f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates)
const inside = (x, y, ring) => {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c
  }
  return c
}
// a polygon = outer ring + holes
const onLand = (x, y) => rings.some(p => inside(x, y, p[0]) && !p.slice(1).some(h => inside(x, y, h)))
for (const [STEP, file] of [[1.5, 'world-dots.json'], [0.75, 'world-dots-fine.json']]) {
  const dots = []
  for (let y = -60 + STEP / 2; y < 80; y += STEP) for (let x = -180 + STEP / 2; x < 180; x += STEP) if (onLand(x, y)) dots.push(+x.toFixed(3), +y.toFixed(3))
  writeFileSync(new URL('../src/calendar/' + file, import.meta.url), JSON.stringify({ step: STEP, dots }))
  console.log(`${file}: ${dots.length / 2} land dots`)
}
