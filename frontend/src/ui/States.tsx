import type { ReactNode } from 'react'
import type { ApiState } from '../api/useApi'

// the bar lengths of a skeleton's rows: a gentle descent like a ranked table, fixed so it never jumps between renders
const ROWS = [94, 88, 83, 79, 72, 68, 63, 58, 53, 47, 42, 38]
const NAMES = [112, 98, 120, 90, 106, 86, 116, 94, 102, 88, 110, 92]

/** Data on its way: the shape of what is coming (rows, team stripes, bars) with one light sweeping across every skeleton on
 *  the page in step. It fades in after a moment, so quick loads never flash it; the label is for screen readers. */
export function Loading({ label = 'Loading…', rows = 6 }: { label?: string; rows?: number }) {
  return <div className="skeleton" role="status" aria-live="polite">
    <span className="sr-only">{label}</span>
    {ROWS.slice(0, Math.max(1, Math.min(rows, ROWS.length))).map((w, i) => <div key={i} className="sk-row" aria-hidden="true">
      <span className="sk-dot"/><span className="sk-stripe"/><span className="sk-name" style={{ width: NAMES[i] }}/>
      <span className="sk-bar" style={{ width: w + '%' }}/><span className="sk-val"/>
    </div>)}
  </div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="state empty">{children}</p>
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="state error" role="alert">
      <p>{message}</p>
      {retry && <button className="button" onClick={retry}>Try again</button>}
    </div>
  )
}

/** Renders the loading and error states of an API load, and `children` with the data once it is in. */
export function Loaded<T>({ state, children }: { state: ApiState<T>; children: (data: T) => ReactNode }) {
  if (state.status === 'loading') return <Loading />
  if (state.status === 'error') {
    const msg = state.error.status === 0 ? 'Could not reach the server. Check the connection and try again.'
      : state.error.status === 404 ? 'Not found.' : state.error.message
    return <ErrorState message={msg} retry={() => location.reload()} />
  }
  return <>{children(state.data)}</>
}
