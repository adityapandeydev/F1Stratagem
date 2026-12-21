import { useSyncExternalStore } from 'react'

const small = matchMedia('(max-width: 700px)')
const follow = (f: () => void) => { small.addEventListener('change', f); return () => small.removeEventListener('change', f) }
/** Whether the page is as narrow as a phone: for charts that are drawn differently there. */
export const usePhone = () => useSyncExternalStore(follow, () => small.matches)
