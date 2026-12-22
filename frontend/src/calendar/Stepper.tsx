import { useState } from 'react'
import { tip } from '../ui/tip'

const bStepperButton = 'size-9.5 bg-transparent text-ink text-[18px] cursor-pointer first:rounded-l-pill first:rounded-r-none enabled:cursor-pointer disabled:opacity-30 [&&]:disabled:cursor-default [&:nth-of-type(2)]:rounded-r-none [&&]:[&:nth-of-type(2)]:rounded-l-none [.b-stepper:not(:has(>_small))>&]:[&:nth-of-type(2)]:rounded-l-none [.b-stepper:not(:has(>_small))>&]:[&:nth-of-type(2)]:rounded-r-pill'

/** A number typed (kept within min-max when the field is left) or stepped with − and +. */
export function Stepper({ value, min, max, onChange, label, hint }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string; hint?: string }) {
  const [text, setText] = useState(String(value))
  const [seen, setSeen] = useState(value)
  if (seen !== value) { setSeen(value); setText(String(value)) }
  const commit = (t: string) => {
    const n = Math.round(Number(t))
    if (t.trim() === '' || !Number.isFinite(n)) { setText(String(value)); return }
    const c = Math.min(max, Math.max(min, n))
    setText(String(c))
    if (c !== value) onChange(c)
  }
  const n = Number(text), out = text !== '' && Number.isFinite(n) && (n < min || n > max)
  return <span className="b-stepper rounded-pill border border-line inline-flex items-center w-max relative data-out:border-[color:var(--error,#ff5a5f)]" data-out={out ? '' : undefined}>
    <button className={bStepperButton} type="button" aria-label={`Fewer ${label}`} disabled={value <= min} {...tip(value <= min && { who: `Fewer ${label}`, why: `${min} is the fewest here.` })} onClick={() => onChange(value - 1)}>−</button>
    <input className="py-1 border-x border-x-line w-11.5 bg-transparent text-ink text-center text-[20px] font-light tabular-nums [outline:none] focus:bg-[color-mix(in_oklab,var(--text)_8%,transparent)]" type="text" inputMode="numeric" maxLength={2} aria-label={label} value={text}
      onFocus={e => { const el = e.target; requestAnimationFrame(() => el.select()) }}
      onChange={e => { const t = e.target.value.replace(/[^0-9]/g, ''); setText(t); const v = Number(t); if (t && v >= min && v <= max) onChange(v) }}
      onBlur={e => commit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); if (e.key === 'ArrowUp' && value < max) { e.preventDefault(); onChange(value + 1) } if (e.key === 'ArrowDown' && value > min) { e.preventDefault(); onChange(value - 1) } }}/>
    <button className={bStepperButton} type="button" aria-label={`More ${label}`} disabled={value >= max} {...tip(value >= max && { who: `More ${label}`, why: `${max} is the most here.` })} onClick={() => onChange(value + 1)}>+</button>
    {hint && <small className="pr-3.5 pl-1 text-quiet text-[12px] whitespace-nowrap">{hint}</small>}
  </span>
}

/** The page's one main button, in the ink of the picked tab. */
export const primary = 'b-btn border-(--tab-ink) bg-transparent bg-(image:--tab-ink) text-tab-ink-text [box-shadow:var(--tab-ink-shadow,none)] [&:not(:disabled)]:hover:border-muted'
