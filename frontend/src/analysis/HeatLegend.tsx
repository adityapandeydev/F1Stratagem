

const vLegendSpan = 'gap-1.5 inline-flex items-center'/** The key of the Car profile's tile tables: teal = better, rose = worse or time lost, purple outline = the best, hatched = not measured. */
export function HeatLegend({ better = true, none = true, worse = 'worse / time lost' }: { better?: boolean; none?: boolean; worse?: string }) {
  return <p className="v-legend gap-x-3.5 gap-y-1.5 flex flex-wrap text-[12px] text-muted justify-end">
    {better && <span className={vLegendSpan}><i className="size-2.5 rounded-[3px] inline-block align-[-2px] bg-[color-mix(in_srgb,var(--better)_55%,transparent)]"/>better</span>}
    <span className={vLegendSpan}><i className="size-2.5 rounded-[3px] inline-block align-[-2px] bg-[color-mix(in_srgb,var(--worse)_55%,transparent)]"/>{worse}</span>
    <span className={vLegendSpan}><i className="size-2.5 rounded-[3px] inline-block align-[-2px] [box-shadow:inset_0_0_0_2px_var(--fastest)]"/>best</span>
    {none && <span className={vLegendSpan}><i className="size-2.5 rounded-[3px] inline-block align-[-2px] bg-transparent bg-[repeating-linear-gradient(135deg,var(--line)_0_3px,transparent_3px_6px)]"/>not measured</span>}
  </p>
}
