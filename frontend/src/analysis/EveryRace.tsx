import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { SeasonRace, SeasonRaceEvents } from '../api/types/season-race-events'
import type { RaceSummary } from '../api/types/season-races'
import { Segments } from '../championship/Segments'
import { passesEvery } from '../methods/race'
import { shortName } from '../seasons/shared'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'
import { TONES } from './LapTape'
import { Tile } from './Tile'
import { count } from './Tyre'

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const FLAGS = [['sc', 'Safety car', 'safety car', 'var(--sc)'], ['vsc', 'Virtual', 'virtual safety car', 'repeating-linear-gradient(135deg, var(--sc) 0 3px, color-mix(in srgb, var(--sc) 30%, var(--canvas)) 3px 6px)'], ['red', 'Red flag', 'red flag', 'var(--red)']] as const
const GOLD = '#f2a900'
/** The height of the tallest column of passes. */
const HIGH = 190
const list = (parts: string[]) => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
const halts = (r: SeasonRace) => FLAGS.filter(([k]) => r[k]).map(([k, , l]) => `${r[k] === 1 ? 'a' : WORDS[r[k]] ?? r[k]} ${l}${r[k] === 1 ? '' : 's'}`)

/** Every race and sprint of a season: its passes, what stopped it and the cars that did not finish. */
export function EveryRace({ d, year, races }: { d: SeasonRaceEvents; year: number; races: RaceSummary[] }) {
  const [view, setView] = useState<'Chart' | 'Table'>('Chart'), phone = usePhone(), by = new Map(races.map(r => [r.event.event_key, r.event]))
  const name = (r: SeasonRace) => shortName(by.get(r.event_key)?.name ?? r.event_key), code = (r: SeasonRace) => by.get(r.event_key)?.circuit_code ?? `R${r.round}`
  const full = (r: SeasonRace) => name(r) + (r.session === 'sprint' ? ', the sprint' : ''), sprints = d.races.filter(r => r.session === 'sprint').length, p = d.race_passes, { interrupted, out } = d.records
  const top = Math.max(1, ...d.races.map(r => r.passes)), best = (r: SeasonRace) => p != null && r.event_key === p.most.event_key && r.session === p.most.session
  const about = (r: SeasonRace) => tip({ who: full(r), big: String(r.passes), say: r.passes === 1 ? 'pass on track' : 'passes on track', rows: [['Stopped by', list(halts(r)) || 'nothing'], ['Did not finish', r.dnf ? count(r.dnf, 'car') : 'none']] })
  const column = (r: SeasonRace): string => r.session === 'sprint' ? 'bg-[linear-gradient(180deg,color-mix(in_srgb,var(--blue)_55%,var(--surface-2)),color-mix(in_srgb,var(--blue)_24%,var(--surface-2)))]' : 'bg-[linear-gradient(180deg,color-mix(in_srgb,var(--blue)_88%,#fff),color-mix(in_srgb,var(--blue)_62%,var(--surface-2)))]'
  return <Card className={`champ-full ${TONES}`} eyebrow={`${year} season · ${count(d.races.length - sprints, 'Grand Prix', 'Grands Prix')}${sprints ? ` and ${count(sprints, 'sprint')}` : ''}`} title="Every race"
    actions={<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}
    table={view === 'Chart' ? sheet(d.races, { Round: r => r.round, Race: name, Session: r => r.session, Passes: r => r.passes, 'Safety cars': r => r.sc, 'Virtual safety cars': r => r.vsc, 'Red flags': r => r.red, 'Did not finish': r => r.dnf }) : undefined}>
    <div className="mb-7 gap-3 grid grid-cols-4 upto-900:grid-cols-2">
      <Tile label="Most passes" big={p?.most.passes ?? '–'} tone={GOLD} say={p ? name(p.most) : 'no Grand Prix yet'} drawing={p?.most.drawing}/>
      <Tile label="Fewest passes" big={p?.fewest.passes ?? '–'} tone="var(--blue)" say={p ? name(p.fewest) : 'no Grand Prix yet'} drawing={p?.fewest.drawing}/>
      <Tile label="Most interrupted" big={interrupted ? code(interrupted) : '–'} tone="var(--sc)" say={interrupted ? list(halts(interrupted)) + (interrupted.session === 'sprint' ? ', in the sprint' : '') : 'no race was interrupted'}/>
      <Tile label="Most cars out" big={out?.dnf ?? '–'} tone="var(--worse)" say={out ? full(out) : 'every car finished'}/>
    </div>
    {view === 'Table' ? <Table races={d.races} full={full} top={top}/> : phone ? <ol className="gap-1.5 grid">
      {d.races.map(r => <li key={r.event_key + r.session}><Open year={year} r={r} label={full(r)} className="gap-2 grid grid-cols-[50px_minmax(0,1fr)_64px_58px] items-center min-h-8" {...about(r)}>
        <span className={`text-[12px] font-bold leading-[1.1] ${r.session === 'sprint' ? 'text-muted' : ''}`}>{code(r)}{r.session === 'sprint' && <small className="block text-[10px] font-medium">sprint</small>}</span>
        <span className="gap-1.5 flex items-center"><i className={`h-4 rounded-[5px] ${column(r)}`} style={{ width: `${Math.max(2, r.passes / top * 78)}%`, ...best(r) && { background: GOLD } }}/><b className="text-[12px] tabular-nums">{r.passes}</b></span>
        <span className="gap-0.5 flex flex-wrap">{FLAGS.flatMap(([k, , , fill]) => Array.from({ length: r[k] }, (_, i) => <i key={k + i} className="w-2 h-3.5 rounded-[3px]" style={{ background: fill }}/>))}</span>
        <small className="text-right text-[11.5px] text-muted tabular-nums">{r.dnf ? `${r.dnf} out` : '–'}</small></Open></li>)}</ol>
      : <div className="overflow-x-auto pt-1"><div className="grid" style={{ gridTemplateColumns: `112px repeat(${d.races.length}, minmax(34px, 1fr))` }}>
        <div aria-hidden="true"><p className="relative" style={{ height: HIGH + 24 }}>{p && <span className="absolute left-0 whitespace-nowrap leading-none translate-y-1/2" style={{ bottom: p.average / top * HIGH }}><b className="text-[14px]">Passes</b><small className="ml-2 text-[11.5px] text-muted">average {Math.round(p.average)}</small></span>}</p>
          <p className="h-11"/>{FLAGS.map(([k, l]) => <p key={k} className="h-6.5 text-[13px] leading-[26px]">{l}</p>)}<p className="mt-3 text-[14px] font-bold">Cars out</p></div>
        <div className="relative grid grid-cols-subgrid" style={{ gridColumn: `2 / span ${d.races.length}` }}>
          {p && <i className="absolute inset-x-0 z-1 border-t border-dashed border-quiet opacity-70 pointer-events-none" style={{ top: 24 + HIGH - p.average / top * HIGH }}/>}
          {d.races.map(r => { const sprint = r.session === 'sprint'
            return <Open key={r.event_key + r.session} year={year} r={r} label={full(r)} className="min-w-0 rounded-[14px] pb-2 transition-colors duration-200 hover:bg-surface-hover" {...about(r)}>
              <span className="relative flex flex-col justify-end items-center" style={{ height: HIGH + 24 }}><b className="relative z-2 mb-1 text-[12.5px] tabular-nums leading-[1.3]">{r.passes}</b><i className={`rounded-[7px] ${sprint ? 'w-1/2' : 'w-3/4'} ${column(r)}`} style={{ height: Math.max(3, r.passes / top * HIGH), ...best(r) && { background: GOLD } }}/></span>
              <span className={`h-11 pt-2 block text-center text-[11.5px] leading-[1.15] font-bold ${sprint ? 'text-muted' : ''}`}>{code(r)}{sprint && <small className="block text-[10.5px] font-medium">sprint</small>}</span>
              {FLAGS.map(([k, , , fill]) => <span key={k} className="h-6.5 gap-0.75 flex justify-center items-center">{r[k] ? Array.from({ length: r[k] }, (_, i) => <i key={i} className="flex-[0_1_9px] h-4 rounded-[3px]" style={{ background: fill }}/>) : <i className="size-0.75 rounded-circle bg-quiet opacity-60"/>}</span>)}
              <span className="mt-3 gap-1 grid justify-items-center">{Array.from({ length: r.dnf }, (_, i) => <i key={i} className="w-3/5 h-2.25 rounded-[4px] bg-[color-mix(in_srgb,var(--worse)_90%,transparent)]" style={{ opacity: Math.max(.35, 1 - i * .08) }}/>)}<b className={`text-[12.5px] tabular-nums ${r.dnf ? '' : 'text-quiet font-medium'}`}>{r.dnf || '–'}</b></span></Open> })}</div></div></div>}
    <Method m={passesEvery} lead={view === 'Chart' ? 'Click a race to open its story.' : undefined}/>
  </Card>
}

