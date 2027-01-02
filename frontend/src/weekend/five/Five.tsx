import { Link } from 'react-router'
import { getJson } from '../../api/client'
import type { Findings } from '../../api/types/findings'
import { useApi } from '../../api/useApi'
import { race as raceName } from '../../analysis/turning/figures'
import { fiveThings } from '../../methods/other'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { Shape } from '../../ui/Shape'
import { Picture, Sheet } from './pictures'
import { River } from './River'
import { hatched, headline, rarity, things, type Thing } from './words'

const day = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const EMPTY = 'py-10 text-center text-muted text-[14px]'

/** Five things the last Grand Prix showed: the five rarest findings of the race, on everybody's chance of winning lap by lap. */
export function Five() {
  const got = useApi(signal => getJson<Findings>('/api/v1/findings', signal), []), d = got.status === 'ok' ? got.data : null
  // before the first race is worked out there is nothing to look back on
  if (got.status === 'error' && got.error.status === 404) return null
  const list = d ? things(d) : [], race = d?.race, blank = race && (race.reason || !list.length)
  const table = list.length ? sheet(list, { No: t => t.no, Lap: t => t.lap, Driver: t => t.who?.driver.name, Finding: t => t.head, More: t => t.text, 'Races with as much': t => t.had, 'Races compared': t => t.races }) : false
  return <Card eyebrow={race ? `Five things · ${raceName(race.event.name)}, ${day(race.event.date)}` : 'Five things'} title={!race ? 'What the last race showed' : blank ? 'Nothing to compare' : headline(race, list)} table={table}>
    {got.status === 'error' ? <p className={EMPTY}>The findings could not be loaded. Try again in a moment.</p> : !race ? <Shape name="lines" rows={6} label="Loading the last race"/>
      : blank ? <p className={EMPTY}>{race.reason || 'Nothing is worked out for this race.'}</p> : <div className="@container" data-when={`${race.event.season} · Round ${race.event.round}`}>
        <River race={race} things={list}/>
        <ol className="[&&]:list-none [&&]:p-0 mt-6.5 mb-7 gap-x-9.5 gap-y-8.5 grid grid-cols-5 @max-[1130px]:grid-cols-6 @max-[560px]:grid-cols-1">{list.map(t => <Item key={t.kind} t={t} race={race} year={race.event.season}/>)}</ol></div>}
    <Method m={fiveThings} lead={race && !blank ? `The river: everybody’s chance of winning after every lap.${hatched(race)} “One race in …”: how rare it is in all the races we have.` : undefined}/>
  </Card>
}

function Item({ t, race, year }: { t: Thing; race: Findings['race']; year: number }) {
  const rare = rarity(t)
  return <li data-driver={t.driver ?? undefined} className="min-w-0 grid grid-rows-[auto_auto_auto_1fr_auto] content-start @max-[1130px]:col-span-2 @max-[1130px]:nth-[n+4]:col-span-3 [&&]:@max-[560px]:col-span-1">
    <div className="gap-2.5 flex items-center text-[13.5px] font-[680]"><i className="size-7 flex-none grid place-items-center rounded-circle bg-ink text-canvas text-[14px] font-extrabold not-italic">{t.no}</i><span>{t.lap ? `Lap ${t.lap}` : 'Whole race'}</span>
      {rare && <span className="ml-auto text-muted text-[12.5px] font-medium whitespace-nowrap">one race in <b className="ml-0.5 text-ink text-[19px] font-[350]">{rare}</b></span>}</div>
    <Sheet><Picture t={t} race={race}/></Sheet>
    <h3 className="text-[17px] font-[740] leading-[1.3] tracking-[-.01em] text-balance">{t.head}</h3>
    <p className="mt-1.75 text-muted text-[13.5px] leading-normal">{t.text}</p>
    <Link data-screen="" to={`/analysis/${year}/${t.go[1]}?race=${race.event.round}`} className="mt-3.5 w-fit text-ink text-[13px] font-bold hover:underline">{t.go[0]} <span className="text-muted">›</span></Link>
  </li>
}
