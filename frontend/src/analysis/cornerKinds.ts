/** The kind of a corner by its lowest speed (km/h), the same on every page and as the API sorts them. */
export const FAST_FROM = 200
const MEDIUM_FROM = 120
export const KIND_SPEEDS = { slow: `under ${MEDIUM_FROM} km/h`, medium: `${MEDIUM_FROM} to ${FAST_FROM} km/h`, fast: `${FAST_FROM} km/h and over` }
/** All three in a sentence. */
export const KINDS_SAID = `slow under ${MEDIUM_FROM} km/h, medium ${MEDIUM_FROM} to ${FAST_FROM}, fast from ${FAST_FROM}`
