import { useState } from 'react'
import type { ChampionSpan, Count } from '../api/types/champion-driver'
import { Segments } from '../championship/Segments'
import { champSide } from '../methods/drivers'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { FiguresTable, raceLabel, seasonsIn, SPANS, spanOf, type SpanKey } from './Champions'
import { surname, TONE, tone, type Picked } from './picked'
import { count } from './Tyre'

const RINGS: [label: string, of: (s: ChampionSpan) => Count, opacity: number][] = [['Wins', s => s.wins, 1], ['Podiums', s => s.podiums, .82], ['Fastest laps', s => s.fastest_laps, .62], ['Poles', s => s.poles, .42]]
const GATES: [label: string, said: string, of: (s: ChampionSpan) => Count][] = [['From pole', 'from pole', s => s.pole_wins], ['From second', 'from second', s => s.second_wins], ['From third or further back', 'from third or further back', s => s.back_wins]]
const HOW = ['', '', 'Two', 'Three'], VIEWS = ['Rings', 'Table'] as const
const pct = (c: Count, d = 1) => c.share == null ? '–' : `${(c.share * 100).toFixed(d)} %`
const joined = (first: number | null, last: number | null) => first == null ? 'no seasons' : first === last ? String(first) : `${first} to ${last}`

/** Up to three champions over the same span: what share of their starts became a win, a podium, a fastest lap, a pole; what they made of each place on the grid; and the car they had. */
export function SideCard({ picks, span }: { picks: Picked[]; span: SpanKey }) {
  const [view, setView] = useState<typeof VIEWS[number]>('Rings')
  const shown = picks.map(p => ({ p, s: spanOf(p, span) })), columns = ['', 'grid-cols-1 max-w-130', 'grid-cols-2', 'grid-cols-3'][picks.length] ?? 'grid-cols-3'
  // the highest of a row is marked when there is someone to be higher than
  const top = (of: (s: ChampionSpan) => Count) => { const v = shown.flatMap(x => x.s && of(x.s).share != null ? [of(x.s).share!] : []); return v.length > 1 ? Math.max(...v) : Infinity }
  return <Card eyebrow={SPANS[span]} title={picks.length > 1 && picks.every(p => p.d.titles.length) ? `${HOW[picks.length] ?? picks.length} champions, side by side` : 'Side by side'}
    actions={<Segments label="Show as" options={VIEWS} value={view} change={setView}/>}
    table={sheet(shown, { Driver: x => x.p.d.driver.name, 'First season': x => x.s?.first, 'Last season': x => x.s?.last, Teams: x => x.s?.teams.join(', '), Starts: x => x.s?.starts, Titles: x => x.s?.titles, "Constructors' titles of the team": x => x.s?.team_titles, Wins: x => x.s?.wins.n, Podiums: x => x.s?.podiums.n, 'Fastest laps': x => x.s?.fastest_laps.n, Poles: x => x.s?.poles.n,
      'Wins from pole': x => x.s?.pole_wins.n, 'Front rows': x => x.s?.front_rows.n, 'Wins from the front row': x => x.s?.front_row_wins.n, 'Starts from second': x => x.s?.second_wins.of, 'Wins from second': x => x.s?.second_wins.n, 'Starts from third or further back': x => x.s?.back_wins.of, 'Wins from third or further back': x => x.s?.back_wins.n,
      'Did not finish': x => x.s?.retirements.n, 'Seasons in the quickest car': x => x.s?.fastest_car.n, 'Seasons with a ranked car': x => x.s?.fastest_car.of, 'Average gap to the quickest car, %': x => x.s?.avg_gap_pct })}>
    {view === 'Table' ? <FiguresTable picks={picks} span={span}/> : <>
      <div className={`mt-2 gap-4 grid ${columns} [&&]:upto-900:grid-cols-1`}>{shown.map(({ p, s }) => <section key={p.d.driver.id} style={tone(p)}
        className={`${TONE} px-5 pt-4.5 pb-3 min-w-0 rounded-[22px] border border-[color-mix(in_srgb,var(--c)_42%,transparent)] bg-[radial-gradient(ellipse_90%_60%_at_40%_0,color-mix(in_srgb,var(--c)_20%,transparent),transparent_75%)] upto-900:grid upto-900:grid-cols-[minmax(0,180px)_minmax(0,1fr)] upto-900:gap-x-5 upto-900:items-center [&&]:upto-600:block`}>
        <header className="gap-3 flex justify-between items-start upto-900:col-span-full"><div className="min-w-0"><h3 className="text-[19px] font-[720] tracking-[-.02em] leading-[1.25]">{p.d.driver.name}</h3>
          <p className="text-muted text-[13px]">{joined(s?.first ?? null, s?.last ?? null)}{s?.teams.length ? ` · ${s.teams.join(', ')}` : ''}</p></div>
          <p className="text-right flex-none"><b className={`block text-[42px] font-[200] tracking-[-.05em] leading-none ${s?.titles ? 'text-[#e8b93c] light:text-[#a06c00]' : 'text-quiet'}`}>{s?.titles ?? 0}</b><small className="text-muted text-[12px]">{s?.titles === 1 ? 'title' : 'titles'}{s?.team_titles ? `, ${s.team_titles} for the team` : ''}</small></p></header>
        {s && s.starts > 0 ? <>
          <svg viewBox="0 0 256 256" className="mx-auto my-3 block w-full max-w-70" role="img" aria-label={`${p.d.driver.name}: ${RINGS.map(([l, of]) => `${l} ${pct(of(s))}`).join(', ')} of ${s.starts} starts`}>
            {RINGS.map(([label, of, opacity], i) => { const r = 116 - i * 21, v = of(s).share ?? 0
              return <g key={label} fill="none" strokeWidth="14.5" {...tip({ who: p.d.driver.name, side: label, big: pct(of(s)), say: `${of(s).n} of ${of(s).of} starts` })}>
                <circle cx="128" cy="128" r={r} className="stroke-ink-6"/>
                {v > 0 && <circle cx="128" cy="128" r={r} pathLength="1000" strokeDasharray={`${(v * 1000).toFixed(1)} 1000`} strokeLinecap="round" transform="rotate(-90 128 128)" stroke={`color-mix(in srgb, var(--c) ${opacity * 100}%, var(--surface-2))`}/>}</g> })}
            <text x="128" y="133" textAnchor="middle" fontSize="29" className="fill-ink font-[250] tracking-[-.04em]">{s.starts}</text><text x="128" y="149" textAnchor="middle" fontSize="10.5" className="fill-muted">{s.starts === 1 ? 'start' : 'starts'}</text>
          </svg>
          <dl>{RINGS.map(([label, of, opacity]) => <div key={label} className="py-1.75 gap-2.5 flex items-center border-t border-line text-[13.5px]"><i className="size-2.5 rounded-circle flex-none" style={{ background: `color-mix(in srgb, var(--c) ${opacity * 100}%, var(--surface-2))` }}/><dt>{label}</dt>
            <dd className="ml-auto tabular-nums text-muted">{of(s).n}<b className={`ml-2 ${of(s).share === top(of) ? 'text-(--fastest)' : 'text-ink'}`}>{pct(of(s))}</b></dd></div>)}</dl></>
          : <p className="py-12 text-center text-muted text-[13px]">No seasons here.</p>}
      </section>)}</div>

      <h3 className="mt-7 text-[16px] font-bold">Turning the grid into wins <span className="font-normal text-muted text-[13.5px]">how many of their starts from each place became a win</span></h3>
      <div className="mt-2.5 gap-5 grid grid-cols-3 [&&]:upto-760:grid-cols-1">{GATES.map(([label, said, of]) => <figure key={label}>
        <figcaption className="mb-2 text-[13.5px] font-[650]">{label}</figcaption>
        <div className="px-4 pt-2 h-37 gap-4 flex items-end border-x-2 border-t-3 border-x-ink-20 border-t-[color-mix(in_srgb,var(--text)_70%,transparent)]">{shown.map(({ p, s }) => { const c = s && of(s), v = c?.share ?? 0
          return <span key={p.d.driver.id} style={tone(p)} className={`${TONE} flex-1 h-full flex flex-col justify-end text-center`} {...tip(c ? { who: p.d.driver.name, side: said, big: pct(c, 0), say: `${count(c.n, 'win')} from ${count(c.of, 'start')}` } : undefined)}>
            <b className={`text-[15px] tabular-nums ${c && c.share != null && c.share === top(of) ? 'text-(--fastest)' : ''}`}>{c ? pct(c, 0) : '–'}</b>
            <i className="mt-1 rounded-t-[9px] bg-[linear-gradient(var(--c),color-mix(in_srgb,var(--c)_30%,var(--surface)))]" style={{ height: `${Math.max(1.5, v * 78)}%` }}/></span> })}</div>
        <div className="mt-1.5 px-4 gap-4 flex text-center text-muted text-[12px] tabular-nums">{shown.map(({ p, s }) => <span key={p.d.driver.id} className="flex-1">{s ? `${of(s).n} of ${of(s).of}` : '–'}</span>)}</div>
      </figure>)}</div>

      <div className={`mt-6 gap-4 grid ${columns} [&&]:upto-900:grid-cols-1`}>{shown.map(({ p, s }) => <div key={p.d.driver.id} style={tone(p)} className={`${TONE} min-w-0`}>
        <h3 className="text-[13.5px] font-[650]">{picks.length > 1 && <span className="hidden upto-900:inline">{surname(p.d.driver.name)}: </span>}Seasons in the quickest car <span className="font-normal text-muted tabular-nums">{s ? `${s.fastest_car.n} of ${s.fastest_car.of}` : '–'}</span></h3>
        <div className="mt-2 gap-1 flex">{seasonsIn(p, span).map(x => <i key={x.season} className={`h-6.5 flex-1 min-w-0 rounded-md ${!x.car?.rank ? 'border border-dashed border-line' : x.car.rank === 1 ? 'bg-(--c)' : 'bg-ink-6'}`}
          {...tip({ who: String(x.season), side: teamDisplayName(x.team.name, x.season), big: x.car?.rank ? `P${x.car.rank}` : undefined, say: x.car?.rank ? `the car's rank${x.car.of ? ` of ${x.car.of}` : ''}` : undefined, why: x.car?.rank ? undefined : x.car_why ?? 'The car has no rank for this season.' })}/>)}</div>
        <p className="mt-2 text-muted text-[13px]">{s?.avg_gap_pct != null && `their car was ${s.avg_gap_pct.toFixed(2)} % off the quickest on average · `}{s && `did not finish ${pct(s.retirements, 0)}`}</p>
      </div>)}</div>
    </>}
    <Method m={champSide} lead={view === 'Rings' ? `A full ring would be every start.${picks.length > 1 ? ` Purple: the highest of the ${picks.length === 2 ? 'two' : 'three'}.` : ''}` : undefined}
      notes={picks.filter(p => p.d.seasons[p.d.seasons.length - 1]?.season === Number(p.d.as_of_event.slice(0, 4))).map(p => [p.d.driver.name, `Counted to ${raceLabel(p.d.as_of_event)}, the latest race measured.`] as const)}/>
  </Card>
}
