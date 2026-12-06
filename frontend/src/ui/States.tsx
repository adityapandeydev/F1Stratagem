import type { ReactNode } from 'react'
import type { ApiState } from '../api/useApi'

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <p className="state loading" role="status" aria-live="polite"><i className="spinner" aria-hidden="true" />{label}</p>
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
