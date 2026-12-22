import { useMemo } from 'react'
import { getJson } from '../api/client'
import type { CircuitMap } from '../api/types/circuit-map'
import type { Weekend } from '../api/types/season-calendar'
import { useApi } from '../api/useApi'
import { Segments } from '../championship/Segments'
import { weekendRain } from '../methods/other'
import { Method } from '../ui/Method'
import { dayTime } from '../ui/time'
import { weekendStart, type NextWeekend } from './calendar'
import { CircuitLight } from './CircuitLight'
import { useNow } from './live'
import { RainDrawing, RainFigure } from './RainDrawing'
import { rainSource, type Rains } from './rain'
import { SEASON_OPENING } from './seasonOpening'

export const CLOCKS = ['Your time', 'Track time'] as const
export type Clock = typeof CLOCKS[number]

const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')

/** "12–14 March" (or "30 May – 1 June" across a month end). */
function weekendDays(from: number, to: number) {
  const a = new Date(from), b = new Date(to)
  const month = (d: Date) => d.toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' })
  return month(a) === month(b) ? `${a.getUTCDate()}–${b.getUTCDate()} ${month(b)}` : `${a.getUTCDate()} ${month(a)} – ${b.getUTCDate()} ${month(b)}`
}

/** The first and the last day of a weekend at the circuit: Las Vegas races on a Saturday there, which is a Sunday elsewhere. */
export function trackDays(w: Weekend): [number, number] {
  const race = Date.parse(w.date + 'T12:00:00Z'), zone = w.circuit.timezone
  if (!w.sessions.length || !zone) return [race - 2 * 86_400_000, race]
  const there = (at: string) => Date.parse(new Date(at).toLocaleDateString('en-CA', { timeZone: zone }) + 'T12:00:00Z')
  return [there(w.sessions[0].start_utc), there(w.sessions.at(-1)!.start_utc)]
}

/** What the page says while no weekend runs: the next one, seen from far or near. */
export type Coming = { eyebrow: string; name: string; days: string; circuit: string; event?: string; at: number; first?: string }

export function comingWeekend({ weekend: w, rounds, season }: NextWeekend): Coming {
  const first = w.sessions[0]?.name
  return { eyebrow: [w.round && `Round ${w.round} of ${rounds}`, w.circuit.name, [w.circuit.locality, w.circuit.country].filter(Boolean).join(', '), !w.sessions.length && season].filter(Boolean).join(' · '),
    name: w.name, days: weekendDays(...trackDays(w)), circuit: w.circuit.id,
    event: w.round ? `${season}-${String(w.round).padStart(2, '0')}` : undefined, at: weekendStart(w), first: first === 'Practice 1' ? 'First practice' : first }
}

/** The next season's first weekend as announced, while its session times are not out. */
export const seasonOpening = (): Coming => ({ eyebrow: `Round 1 · ${SEASON_OPENING.circuit} · ${SEASON_OPENING.place} · ${SEASON_OPENING.season}`, name: SEASON_OPENING.name,
  days: SEASON_OPENING.days, circuit: SEASON_OPENING.circuit_id, at: Date.parse(SEASON_OPENING.start_utc) })

/** The page between two race weekends: the next Grand Prix, its countdown and its circuit; once its times are out also every
 *  session with its time and its chance of rain. */
