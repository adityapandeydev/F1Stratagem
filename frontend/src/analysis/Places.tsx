/** Places or passes won and lost, as a small coloured figure; a dash when it cannot be said. `digits`: an average, to so many decimals;
 *  `say`: words after the figure. */
export function Places({ n: exact, digits = 0, say, className = '' }: { n: number | null; digits?: number; say?: string; className?: string }) {
  const n = exact == null ? null : Number(exact.toFixed(digits))
  const tone = n ? n > 0 ? 'text-(color:--better) bg-[color-mix(in_srgb,var(--better)_14%,transparent)]' : 'text-(color:--worse) bg-[color-mix(in_srgb,var(--worse)_14%,transparent)]' : 'text-muted bg-surface'
  return <span className={`inline-block px-2 py-0.75 rounded-pill text-center text-[12px] leading-normal font-bold whitespace-nowrap tabular-nums ${tone} ${className}`}>{n == null ? '–' : <>{n !== 0 && <span className="mr-1 text-[10px]">{n > 0 ? '▲' : '▼'}</span>}{Math.abs(n).toFixed(digits)}{say && ' ' + say}</>}</span>
}
