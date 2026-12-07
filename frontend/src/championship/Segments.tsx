import { useSelectionPill } from '../components/useSelectionPill'

export function Segments<T extends string>({ label, options, value, change }: {
  label: string; options: readonly T[]; value: T; change: (value: T) => void
}) {
  const { group, pill } = useSelectionPill<HTMLDivElement>(value)
  return <div ref={group} className="seg champ-segments" role="group" aria-label={label}>
    <span aria-hidden="true" className="selection-pill" ref={pill}/>
    {options.map(option => <button type="button" key={option} aria-pressed={option === value} onClick={() => change(option)}>
      <span className="tab-label">{option}</span>
    </button>)}
  </div>
}
