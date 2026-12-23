import { useSelectionPill } from '../components/useSelectionPill'
import { tip } from '../ui/tip'

export function Segments<T extends string>({ label, options, value, change, off }: {
  label: string; options: readonly T[]; value: T; change: (value: T) => void
  /** choices that cannot be made now, each with its reason */
  off?: Partial<Record<T, string>>
}) {
  const { group, pill } = useSelectionPill<HTMLDivElement>(value)
  return <div ref={group} className="seg champ-segments" role="group" aria-label={label}>
    <span aria-hidden="true" className="rounded-lg absolute origin-[left_center] pointer-events-none bg-pressed [box-shadow:inset_0_1px_0_var(--line)]" ref={pill}/>
    {options.map(option => <button className="whitespace-nowrap relative aria-pressed:bg-transparent aria-pressed:shadow-none aria-disabled:cursor-default aria-disabled:opacity-45" type="button" key={option} aria-pressed={option === value} aria-disabled={off?.[option] ? true : undefined} {...(off?.[option] ? tip({ who: option, say: off[option] }) : {})} onClick={() => { if (!off?.[option]) change(option) }}>
      <span className="tab-label">{option}</span>
    </button>)}
  </div>
}
