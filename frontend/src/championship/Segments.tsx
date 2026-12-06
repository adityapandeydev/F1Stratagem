export function Segments<T extends string>({ label, options, value, change }: {
  label: string; options: readonly T[]; value: T; change: (value: T) => void
}) {
  return <div className="seg champ-segments" role="group" aria-label={label}>
    {options.map(option => <button type="button" key={option} aria-pressed={option === value} onClick={() => change(option)}>{option}</button>)}
  </div>
}
