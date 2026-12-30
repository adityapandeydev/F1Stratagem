import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { viewPath } from '../nav/places'
import { HistoryNav } from '../nav/ViewNav'
import { useTitle } from '../ui/title'
import { Frames } from '../ui/Frames'
import { usePhone } from '../ui/phone'
import { useApi } from '../api/useApi'
import { NotFound } from '../pages/NotFound'
import { Card } from '../ui/Card'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { eventKey, seasonRaces, seasonsList, shortName } from '../seasons/shared'
import { AnalysisMenu, RaceRibbon } from './AnalysisMenu'
import { drawnView, viewOf } from './views'

export { readyView } from './views'

const championshipClass = '[--c-soft:#e8344a] [--c-medium:#f2c230] [--c-hard:#e9edf2] [--c-intermediate:#3dbb5c] [--c-wet:#3a7fe0] [--c-unknown:#7b8494] light:[--c-soft:#d4213a] light:[--c-medium:#c99a00] light:[--c-hard:#9aa3ad] light:[--c-intermediate:#23964a] light:[--c-wet:#1f63c6] light:[--c-unknown:#8a93a3]'

/** A view of every season has no season in its address: an address from when it had one leads to its page. */
function Moved({ id }: { id: string }) {
  const { search, hash } = useLocation(), q = new URLSearchParams(search)
  q.delete('view'); q.delete('race')
  return <Navigate replace to={{ pathname: viewPath(viewOf(id)!), search: q.toString(), hash }}/>
}

/** /analysis: the newest season. */
export function AnalysisIndex() {
  const seasons = useApi(seasonsList, [])
  const [search] = useSearchParams(), asked = search.get('view'), view = asked && viewOf(asked) ? asked : 'race-pace'
  const here = useLocation().pathname === '/analysis'  // while the page transition plays this panel is still mounted: redirect once only
  if (seasons.status === 'loading') return <main className={`championship analysis ${championshipClass}`}><Frames of="pace"/></main>
  if (!here) return null
  if (viewOf(view)!.since) return <Moved id={view}/>
  const latest = seasons.status === 'ok' ? Math.max(...seasons.data.seasons.map(s => s.season)) : new Date().getFullYear()
  return <Navigate replace to={`/analysis/${latest}/${view}`}/>
}

/** One analysis view for a season or one of its races (`?race=` round). */
export function AnalysisPage() {
  const params = useParams()
  const year = Number(params.season)
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const phone = usePhone()
  const seasons = useApi(seasonsList, [])
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const view = viewOf(params.view)
  const at = races.status === 'ok' ? races.data.races.find(r => r.event.round === Number(search.get('race'))) : undefined
  useTitle(view && (at ? `${shortName(at.event.name)} ${year}` : String(year)), view?.label)
  const now = useLocation().pathname, here = now === `/analysis/${params.season}/${params.view}` // an old address leads on once, not again while the page leaves
  if (!Number.isInteger(year) || year < 1950 || year > 2100 || !view) return <NotFound/>
  if (view.since) return here ? <Moved id={view.id}/> : null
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
        <p className="eyebrow">{race ? `${race.event.name} · Round ${round}` : `${year} season`}</p>
        <h1 className="[&&]:mt-2 [&&]:text-[clamp(34px,3.2vw,46px)] gap-x-3 gap-y-2 flex flex-wrap items-center" id="analysis-title">{view.label}{view.tag && <span className="px-3 py-1 rounded-[99px] border border-line text-muted text-[12px] font-bold tracking-[.12em] uppercase">{view.tag}</span>}</h1>
      </div>
    </header>
    <div className="gap-3 grid grid-cols-[minmax(0,1fr)] min-w-0">
      <AnalysisMenu at={view.id} stay={{ year, round }}>
        <div className="analysis-pickers relative z-5 ml-auto flex-none [&_.round-trigger]:min-h-12 [&_.round-trigger]:rounded-2xl [&_.round-options]:right-0 [&_.round-options]:left-auto"><span className="season-pick">
          <ChampionshipPicker docked={false} label="Season" caption={phone ? String(year) : `Season ${year}`} value={String(year)}
            options={years.map(y => ({ id: String(y), label: String(y) }))} onChange={k => navigate(`/analysis/${k}/${view.id}${keepDriver()}`)}/></span></div>
      </AnalysisMenu>
      <RaceRibbon year={year} races={list} round={round} to={r => `/analysis/${year}/${view.id}${keep(r)}`}/>
    </div>
    {race?.analysis_from ? <Card title={`The ${race.event.name} is not analysed yet`}><p className="mt-3 text-muted text-[14px]">Its analysis appears on {new Date(race.analysis_from).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}, three days after the race.</p></Card>
      : drawnView(view.id)?.({ year, round, asOf, races: list })}
  </main>
}

/** One view of every season at once, in History. */
export function ComparePage() {
  const view = viewOf(useParams().view)
  useTitle(view?.group === 'Compare' && view.label, view && 'History')
  if (view?.group !== 'Compare') return <NotFound/>
  return <main className={`championship analysis ${championshipClass}`} aria-labelledby="analysis-title">
    <header className="champ-heading">
      <div>
        <p className="eyebrow">Every {view.of ?? 'season'} since {view.since}</p>
        <h1 className="[&&]:mt-2 [&&]:text-[clamp(34px,3.2vw,46px)]" id="analysis-title">{view.label}</h1>
      </div>
    </header>
    <HistoryNav at={view.id}/>
    {drawnView(view.id)?.({ year: 0, races: [] })}
  </main>
}
