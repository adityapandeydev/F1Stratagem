// Stand-in until the next season is in the schedule feed: its first race weekend as announced (dates only, no session
// times), counted down to 00:00 UTC of the weekend's first day. Final route: the calendar store (Jolpica schedule, checked
// weekly and at every server start); once that season's calendar is there, the countdown runs to the first session (FP1)
// and this is no longer used. Update it once a year when the next calendar is announced.
export const SEASON_OPENING = {
  season: 2027,
  name: 'Bahrain Grand Prix',
  circuit_id: 'bahrain',
  circuit: 'Bahrain International Circuit',
  place: 'Sakhir, Bahrain',
  days: '12–14 March',
  start_utc: '2027-03-12T00:00:00Z',
}
