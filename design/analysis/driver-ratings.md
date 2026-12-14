# Driver ratings

Job `ratings.drivers` rates every Grand Prix from 2018; the site publishes 2026 only, per Grand Prix and for the season.
Each race is rated on its own, from that weekend's data alone, against what the car allowed. Fixed arithmetic, no fitted
model, nothing carried between races: the same data always give the same ratings, to the last bit (every list is put in a
fixed order before it is summed). Sprints are not rated. Every number below is a constant of the method; another rater
can change them (the weights above all) and rebuild the same system.

## Inputs (all from the analysis tables, as of that race)

| Input | Source |
|---|---|
| Starters, starting grid, pit-lane start, position after lap 1, classification, retirement cause | race events (`race_event_drivers`) |
| Qualifying classification and times set | qualifying results (`qualifying_results`: position, Q1-Q3 times) |
| Lap end times, positions, pit in and out laps, tyre age, track status | laps (`laps`, race session) |
| Passes on track: a car ahead at the end of lap L-1 and behind at the end of lap L, neither on an in- or out-lap, lap L under green | race events (`race_passes`) |
| Safety car, VSC and red-flag periods (their last lap) | race events (`race_neutral`) |
| The real start lap: 1, or after a start behind the safety car the lap after race control's "STANDING START" (or "SAFETY CAR IN THIS LAP") that follows "RACE START" with no safety car deployed or red flag between | race events (`race_event_sessions.start_lap`) |
| Stewards' decisions: kind and reason | race events (`race_penalties`) |
| Each green-flag stop's time lost | pit stops (`pit_stops`) |
| Lap scatter (consistency, method under Consistency) | traffic (`traffic_drivers`) |
| Race pace: each driver's gap to the quickest on clean laps (fuel, tyres and traffic taken out) | race pace (`race_pace_drivers`) |
| The car's pace with its drivers taken out, that weekend: qualifying and race | car-only pace (`car_quali_pace`, `car_race_pace`; method in car-only-race-pace.md and qualifying-pace.md) |

## The scale

`place_score(actual, potential, n)`: P1 = 100; at the potential 90; between them linear,
90 + 10 x (potential - actual) / max(potential - 1, 1); below the potential
90 - 60 x (actual - potential) / max(n - potential, 1), at least 30. `n` = the drivers compared.

The car's potential place among a set of drivers = 1 + the drivers of that set whose car figure is quicker (lower) than
his car's. Teammates share the potential of their car.

## Who is rated

A starter (not "did not start", not withdrawn before the start; a car withdrawn during the race started) who is classified at the finish (Finished, Lapped or +N laps). A driver who
did not finish, for any cause, is not rated: the race does not count in his season (an admin rating can rate it later).

## Categories

| Category | Weight | Score |
|---|---:|---|
| Qualifying | 0.14 | `place_score(his place in the qualifying classification, the car's qualifying potential, drivers with a time)` |
| Race pace | 0.14 | `place_score(his race-pace rank, the car's race potential, finishers with a measured race pace)` |
| Racecraft | 0.15 | mean of `place_score` over his start and restarts, - 10 per driver-fault penalty |
| Consistency | 0.15 | 80 + 35 x ln(the race's median lap scatter / his), within 0-100 |
| Result | 0.14 | `place_score(his finishing place among the classified, potential, classified finishers)` |
| Overtaking | 0.14 | 75 + 6 x weighted passes - 1.5 x battles without a pass, within 0-100 |
| Defending | 0.14 | 75 + min(2 x pressure laps, 25) + 5 if he held a close finish - 8 x passes lost, within 0-100 |

**Qualifying.** His place = his position in the qualifying classification (the times set, before any grid penalty), among
the starters who set a time (a Q1, Q2 or Q3 time). No time: not rated. The car's figure: this weekend's car-only qualifying
gap (main qualifying session); from the sixth race of a season, half this weekend's and half the median of the car's
figures in its last five races that season; in a season's first five races, three quarters this weekend's and a quarter the
median of the previous season's last five, only when both seasons are in the same regulation era (eras: 2014-2016,
2017-2021, 2022-2025, 2026-2029). The potential is over the starters who set a time and have a car figure.

**Race pace.** His rank = the order of the measured race-pace gaps among the classified finishers with one. The car's figure:
this weekend's car-only race gap, else its qualifying figure (above). A driver who led at least half the race laps (position
1 at the end of the lap) scores at least 90 (when his pace was measured). The winner scores at least 90 + 10 x min(margin / 0.5, 1), margin = (the second
car's finish time - his) / his race time x 100, both on the same lap count, his race time = from the start (end of lap 1
minus lap 1's time) to his finish. A wet race with no measured pace and no win: not rated.

**Racecraft.** Start: `place_score(position after lap 1, grid slot, starters)`, for a driver with a grid slot (not a pit-lane
start) who completed lap 1. Restart: for every safety car, VSC or red flag that ended on lap E,
`place_score(position at the end of lap E + 2, position at the end of lap E, starters)` when he did not pit on laps E to E + 2.
Driver-fault penalty: a stewards' decision of kind time penalty, drive-through, stop-and-go or black flag (not a warning,
reprimand or damage flag) whose reason names the driver's doing: collisions, track limits, leaving the track, forcing
another driver off, false starts and starting procedure, pit-lane speeding and pit entry or closed pit lane, blue and yellow
flags, safety-car infringements, weaving, changes of direction, moving under braking, erratic or dangerous driving, unsafe
rejoins, not leaving a car's width (not unsafe releases: the team's). With penalties but no start or restart, the base is 90.
Nothing at all: not rated.

