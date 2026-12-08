/** Geography for the calendar: great-circle distance and paths, travel regions, sunset. */

const R_KM = 6371.0088
const rad = (d: number) => d * Math.PI / 180
const deg = (r: number) => r * 180 / Math.PI

/** Great-circle distance between two points (km). */
export function distanceKm(a: [number, number], b: [number, number]): number {
  const [lon1, lat1] = a.map(rad), [lon2, lat2] = b.map(rad)
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Points along the great circle from a to b ([lon, lat]), split where the path crosses the 180th meridian. */
export function greatCircle(a: [number, number], b: [number, number], n = 48): [number, number][][] {
  const [l1, p1] = a.map(rad), [l2, p2] = b.map(rad)
  const d = distanceKm(a, b) / R_KM
  if (d < 1e-9) return [[a]]
  const out: [number, number][][] = [[]]
  let last: number | null = null
  for (let i = 0; i <= n; i++) {
    const f = i / n, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d)
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2)
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2)
    const z = A * Math.sin(p1) + B * Math.sin(p2)
    const lon = deg(Math.atan2(y, x)), lat = deg(Math.atan2(z, Math.hypot(x, y)))
    if (last != null && Math.abs(lon - last) > 180) out.push([])
    out[out.length - 1].push([lon, lat])
    last = lon
  }
  return out
}

/** Travel regions (by country, as the circuits list names them). */
const REGIONS: Record<string, string> = {
  Argentina: 'South America', Brazil: 'South America',
  USA: 'North America', Canada: 'North America', Mexico: 'North America',
  Australia: 'Oceania',
  Bahrain: 'Middle East', Qatar: 'Middle East', 'Saudi Arabia': 'Middle East', UAE: 'Middle East',
  China: 'Asia', India: 'Asia', Japan: 'Asia', Korea: 'Asia', Malaysia: 'Asia', Singapore: 'Asia',
  Morocco: 'Africa', 'South Africa': 'Africa',
}
/** A country's travel region; Europe for the rest (Baku, Istanbul and Sochi included). */
export const region = (country: string) => REGIONS[country] ?? 'Europe'

/** Sunset (UTC ms) at a place on a date (YYYY-MM-DD), from the NOAA solar position formulas; null in polar day or night. */
export function sunsetUtc(date: string, lat: number, lon: number): number | null {
  const day = Date.parse(date + 'T00:00:00Z')
  const jd = day / 86_400_000 + 2440587.5
  const t = (jd - 2451545) / 36525
  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t)
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
  const c = Math.sin(rad(m)) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(rad(2 * m)) * (0.019993 - 0.000101 * t) + Math.sin(rad(3 * m)) * 0.000289
  const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin(rad(125.04 - 1934.136 * t))
  const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(rad(125.04 - 1934.136 * t))
  const decl = deg(Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lambda))))
  const y = Math.tan(rad(eps / 2)) ** 2
  const eqTime = 4 * deg(y * Math.sin(2 * rad(l0)) - 2 * e * Math.sin(rad(m)) + 4 * e * y * Math.sin(rad(m)) * Math.cos(2 * rad(l0))
    - 0.5 * y * y * Math.sin(4 * rad(l0)) - 1.25 * e * e * Math.sin(2 * rad(m)))
  const cosH = Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(rad(decl))) - Math.tan(rad(lat)) * Math.tan(rad(decl))
  if (cosH < -1 || cosH > 1) return null
  const minutes = 720 - 4 * (lon - deg(Math.acos(cosH))) - eqTime
  return day + minutes * 60_000
}
