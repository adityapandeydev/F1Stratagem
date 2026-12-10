/** The key of the Car profile's tile tables: teal = better, rose = worse or time lost, purple outline = the best, hatched = not measured. */
export function HeatLegend({ better = true, none = true, worse = 'worse / time lost' }: { better?: boolean; none?: boolean; worse?: string }) {
  return <p className="v-legend">
    {better && <span><i className="v-key v-key-better"/>better</span>}
    <span><i className="v-key v-key-worse"/>{worse}</span>
    <span><i className="v-key v-key-best"/>best</span>
    {none && <span><i className="v-key v-key-none"/>not measured</span>}
  </p>
}
