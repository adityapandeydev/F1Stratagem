import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { useTitle } from '../ui/title'
import { Frames } from '../ui/Frames'
import { useApi } from '../api/useApi'
import { NotFound } from '../pages/NotFound'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { eventKey, seasonRaces, seasonsList, shortName } from '../seasons/shared'
import { AnalysisMenu, RaceRibbon } from './AnalysisMenu'
import { drawnView, viewOf } from './views'

export { readyView } from './views'

const championshipClass = '[--c-soft:#e8344a] [--c-medium:#f2c230] [--c-hard:#e9edf2] [--c-intermediate:#3dbb5c] [--c-wet:#3a7fe0] [--c-unknown:#7b8494] light:[--c-soft:#d4213a] light:[--c-medium:#c99a00] light:[--c-hard:#9aa3ad] light:[--c-intermediate:#23964a] light:[--c-wet:#1f63c6] light:[--c-unknown:#8a93a3]'

/** /analysis: the newest season. */
export function AnalysisIndex() {
  const seasons = useApi(seasonsList, [])
  const [search] = useSearchParams(), asked = search.get('view'), view = asked && viewOf(asked) ? asked : 'race-pace'
  const here = useLocation().pathname === '/analysis'  // while the page transition plays this panel is still mounted: redirect once only
  if (seasons.status === 'loading') return <main className={`championship analysis ${championshipClass}`}><Frames of="pace"/></main>
  if (!here) return null
  const latest = seasons.status === 'ok' ? Math.max(...seasons.data.seasons.map(s => s.season)) : new Date().getFullYear()
  return <Navigate replace to={`/analysis/${latest}/${view}`}/>
}

/** One analysis view for a season or one of its races (`?race=` round). */
export function AnalysisPage() {
  const params = useParams()
  const year = Number(params.season)
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const seasons = useApi(seasonsList, [])
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const view = viewOf(params.view)
  const at = races.status === 'ok' ? races.data.races.find(r => r.event.round === Number(search.get('race'))) : undefined
  useTitle(view && !view.allTime && (at ? `${shortName(at.event.name)} ${year}` : String(year)), view?.label)
  if (!Number.isInteger(year) || year < 1950 || year > 2100 || !view) return <NotFound/>
  const round = Number(search.get('race')) || undefined
  const list = races.status === 'ok' ? races.data.races : []
  const race = round ? list.find(r => r.event.round === round) : undefined
  const asOf = round ? eventKey(year, round) : undefined
  // the driver swap keeps its picks when the race changes, and the driver when the season changes
  const keep = (round?: number) => {
    if (view.id !== 'driver-swap') return round ? '?race=' + round : ''
    const next = new URLSearchParams(search)
    if (round) next.set('race', String(round)); else next.delete('race')
    const s = next.toString()
    return s ? '?' + s : ''
  }
  const keepDriver = () => {
    if (view.id !== 'driver-swap') return ''
    const next = new URLSearchParams()
    for (const k of ['driver', 'from']) { const v = search.get(k); if (v) next.set(k, v) }
    if (next.has('driver') && !next.has('from')) next.set('from', String(year))
    const s = next.toString()
    return s ? '?' + s : ''
  }
  const years = seasons.status === 'ok' ? [...seasons.data.seasons].map(s => s.season).sort((a, b) => a - b) : [year]
  return <main className={`championship analysis ${championshipClass}`} aria-labelledby="analysis-title">
    <header className="champ-heading">
      <div>
        <p className="eyebrow">{view.allTime ? `Every season since ${view.since ?? 1996}` : race ? `${race.event.name} · Round ${round}` : `${year} season`}</p>
        <h1 className="[&&]:mt-2 [&&]:text-[clamp(34px,3.2vw,46px)] gap-x-3.5 gap-y-2 flex flex-wrap items-center" id="analysis-title">{view.label}{view.tag && <span className="px-3 py-1.25 rounded-[99px] border border-line text-muted text-[12px] font-bold tracking-[.12em] uppercase">{view.tag}</span>}</h1>
      </div>
      {!view.allTime && <div className="champ-actions analysis-pickers flex relative z-5">
        <span className="season-pick"><ChampionshipPicker docked={false} label="Season" caption={`Season ${year}`} value={String(year)}
          options={years.map(y => ({ id: String(y), label: String(y) }))} onChange={k => navigate(`/analysis/${k}/${view.id}${keepDriver()}`)}/></span>
      </div>}
    </header>
    <div className="gap-3.5 grid grid-cols-[minmax(0,1fr)] min-w-0">
      <AnalysisMenu view={view} to={id => `/analysis/${year}/${id}${round ? `?race=${round}` : ''}`}/>
      {!view.allTime && <RaceRibbon year={year} races={list} round={round} to={r => `/analysis/${year}/${view.id}${keep(r)}`}/>}
    </div>
    {drawnView(view.id)?.({ year, round, asOf, races: list })}
  </main>
}
