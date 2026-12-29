import { useEffect, useState } from 'react'
import type { SeasonCalendar, Weekend } from '../api/types/season-calendar'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { shortName } from '../seasons/shared'
import { seasonCalendar, weekendStart } from '../weekend/calendar'
import { Action, Actions } from './Actions'

const HOUR = 3_600_000
/** The first season whose forecasts are made here. */
const FORECASTS_FROM = 2027
/** The forecasts open this long before a weekend's first session; a race's data is there this long after its start. */
const OPENS = 72 * HOUR, RACE_DATA = 3 * HOUR

const raceStart = (w: Weekend) => Date.parse(w.sessions.at(-1)?.start_utc ?? w.date + 'T14:00:00Z')
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

/** Everything a race weekend needs, for the weekend that runs, comes next or is picked. */
export function WeekendActions({ run }: { run: (command: string, args: Record<string, string>) => void }) {
  const [calendars, setCalendars] = useState<SeasonCalendar[] | null>(null)
  const [picked, setPicked] = useState<{ season: number; round?: number } | null>(null)
  useEffect(() => {
    const y = new Date().getFullYear()
    Promise.all([y - 1, y, y + 1].map(s => seasonCalendar(s).catch(() => null))).then(all => setCalendars(all.filter(c => c != null)))
  }, [])
  const held = (c: SeasonCalendar) => c.weekends.filter(w => w.round != null && w.status !== 'cancelled')
  const now = Date.now()
  // the weekend stays the current one for four days after its race: its data comes in on the third
  const current = (calendars ?? []).flatMap(c => held(c).map(w => ({ season: c.season, w }))).find(x => raceStart(x.w) + 96 * HOUR > now)
  const season = picked?.season ?? current?.season ?? calendars?.at(-1)?.season
  const weekends = held(calendars?.find(c => c.season === season) ?? { weekends: [] } as unknown as SeasonCalendar)
  const w = weekends.find(x => x.round === picked?.round) ?? (season === current?.season ? current?.w : undefined) ?? weekends.at(-1)
  if (!calendars || !w || season == null) return <Actions eyebrow="Race weekend" title={calendars ? 'No calendar' : 'Race weekend'}><li className="py-6 text-muted">{calendars ? 'No season with a calendar is stored.' : 'Loading…'}</li></Actions>
  const event = `${season}-${String(w.round).padStart(2, '0')}`, opens = weekendStart(w) - OPENS, race = raceStart(w)
  const old = season < FORECASTS_FROM && `The forecasts of ${season} are closed.`
  const early = now < opens && `Opens on ${day(opens)}, three days before the first session.`
  const unrun = now < race + RACE_DATA && `After the race, from ${day(race + RACE_DATA)}.`
  const go = (command: string) => () => run(command, { event })
  return <Actions eyebrow="Race weekend" title={shortName(w.name)} actions={<div className="ctl-pick gap-2 flex">
    <span className="is-season"><ChampionshipPicker docked={false} label="Season" caption={String(season)} value={String(season)} options={calendars.map(c => ({ id: String(c.season), label: String(c.season) }))} onChange={k => setPicked({ season: Number(k) })}/></span>
    <ChampionshipPicker docked={false} label="Weekend" caption={`Round ${w.round}`} value={String(w.round)} options={weekends.map(x => ({ id: String(x.round), label: shortName(x.name), detail: `R${x.round}` }))} onChange={k => setPicked({ season, round: Number(k) })}/>
  </div>}>
    <Action name="Forecasts" ask={`Makes every forecast of the ${shortName(w.name)} that is due and puts it on the site. A forecast that is made stays on record. This can take hours.`} does="Every qualifying and race forecast that is due now, then on the site." closed={old || early || (now >= race && 'The race has started: its forecasts are closed.')} start={go('predictor.capture')}/>
    <Action name="Score the forecasts" ask={`Scores the forecasts of the ${shortName(w.name)} against the result as it is now, then works out the title chances. This can take hours.`} does="Compares them with the result, then the new title chances." closed={old || unrun} start={go('predictor.score')}/>
    <Action name="Title chances" does="From the standings as they are and every race left." closed={old || early} start={go('predictor.titles')}/>
    <Action name="Download the data" ask={`Downloads the ${shortName(w.name)} and the weekend before it, then computes every figure that changed. This can take hours.`} does="This weekend and the one before it, then the analysis." closed={now < weekendStart(w) && `From the first session on, ${day(weekendStart(w))}.`} start={go('f1data.race-download')}/>
  </Actions>
}
