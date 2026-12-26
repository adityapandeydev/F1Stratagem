import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { RaceSummary } from '../api/types/season-races'
import type { PairGap, TeammatePair } from '../api/types/season-teammates'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { raceCode } from '../championship/season'
import { colour } from '../championship/standings'
import { mateRaces } from '../methods/drivers'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { tip, type TipParts } from '../ui/tip'
import { pairMissing, reason, sessionsFor } from './mateNotes'
import { surname } from './picked'
import { average, fmt, racesNeeded, value, type How, type Unit } from './TeammatesViews'
import { count } from './Tyre'

const WIDE = { W: 966, left: 96, right: 46, half: 80, top: 24, between: 54, font: 13 }
const NARROW: typeof WIDE = { W: 440, left: 0, right: 0, half: 70, top: 44, between: 78, font: 13 }
const LANES = [{ id: 'qualifying', label: 'Qualifying', sub: 'same part' }, { id: 'race', label: 'Race pace', sub: 'traffic taken out' }] as const
const key = (p: TeammatePair) => p.constructor.id + p.a.id + p.b.id
const RAIN = '#4ea3ff', SPRINT = '#f7bd3a'

/** Every pair of the season in a list, and the chosen one race by race: who was quicker in qualifying and in the race, and by how much. */
export function MateRaces({ year, pairs, rounds, races, unit, how, keep, controls }: { year: number; pairs: TeammatePair[]; rounds: number[]; races: RaceSummary[]; unit: Unit; how: How; keep: (g: PairGap) => boolean; controls: ReactNode }) {
  const phone = usePhone()
  const gaps = (p: TeammatePair, session: string) => p.races.flatMap(r => r.gaps.filter(g => g.session === session && keep(g)).map(g => value(g, unit))).filter((v): v is number => v != null)
  const short = (p: TeammatePair) => p.races.length < racesNeeded(rounds.length)
  const rows = pairs.map(p => ({ p, q: average(gaps(p, 'qualifying'), how) })).sort((x, y) => Number(short(x.p)) - Number(short(y.p)) || Math.abs(y.q ?? 0) - Math.abs(x.q ?? 0))
  const [chosen, choose] = useState(() => key(rows[0].p))
  const p = (rows.find(r => key(r.p) === chosen) ?? rows[0]).p, a = surname(p.a.name), b = surname(p.b.name), tone = (step: number) => colour(p.constructor.name, year, step)
  const far = Math.max(.1, ...rows.map(r => Math.abs(r.q ?? 0))), names = (r: TeammatePair) => `${surname(r.a.name)} and ${surname(r.b.name)}`
  const by = (v: number | null) => v == null ? '' : `${v > 0 ? a : b} by ${fmt(v, unit)}`
  const sessions = sessionsFor(p.races.flatMap(r => r.gaps)), race = (round: number) => races.find(r => r.event.round === round)?.event
  const at = (round: number, session: string) => p.races.find(r => r.round === round)?.gaps.find(g => g.session === session)
  const shown = (round: number, session: string) => { const g = at(round, session); return g && keep(g) ? value(g, unit) : null }
  const ahead = (w: string | null) => w == null ? 'undecided' : w === p.a.id ? a : b, off = unit === 'Percent' ? '%' : 's'

  const about = (round: number): TipParts => {
    const r = p.races.find(x => x.round === round), e = race(round)
    if (!r) return { who: e?.name ?? `Round ${round}`, why: 'Not together at this race.' }
    const mine = sessions.filter(s => e?.has_sprint || !s.id.startsWith('sprint'))
    return { who: e?.name ?? `Round ${round}`, side: `Round ${round}`, rows: [
      ...mine.map(s => { const g = at(round, s.id), v = shown(round, s.id)
        return [s.id === 'race' ? 'Race pace' : s.label + (g?.segment ? ` (${g.segment})` : ''), v != null ? by(v) + (g!.condition !== 'dry' ? ', wet' : '') + (g!.unsure ? ', less sure' : '') : g ? 'hidden by Dry only' : 'not measured'] as const }),
      ['Classified ahead', `${ahead(r.quali_winner)} · ${ahead(r.race_winner)}`] as const],
      foot: mine.filter(s => !at(round, s.id)).map(s => `${s.label}: ${reason(r, s.id)}`).join(' ') || undefined, go: 'open this race' }
  }

  const g = phone ? NARROW : WIDE, w = (g.W - g.left - g.right) / rounds.length, x = (round: number) => g.left + (rounds.indexOf(round) + .5) * w
  const sizes = LANES.flatMap(l => gaps(p, l.id)).map(Math.abs).sort((m, n) => m - n), span = Math.max(unit === 'Percent' ? .3 : .25, sizes[Math.floor((sizes.length - 1) * .93)] ?? 0)
  const step = [5, 2, 1, .5, .2, .1].find(v => v <= span * .85) ?? .1, bar = Math.min(26, w * .58), all = LANES.flatMap(l => gaps(p, l.id))
  // each side as tall as it needs: a one-sided pair does not leave half of the drawing empty
  const need = (side: number) => Math.max(span * .22, ...all.filter(v => v * side > 0).map(v => Math.min(span, Math.abs(v)))), up = need(1), down = need(-1)
  const k = Math.min(2 * g.half / (up + down), 1.5 * g.half / span), size = (v: number) => Math.max(2.5, Math.min(span, Math.abs(v)) * k), tall = (up + down) * k
  const zero = LANES.map((_, i) => g.top + up * k + i * (tall + g.between)), bottom = zero[1] + down * k + 34, H = bottom + 34

  const head = (who: TeammatePair['a'], step: number) => <div className={`tint gap-3.5 flex items-center min-w-0 ${step ? 'flex-row-reverse text-right' : ''}`} style={tone(step)}><i className="flex-none w-1.25 h-12.5 rounded-[3px] bg-(--series)"/>
    <span className="min-w-0"><b className="block text-[clamp(17px,1.95vw,28px)] font-[720] tracking-[-.03em] leading-[1.1]">{who.name}</b>
      <small className="text-muted text-[13px]">{phone ? <>ahead {step ? p.quali.b : p.quali.a} · {step ? p.race.b : p.race.a}</> : <>ahead in {count(step ? p.quali.b : p.quali.a, 'qualifying')}, {count(step ? p.race.b : p.race.a, 'race')}</>}</small></span></div>
  const tally = (session: 'qualifying' | 'race', label: string) => { const v = gaps(p, session)
    return <span><b className="block text-[clamp(34px,3.1vw,44px)] font-[250] tracking-[-.045em] leading-none tabular-nums">{v.length ? <>{v.filter(n => n > 0).length}<s className="px-1.5 no-underline text-quiet">:</s>{v.filter(n => n < 0).length}</> : '–'}</b>
      <small className="mt-1.5 block text-muted text-[12.5px] leading-[1.4] whitespace-nowrap">{label}{phone ? <br/> : ' · '}{v.length ? by(average(v, how)) : 'not measured'}</small></span> }
  const sprints = sessions.filter(s => s.id.startsWith('sprint')).map(s => ({ s, v: gaps(p, s.id) })).filter(({ v }) => v.length)

  return <Card className="champ-full" eyebrow={`Teammates · ${year} season`} title="Race by race" actions={controls}
    table={sheet(p.races, { Round: r => r.round, Race: r => race(r.round)?.name, ...Object.fromEntries(sessions.flatMap(s => [[`${s.id === 'race' ? 'Race pace' : s.label}: quicker`, (r: { round: number }) => { const v = shown(r.round, s.id); return v == null ? null : v > 0 ? a : b }], [`${s.id === 'race' ? 'Race pace' : s.label}: by (${off})`, (r: { round: number }) => { const v = shown(r.round, s.id); return v == null ? null : Math.abs(v) }]])),
      'Ahead in qualifying': r => ahead(r.quali_winner), 'Ahead in the race': r => ahead(r.race_winner) })}>
    <div className="mt-1 gap-x-7.5 gap-y-5 grid grid-cols-[286px_minmax(0,1fr)] upto-1080:grid-cols-[minmax(0,1fr)]">
      {phone ? <span className="year-range relative" data-screen=""><ChampionshipPicker docked={false} label="Pair" caption={names(p)} value={key(p)} options={rows.map(r => ({ id: key(r.p), label: names(r.p), detail: teamDisplayName(r.p.constructor.name, year) }))} onChange={choose}/></span>
        : <div data-screen="" className="content-start grid upto-1080:grid-cols-2 upto-1080:gap-x-4">
          <p className="eyebrow mb-2 ml-3 [&&]:text-[10.5px] upto-1080:col-span-2">Every pair · {how.toLowerCase()} qualifying gap</p>
          {rows.map(({ p: r, q }) => <button key={key(r)} type="button" aria-pressed={r === p} onClick={() => choose(key(r))} {...tip({ who: teamDisplayName(r.constructor.name, year), text: q == null ? 'No qualifying in which both can be compared.' : `${surname(q > 0 ? r.a.name : r.b.name)} quicker in qualifying by ${fmt(q, unit)}.`, foot: `${count(r.races.length, 'race')} together` })}
            className="px-3 h-10.5 rounded-[13px] gap-2 grid grid-cols-[minmax(0,1fr)_74px_minmax(0,1fr)] items-center text-[14px] text-left transition-colors duration-150 hover:bg-surface aria-pressed:bg-pressed">
            <span className={`truncate ${q != null && q > 0 ? 'font-[680]' : 'text-muted'}`}>{surname(r.a.name)}</span>
            <span className="relative h-3.5 before:absolute before:inset-y-0 before:left-1/2 before:w-px before:bg-ink-15 before:content-['']">{q != null && <i className="tint absolute top-0.75 h-2 rounded-[3px] bg-(--series)" style={{ ...colour(r.constructor.name, year, q > 0 ? 0 : 1), [q > 0 ? 'right' : 'left']: '50%', width: `${Math.max(3, Math.abs(q) / far * 50)}%` }}/>}</span>
            <span className={`truncate text-right ${q != null && q < 0 ? 'font-[680]' : 'text-muted'}`}>{surname(r.b.name)}</span></button>)}</div>}
      <div className="min-w-0">
        <div className="gap-x-4 gap-y-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center upto-700:grid-cols-2">{head(p.a, 0)}
          <div className="gap-7 flex justify-center text-center upto-700:order-3 upto-700:col-span-2">{tally('qualifying', 'qualifying')}{tally('race', 'race pace')}</div>{head(p.b, 1)}</div>
        <svg data-whole="" className="mt-4 block w-full h-auto overflow-visible" viewBox={`0 0 ${g.W} ${H}`} fontSize={g.font} role="img" aria-label={`${a} against ${b} in every race: the gap in qualifying and in race pace`}>
          {rounds.map(r => <Link key={r} to={`/analysis/${year}/teammates?race=${r}`} aria-label={`${race(r)?.name ?? `Round ${r}`}: open this race`} {...tip(about(r))}><rect x={x(r) - w / 2} y={g.top - 12} width={w} height={H - g.top + 12} rx="9" className="fill-transparent transition-[fill] duration-150 hover:fill-surface"/></Link>)}
          <g className="pointer-events-none">
            {LANES.map((l, i) => { const y0 = zero[i], end = g.W - g.right
              return <g key={l.id}>
                {phone ? <text x="0" y={y0 - up * k - 26} className="fill-ink font-bold">{l.label}<tspan className="fill-muted font-medium">{`   ▲ ${a} quicker   ▼ ${b} quicker`}</tspan></text> : <>
                  <text x="0" y={y0 - 4} className="fill-ink font-bold">{l.label}</text><text x="0" y={y0 + 13} fontSize="11.5" className="fill-muted">{l.sub}</text>
                  <text x="0" y={Math.min(y0 - 26, y0 - up * k + 6)} fontSize="11.5" className="fill-muted font-semibold">▲ {a}</text><text x="0" y={Math.max(y0 + 34, y0 + down * k + 2)} fontSize="11.5" className="fill-muted font-semibold">▼ {b}</text></>}
                {[-step, step].filter(v => step <= (v > 0 ? up : down)).map(v => <g key={v}><path d={`M${g.left} ${y0 - v * k}H${end}`} stroke="var(--line)"/>{!phone && <text x={end + 7} y={y0 - v * k + 4} fontSize="11" className="fill-muted tabular-nums">{step} {off}</text>}</g>)}
                <path d={`M${g.left} ${y0}H${end}`} stroke="var(--quiet)" opacity=".55" strokeWidth="1.2"/>
                {rounds.map(r => { const v = shown(r, l.id), wide = v != null && Math.abs(v) > span, h = v == null ? 0 : size(v)
                  if (v == null) return p.races.some(q => q.round === r) ? <circle key={r} cx={x(r)} cy={y0} r="2.5" className="fill-quiet"/> : null
                  return <g key={r}><rect className="tint fill-(--series)" style={tone(v > 0 ? 0 : 1)} x={x(r) - bar / 2} y={v > 0 ? y0 - h : y0} width={bar} height={h} rx={Math.min(5, bar / 3)}/>
                    {(!phone || wide) && <text x={x(r)} y={v > 0 ? y0 - h - 6 : y0 + h + 14} textAnchor="middle" fontSize={rounds.length > 20 ? 10.5 : 11.5} className={`tabular-nums ${wide ? 'fill-ink font-bold' : 'fill-muted'}`}>{l.id === 'race' && at(r, 'race')?.unsure && '≈'}{Math.abs(v).toFixed(2).replace(/^0/, '')}</text>}</g> })}
              </g> })}
            {rounds.map((r, i) => { const e = race(r), marks = [p.races.some(q => q.round === r && q.gaps.some(q => q.condition !== 'dry')) && 'rain', e?.has_sprint && 'sprint'].filter((m): m is string => !!m)
              return <g key={r}>{(!phone || i % 2 === 0) && <text x={x(r)} y={bottom} textAnchor="middle" fontSize="11" className="fill-muted font-bold">{e ? raceCode(e) : r}</text>}
                {marks.map((m, k) => { const cx = x(r) + (k - (marks.length - 1) / 2) * 10; return m === 'rain' ? <path key={m} d={`M${cx} ${bottom + 8}q5.5 7 0 11q-5.5-4 0-11z`} fill={RAIN}/> : <circle key={m} cx={cx} cy={bottom + 14} r="3.2" fill={SPRINT}/> })}</g> })}
          </g>
        </svg>
        <p className="mt-2 gap-x-5 gap-y-1.5 flex flex-wrap text-muted text-[12.5px] [&_i]:size-2 [&_i]:rounded-circle [&_i]:mr-1.75 [&_i]:inline-block"><span><i style={{ background: RAIN }}/>rain</span><span><i style={{ background: SPRINT }}/>sprint weekend</span><span><i className="scale-75 bg-quiet"/>not measured</span>
          {sprints.map(({ s, v }) => <span key={s.id}>{s.label}: <b className="text-ink font-[650]">{by(average(v, how))}</b> in {v.length}</span>)}</p>
      </div>
    </div>
    <Method m={mateRaces} c={{ how }} lead={phone ? undefined : 'Pick a pair on the left; press a race to open it.'} notes={pairMissing(p, races, unit, keep)}/>
  </Card>
}
