import type { ComponentType, ReactNode } from 'react'
import { createBrowserRouter, Navigate, useLocation, useParams, type LoaderFunctionArgs, type RouteObject } from 'react-router'
import { Layout } from './Layout'
import { load } from './nav/load'
import { NoShare } from './share/Tools'
import { NotFound } from './pages/NotFound'
import { PageFailed } from './pages/PageFailed'

/** A page fetched when it is opened; the page before it stays until then. */
function page<M>(path: string, load: () => Promise<M>, show: (m: M) => ReactNode): RouteObject {
  return { path, lazy: () => load().then(m => ({ Component: (() => show(m)) as ComponentType })), hydrateFallbackElement: <main className="stack min-h-[80vh]" aria-busy="true"/> }
}

/** The analysis page, opened once the code of the view it is asked for is in too. */
const analysisView = (path: string): RouteObject => ({ ...page(path, load.analysis, m => <m.AnalysisPage/>),
  lazy: () => load.analysis().then(m => ({ Component: m.AnalysisPage, loader: ({ params }: LoaderFunctionArgs) => m.readyView(params.view) })) })

/** A view of every season at once, in History, opened once its code is in too. */
const compareView = (path: string): RouteObject => ({ ...page(path, load.analysis, m => <m.ComparePage/>),
  lazy: () => load.analysis().then(m => ({ Component: m.ComparePage, loader: ({ params }: LoaderFunctionArgs) => m.readyView(params.view) })) })
/** The ratings; the best drives, a view of every season, are drawn from the analysis' views. */
const ratingsPage = (path: string): RouteObject => ({ ...page(path, load.ratings, m => <m.RatingsPage/>),
  lazy: () => load.ratings().then(m => ({ Component: m.RatingsPage, loader: ({ params }: LoaderFunctionArgs) => params.season === 'best-drives' ? m.readyView('best-drives') : null })) })

export const router = createBrowserRouter([
  // the control panel: its own page, outside the site's navigation
  { ...page('/control', () => import('./control/ControlPage'), m => <NoShare><m.ControlPage/></NoShare>), errorElement: <PageFailed/> },
  {
    element: <Layout/>,
    children: [{
      // a page that cannot be fetched says so inside the site
      errorElement: <PageFailed/>,
      children: [
        page('/', load.weekend, m => <m.WeekendPage/>),
        page('/championship', load.championship, m => <m.ChampionshipRoute/>),
        { path: '/championships', element: <Navigate replace to="/championship"/> },
        page('/season/races', load.races, m => <m.SeasonRacesPage/>),
        page('/season/without-luck', load.withoutLuck, m => <m.WithoutLuckPage/>),
        page('/analysis', load.analysis, m => <m.AnalysisIndex/>),
        analysisView('/analysis/:season'),
        analysisView('/analysis/:season/:view'),
        { path: '/history', element: <Navigate replace to="/history/seasons"/> },
        page('/history/seasons', load.seasons, m => <m.SeasonsIndex/>),
        page('/history/seasons/:season', () => import('./seasons/SeasonPage'), m => <m.SeasonPage/>),
        { path: '/history/seasons/:season/analysis', element: <SeasonAnalysisMoved/> },
        page('/history/seasons/:season/:round', () => import('./seasons/RacePage'), m => <m.RacePage/>),
        page('/history/drivers', load.directory, m => <m.Directory key="drivers" kind="drivers"/>),
        page('/history/drivers/:id', () => import('./history/DriverHistory'), m => <m.DriverHistory/>),
        page('/history/constructors', load.directory, m => <m.Directory key="constructors" kind="constructors"/>),
        page('/history/engines', load.directory, m => <m.Directory key="engines" kind="engines"/>),
        page('/history/nations', load.directory, m => <m.Directory key="nations" kind="nations"/>),
        page('/history/circuits', load.circuits, m => <m.CircuitsIndex/>),
        page('/history/circuits/:circuit', load.circuits, m => <m.CircuitPage/>),
        ...(['drivers', 'constructors', 'engines', 'nations'] as const).map(kind => page(`/history/records/${kind}`, load.records, m => <m.RecordsPage key={kind} kind={kind}/>)),
        page('/history/records/rewatch', load.rewatch, m => <m.RewatchPage/>),
        { path: '/history/records', element: <Navigate replace to="/history/records/drivers"/> },
        compareView('/history/:view'),
        page('/calendar', load.calendar, m => <m.CalendarPage/>),
        page('/calendar/build/:id?', load.builder, m => <NoShare><m.BuilderPage/></NoShare>),
        { path: '/calendar/fans', element: <Navigate replace to="/community#card=co-fans"/> },
        { path: '/calendar/fans/:id', element: <FanCalendarMoved/> },
        page('/laps', load.laps, m => <m.LapExplorerPage/>),
        page('/garage', load.garage, m => <m.GaragePage/>),
        page('/community', load.community, m => <m.CommunityPage/>),
        page('/community/calendars/:id', () => import('./calendar/FansPage'), m => <m.FanCalendarPage/>),
        ratingsPage('/ratings/:season?/:round?'),
        page('/methods', () => import('./pages/MethodsPage'), m => <NoShare><m.MethodsPage/></NoShare>),
        { path: '/seasons', element: <MovedToHistory/> },
        { path: '/seasons/*', element: <MovedToHistory/> },
        { path: '*', element: <NotFound/> },
      ],
    }],
  },
])

/** Fan calendars moved to the Community tab. */
function FanCalendarMoved() {
  return <Navigate replace to={'/community/calendars/' + useParams().id}/>
}

/** A season's analysis moved to the Analysis tab. */
function SeasonAnalysisMoved() {
  return <Navigate replace to={'/analysis/' + useParams().season}/>
}

/** Seasons moved under History: old links still land on the same page. */
function MovedToHistory() {
  // from the route's own match: a fading-out panel re-renders with the new address
  const rest = useParams()['*'] ?? ''
  const { search } = useLocation()
  return <Navigate replace to={'/history/seasons' + (rest ? '/' + rest : '') + search} />
}
