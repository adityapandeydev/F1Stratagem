import { useTitle } from '../ui/title'
import { Frames } from '../ui/Frames'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { ErrorState } from '../ui/States'
import { HowHardOne } from '../analysis/HowHard'
import { BasisPicker, Best50Card, BeatCard, FieldCard, PAIR, SeasonsCard, RaceFrom, SessionPicker, SpanPicker, usePicked, type Basis, type Session, type SpanKey } from '../analysis/Champions'
import { CareerCard } from './Career'
import { CareerStarts } from './CareerStarts'
import { HistoryNav } from './HistoryNav'

/** /history/drivers/:id: one driver's seasons and cars, the field they raced in, their figures over a span of seasons. */
export function DriverHistory() {
  const id = useParams().id ?? ''
  const [basis, setBasis] = useState<Basis>('car')
  const [session, setSession] = useState<Session>('qualifying')
  const one = useApi(signal => api.championDriver(id, session, basis, signal), [id, session, basis])
  const all = useApi(signal => api.champions(session, basis, signal), [session, basis])
  const [span, setSpan] = useState<SpanKey>('career')
  const ds = useMemo(() => one.status === 'ok' ? [one.data] : [], [one])
  const picks = usePicked(ds)
  const d = one.status === 'ok' ? one.data : null
  useTitle(d?.driver.name ?? 'Driver')
  const first = d?.seasons[0]?.season, last = d?.seasons[d.seasons.length - 1]?.season
  return <main className="seasons [--section-gap:clamp(16px,1.5vw,24px)] gap-(--section-gap) grid" aria-labelledby="driver-title">
    <HistoryNav/>
    <header className="-mt-1.5">
      <p className="eyebrow"><Link to="/history/drivers" className="hover:text-ink">History · Drivers</Link></p>
      <h1 className="text-[clamp(40px,5vw,78px)] font-[760] tracking-[-.045em] leading-[.95] text-ink" id="driver-title">{d?.driver.name ?? (one.status === 'loading' ? '…' : 'Driver')}</h1>
      {d && <p className="mt-2.5 text-muted text-[15px]">{first === last ? first : `${first}–${last}`} · {d.seasons.length} season{d.seasons.length > 1 ? 's' : ''} · last with {d.last_team.name}</p>}
    </header>
    {one.status === 'loading' || all.status === 'loading' ? <Frames of="driver"/>
      : one.status === 'error' ? <ErrorState message="This driver could not be found." retry={() => location.reload()}/>
      : all.status === 'error' ? <ErrorState message="The field could not be loaded." retry={() => location.reload()}/>
      : <>
        <Card share={false}><div className="gap-4 flex flex-wrap items-center justify-between">
          <p className="max-w-[64ch] text-muted text-[14px] leading-normal">Their cars on {session === 'race' ? 'race' : 'one-lap'} pace, {basis === 'car' ? 'with the drivers taken out' : 'as driven'}, the field they raced in, and what they did with it.</p>
          <div className="gap-3 flex flex-wrap"><SessionPicker value={session} change={setSession}/><BasisPicker value={basis} change={setBasis}/><SpanPicker value={span} change={setSpan}/></div></div><RaceFrom picks={picks} data={all.data}/></Card>
        <HowHardOne data={all.data} pick={picks[0]}/>
        <CareerCard id={id} session={session}/>
        <FieldCard data={all.data} picks={picks} span={span}/>
        <SeasonsCard picks={picks} span={span} data={all.data}/>
        <CareerStarts pick={picks[0]} span={span}/>
        <div className={PAIR}>{d && d.titles.length > 0 && <BeatCard picks={picks} span={span}/>}<Best50Card picks={picks} span={span}/></div>
      </>}
  </main>
}
