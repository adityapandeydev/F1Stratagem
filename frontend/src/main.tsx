import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { router } from './routes'
import { TipLayer } from './ui/TipLayer'

// every stylesheet here and nowhere else: their order decides which rule wins, whichever page is opened first
import './ui/info.css'
import './share/picture.css'
import './laps/laps.css'
import './calendar/calendar.css'
import './calendar/builder.css'
import './ratings/ratings.css'
import './control/control.css'
import './account/account.css'
import './motion.css'
import './weekend/weekend.css'
import './championship/championship.css'
import './seasons/seasons.css'
import './history/history.css'
import './analysis/analysis.css'
import './index.css'

if (import.meta.env.DEV && import.meta.env.VITE_REPLAY) await (await import('./replay')).start()
createRoot(document.getElementById('root')!).render(<StrictMode><RouterProvider router={router} /><TipLayer /></StrictMode>)
