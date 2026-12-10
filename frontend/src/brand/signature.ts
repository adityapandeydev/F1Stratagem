/* The Signature mark: Max Verstappen's pole lap at Suzuka, 2024 Japanese Grand Prix (1:28.197), from the archive's
   telemetry. Speed every 10 m (km/h, 578 points from the start/finish line) wrapped clockwise around a circle from the top:
   the faster, the further out. Ten nested lines of the same lap make the engraved dial; the ember dot is the slowest
   point of the lap (the hairpin). Geometry is in a 100 x 100 box centred on 50, 50. See design/brand.md. */

const SPEED = [
  281, 282, 284, 286, 289, 290, 291, 292, 295, 296, 296, 297, 298, 299, 299, 300, 302, 304, 305, 305, 306, 307, 308, 309, 310, 310, 311, 312, 313, 313,
  314, 314, 315, 315, 315, 316, 317, 317, 318, 318, 319, 319, 319, 319, 320, 320, 321, 321, 321, 321, 322, 322, 322, 322, 322, 322, 322, 323, 323, 323,
  324, 324, 323, 322, 321, 320, 319, 317, 315, 314, 305, 294, 283, 271, 263, 257, 236, 227, 214, 201, 196, 192, 186, 178, 172, 173, 174, 177, 179, 182,
  191, 198, 202, 206, 211, 217, 221, 224, 228, 231, 235, 238, 240, 241, 244, 249, 251, 252, 253, 253, 253, 254, 254, 255, 255, 255, 257, 254, 247, 242,
  239, 232, 230, 230, 229, 229, 230, 233, 235, 237, 241, 240, 238, 235, 233, 231, 227, 224, 225, 225, 225, 227, 228, 230, 234, 237, 238, 236, 222, 215,
  211, 205, 199, 195, 193, 190, 192, 195, 199, 201, 202, 204, 206, 211, 217, 221, 225, 228, 230, 231, 233, 234, 236, 237, 238, 241, 241, 242, 244, 246,
  246, 248, 249, 250, 252, 253, 255, 256, 258, 260, 261, 263, 264, 265, 267, 268, 270, 271, 272, 273, 274, 275, 276, 277, 278, 279, 280, 282, 282, 282,
  283, 284, 285, 286, 286, 287, 287, 288, 289, 290, 290, 290, 291, 291, 289, 283, 279, 275, 270, 268, 267, 268, 269, 268, 265, 252, 239, 227, 206, 189,
  169, 154, 148, 145, 140, 142, 146, 155, 166, 177, 182, 192, 197, 202, 208, 214, 219, 222, 225, 229, 235, 239, 241, 243, 244, 247, 250, 253, 256, 258,
  261, 262, 263, 263, 264, 265, 266, 263, 257, 250, 229, 212, 200, 179, 156, 139, 122, 104, 92, 84, 77, 79, 86, 95, 101, 117, 133, 147, 161, 171,
  177, 182, 187, 194, 202, 211, 218, 221, 224, 228, 232, 235, 237, 241, 245, 247, 247, 248, 252, 255, 257, 259, 259, 260, 261, 264, 265, 267, 270, 272,
  274, 276, 277, 277, 279, 281, 282, 282, 283, 284, 284, 286, 287, 287, 288, 289, 289, 290, 290, 290, 290, 290, 291, 291, 292, 293, 293, 292, 292, 293,
  293, 294, 294, 294, 294, 294, 295, 295, 296, 295, 293, 292, 287, 281, 274, 266, 261, 252, 244, 238, 235, 233, 232, 233, 235, 234, 231, 220, 212, 206,
  201, 194, 186, 179, 175, 172, 170, 170, 176, 183, 187, 191, 199, 206, 211, 214, 219, 223, 225, 227, 233, 238, 240, 243, 248, 251, 253, 256, 258, 260,
  262, 264, 265, 267, 269, 270, 271, 273, 275, 276, 276, 277, 278, 279, 280, 281, 282, 283, 284, 284, 286, 286, 287, 288, 288, 289, 289, 290, 290, 290,
  291, 292, 292, 293, 293, 293, 293, 294, 295, 295, 295, 296, 296, 297, 297, 298, 298, 298, 299, 299, 299, 299, 300, 301, 301, 301, 301, 302, 302, 302,
  303, 303, 303, 304, 304, 303, 303, 303, 303, 304, 304, 303, 302, 301, 301, 300, 300, 300, 300, 299, 298, 298, 297, 297, 297, 297, 297, 297, 297, 297,
  297, 297, 297, 297, 297, 298, 298, 298, 298, 298, 299, 299, 299, 299, 300, 298, 292, 282, 263, 246, 216, 179, 160, 147, 134, 122, 104, 97, 91, 92,
  101, 104, 101, 101, 107, 118, 128, 141, 153, 157, 168, 182, 189, 194, 199, 205, 211, 215, 219, 222, 225, 229, 235, 238, 240, 242, 245, 247, 250, 254,
  258, 262, 264, 266, 267, 269, 271, 274,]