function Open({ year, r, label, className, children, ...rest }: { year: number; r: SeasonRace; label: string; className: string; children: ReactNode }) {
  return <Link to={`/analysis/${year}/race-story?race=${r.round}`} aria-label={`${label}, open its story`} className={`block text-ink no-underline ${className}`} {...rest}>{children}</Link>
}

function Table({ races, full, top }: { races: SeasonRace[]; full: (r: SeasonRace) => string; top: number }) {
  return <div className="tg-table-wrap"><table className="tg-table">
    <thead><tr><th>Race</th><th>Passes on track</th><th>Safety cars</th><th>Virtual</th><th>Red flags</th><th>Did not finish</th></tr></thead>
    <tbody>{races.map(r => <tr key={r.event_key + r.session}><td>{full(r)}</td>
      <td className="fl-num"><span className="mr-2 overflow-hidden rounded-sm inline-flex h-2.5 bg-ink-7 w-22.5 align-middle"><i className="block h-full bg-ink opacity-75" style={{ width: `${r.passes / top * 100}%` }}/></span>{r.passes}</td>
      <td className="fl-num">{r.sc || '–'}</td><td className="fl-num">{r.vsc || '–'}</td><td className="fl-num">{r.red || '–'}</td><td className="fl-num">{r.dnf || '–'}</td></tr>)}</tbody></table></div>
}
