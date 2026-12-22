/* The tables behind the Analysis charts that show no table themselves, for the download button: the figures of the API as they
 * are, one row for each thing the chart draws. Lap-by-lap timing has none. */
import { teamDisplayName } from '../theme/teamColours'
import { sheet, type Cell } from '../share/sheet'
import { TYRE_NAMES } from './Tyre'
import type { FastestRace } from '../api/types/season-fastest-laps'
import type { SeasonTraffic1 } from '../api/types/season-traffic'
import type { EventTraffic } from '../api/types/event-traffic'
import type { SeasonRaceEvents } from '../api/types/season-race-events'
import type { EventRaceEvents } from '../api/types/event-race-events'
import type { DevelopmentView } from '../api/types/season-development'
import type { SeasonPitStops } from '../api/types/season-pit-stops'
import type { SeasonUndercuts } from '../api/types/season-undercuts'
import type { EventPitStops } from '../api/types/event-pit-stops'
import type { Rookies } from '../api/types/rookies'
import type { ReliabilityCount, SeasonReliability } from '../api/types/season-reliability'
import type { SeasonWear } from '../api/types/season-tyre-wear'
import type { EventTyreWear } from '../api/types/event-tyre-wear'
import type { SeasonStarts, StartEntry } from '../api/types/season-starts'
import type { EventStarts } from '../api/types/event-starts'
import type { PassingRace, SeasonCircuitPassing } from '../api/types/season-circuit-passing'
import type { SeasonFollowing } from '../api/types/season-following'
import type { SeasonTopSpeed } from '../api/types/season-top-speeds'
import type { TopSpeedDriver } from '../api/types/event-top-speeds'
import type { FitEntry, SeasonCircuitFit } from '../api/types/season-circuit-fit'
import type { CornerSpeedEntry } from '../api/types/season-corner-speeds'
import type { EventCorners } from '../api/types/event-corners'
import type { CircuitProfile } from '../api/types/season-corners'
import type { DriverSwap } from '../api/types/driver-swap'
import type { EnvelopeColumn } from '../api/types/season-envelope'

type Team = { name: string }
type Who = { driver?: { code: string } | null; team: Team }
const team = (year: number) => (r: { team: Team }) => teamDisplayName(r.team.name, year)
/** A driver with their team, or a team alone. */
const who = (year: number, some: Who | undefined): Record<string, (r: Who) => Cell> => some?.driver
  ? { Driver: r => r.driver?.code, Team: team(year) } : { Team: team(year) }
const per = (n: number) => n * 100
const tyre = (c: string | null) => c ? TYRE_NAMES[c] ?? c : null

export const trafficTable = (rows: SeasonTraffic1[], year: number) => sheet(rows, { ...who(year, rows[0]), Races: r => r.races, 'Racing laps': r => r.racing_laps,
  'In clear air (%)': r => per(r.clear_share), 'Within 1 s of a car (%)': r => per(r.close_share), 'Lost in a typical race (s)': r => r.lost_median_race_s, 'Lost over the season (s)': r => r.lost_s })
export const raceTrafficTable = (d: EventTraffic) => sheet(d.drivers, { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, d.event.season), 'Racing laps': r => r.racing_laps, 'In clear air (laps)': r => r.clear_laps,
  'Within 1 s of a car (laps)': r => r.close_laps, 'In traffic (laps)': r => r.traffic_laps, 'Lost (s)': r => r.lost_s })
export const consistencyTable = (rows: SeasonTraffic1[], year: number) => sheet(rows, { Place: r => r.consistency_place, Driver: r => r.family_name ?? r.driver?.code, Team: team(year), 'Lap scatter in a typical race, the car allowed for (s)': r => r.consistency_allowed_s, 'As measured (s)': r => r.consistency_sd_s, Races: r => r.consistency_races })
export const raceConsistencyTable = (d: EventTraffic) => sheet([...d.drivers].filter(r => r.consistency_allowed_s != null).sort((a, b) => a.consistency_allowed_s! - b.consistency_allowed_s!), {
  Place: (_, i) => i + 1, Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, d.event.season), 'Lap scatter, the car allowed for (s)': r => r.consistency_allowed_s, 'As measured (s)': r => r.consistency_sd_s, 'Laps counted': r => r.consistency_laps })

