import { useTitle } from '../ui/title'
import { useEffect, useState } from 'react'
import { AnimatePresence, motion, type Variants } from 'motion/react'
import { Link, useParams } from 'react-router'
import { useApi } from '../api/useApi'
import { ErrorState, Loading } from '../ui/States'
import { NotFound } from '../pages/NotFound'
import { Segments } from '../championship/Segments'
import { raceCode } from '../championship/season'
import { QualifyingResult, RaceResult } from './RaceResult'
import { eventKey, longDate, prefetch, qualifyingPath, resultsPath, seasonRaces, shortName } from './shared'
import type { RaceSummary } from '../api/types/season-races'
import { tip } from '../ui/tip'

const PICK = 'px-3.5 h-10 rounded-[13px] border border-line inline-flex items-center bg-surface text-ink text-[13px] font-[650] whitespace-nowrap transition-colors duration-200 hover:bg-surface-hover'

type Session = 'Race' | 'Sprint' | 'Qualifying'

/** Stepping to a later race slides the page in from the right, to an earlier one from the left. */
const slide = {
  enter: (dir: number) => ({ x: dir * 160, opacity: 0 }),
  // the new race comes in as the old one is nearly gone, so the two never sit on top of each other
  center: { x: 0, opacity: 1, transition: { x: { type: 'spring' as const, duration: .55, bounce: .08 },
    opacity: { duration: .24, delay: .08, ease: 'easeOut' as const } } },
  exit: (dir: number) => ({ x: dir * -160, opacity: 0, transition: { x: { duration: .2, ease: 'easeIn' as const },
    opacity: { duration: .11, ease: 'easeIn' as const } } }),
} satisfies Variants

/** Switching session slides the classification the way of the pill picked: a later session in from the right. */
const sessionSlide = {
  enter: (dir: number) => ({ x: dir * 48, opacity: 0 }),
  center: { x: 0, opacity: 1, transition: { x: { type: 'spring' as const, duration: .42, bounce: .06 },
    opacity: { duration: .2, delay: .05, ease: 'easeOut' as const } } },
  exit: (dir: number) => ({ x: dir * -48, opacity: 0, transition: { duration: .14, ease: 'easeIn' as const } }),
} satisfies Variants

/** A race: its official classifications (race, sprint, qualifying), with the previous and next race a click away. */
export function RacePage() {
  const params = useParams()
  const year = Number(params.season), round = Number(params.round)
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const [session, setSession] = useState<Session>('Race')
  const [step, setStep] = useState({ round, dir: 1, moved: false })
  if (step.round !== round) setStep({ round, dir: round > step.round ? 1 : -1, moved: true })
  const list = races.status === 'ok' ? races.data.races : []
  const i = list.findIndex(r => r.event.round === round)
  const prev = list[i - 1], next = list[i + 1]
  useTitle(list[i] ? `${shortName(list[i].event.name)} ${year}` : races.status === 'loading' && `${year} round ${round}`)
  useEffect(() => {
    for (const r of [prev, next]) if (r) {
      prefetch(resultsPath(r.event.event_key, 'race'))
      prefetch(qualifyingPath(r.event.event_key))
      if (r.event.has_sprint) prefetch(resultsPath(r.event.event_key, 'sprint'))
    }
  }, [prev, next])
  if (!Number.isInteger(year) || !Number.isInteger(round) || round < 1) return <NotFound />
  if (races.status === 'ok' && i < 0) return <NotFound />
  return <div className="overflow-x-clip relative">
    <AnimatePresence mode="popLayout" initial={false} custom={step.dir}>
      {/* the first race opens like any page; a step slides the whole page, so its cards do not enter one by one too */}
      <motion.main data-own-entrance={step.moved ? '' : undefined} key={`${year}-${round}`} className="championship race-page w-full" aria-labelledby="race-title"
        custom={step.dir} variants={slide} initial="enter" animate="center" exit="exit">
        {races.status === 'loading' ? <Loading shape="table" rows={20}/>
          : races.status === 'error' ? <ErrorState message="The race could not be loaded." retry={() => location.reload()}/>
          : <Race year={year} race={list[i]} prev={prev} next={next} session={session} setSession={setSession}/>}
      </motion.main>
    </AnimatePresence>
  </div>
}

function Race({ year, race, prev, next, session, setSession }: { year: number; race: RaceSummary; prev?: RaceSummary; next?: RaceSummary;
  session: Session; setSession: (s: Session) => void }) {
  const e = race.event
  const sessions: Session[] = e.has_sprint ? ['Race', 'Sprint', 'Qualifying'] : ['Race', 'Qualifying']
  const shown = sessions.includes(session) ? session : 'Race'
  const key = eventKey(year, e.round)
  const [seen, setSeen] = useState({ shown, dir: 1, moved: false })
  if (seen.shown !== shown) setSeen({ shown, dir: sessions.indexOf(shown) > sessions.indexOf(seen.shown) ? 1 : -1, moved: true })
  const link = <Link className={PICK} to={`/analysis/${year}/race-pace?race=${e.round}`}>Analysis of this race →</Link>
  return <>
    <header className="champ-heading">
      <div><p className="eyebrow"><Link className="hover:text-ink" to={`/history/seasons/${year}`}>← {year} season</Link> · Round {e.round} · {longDate(e.date)}</p>
        <h1 id="race-title" className="font-[760] tracking-[-.045em] leading-[.95]">{e.name}</h1></div>
      <div className="champ-actions gap-2 flex items-center flex-wrap justify-end relative z-3 [&&]:upto-1080:justify-start">
        <Segments label="Session" options={sessions} value={shown} change={setSession}/>
        <nav className="gap-2 flex" aria-label="Other races">
          {prev && <Link className={PICK} to={`/history/seasons/${year}/${prev.event.round}`} {...tip(prev.event.name)}>← {raceCode(prev.event)}</Link>}
          {next && <Link className={PICK} to={`/history/seasons/${year}/${next.event.round}`} {...tip(next.event.name)}>{raceCode(next.event)} →</Link>}
        </nav>
      </div>
    </header>
    <div className="overflow-x-clip relative">
      <AnimatePresence mode="popLayout" initial={false} custom={seen.dir}>
        <motion.div className="gap-(--section-gap) grid w-full" data-own-motion={seen.moved ? '' : undefined} key={shown} custom={seen.dir} variants={sessionSlide} initial="enter" animate="center" exit="exit">
          {shown === 'Qualifying' ? <QualifyingResult season={year} keyed={key} link={link}/>
            : <RaceResult season={year} keyed={key} session={shown === 'Sprint' ? 'sprint' : 'race'} link={link}/>}
        </motion.div>
      </AnimatePresence>
    </div>
  </>
}
