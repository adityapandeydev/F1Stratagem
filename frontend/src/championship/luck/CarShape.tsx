/** A small car from above, nose to the right, its nose at 0; `hollow`: only its outline. In the colour around it (`tint`). */
export function CarShape({ scale, hollow }: { scale: number; hollow?: boolean }) {
  return <g transform={`scale(${scale}) translate(-91 0)`} className={hollow ? 'stroke-(--series)' : 'fill-(--series)'} fill={hollow ? 'var(--canvas)' : undefined} fillOpacity={hollow ? .35 : undefined} strokeWidth={hollow ? 1.8 : undefined}>
    <path d="M0 -15h9v30h-9z M12 -5 L34 -9 L62 -7 L84 -3 V3 L62 7 L34 9 L12 5Z M84 -14h7v28h-7z"/>
    <path className={hollow ? 'fill-none' : 'fill-white [:root:not([data-theme=light])_&]:fill-[#0b0d14] stroke-(--series)'} strokeWidth="1.2" d="M14 -15h15v7h-15z M14 8h15v7h-15z M64 -14h13v6h-13z M64 8h13v6h-13z"/>
  </g>
}
export const CAR = 91

/** The sign of a kind of luck, around a point. */
export function Sign({ kind, x, y, faint }: { kind: number; x: number; y: number; faint?: boolean }) {
  const line = { stroke: 'var(--text)', strokeWidth: 1.7, fill: 'none', strokeLinecap: 'round' as const, opacity: faint ? .4 : .95 }
  if (kind === 2) return <text x={x} y={y + 4.4} textAnchor="middle" fontSize="12.5" fontWeight="750" opacity={line.opacity} className="fill-ink">Q</text>
  if (kind === 1) return <path d={`M${x - 4} ${y - 4}l8 8m0 -8l-8 8`} {...line}/>
  if (kind === 4) return <g {...line}><circle cx={x} cy={y} r="4.6"/><path d={`M${x} ${y - 2.4}v2.4h2`}/></g>
  return <path d={`M${x - 5} ${y + 3}v-3l2.5 -3.6h5l2.5 3.6v3Z`} {...line}/>
}