export function Hero({ coming, next, rains, clock, setClock }: { coming: Coming; next?: NextWeekend; rains: Rains; clock: Clock; setClock: (c: Clock) => void }) {
  const map = useApi(signal => getJson<CircuitMap>(`/api/v1/circuits/${coming.circuit}/map${coming.event ? '?event=' + coming.event : ''}`, signal), [coming.circuit, coming.event])
  const points = useMemo(() => map.status === 'ok' ? map.data.points : null, [map])
  const sessions = next?.weekend.sessions ?? []
  const place = next?.weekend.circuit.timezone ?? undefined, zone = clock === 'Track time' ? place : undefined
  const [first, ...rest] = coming.name.split(/ (?=Grand Prix$)/)
  return <div className="relative flex flex-col min-h-[calc(100svh-120px)] upto-960:min-h-0">
    <div className={`absolute top-0 right-0 w-[64%] ${sessions.length ? 'bottom-52' : 'bottom-0'} upto-960:hidden`}>{points && <CircuitLight points={points} rotation={map.status === 'ok' ? map.data.rotation : 0} label={`The circuit of the ${coming.name}`}/>}</div>
    <header className="relative">
      <p className="eyebrow">{coming.eyebrow}</p>
      <h1 className="mt-3.5 bg-none text-ink text-[clamp(46px,6vw,92px)] leading-none tracking-[-.045em] w-auto" id="weekend-title">{first}{rest.length > 0 && <> <br/>{rest}</>}</h1>
      <p className="mt-3.5 text-muted text-[clamp(17px,1.5vw,22px)]">{coming.days}</p>
    </header>
    <div className="relative h-[clamp(230px,62vw,460px)] my-2 min-[961px]:hidden">{points && <CircuitLight points={points} rotation={map.status === 'ok' ? map.data.rotation : 0} label={`The circuit of the ${coming.name}`}/>}</div>
    <div className="relative mt-auto pt-8 upto-960:pt-2">
      {coming.first && <p className="mb-9 upto-960:mb-6 text-[clamp(16px,1.3vw,19px)] font-[680]">{coming.first} <span className="font-normal text-muted">· {dayTime(coming.at, { timeZone: zone, day: 'long' })}</span></p>}
      <Countdown to={coming.at}/>
    </div>
    {next && sessions.length > 0 && <>
      <div className="relative mt-9 mb-4 min-h-10 gap-4 flex flex-wrap items-center justify-end upto-960:justify-between">
        <div className="gap-2 flex items-center [&_[data-notes]]:mt-0"><span className="text-muted text-[12.5px]">{rainSource(rains)}</span><Method m={weekendRain}/></div>
        {place && <Segments label="Times" options={CLOCKS} value={clock} change={setClock}/>}
      </div>
      <section aria-label="The sessions of the weekend" className="wk-strip relative rounded-[26px] border border-line overflow-hidden grid grid-flow-col auto-cols-fr upto-960:grid-flow-row bg-[linear-gradient(180deg,rgb(24_27_38/78%),rgb(10_11_17/86%))] light:bg-[linear-gradient(180deg,#f5f5f8,#eeeff5)]">
        {sessions.map((s, i) => { const rain = rains.get(s.start_utc)
          return <div key={s.start_utc} className="relative min-h-39.5 px-5.5 pt-5 pb-4 flex flex-col border-line not-first:border-l upto-960:min-h-0 upto-960:py-4 upto-960:flex-row upto-960:items-center upto-960:justify-between upto-960:gap-4 upto-960:not-first:border-l-0 upto-960:not-first:border-t">
            {rain && <RainDrawing chance={rain.chance}/>}
            {i === 0 && <i className="absolute inset-x-0 top-0 h-0.75 bg-[linear-gradient(90deg,#ff5a2c,#ffb066)]" aria-hidden="true"/>}
            <div className="relative"><h2 className="text-[18px] font-[680] tracking-[-.02em] leading-tight">{s.name}</h2><p className="mt-0.75 text-muted text-[13.5px] tabular-nums">{dayTime(s.start_utc, { timeZone: zone, zone: false })}</p></div>
            <span className="mt-auto upto-960:mt-0 flex"><RainFigure rain={rain}/></span>
          </div> })}
      </section>
    </>}
  </div>
}

/** Days, hours, minutes and seconds; the largest unit that counts is the big one. */
function Countdown({ to }: { to: number }) {
  const now = useNow(250)
  const left = Math.max(0, Math.floor((to - now) / 1000)), days = Math.floor(left / 86400)
  const units = [...(days ? [[String(days), days === 1 ? 'day' : 'days']] : []), [pad(left % 86400 / 3600), 'hours'], [pad(left % 3600 / 60), 'min'], [pad(left % 60), 'sec']]
  const big = days > 99 ? 'text-[clamp(84px,11vw,168px)]' : 'text-[clamp(104px,14.3vw,206px)]'
  return <div className="gap-[clamp(18px,3vw,44px)] flex items-end" role="timer" aria-label={`${days} days, ${Math.floor(left % 86400 / 3600)} hours and ${Math.floor(left % 3600 / 60)} minutes`}>
    {units.map(([n, unit], i) => <div key={unit} className={unit === 'sec' ? '[&>b]:text-[#ff9a5c] light:[&>b]:text-[#e8551f]' : ''}>
      <b className={`block font-extralight tracking-[-.06em] leading-[.8] tabular-nums ${i ? 'text-[clamp(44px,6.4vw,92px)]' : big + ' -ml-[.05em]'}`}>{n}</b>
      <small className="mt-5 block text-quiet text-[12.5px] font-bold tracking-[.16em] uppercase upto-620:mt-3 upto-620:text-[10.5px]">{unit}</small></div>)}
  </div>
}
