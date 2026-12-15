export type Point = [number, number]

/** The slope at each point, held back where the direction changes so that a curve stays within the published scores. */
export function tangents(points: Point[]) {
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]))
  return points.map((_, i) => {
    if (i === 0) return slopes[0]
    if (i === points.length - 1) return slopes[i - 1]
    const a = slopes[i - 1], b = slopes[i]
    return a * b <= 0 ? 0 : 2 * a * b / (a + b)
  })
}

/** A smooth path through the points. */
export function curve(points: Point[]) {
  const slope = tangents(points)
  return points.reduce((path, [x, y], i) => {
    if (!i) return 'M' + x + ' ' + y
    const [px, py] = points[i - 1], dx = (x - px) / 3
    return path + ' C' + (px + dx) + ' ' + (py + dx * slope[i - 1]) + ' ' + (x - dx) + ' ' + (y - dx * slope[i]) + ' ' + x + ' ' + y
  }, '')
}
