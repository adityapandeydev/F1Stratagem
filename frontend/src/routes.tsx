import type { ComponentType, ReactNode } from 'react'
import { createBrowserRouter, Navigate, useLocation, useParams, type LoaderFunctionArgs, type RouteObject } from 'react-router'
import { Layout } from './Layout'
import { NoShare } from './share/Tools'
import { NotFound } from './pages/NotFound'
import { PageFailed } from './pages/PageFailed'

// each page's code, fetched when the page is first opened
const weekend = () => import('./pages/WeekendPage')
const championship = () => import('./pages/ChampionshipPage')
const analysis = () => import('./analysis/AnalysisPage')
const seasons = () => import('./seasons/SeasonsIndex')
const directory = () => import('./history/Directory')
const circuits = () => import('./history/Circuits')
const calendar = () => import('./calendar/CalendarPage')
const laps = () => import('./laps/LapExplorerPage')
const community = () => import('./community/CommunityPage')
const ratings = () => import('./ratings/RatingsPage')

/** The site's sections, in navigation order. `load`: fetches the section's page ahead, when its tab is pointed at. */
export const sections: { path: string; label: string; load: () => Promise<unknown> }[] = [
  { path: '/', label: 'Weekend', load: weekend },
  { path: '/championship', label: 'Championship', load: championship },
  { path: '/analysis', label: 'Analysis', load: analysis },
  { path: '/history', label: 'History', load: seasons },
  { path: '/calendar', label: 'Calendar', load: calendar },
  { path: '/laps', label: 'Lap explorer', load: laps },
  { path: '/community', label: 'Community', load: community },
  { path: '/ratings', label: 'Ratings', load: ratings },
]

/** A page fetched when it is opened; the page before it stays until then. */
function page<M>(path: string, load: () => Promise<M>, show: (m: M) => ReactNode): RouteObject {
  return { path, lazy: () => load().then(m => ({ Component: (() => show(m)) as ComponentType })), hydrateFallbackElement: <main className="stack min-h-[80vh]" aria-busy="true"/> }
}

/** The analysis page, opened once the code of the view it is asked for is in too. */
const analysisView = (path: string): RouteObject => ({ ...page(path, analysis, m => <m.AnalysisPage/>),
  lazy: () => analysis().then(m => ({ Component: m.AnalysisPage, loader: ({ params }: LoaderFunctionArgs) => m.readyView(params.view) })) })

export const router = createBrowserRouter([
  // the control panel: its own page, outside the site's navigation
  { ...page('/control', () => import('./control/ControlPage'), m => <NoShare><m.ControlPage/></NoShare>), errorElement: <PageFailed/> },
  {
    element: <Layout/>,
    children: [{
      // a page that cannot be fetched says so inside the site
      errorElement: <PageFailed/>,
      children: [
        page('/', weekend, m => <m.WeekendPage/>),
        page('/championship', championship, m => <m.ChampionshipRoute/>),
        { path: '/championships', element: <Navigate replace to="/championship"/> },
        page('/analysis', analysis, m => <m.AnalysisIndex/>),
        analysisView('/analysis/:season'),
        analysisView('/analysis/:season/:view'),
        { path: '/history', element: <Navigate replace to="/history/seasons"/> },
        page('/history/seasons', seasons, m => <m.SeasonsIndex/>),
        page('/history/seasons/:season', () => import('./seasons/SeasonPage'), m => <m.SeasonPage/>),
        { path: '/history/seasons/:season/analysis', element: <SeasonAnalysisMoved/> },
        page('/history/seasons/:season/:round', () => import('./seasons/RacePage'), m => <m.RacePage/>),
        page('/history/drivers', directory, m => <m.Directory key="drivers" kind="drivers"/>),
        page('/history/drivers/:id', () => import('./history/DriverHistory'), m => <m.DriverHistory/>),
        page('/history/constructors', directory, m => <m.Directory key="constructors" kind="constructors"/>),
        page('/history/engines', directory, m => <m.Directory key="engines" kind="engines"/>),
        page('/history/nations', directory, m => <m.Directory key="nations" kind="nations"/>),
        page('/history/circuits', circuits, m => <m.CircuitsIndex/>),
        page('/history/circuits/:circuit', circuits, m => <m.CircuitPage/>),
        page('/calendar', calendar, m => <m.CalendarPage/>),
        page('/calendar/build/:id?', () => import('./calendar/BuilderPage'), m => <NoShare><m.BuilderPage/></NoShare>),
        { path: '/calendar/fans', element: <Navigate replace to="/community"/> },
        { path: '/calendar/fans/:id', element: <FanCalendarMoved/> },
        page('/laps', laps, m => <m.LapExplorerPage/>),
        page('/community', community, m => <m.CommunityPage/>),
        page('/community/calendars/:id', () => import('./calendar/FansPage'), m => <m.FanCalendarPage/>),
        page('/ratings/:season?/:round?', ratings, m => <m.RatingsPage/>),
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