export const notFinishedTable = (d: SeasonRaceEvents) => sheet(d.reliability, { Team: team(d.season), Starts: r => r.starts, 'Car failures': r => r.car, 'Accidents and collisions': r => r.incident, 'Disqualified or withdrew': r => r.other, 'Did not finish': r => r.all, 'Finished (%)': r => per(r.finished) })
export const safetyCarTable = (d: SeasonRaceEvents) => sheet(d.circuits, { Circuit: r => r.name, [`Races since ${d.since}`]: r => r.races, 'With a safety car': r => r.sc, 'With a virtual safety car': r => r.vsc, 'With a red flag': r => r.red, 'With any of the three': r => r.any, 'With any (%)': r => per(r.share) })
export const passesTable = (d: SeasonRaceEvents) => sheet([...d.drivers].sort((a, b) => b.passes_made - b.passes_lost - a.passes_made + a.passes_lost), { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, d.season), Races: r => r.races,
  'Passes made': r => r.passes_made, 'Passed by others': r => r.passes_lost, Net: r => r.passes_made - r.passes_lost, 'Places gained at the start': r => r.start_gained })
export const racePassesTable = (d: SeasonRaceEvents, name: (key: string) => string) => sheet(d.races, { Round: r => r.round, Race: r => name(r.event_key), Session: r => r.session, Passes: r => r.passes })
export const gridFlagTable = (d: EventRaceEvents) => sheet(d.drivers, { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, d.event.season), Grid: r => r.pit_lane_start ? 'pit lane' : r.grid, 'After lap 1': r => r.lap1, Finish: r => r.finish ?? r.position_text,
  'Passes made': r => r.passes_made, 'Passed by others': r => r.passes_lost })
export const passLapsTable = (d: EventRaceEvents) => sheet(d.passes, { Lap: r => r.lap, Driver: r => r.passer, Passed: r => r.passed, 'For place': r => r.position, Turn: r => r.turn })
export const plansTable = (d: EventRaceEvents) => sheet(d.plans.plans, { Plan: p => p.stints.map(s => tyre(s.compound) ?? 'Unknown').join(' – '), Stops: p => p.stops, Cars: p => p.cars.length, Finished: p => p.finished, 'Best finish': p => p.best, 'Places gained per car': p => p.gained,
  Drivers: p => p.cars.map(c => c.driver.code).join(' ') })
export const stintsTable = (d: EventRaceEvents) => sheet(d.plans.plans.flatMap(p => p.cars.flatMap(c => p.stints.map((s, i) => ({ p, c, s, i })))).sort((a, b) => (a.c.place ?? 99) - (b.c.place ?? 99)), {
  Finish: r => r.c.out ? 'out' : r.c.place, Driver: r => r.c.driver.code, Team: r => teamDisplayName(r.c.driver.team.name, d.event.season), Stint: r => r.i + 1, Tyre: r => tyre(r.s.compound), Laps: r => r.c.laps[r.i] })

export const developmentTable = (v: DevelopmentView, year: number, sign: string) => sheet(v.teams, { Team: team(year), [`Gap in the first third (${sign})`]: r => r.first.gap, [`in the middle (${sign})`]: r => r.middle.gap, [`in the last third (${sign})`]: r => r.last.gap,
  [`Change (${sign})`]: r => r.change, [`80 % range from (${sign})`]: r => r.lo, [`to (${sign})`]: r => r.hi, 'Clear change': r => r.change == null ? null : r.clear, 'Parts declared': r => r.parts, 'Why there is no change': r => r.reason })
type Shift = { quali_pct: number; race_pct: number; shift_pct: number; races?: number; team: Team }
export const shiftTable = (rows: Shift[], year: number, sign: string) => sheet<Shift>([...rows].sort((a, b) => a.shift_pct - b.shift_pct), { Team: team(year), [`Qualifying, against the average team (${sign})`]: r => r.quali_pct,
  [`Race, against the average team (${sign})`]: r => r.race_pct, [`Race minus qualifying (${sign})`]: r => r.shift_pct, ...(rows[0]?.races != null && { Races: (r: Shift) => r.races }) })

const COND: Record<string, string> = { green: 'Green flag (s)', sc: 'Safety car (s)', vsc: 'Virtual safety car (s)' }
export const stopCostTable = (d: SeasonPitStops, name: (key: string) => string) => sheet(d.races, { Round: r => r.round, Race: r => name(r.event_key),
  ...Object.fromEntries(Object.entries(COND).map(([k, label]) => [label, (r: SeasonPitStops['races'][number]) => r.medians.find(m => m.condition === k)?.loss_s])), Stops: r => r.medians.reduce((n, m) => n + m.stops, 0) })
