import { DriverHistory } from './history/DriverHistory'
import { LapExplorerPage } from './laps/LapExplorerPage'
import { CalendarPage } from './calendar/CalendarPage'
import { BuilderPage } from './calendar/BuilderPage'
import { FanCalendarPage } from './calendar/FansPage'
import { CommunityPage } from './community/CommunityPage'
import { RatingsPage } from './ratings/RatingsPage'
import { ControlPage } from './control/ControlPage'
import { createBrowserRouter, Navigate, useLocation, useParams } from 'react-router'
import { Layout } from './Layout'
import { NotFound, Placeholder } from './pages/Placeholder'
import { WeekendPage } from './pages/WeekendPage'
import { ChampionshipRoute } from './pages/ChampionshipPage'
import { MethodsPage } from './pages/MethodsPage'
import { SeasonsIndex } from './seasons/SeasonsIndex'
import { SeasonPage } from './seasons/SeasonPage'
import { AnalysisIndex, AnalysisPage } from './analysis/AnalysisPage'
import { RacePage } from './seasons/RacePage'
import { Directory } from './history/Directory'
import { CircuitPage, CircuitsIndex } from './history/Circuits'

/** The site's sections, in navigation order. */
export const sections = [
  { path: '/', label: 'Weekend' },
  { path: '/championship', label: 'Championship' },
  { path: '/analysis', label: 'Analysis' },
  { path: '/history', label: 'History' },
  { path: '/calendar', label: 'Calendar' },
  { path: '/laps', label: 'Lap explorer' },
  { path: '/community', label: 'Community' },
  { path: '/ratings', label: 'Ratings' },
] as const

/** What an unbuilt section will hold. */
const notes: Record<string, string> = {}

export const router = createBrowserRouter([
  // the control panel: its own page, outside the site's navigation
  { path: '/control', element: <ControlPage /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <WeekendPage /> },
      { path: '/championship', element: <ChampionshipRoute /> },
      { path: '/championships', element: <Navigate replace to="/championship" /> },
      { path: '/history', element: <Navigate replace to="/history/seasons" /> },
      { path: '/history/seasons', element: <SeasonsIndex /> },
      { path: '/history/seasons/:season', element: <SeasonPage /> },
      { path: '/history/seasons/:season/analysis', element: <SeasonAnalysisMoved /> },
      { path: '/analysis', element: <AnalysisIndex /> },
      { path: '/analysis/:season', element: <AnalysisPage /> },
      { path: '/analysis/:season/:view', element: <AnalysisPage /> },
      { path: '/history/seasons/:season/:round', element: <RacePage /> },
      { path: '/history/drivers', element: <Directory key="drivers" kind="drivers" /> },
      { path: '/history/drivers/:id', element: <DriverHistory /> },
      { path: '/history/constructors', element: <Directory key="constructors" kind="constructors" /> },
      { path: '/history/engines', element: <Directory key="engines" kind="engines" /> },
      { path: '/history/nations', element: <Directory key="nations" kind="nations" /> },
      { path: '/history/circuits', element: <CircuitsIndex /> },
      { path: '/history/circuits/:circuit', element: <CircuitPage /> },
      { path: '/calendar', element: <CalendarPage /> },
      { path: '/calendar/build', element: <BuilderPage /> },
      { path: '/calendar/build/:id', element: <BuilderPage /> },
      { path: '/calendar/fans', element: <Navigate replace to="/community" /> },
      { path: '/calendar/fans/:id', element: <FanCalendarMoved /> },
      { path: '/community', element: <CommunityPage /> },
      { path: '/ratings', element: <RatingsPage /> },
      { path: '/ratings/:season', element: <RatingsPage /> },
      { path: '/ratings/:season/:round', element: <RatingsPage /> },
      { path: '/community/calendars/:id', element: <FanCalendarPage /> },
      { path: '/laps', element: <LapExplorerPage /> },
      { path: '/methods', element: <MethodsPage /> },
      { path: '/seasons', element: <MovedToHistory /> },
      { path: '/seasons/*', element: <MovedToHistory /> },
      ...sections.slice(2).filter(s => s.path !== '/history' && s.path !== '/analysis' && s.path !== '/calendar' && s.path !== '/laps' && s.path !== '/community' && s.path !== '/ratings').map(s => ({ path: s.path, element: <Placeholder title={s.label} note={notes[s.path]} /> })),
      { path: '*', element: <NotFound /> },
    ],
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
