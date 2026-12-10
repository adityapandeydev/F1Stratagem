import { EMBER, LINES, SECTORS, tick } from './signature'

/** The Signature mark, drawn in the brand colours of the current theme (--sig-ink, --sig-ember). */
export function SignatureMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="47.8" fill="none" stroke="var(--sig-ink)" strokeOpacity=".3" strokeWidth=".6" />
      {SECTORS.map(d => <line key={d} {...tick(d)} stroke="var(--sig-ink)" strokeWidth="1.4" />)}
      {LINES.map((d, k) => <path key={k} d={d} fill="none" stroke="var(--sig-ink)"
        strokeWidth={k === 9 ? 1.5 : .55} strokeOpacity={k === 9 ? 1 : .42 + k * .05} />)}
      <circle cx="50" cy="50" r="3.2" fill="var(--sig-ink)" />
      <circle cx={EMBER[0]} cy={EMBER[1]} r="3.1" fill="var(--sig-ember)" />
    </svg>
  )
}

/** The name: F1 in ember, a thin rule, STRATAGEM widely spaced. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={'wordmark' + (className ? ' ' + className : '')}>
      <span className="wm-f1">F1</span><span className="wm-rule" /><span className="wm-name">STRATAGEM</span>
    </span>
  )
}
