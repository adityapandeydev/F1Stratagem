/** A small car from above, nose to the right, 91 wide with its middle on `y`: in the current colour, as an outline when `hollow`, without wings when `old`. */
export function CarMark({ x = 0, y = 0, scale = 1, hollow, old }: { x?: number; y?: number; scale?: number; hollow?: boolean; old?: boolean }) {
  const skin = hollow ? { fill: 'var(--surface-2)', stroke: 'currentColor', strokeWidth: 1.8 } : { fill: 'currentColor' }, tyre = { className: 'fill-canvas', stroke: 'currentColor', strokeWidth: 1.2 }
  return <g transform={`translate(${x},${y}) scale(${scale})`}>{old
    ? <><path d="M4 0C6 -9 24 -11 44 -9S84 -5 89 0C84 5 64 7 44 9S6 9 4 0Z" {...skin}/><ellipse cx="32" cy="0" rx="9" ry="4" className="fill-canvas"/><path d="M18 -11v22M71 -11v22" stroke="currentColor" strokeWidth="2"/><path d="M10 -17h17v6h-17z M10 11h17v6h-17z M64 -16h15v5h-15z M64 11h15v5h-15z" {...tyre}/></>
    : <><path d="M0 -15h9v30h-9z M12 -5 L34 -9 L62 -7 L84 -3 V3 L62 7 L34 9 L12 5Z M84 -14h7v28h-7z" {...skin}/><path d="M14 -15h15v7h-15z M14 8h15v7h-15z M64 -14h13v6h-13z M64 8h13v6h-13z" {...tyre}/></>}</g>
}
