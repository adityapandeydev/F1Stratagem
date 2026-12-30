import { useState, type CSSProperties } from 'react'
import type { EventFastestLaps, FastLap } from '../api/types/event-fastest-laps'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { fastestLaps } from '../methods/race'
import { shortName } from '../seasons/shared'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { lapTime, sec, type Row } from './FastestViews'
import { count, Tyre } from './Tyre'

export const plus = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3)
const SECTORS = [['s1', '#3f7de0'], ['s2', '#c9609a'], ['s3', '#22b8a2']] as const
const same = (v: number | null | undefined, top: number | null | undefined) => v != null && top != null && Math.abs(v - top) < 1e-6
const LINE = 'gap-x-3 grid grid-cols-[20px_54px_76px_56px_minmax(0,1fr)_104px_72px] items-center upto-1000:gap-x-2 [&&]:upto-700:grid-cols-[18px_44px_minmax(0,1fr)_60px]'

const gap = (v: number | null | undefined, top: number | null | undefined) => v == null || top == null ? null : Math.round((v - top) * 1000) / 1000

type Props = { data: EventFastestLaps; rows: Row[]; year: number; session: string; qualifying: boolean }

/** Every driver's quickest lap of a session: what it lost in each sector to the best of all, and the quicker sectors they had on other laps; or as a table. */
export function LapLosses({ data, rows, year, session, qualifying }: Props) {
  const b = data.best, w = data.weather, [view, setView] = useState<'Chart' | 'Table'>('Chart')
  const range = (lo: number | null, hi: number | null) => lo == null || hi == null ? '–'
    : Math.abs(hi - lo) < 0.05 ? `${lo.toFixed(1)} °C` : `${lo.toFixed(1)}–${hi.toFixed(1)} °C`
  return <Card className="champ-full" eyebrow={`${session} · ${shortName(data.event.name)}`} title="Where every quickest lap lost its time" actions={<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}
    table={view === 'Chart' ? sheet(rows, { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, year), 'Lap, to the quickest (s)': r => gap(r.best?.time_s, Math.min(...rows.map(x => x.best?.time_s ?? Infinity))), 'Lost in sector 1 (s)': r => gap(r.best?.s1, b.s1), 'Lost in sector 2 (s)': r => gap(r.best?.s2, b.s2), 'Lost in sector 3 (s)': r => gap(r.best?.s3, b.s3),
      'Best sectors added up, to the best (s)': r => gap(r.ideal, b.ideal), Tyre: r => r.best?.compound, 'Top speed (km/h)': r => r.st, Note: r => r.best ? '' : r.note }) : undefined}>
    {view === 'Chart' ? <Losses data={data} rows={rows} year={year}/> : <Table data={data} rows={rows} year={year} qualifying={qualifying}/>}
    <Method lead={view === 'Chart' ? 'Shorter is quicker. Hover a lap for its sector times, tyre and track temperature.' : undefined} m={fastestLaps} c={{ quali: qualifying, weather: w ? <>The track was {range(w.track_min, w.track_max)} and the air {range(w.air_min, w.air_max)}{w.rain ? ', with rain reported' : ''}. Best sectors, session best: {b.ideal != null ? lapTime(b.ideal) : '–'}.</> : 'No temperature readings for this session.' }}
      notes={[data.disqualified && [`${data.disqualified.driver.code} was disqualified`, `The official fastest lap is ${data.disqualified.official.code}'s ${lapTime(data.disqualified.official_s)}: the result leaves out ${data.disqualified.driver.code}'s ${lapTime(data.disqualified.time_s)}.`]]}/>
  </Card>
}

