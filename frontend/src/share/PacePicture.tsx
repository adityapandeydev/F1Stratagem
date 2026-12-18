import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Frame, by, type Picture } from './Picture'

export type PaceBar = { team: string; value: number }

/** Every team's gap to the quickest as bars, the quickest first. */
export function pacePicture({ title, sub, when, line, year, rows, show }: {
  title: string; sub: string[]; when: string[]; line: string; year: number; rows: PaceBar[]; show: (v: number) => string }): Picture | undefined {
  const list = [...rows].sort((a, b) => a.value - b.value), most = Math.max(...list.map(r => r.value), 1e-9)
  if (!list.length) return undefined
  return { title, draw: shape => <Frame shape={shape} when={when} line={line} mid={by(shape, 'grid-cols-[380px_minmax(0,1fr)]', 'grid-rows-[auto_minmax(0,1fr)]', 'grid-rows-[auto_minmax(0,1fr)]')}>
    <div><div className="sp-title">{title}</div><div className="sp-sub">{sub.map(s => <div key={s}>{s}</div>)}</div></div>
    <div className="grid content-between" style={{ fontSize: by(shape, 20, 25, 33) }}>{list.map(r =>
      <div key={r.team} className="tint grid grid-cols-[7.2em_minmax(0,1fr)_5em] items-center" style={colour(r.team, year)}>
        <b className="font-[650] whitespace-nowrap">{teamDisplayName(r.team, year)}</b>
        <i className="h-[.62em] min-w-[.62em] rounded-[5px] [background:linear-gradient(90deg,color-mix(in_srgb,var(--series)_40%,transparent),var(--series))]" style={{ width: `${r.value / most * 100}%` }}/>
        <span className="text-right font-[650]">{r.value === 0 ? 'Fastest' : show(r.value)}</span>
      </div>)}</div>
  </Frame> }
}
