import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../../api/client'
import type { WithoutLuck } from '../../api/types/without-luck'
import type { WithoutLuckTitles } from '../../api/types/without-luck-titles'
import { useApi } from '../../api/useApi'
import { Hold } from '../../motion/Hold'
import { Frames } from '../../ui/Frames'
import { ErrorState } from '../../ui/States'
import { tip } from '../../ui/tip'
import { useTitle } from '../../ui/title'
import { ChampionshipPicker } from '../ChampionshipPicker'
import { Segments } from '../Segments'
import { ALL_KINDS, KINDS, rowsOf, SIDES, type Side } from './figures'
import { Lanes } from './Lanes'
import { Moments } from './Moments'
import { Races } from './Races'
import { Titles } from './Titles'

/** Any season since 1996 again, with the luck taken out that is picked in the heading. */
export function WithoutLuckPage() {
  const titles = useApi(signal => api.withoutLuckTitles(signal), []), [params, setParams] = useSearchParams()
  const [side, setSide] = useState<Side>('Drivers'), [undone, setUndone] = useState(ALL_KINDS)
  const seasons = titles.status === 'ok' ? titles.data.seasons : [], asked = Number(params.get('season')), now = seasons.find(s => s.season === asked) ?? seasons.at(-1), year = now?.season
  useTitle(year != null && `Without luck ${year}`)
  const open = (season: number, top = false) => { setParams(season === seasons.at(-1)?.season ? {} : { season: String(season) }, { preventScrollReset: true }); if (top) scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }
  return <main className="championship" aria-labelledby="luck-title">
    <header className="champ-heading"><div><p className="eyebrow">{year ? `${year} season${now && !now.over ? ' so far' : ''}` : 'The season'}</p><h1 id="luck-title">Without luck</h1></div>
      <div className="champ-actions gap-2 flex items-center flex-wrap justify-end relative z-3 [&&]:upto-1080:justify-start">
        <Segments label="Championship" options={SIDES} value={side} change={setSide}/>
        <Kinds known={now?.known ?? ALL_KINDS} undone={undone} change={setUndone}/>
        <ChampionshipPicker docked={false} label="Season" value={year ? String(year) : undefined} caption={`Season${year ? ` · ${year}` : ''}`} options={[...seasons].reverse().map(s => ({ id: String(s.season), label: String(s.season) }))} onChange={k => open(Number(k))}/>
      </div></header>
    {titles.status === 'error' ? <ErrorState message={titles.error.message}/> : year == null || titles.status !== 'ok' ? <Frames of="without-luck"/>
      : <Hold id={String(year)}><Season year={year} side={side} undone={undone} titles={titles.data} open={k => open(k, true)}/></Hold>}
  </main>
}

function Season({ year, ...rest }: { year: number; side: Side; undone: number; titles: WithoutLuckTitles; open: (season: number) => void }) {
  const state = useApi(signal => api.withoutLuck(year, signal), [year])
  return state.status === 'loading' ? <Frames of="without-luck" year={year}/> : state.status === 'error' ? <ErrorState message={state.error.message}/> : <Cards d={state.data} {...rest}/>
}

function Cards({ d, side, undone, titles, open }: { d: WithoutLuck; side: Side; undone: number; titles: WithoutLuckTitles; open: (season: number) => void }) {
  const on = undone & d.known, rows = rowsOf(d, side, on)
  return <>
    <Lanes key={`${d.season}${side}`} d={d} rows={rows} side={side} undone={on}/>
    <Moments d={d} undone={on}/>
    <Races d={d} rows={rows} side={side} undone={on}/>
    <Titles d={titles} side={side} undone={undone} season={d.season} open={open}/>
  </>
}

/** What is taken out: each kind on or off. One that is not known in the season says why. */
function Kinds({ known, undone, change }: { known: number; undone: number; change: (undone: number) => void }) {
  return <div className="seg champ-segments" role="group" aria-label="Taken out" data-many="">
    {KINDS.map(k => { const there = (known & k.id) > 0
      return <button key={k.id} type="button" aria-pressed={there && (undone & k.id) > 0} aria-disabled={there ? undefined : true} {...(there ? {} : tip({ who: k.label, why: k.none }))} onClick={() => { if (there) change(undone ^ k.id) }} className="whitespace-nowrap aria-disabled:cursor-default aria-disabled:opacity-45">{k.label}</button> })}
  </div>
}
