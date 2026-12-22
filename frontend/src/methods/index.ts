import './championship'
import './car'
import './race'
import './drivers'
import './history'
import './ratings'
import './other'
import { ALL, AREAS } from './method'

/** Every method on the site, by area, in the order its module defines them. */
export const BY_AREA = AREAS.map(area => ({ area, methods: ALL.filter(m => m.area === area) }))