export const firstStopTable = (d: SeasonUndercuts, name: (key: string) => string) => sheet(d.races, { Round: r => r.round, Race: r => name(r.event_key), 'Undercuts tried': r => r.summary.undercuts, 'Undercuts that worked': r => r.summary.undercuts_worked,
  'Overcuts tried': r => r.summary.overcuts, 'Overcuts that worked': r => r.summary.overcuts_worked, 'Gained by stopping first (s)': r => r.summary.gain_s })
export const crewLossTable = (c: EventPitStops['crews'], year: number) => sheet(c.teams, { Team: team(year), 'Stops counted': r => r.stops.length, 'Time lost per stop (s)': r => r.loss_s, 'More than the quickest crew (s)': r => r.more_s })
const heads = (p: FastestRace['lap']) => p.drivers.map(o => o.driver.code).join(', ')
export const seasonFastestTable = (races: FastestRace[]) => sheet(races, { Round: r => r.event.round, Race: r => r.event.name, 'Quickest lap': r => heads(r.lap), 'Lap (s)': r => r.lap.value, 'Next driver': r => r.next_driver?.driver.code, 'Gap (s)': r => r.next_driver?.gap_s, 'Next team': r => r.next_team?.driver.team.name, 'Gap to the next team (s)': r => r.next_team?.gap_s,
  'Best sector 1': r => heads(r.s1), 'Sector 1 (s)': r => r.s1.value, 'Best sector 2': r => heads(r.s2), 'Sector 2 (s)': r => r.s2.value, 'Best sector 3': r => heads(r.s3), 'Sector 3 (s)': r => r.s3.value, 'Speed trap': r => heads(r.trap), 'Top speed (km/h)': r => r.trap.value })
export const everyStopTable = (d: EventPitStops) => sheet(d.stops, { Lap: r => r.lap, Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, d.event.season), Stop: r => r.stop, 'Tyre off': r => tyre(r.compound_from), 'Tyre on': r => tyre(r.compound_to), 'Pit lane (s)': r => r.pit_lane_s, 'Time lost (s)': r => r.loss_s, Track: r => r.condition, Penalty: r => r.penalty, 'Long stop': r => r.long, Note: r => r.note })
export const stopsTable = (d: EventPitStops) => sheet([...d.stops].sort((a, b) => a.lap - b.lap), { Lap: r => r.lap, Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, d.event.season), Stop: r => r.stop, 'Tyre off': r => tyre(r.compound_from), 'Tyre on': r => tyre(r.compound_to) })

export const driverPaceTable = (rows: { name: string; team: string; average: number; form: number | null; n: number }[], how: string, unit: string) => sheet(rows, { Place: (_, i) => i + 1, Driver: r => r.name, Team: r => r.team,
  [`${how} gap to the quickest (${unit})`]: r => r.average, [`Form, the last five (${unit})`]: r => r.form, Sessions: r => r.n })
export const traitTable = (rows: { label: string; driver: string; season: number; t: DriverSwap['brings'][number] }[]) => sheet(rows, { Trait: r => r.label, Driver: r => r.driver, Season: r => r.season, Value: r => r.t.value, Unit: r => r.t.unit,
  Place: r => r.t.rank, Of: r => r.t.of, 'Why it is not measured': r => r.t.rank == null ? r.t.reason : null })

export const typicalRookieTable = (d: Rookies, sign: string) => sheet(d.typical, { 'Grand Prix of the career': r => r.number, [`Gap (${sign})`]: r => r.pct, [`Middle half from (${sign})`]: r => r.lo, [`to (${sign})`]: r => r.hi, Rookies: r => r.rookies })
export const rookiesTable = (d: Rookies, sign: string) => sheet([...d.rookies].filter(r => r.figure).sort((a, b) => a.figure!.pct - b.figure!.pct), { Driver: r => r.driver.name, Season: r => r.season, Team: r => r.team.name, [`Gap over the season (${sign})`]: r => r.figure!.pct,
  [`Give or take (${sign})`]: r => r.figure!.range, [`First five races (${sign})`]: r => r.figure!.first, [`After them (${sign})`]: r => r.figure!.rest, 'Races counted': r => r.figure!.counted })

