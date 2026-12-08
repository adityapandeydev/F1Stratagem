import { createBrowserRouter, Navigate } from 'react-router'
import { Layout } from './Layout'
import { NotFound, Placeholder } from './pages/Placeholder'
import { WeekendPage } from './pages/WeekendPage'
import { ChampionshipRoute } from './pages/ChampionshipPage'
import { SeasonsIndex } from './seasons/SeasonsIndex'
import { SeasonPage } from './seasons/SeasonPage'
import { RacePage } from './seasons/RacePage'

/** The site's sections, in navigation order. */
export const sections = [
  { path: '/', label: 'Weekend' },
  { path: '/championship', label: 'Championship' },
  { path: '/analysis', label: 'Analysis' },
  { path: '/seasons', label: 'Seasons' },
  { path: '/calendar', label: 'Calendar' },
  { path: '/laps', label: 'Lap explorer' },
  { path: '/community', label: 'Community' },
] as const

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { index: true, element: <WeekendPage /> },
      { path: '/championship', element: <ChampionshipRoute /> },
      { path: '/championships', element: <Navigate replace to="/championship" /> },
      { path: '/seasons', element: <SeasonsIndex /> },
      { path: '/seasons/:season', element: <SeasonPage /> },
      { path: '/seasons/:season/:round', element: <RacePage /> },
      ...sections.slice(2).filter(s => s.path !== '/seasons').map(s => ({ path: s.path, element: <Placeholder title={s.label} /> })),
      { path: '*', element: <NotFound /> },
    ],
  },
])
