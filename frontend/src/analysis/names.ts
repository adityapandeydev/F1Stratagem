import { api } from '../api/client'
import { useApi } from '../api/useApi'

/** An event's official result; empty until it is in. */
export function useResults(event: string) {
  const results = useApi(signal => api.results(event, signal), [event])
  return results.status === 'ok' ? results.data.results : []
}

/** The family names of an event's drivers by their id; empty until they are in. */
export function useFamilyNames(event: string) {
  return new Map(useResults(event).map(r => [r.driver.id, r.driver.family_name] as const))
}