function Losses({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const b = data.best, phone = usePhone()
  const timed = rows.flatMap(r => { const l = r.best; if (!l || l.s1 == null || l.s2 == null || l.s3 == null || b.s1 == null || b.s2 == null || b.s3 == null) return []
    const lost = [l.s1 - b.s1, l.s2 - b.s2, l.s3 - b.s3].map(v => Math.max(0, v)); return [{ r, l, lost, all: lost.reduce((x, y) => x + y, 0), left: r.ideal != null ? Math.max(0, l.time_s - r.ideal) : 0 }] })
  const none = rows.filter(r => !timed.some(t => t.r === r))
  if (!timed.length) return <Empty>No sector times for this session: the table has the laps.</Empty>
  // one lap far off the others does not press the rest together: it is drawn to the end, its figure tells
  const ends = timed.map(t => t.all + t.left).sort((x, y) => x - y), most = ends[ends.length - 1], cap = Math.max(.4, Math.min(most, ends[Math.floor(ends.length * .75)] * 2)), full = cap * 1.1
  const step = [.1, .2, .5, 1, 2, 5, 10].find(s => cap / s <= (phone ? 3 : 6)) ?? 20, marks = Array.from({ length: Math.floor(cap / step) + 1 }, (_, i) => i * step)
  const X = (v: number) => `${v / full * 100}%`
  return <>
    <p className="mt-1 mb-4 gap-x-6 gap-y-2 flex flex-wrap text-muted text-[13px]">{SECTORS.map(([k, tone]) => <span key={k} className="gap-2 flex items-center"><i className="w-5 h-3 rounded-[4px]" style={{ background: tone }}/>lost in sector {k[1]}</span>)}
      <span className="gap-2 flex items-center"><i className="w-2 h-3.5 rounded-[3px] bg-(--fastest)"/>the best sector of all</span><span className="gap-2 flex items-center"><i className="w-5 h-3 rounded-[4px] border border-dashed border-[#e0a21a]"/>a quicker sector of their own, on another lap</span></p>
    <div className={`${LINE} text-muted text-[11.5px]`}><span/><span/>{!phone && <><span/><span/></>}<div className="h-5 relative">{marks.map((v, i) => <span key={v} className={`absolute whitespace-nowrap ${i ? '-translate-x-1/2' : ''}`} style={{ left: X(v) }}>{i ? `+${Number(v.toFixed(1))} s` : phone ? 'best' : 'every best sector'}</span>)}</div>{!phone && <><span/><span className="text-right">top speed</span></>}</div>
    <ol>{timed.map(({ r, l, lost, all, left }, i) => { const past = all + left > cap * 1.001, k = past ? cap / (all + left) : 1
      return <li key={r.driver.id} data-driver={r.driver.id} className={`tint ${LINE} h-8.5 border-t border-line text-[13px]`} style={colour(r.driver.team.name, year, r.step)}
        {...tip({ who: r.driver.code, side: teamDisplayName(r.driver.team.name, year), big: lapTime(l.time_s), say: i ? `${plus(l.time_s - timed[0].l.time_s)} s` : 'the quickest', rows: [...lost.map((v, n): [string, string] => [`Sector ${n + 1}`, `${sec((l as FastLap)[SECTORS[n][0]]!)} s${same(v, 0) ? ', the best' : `, +${sec(v)}`}`]),
          ...(left > .0005 ? [['Quicker on other laps', `${sec(left)} s`] as [string, string]] : []), ...(l.compound ? [['Tyre', `${l.compound.toLowerCase()}${l.tyre_age != null ? `, ${count(l.tyre_age, 'lap')}` : ''}`] as [string, string]] : []), ...(l.track_c != null ? [['Track', `${l.track_c.toFixed(1)} °C`] as [string, string]] : [])], foot: `${l.part ? `${l.part} · ` : ''}lap ${l.lap}` })}>
        <span className="text-muted tabular-nums">{i + 1}</span><b className="gap-2 flex items-center"><i className="w-0.75 h-4 rounded-full bg-(--series)"/>{r.driver.code}</b>
        {!phone && <><b className={`text-right tabular-nums ${i ? 'font-[550]' : 'text-(--fastest)'}`}>{lapTime(l.time_s)}</b><span className="text-right text-muted tabular-nums text-[12.5px]">{i ? plus(l.time_s - timed[0].l.time_s) : ''}</span></>}
        <div className="h-full relative">{marks.map(v => <i key={v} className="absolute inset-y-0 w-px bg-line" style={{ left: X(v) }}/>)}
          <span className="absolute inset-0 flex items-center">{lost.map((v, n) => v < .0005 ? <i key={n} className="mr-0.5 w-1.75 h-5 rounded-[3px] flex-none bg-(--fastest)"/>
            : <i key={n} className="mr-0.5 h-4.5 rounded-[5px] flex-none grid place-items-center overflow-hidden not-italic text-white text-[11.5px] font-bold tabular-nums" style={{ width: `calc(${X(v * k)} - 2px)`, minWidth: 2, background: SECTORS[n][1] }}>{v * k / full > (phone ? .16 : .055) ? v.toFixed(2) : ''}</i>)}
            {left > .0005 && <><i className="ml-0.75 h-4.5 rounded-[5px] flex-none border border-dashed border-[#e0a21a]" style={{ width: X(left * k), minWidth: 4 }}/>{!phone && <small className="ml-2 text-[11.5px] tabular-nums text-[#e8b93c] light:text-[#8a5a00]">{sec(left)}</small>}</>}{past && <small className="ml-2 text-muted text-[11.5px] whitespace-nowrap">+{all.toFixed(1)} s →</small>}</span></div>
        {phone ? <span className="text-right text-muted tabular-nums text-[12px]">{i ? plus(l.time_s - timed[0].l.time_s) : lapTime(l.time_s)}</span>
          : <><span className="gap-2 flex items-center text-muted text-[12.5px] whitespace-nowrap">{l.compound ? <><Tyre compound={l.compound} used={l.fresh_tyre === false}/>{l.tyre_age != null && count(l.tyre_age, 'lap')}</> : ''}</span>
            <span className={`text-right tabular-nums text-[12.5px] whitespace-nowrap ${same(r.st, b.st) ? 'font-bold text-(--fastest)' : 'text-muted'}`}>{r.st != null ? `${r.st} km/h` : '–'}</span></>}
      </li> })}</ol>
    {none.length > 0 && <p className="pt-3 border-t border-line text-muted text-[12.5px]">{none.map((r, i) => <span key={r.driver.id}>{i ? ' · ' : ''}<b className="text-ink font-[650]">{r.driver.code}</b> {r.best ? `${lapTime(r.best.time_s)}, no sector times` : r.note}</span>)}</p>}
  </>
}

function Table({ data, rows, year, qualifying }: { data: EventFastestLaps; rows: Row[]; year: number; qualifying: boolean }) {
  const b = data.best, best = same, leftMax = Math.max(.1, ...rows.map(r => r.best && r.ideal != null ? r.best.time_s - r.ideal : 0))
  return <div className="tg-table-wrap"><table className="tg-table fl-table">
      <thead><tr><th>#</th><th>Driver</th><th>Lap</th><th>Gap</th><th>{qualifying ? 'Part · lap' : 'Lap no.'}</th><th>Tyre</th>
        <th {...tip({ who: 'Track', text: 'Track temperature at the middle of the lap.' })}>Track</th><th>S1</th><th>S2</th><th>S3</th><th {...tip({ who: 'Best sectors', text: "The driver's best three sectors added up, from any of their laps." })}>Best sectors</th>
        <th {...tip({ who: 'Left out', text: 'Best sectors minus the quickest lap: time left on the table.' })}>Left out</th><th {...tip({ who: 'Top speed', text: 'Highest speed at the speed trap, on any lap.' })}>Top speed</th></tr></thead>
      <tbody>{rows.map((r, i) => { const l = r.best
        return <tr key={r.driver.id} data-driver={r.driver.id} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
          <td className="tabular-nums">{l ? i + 1 : '–'}</td>
          <td><Name r={r} year={year}/></td>
          {l ? <>
            <td className={'tabular-nums font-semibold [&.fl-best]:font-extrabold' + (best(l.time_s, b.lap) ? ' fl-best' : '')}>{lapTime(l.time_s)}</td>
            <td className="fl-num">{b.lap != null && !best(l.time_s, b.lap) ? plus(l.time_s - b.lap) : ''}</td>
            <td className="fl-num">{qualifying ? `${l.part ?? '–'} · ${l.lap}` : l.lap}</td>
            <td>{l.compound ? <><Tyre compound={l.compound} used={l.fresh_tyre === false}/>
              {l.tyre_age != null && <small className="ml-1.5 text-muted text-[11.5px]">{l.tyre_age} {l.tyre_age === 1 ? 'lap' : 'laps'}</small>}</> : '–'}</td>
            <td className="fl-num">{l.track_c != null ? `${l.track_c.toFixed(1)} °C` : '–'}</td>
            {([['s1', b.s1], ['s2', b.s2], ['s3', b.s3]] as const).map(([k, top]) => { const v = l[k]
              return <td key={k} className={'fl-num' + (best(r[k], top) ? ' fl-best' : '')} {...tip(r[k] != null && { who: r.driver.code, side: `Sector ${k[1]}`, big: `${sec(r[k]!)} s`, say: 'their best, from any lap' })}>
                {v != null ? sec(v) : '–'}</td> })}
            <td className={'fl-num' + (best(r.ideal, b.ideal) ? ' fl-best' : '')}>{r.ideal != null ? lapTime(r.ideal) : '–'}</td>
            <td className="fl-num">{r.ideal != null ? <span className="gap-2 inline-flex items-center justify-end"><span className="inline-block w-15 h-1.5"><i className="rounded-[3px] block h-full min-w-0.5 bg-[#e8892b]" style={{ width: `${Math.min(100, Math.max(0, l.time_s - r.ideal) / leftMax * 100)}%` }}/></span>{Math.max(0, l.time_s - r.ideal).toFixed(3)}</span> : '–'}</td>
          </> : <td colSpan={10} className="tg-none">{r.note}</td>}
          <td className={'fl-num' + (best(r.st, b.st) ? ' fl-best' : '')}>{r.st != null ? `${r.st} km/h` : '–'}</td>
        </tr> })}</tbody>
    </table></div>
}

export function Name({ r, year }: { r: Row; year: number }) {
  return <span className="pace-team tint" style={colour(r.driver.team.name, year, r.step)}><i/>{r.driver.code}
    <small>{teamDisplayName(r.driver.team.name, year)}</small></span>
}
