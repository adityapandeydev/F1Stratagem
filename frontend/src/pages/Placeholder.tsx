import { Card } from '../ui/Card'
import { Empty } from '../ui/States'

/** A section that is not built yet. */
export function Placeholder({ title }: { title: string }) {
  return <main className="stack"><Card title={title}><Empty>This section is being built.</Empty></Card></main>
}

export function NotFound() {
  return <main className="stack"><Card title="Page not found"><Empty>There is no page at this address.</Empty></Card></main>
}