const count = { Starts: (r: ReliabilityCount) => r.starts, Breakdowns: (r: ReliabilityCount) => r.broke, 'Engine and hybrid': (r: ReliabilityCount) => r.engine, 'Cooling, fuel and electrics': (r: ReliabilityCount) => r.systems,
  'Gearbox, drive and hydraulics': (r: ReliabilityCount) => r.drive, 'Brakes, suspension and body': (r: ReliabilityCount) => r.chassis, 'Part not named': (r: ReliabilityCount) => r.unnamed }
/** The breakdowns of anything that has a count, under its own first columns. */
const breakdownTable = <T extends { count: ReliabilityCount }>(rows: T[], first: Record<string, (r: T) => Cell>) => sheet(rows, { ...first,
  ...Object.fromEntries(Object.entries(count).map(([k, f]) => [k, (r: T) => f(r.count)])), 'Broke down (% of starts)': r => r.count.starts ? per(r.count.broke / r.count.starts) : null })
export const makersTable = (d: SeasonReliability) => breakdownTable(d.makers.flatMap(m => m.teams.map(t => ({ ...t, engine: m.engine.name }))), { Engine: r => r.engine, Team: team(d.season) })
export const breakdownSeasonsTable = (d: { seasons: SeasonReliability['seasons'] }) => breakdownTable(d.seasons, { Season: r => r.season })

export const wearTable = (rows: SeasonWear[], year: number) => sheet(rows, { ...who(year, rows[0]), 'Against the average (s a lap)': r => r.vs_s, 'Give or take, one standard error (s)': r => r.se_s, Stints: r => r.stints, Races: r => r.races })
export const compoundTable = (d: EventTyreWear) => sheet(d.compounds, { Tyre: r => tyre(r.compound), 'Lost per lap of tyre age (s)': r => r.rate_s, '80 % range, ± (s)': r => r.range_s, Stints: r => r.stints })
export const stintWearTable = (d: EventTyreWear) => sheet(d.stints, { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, d.event.season), Stint: r => r.stint, Tyre: r => tyre(r.compound), New: r => r.fresh_tyre, 'From lap': r => r.first_lap, 'To lap': r => r.last_lap, 'Clean laps': r => r.laps,
  'Lost per lap of tyre age (s)': r => r.rate_s, 'Standard error (s)': r => r.se_s, 'Against this tyre in the race (s)': r => r.vs_compound_s })

export const startsTable = (rows: StartEntry[], d: SeasonStarts) => sheet(rows, { ...who(d.season, rows[0]), 'Launch, against the middle of the grid (s)': r => r.launch_s, '80 % range from (s)': r => r.lo80_s, 'to (s)': r => r.hi80_s, 'Places gained on lap 1, a start': r => r.gained, Starts: r => r.starts })
export const raceStartTable = (d: EventStarts) => sheet([...d.cars].sort((a, b) => (a.launch_s ?? 99) - (b.launch_s ?? 99)), { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, d.event.season), 'Launch, against the middle of the grid (s)': r => r.launch_s, Grid: r => r.pit_lane ? 'pit lane' : r.grid,
  'After lap 1': r => r.lap1, 'Why it is not measured': r => r.launch_s == null ? r.reason : null })
export const moreOvertakingTable = (d: SeasonCircuitPassing) => sheet(d.changes, { Season: r => r.season, 'Circuits raced in both seasons': r => r.circuits, 'Passes a race': r => r.now, 'Passes a race the season before, same circuits': r => r.before, Change: r => r.step, 'Circuits with more': r => r.more, 'with fewer': r => r.fewer, 'with the same': r => r.same })
export const hardToPassTable = (d: SeasonCircuitPassing) => sheet(d.circuits, { Circuit: r => r.place, 'Grand Prix': r => r.event.name, 'Usual passes': r => r.before, [`Passes in ${d.season}`]: r => r.passes, 'Change on the race before': r => r.change, 'Races measured before': r => r.before_races })
export const passesHereTable = (races: PassingRace[]) => sheet(races, { Season: r => r.season, Passes: r => r.passes, 'Rain tyres': r => r.wet })
export const followingTable = (d: SeasonFollowing) => sheet(d.seasons, { Season: r => r.season, 'Time lost a lap (%)': r => r.pct, '80 % range from (%)': r => r.lo, 'to (%)': r => r.hi, 'Time lost a lap (s)': r => r.s, '80 % range from (s)': r => r.lo_s, 'to (s)': r => r.hi_s, Laps: r => r.laps, Races: r => r.races, 'Why it is not measured': r => r.pct == null ? r.reason : null })