const n = SPEED.length
const lo = Math.min(...SPEED), hi = Math.max(...SPEED)
// a light 5-point smoothing so the engraving is clean; the shape is still the lap's
const smooth = SPEED.map((v, i) => (SPEED[(i - 2 + n) % n] + 2 * SPEED[(i - 1 + n) % n] + 3 * v + 2 * SPEED[(i + 1) % n] + SPEED[(i + 2) % n]) / 9)
const reach = smooth.map(v => Math.pow((v - lo) / (hi - lo), 1.1))
// line k (0 innermost .. 9 outer): base radius and how far the speed pushes it out
const point = (i: number, k: number): [number, number] => {
  const a = -Math.PI / 2 + 2 * Math.PI * i / n, r = 12 + k * 1.05 + (5 + k * 2.15) * reach[i]
  return [50 + r * Math.cos(a), 50 + r * Math.sin(a)]
}
const f = (x: number) => x.toFixed(2)
function closedCurve(pts: [number, number][]) {
  const m = pts.length
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`
  for (let i = 0; i < m; i++) {
    const p0 = pts[(i - 1 + m) % m], p1 = pts[i], p2 = pts[(i + 1) % m], p3 = pts[(i + 2) % m]
    d += ` C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`
  }
  return d + 'Z'
}

/** The ten engraved lines, innermost first; the last is the outer line (the lap itself). */
export const LINES = Array.from({ length: 10 }, (_, k) => closedCurve(Array.from({ length: Math.ceil(n / 2) }, (_, j) => point(j * 2, k))))
/** The outer line point by point (10 m apart), for drawing the lap. */
export const OUTER = Array.from({ length: n }, (_, i) => point(i, 9))
const slowest = smooth.indexOf(Math.min(...smooth))
/** The slowest point of the lap. */
export const EMBER = OUTER[slowest]
/** Lap time spent up to each point (seconds per 10 m = 1 / speed, in relative units); TIME[n] is the whole lap. */
export const TIME = SPEED.reduce<number[]>((acc, v) => (acc.push(acc[acc.length - 1] + 1 / v), acc), [0])
export const SLOWEST_SHARE = TIME[slowest] / TIME[n]
/** The three sector boundaries of the bezel (degrees, 0 = right, clockwise), the start/finish at the top. */
export const SECTORS = [-90, 30, 150]
export const tick = (deg: number) => {
  const a = deg * Math.PI / 180
  return { x1: 50 + 46 * Math.cos(a), y1: 50 + 46 * Math.sin(a), x2: 50 + 49.6 * Math.cos(a), y2: 50 + 49.6 * Math.sin(a) }
}
/** The bezel between two angles (degrees), clockwise. */
export function arc(from: number, to: number, r = 47.8) {
  const p = (d: number) => [50 + r * Math.cos(d * Math.PI / 180), 50 + r * Math.sin(d * Math.PI / 180)]
  const [x0, y0] = p(from), [x1, y1] = p(to)
  return `M${f(x0)} ${f(y0)} A${r} ${r} 0 0 1 ${f(x1)} ${f(y1)}`
}
/** The small form (tab icons, under ~64 px): the outer line filled, with the hub hole. */
export const SOLID = `${LINES[9]} M50 38 a12 12 0 1 0 .01 0Z`
