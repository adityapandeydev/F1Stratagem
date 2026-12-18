import { useRef, useState, type ReactNode } from 'react'
import { useLeave } from '../motion/leave'
import { GLOSSARY, type TermKey } from '../methods/glossary'

/** A glossary word inside a method: underlined, its meaning shown in place on hover, focus or a tap. */
export function T({ k, children }: { k: TermKey; children?: ReactNode }) {
  const [shown, setShown] = useState(false)
  const [term, meaning] = GLOSSARY[k]
  return <span className="relative" onMouseEnter={() => setShown(true)} onMouseLeave={() => setShown(false)}>
    <button type="button" className="p-0 border-0 bg-transparent [font:inherit] text-inherit cursor-help underline decoration-dotted decoration-quiet underline-offset-[3px] hover:decoration-ink focus-visible:decoration-ink"
      aria-expanded={shown} onClick={() => setShown(s => !s)} onFocus={() => setShown(true)} onBlur={() => setShown(false)}>{children ?? term.toLowerCase()}</button>
    {shown && <Meaning term={term}>{meaning}</Meaning>}
  </span>
}

function Meaning({ term, children }: { term: string; children: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null)
  useLeave(box, 'tip')
  return <span ref={box} role="tooltip" className="animate-[info-fade_.12s_ease-out] absolute left-1/2 bottom-[calc(100%_+_8px)] z-10 -translate-x-1/2 w-60 px-3.5 py-2.5 rounded-xl border border-dialog-line bg-dialog shadow-[0_14px_34px_rgb(0_0_0/.32)] text-left text-[12.5px] leading-[1.5] text-muted font-normal pointer-events-none">
      <b className="block text-ink font-[650] mb-0.5">{term}</b>{children}</span>
}