export const topSpeedTable = (rows: SeasonTopSpeed[], year: number, lost: (r: SeasonTopSpeed) => number | undefined) => sheet([...rows].sort((a, b) => b.delta_kmh - a.delta_kmh), { ...who(year, rows[0]), 'Against the median (km/h)': r => r.delta_kmh, 'Highest (km/h)': r => r.best, 'Slower in the corners (%)': lost, Sessions: r => r.sessions })
export const raceTopSpeedTable = (rows: TopSpeedDriver[], year: number) => sheet([...rows].sort((a, b) => b.best - a.best), { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, year), 'Highest (km/h)': r => r.best, 'Highest in clear air (km/h)': r => r.best_free, 'Median (km/h)': r => r.median,
  Laps: r => r.laps, 'Laps behind a car': r => r.followed, 'Gear at top speed': r => r.top_gear, 'Highest revs (rpm)': r => r.top_rpm })
export const tradeTable = <T>(pts: T[], name: (p: T) => string, at: (p: T) => [number, number], cols: [string, string], of = 'Driver') => sheet(pts, { [of]: name, [cols[0]]: p => at(p)[0], [cols[1]]: p => at(p)[1] })

const KIND = { straight: 'Straights', slow: 'Slow corners', medium: 'Medium corners', fast: 'Fast corners' }
export const cornerRankTable = (rows: CornerSpeedEntry[], year: number) => sheet(rows, { ...(rows[0]?.driver ? { Driver: (r: CornerSpeedEntry) => r.driver?.code } : {}), Team: r => teamDisplayName(r.team.name, year), ...Object.fromEntries((['slow', 'medium', 'fast'] as const).flatMap(k => [
  [`${KIND[k]}, slower than the best (km/h)`, (r: CornerSpeedEntry) => r.kinds[k]?.off_kmh], [`${KIND[k]}, slower than the best (%)`, (r: CornerSpeedEntry) => r.kinds[k]?.off_pct], [`${KIND[k]}, turns`, (r: CornerSpeedEntry) => r.kinds[k]?.turns]])) })
export const oneCarTable = (car: FitEntry, d: SeasonCircuitFit) => sheet(car.rounds, { Circuit: r => d.circuits.find(c => c.event.event_key === r.event_key)?.place, 'On paper (s a lap)': r => r.fit_s, 'Qualifying was (s)': r => r.qualifying_s, 'Race pace was (s)': r => r.race_s })
export const asksTable = (share: Record<string, number>, mean: Record<string, number>) => sheet(Object.entries(KIND), { Part: ([, label]) => label, 'Share of the lap (%)': ([k]) => share[k] == null ? null : per(share[k]), 'Average circuit (%)': ([k]) => mean[k] == null ? null : per(mean[k]) })
export const circuitsAskTable = (rows: CircuitProfile[], name: (key: string) => string) => sheet(rows.filter(r => r.measured), { Round: r => r.round, Race: r => name(r.event_key), Session: r => r.session.replaceAll('_', ' '), ...Object.fromEntries(Object.entries(KIND).map(([k, label]) => [`${label} (%)`, (r: CircuitProfile) => per(r.share[k] ?? 0)])), 'Average corner speed (km/h)': r => r.corner_kmh })
export const cornerSpeedTable = (d: EventCorners, year: number) => sheet(d.drivers.map((x, k) => ({ x, k })).sort((a, b) => a.x.lap_time_s - b.x.lap_time_s), { Driver: r => r.x.driver.code, Team: r => teamDisplayName(r.x.driver.team.name, year),
  ...Object.fromEntries(d.turns.filter(t => t.speeds.some(v => v != null)).map(t => [`Turn ${t.turn} (km/h)`, (r: { k: number }) => t.speeds[r.k]])) })
/** Two teammates band by band: how much better the first of them is, and in how many sessions where it is counted. */
export const bandsTable = <T>(pairs: T[], columns: EnvelopeColumn[], of: { team: (p: T) => string; a: (p: T) => string; b: (p: T) => string; value: (p: T, i: number) => Cell }) => sheet(pairs.flatMap(p => columns.map((c, i) => ({ p, c, i }))), {
  Team: r => of.team(r.p), Driver: r => of.a(r.p), Teammate: r => of.b(r.p), Part: r => r.c.group, 'Speed (km/h)': r => r.c.band, 'The first driver better by': r => of.value(r.p, r.i), In: r => r.c.unit })
