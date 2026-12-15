import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { router } from './routes'
import { TipLayer } from './ui/TipLayer'
import './index.css'

createRoot(document.getElementById('root')!).render(<StrictMode><RouterProvider router={router} /><TipLayer /></StrictMode>)
