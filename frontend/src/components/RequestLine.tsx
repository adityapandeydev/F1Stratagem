// A thin line under the header while data loads: the page keeps showing what it has, the line says more is on its way.
// It appears only after a short wait, so quick loads do not flicker it.
import { useEffect, useState } from 'react'
import { useNavigation } from 'react-router'
import { useRequestsInFlight } from '../api/useApi'

export function RequestLine() {
  const data = useRequestsInFlight() > 0, page = useNavigation().state !== 'idle'
  const busy = data || page
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!busy) { setShown(false); return }
    const t = setTimeout(() => setShown(true), 180)
    return () => clearTimeout(t)
  }, [busy])
  return <div className="request-line" data-on={shown || undefined} aria-hidden="true"><i/></div>
}
