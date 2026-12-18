import { api } from '../api/client'
import { useApi } from '../api/useApi'

/** The family names of an event's drivers by their id, or given and family name; empty until they are in. */
export function useFamilyNames(event: string, full = false) {
  const results = useApi(signal => api.results(event, signal), [event])
  return new Map(results.status === 'ok' ? results.data.results.map(r => [r.driver.id, full ? `${r.driver.given_name} ${r.driver.family_name}` : r.driver.family_name] as const) : [])
}
