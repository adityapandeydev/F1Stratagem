import { useRouteError } from 'react-router'
import { useTitle } from '../ui/title'
import { Card } from '../ui/Card'
import { ErrorState } from '../ui/States'

/** The page's code could not be fetched (no connection, or a newer version of the site is out), or the page broke. */
export function PageFailed() {
  const error = useRouteError()
  useTitle('Page could not be opened')
  console.error(error)
  return <main className="stack"><Card share={false} title="This page could not be opened">
    <ErrorState message="Check your connection and load it again." retry={() => location.reload()}/></Card></main>
}
