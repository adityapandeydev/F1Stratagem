# Driver ratings

Job `ratings.drivers` rates every Grand Prix from 2018; the site publishes 2026 only, per Grand Prix and for the season.
Each race is rated on its own, from that weekend's data, against what the car allowed. Fixed arithmetic, no fitted model:
the same data always give the same score. Sprints are not rated.

## The scale

The car's potential place = 1 + the drivers in quicker cars among those compared, from the car's pace that weekend with
its drivers taken out (the published car-only figures). A place scores `place_score(actual, potential, n)`: P1 = 100, the
potential = 90, linear between; below the potential down to 30 for last place.

## Categories

| Category | Weight | Score |
|---|---:|---|
| Qualifying | 0.14 | place by the time set (never the grid) among everyone with a time, against the car's potential |
| Race pace | 0.14 | rank of the clean-lap race pace among the measured finishers, against the car's race potential |
| Racecraft | 0.15 | the start (place after lap 1 against the grid slot) and each restart (two laps after a neutralisation), -10 per driver-fault penalty |
| Consistency | 0.15 | 80 + 50 x ln(the field's median lap scatter / his), within 0-100 |
| Result | 0.14 | place among the classified against potential = (starting grid + the car's place among the finishers) / 2 |
| Overtaking | 0.14 | 75 + 6 per pass on track (1.5 for a quicker car, 0.6 a slower), -1.5 per battle without a pass |
| Defending | 0.14 | 75 + 1.2 per lap with a car within 1 s behind (at most +20), +5 for a close finish held, -8 per pass lost |

- Qualifying car figure: this weekend's car-only qualifying pace; from the sixth race of a season half this weekend and half
  the median of the car's last five races; in a season's first races three quarters this weekend and a quarter the
  previous season's last five, only in the same regulation era (2014, 2017, 2022, 2026). Two drivers both going out early
  then count against them.
- Result: a faster car's retirement moves the potential (only finishers are compared); a green-flag stop more than 2 s over
  the race's median loss moves the potential back by the finishers who beat him by less than the excess (at most
  excess / 2 places). Starting from the back after a grid penalty and recovering earns credit.
- Race pace: a driver who led at least half the laps scores at least 90 (managing, not slow); the winner at least
  90 + 10 x min(margin / 0.5, 1), margin = his lead over the second car in % of his race time.
- Battles: lap 2 on, outside the two laps after a neutralisation, green, no in- or out-lap: the attacker within 1.0 s of
  the car one place ahead at the end of the previous lap; a run of such laps is one battle. Lap-1 and restart position
  changes belong to racecraft only.
- Driver-fault penalties are recognised from the steward's reason (collisions, track limits, false starts, pit-lane speeding,
  flags, erratic driving and the like; not unsafe releases).

A category with nothing to measure (no qualifying time, a wet race with no measured pace, under 10 laps, never in a battle
or under pressure) has no score and the overall shares its weight among the others in proportion. A driver who did not
finish (any cause) is not rated; the race does not count in his season. Overall = the weighted mean / 10; the season = the
plain mean of the rated races at full precision, shown with two decimals. The method assumes a driver's skill carries over
between cars.

## Tables and routes

`driver_ratings` (per Grand Prix and driver: rated, status, overall, the seven scores), `driver_rating_evidence` (score and a
plain account per category), `driver_rating_battles`, `driver_rating_seasons`, `driver_rating_constants` (weights). API:
`GET /api/v1/ratings/2026`, `GET /api/v1/ratings/2026/{round}`; other seasons answer that ratings are published for 2026 only.