**Consistency.** His lap scatter (the race story's consistency, `traffic_drivers.consistency_sd_s`, method below) against
the median lap scatter of the drivers of that race who have one; none: not rated.

Lap scatter (`laps.traffic`): counted laps are every lap after the start lap with a lap time, not an in-lap or an out-lap,
with a known track status free of yellow flags, safety car, VSC and red flag (codes 2, 4-7), not his first timed lap after a
lap of his under safety car, VSC or red flag (the restart: a red-flag restart from the grid is logged green), and not on a
lap number the whole field ran slowly (the median lap time on it, in- and out-laps aside, more than 1.10 x the race's median
of those medians: laps behind the safety car logged green). Traffic laps and mistakes count. The field's effect on each lap
number = the median time of the counted laps on it (5 or more drivers, else that lap does not count); each counted lap minus
it. His remaining laps split into runs of consecutive lap numbers; in each run of 3 or more a straight line (against lap
number, least squares) takes out his own drift. Lap scatter = sqrt(sum of squared residuals / (laps in the runs - 2 x runs));
fewer than 10 laps in runs: none.

**A start behind the safety car.** When the race starts behind the safety car (see the start lap above), the start is judged
from the grid to his position at the end of the start lap, and the laps from 2 to the start lap count for no pass, pressure
or consistency.

**Result.** His place = his position among the classified finishers. Potential = (his grid rank among the classified finishers
+ the car's race potential among them) / 2; the grid rank counts a pit-lane start or a missing slot as the back of the grid
(the number of starters); without a car figure, the grid rank alone. A faster car that retires drops out of the comparison.
A slow stop: the green-flag stops more than 2 s over the race's median green-flag loss add up to an excess; the finishers who
beat him by less than the excess on the same lap count are the places it cost (at most excess / 2), and the potential moves
back by them (never forward, at most the number of finishers).
A penalty served at a stop is the driver's, not the team's: it is served at his first visit to the pit lane from the lap it was
given, and a time penalty's seconds come off what that stop cost (also in the race's median); a visit for a drive-through or a
stop and go is not a stop.

**Overtaking.** Passes on track from lap 2, not on the two laps after a neutralisation ends (those are restarts), weighted by
the car passed: 1.5 when its race figure is more than 0.1 % quicker than his car's, 0.6 when more than 0.1 % slower, else 1.
A battle: from lap 2, outside the two laps after a neutralisation, both cars racing (green, no in- or out-lap), he ended the
previous lap within 1.0 s of the car one place ahead (lap end times on the same lap); consecutive such laps against the same
car are one battle, ended by a pass, by dropping out of 1.0 s or by a stop. A battle without a pass counts -1.5. No pass and
no battle: not rated.

**Defending.** A pressure lap: from lap 2, outside the two laps after a neutralisation, he and the car one place behind both
racing (green, no in- or out-lap), and that car ended the lap within 1.0 s of him. A close finish held: the car behind him at
the end of his last lap within 1.0 s (no close finish when his last lap has no position). Passes lost: passes on track on him (same laps as overtaking). No pressure lap and no
pass lost: not rated.

## The overall and the season

Overall (out of 10) = the sum over the rated categories of weight x score, divided by the sum of their weights, / 10: a
category that is not rated shares its weight with the others in proportion. Season = the plain mean of his rated races'
overalls at full precision; per category the mean over the races it was rated in. The site shows a race with one decimal
and the season with two.

Order: by the overall as shown (rounded to one decimal for a race, two for the season); drivers level on it are ranked by
consistency, then racecraft, race pace, result, overtaking, defending and qualifying (a category not rated ranks last), then
by driver id. Drivers who did not finish come last.

## Constants

| Constant | Value |
|---|---|
| Weights (qualifying, race pace, racecraft, consistency, result, overtaking, defending) | 0.14, 0.14, 0.15, 0.15, 0.14, 0.14, 0.14 |
| Scale: P1, potential, last place floor | 100, 90, 30 |
| Car trend: races, weight this season, weight the previous season (same era) | 5, 0.5, 0.25 |
| Leader share, full margin | 0.5 of the laps, 0.5 % of the race time |
| Racecraft: penalty, base with penalties only | -10, 90 |
| Consistency: base, slope, minimum laps | 80, 35, 10 |
| Overtaking: base, per weighted pass, per battle without a pass, quicker / slower car weight, threshold | 75, +6, -1.5, 1.5 / 0.6, 0.1 % |
| Defending: base, per pressure lap, cap, close finish, per pass lost | 75, +2, 25, +5, -8 |
| Battle and pressure window | 1.0 s |
| Restart laps | the two laps after a neutralisation ends |
| Slow stop | more than 2 s over the race's median green-flag loss; at most excess / 2 places |

## Review and publication

The owner reviews the ratings in the control panel (`/control`). A correction of a category replaces that score (shown as
set in review, with its note) and the race rating is recomputed with the weights above; a correction of the race rating
sets it directly and is the only way to rate a driver who did not finish (a crash he caused): that race then counts in his
season. The computed ratings stay as computed; corrections live beside them (`app.rating_overrides`). Every race of 2026 is
published as computed; from 2027 a race is published once the owner approves it.

## Tables and routes

`driver_ratings` (per Grand Prix and driver: rated, status, overall, the seven scores), `driver_rating_evidence` (score, basis
and a plain account per category), `driver_rating_battles`, `driver_rating_seasons`, `driver_rating_constants` (the weights the
ratings were computed with). API: `GET /api/v1/ratings/2026`, `GET /api/v1/ratings/2026/{round}` (weights read from the same
output); other seasons answer that ratings are published for 2026 only. The method assumes a driver's skill carries over
between cars.
