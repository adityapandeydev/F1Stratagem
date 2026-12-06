import { Outlet } from 'react-router'
import { Header } from './components/Header'

export function Layout() {
  return (
    <div className="page">
      <Header />
      <Outlet />
      <footer>F1 Stratagem</footer>
    </div>
  )
}
