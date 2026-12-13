import { useSelectionPill } from '../components/useSelectionPill'

export function Segments<T extends string>({ label, options, value, change }: {
  label: string; options: readonly T[]; value: T; change: (value: T) => void
}) {
  const { group, pill } = useSelectionPill<HTMLDivElement>(value)
  return <div ref={group} className="seg champ-segments" role="group" aria-label={label}>
    <span aria-hidden="true" className="rounded-lg absolute origin-[left_center] pointer-events-none bg-pressed [box-shadow:inset_0_1px_0_var(--line)]" ref={pill}/>
    {options.map(option => <button className="whitespace-nowrap relative aria-pressed:bg-transparent aria-pressed:shadow-none" type="button" key={option} aria-pressed={option === value} onClick={() => change(option)}>
      <span className="tab-label">{option}</span>
    </button>)}
  </div>
}
