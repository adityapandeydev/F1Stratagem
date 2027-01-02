import { useTitle } from '../ui/title'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'

export function NotFound() {
  useTitle('Page not found')
  return <main><Card title="Page not found"><Empty>There is no page at this address.</Empty></Card></main>
}
