import { createBrowserRouter } from 'react-router'
import { Layout } from './Layout'
import { NotFound, Placeholder } from './pages/Placeholder'
import { WeekendPage } from './pages/WeekendPage'

/** The site's sections, in navigation order. */
export const sections = [
  { path: '/', label: 'Weekend' },
  { path: '/championships', label: 'Championships' },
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
      ...sections.slice(1).map(s => ({ path: s.path, element: <Placeholder title={s.label} /> })),
      { path: '*', element: <NotFound /> },
    ],
  },
])
