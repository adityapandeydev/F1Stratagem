# All-time rating

Job `ratings.all_time` gives every driver since 1950 one rating for the whole career. The site shows it under Ratings, All time. It is worked out race by
race: after each contest its drivers win points from each other or lose them, and the points are added to the rating. A race uses only what was known before it,
so a later race never changes an earlier rating.

**The scale.** 1500 is the average driver on the grid once every driver has settled in. 400 points more than an opponent, in equal cars, means ten wins to one.

| In this document | |
|---|---|
| [Inputs](#inputs) | What is read |
| [One contest](#one-contest) | From a result to points |
| [Between contests](#between-contests) | Cars that change, winters, long absences |
| [Special rules](#special-rules) | Teammate rule, newcomers, retirements, places lost before the start |
| [What is published](#what-is-published) | Peak, final or current rating, likely range |
| [Settings](#settings) | Every fixed figure |

## Inputs

| Input | Source |
|---|---|
| Classification, laps, race time and grid of every Grand Prix since 1950 and every sprint | `event_results` |
| Qualifying classification and times | `qualifying_results`, F1DB qualifying times |
| How a retirement came about | `results.reliability` |

The Indianapolis 500 of 1950 to 1960 is left out. Rounds kept back for scoring the forecasts are not read.

## One contest

Every driver and every car has a level, with its uncertainty and with how it moves together with every other level. A car is a team's entry; before 1996 two
entrants with the same chassis are two cars. What is expected of a driver is the driver's level plus the car's.

1. **Compare.** Every driver is compared with every other, in the race and in qualifying. The chance that one beats the other is
   `1 / (1 + 10^(-(difference) / 400))`.
2. **Weigh.** Together the comparisons with the field count up to `6.45`, shared equally by all opponents; each teammate counts `0.30` on top, which is by far
   the most for a single opponent. The further two cars are apart, the more the cars decide and the less the result says about the drivers: it counts
   `1 / (1 + (difference of the cars / 1000)²)`, all of it between equal cars and half at 1000 points. Qualifying counts 0.68 and a sprint 0.69 of a race.
3. **Size the win.** At the flag a win counts more when the gap was large and less when it was small. The gap is taken in % of the winner's race (whole laps
   when lapped) against the usual gap of the three seasons before: the usual gap changes nothing, a far larger one adds up to 36 % against a teammate and 33 %
   against the others, a dead heat takes off as much.
4. **Solve.** The levels of all drivers and cars that explain the contest best, given what was known before, are found together in five Newton steps. The
   uncertain levels move more than the certain ones, and a result the car explains moves the car.
5. **Balance.** The gains are sized to equal the losses, so every contest adds up to zero.

A driver without a proper lap in a part of qualifying (no time, or one more than 1.07 times the part's median) is compared only with those who were already out.

## Between contests

- A driver's and a car's level become a little less certain from race to race; a car's more, so it can change during a season.
- Over a winter a driver's level becomes less certain. A car keeps 82 % of its distance to the average car.
- Before every season all drivers are moved by the same amount, so that the average driver on the grid of the season before is at 1500 again, not counting
  what new drivers have still to learn.
- A driver who was away for more than three seasons returns with the level and the uncertainty held at the last race.

## Special rules

**The teammate rule.** It applies to a driver who beat the teammate, race and qualifying together, and would still lose points.

| The car finished | Then |
|---|---|
| at least where it belongs with an average driver | nothing is lost |
| below that | `min(1, 2 × (1 - p))` of the loss is taken away, where p is the chance the driver had of beating that teammate: all of it for an even teammate, a fifth when nine wins in ten were expected |

**Not finishing.** A failure of the car, a disqualification or a stop that was someone else's doing does not count in the race. An own mistake counts 0.227 of a defeat against
everyone who finished, a collision 0.127.

**Places lost before the start.** A driver who starts further back than the place in qualifying (a penalty, a start from the pit lane) has a harder race:
`50 × √places` points. Qualifying does not count for a driver whose heavy penalty was known before it.

**Newcomers.** A new driver is weaker at first and learns with every race: after `n` races `200 × e^(-n / 30)` points are still missing. The driver's own level is the one
to be reached and starts at the average. What is missing is taken off wherever a result is expected, in the race and in qualifying, so beating a newcomer earns less and
losing to one costs more. The published rating is the level driven at right now, the driver's level without what is missing; the level to be reached is not shown.

- Nobody who raced in 1950 is a newcomer: how long they had raced before is not known.
- In the teammate rule the missing points count for where the car belongs, not for the chance of beating the teammate.
- In the first five races a weekend moves a driver by less than 60 points.
- A new car starts 154 points below the average.

**Shared cars.** Until 1964 the drivers who shared a car count by their share of it.

## What is published

| Table | Holds |
|---|---|
| `all_time_ratings` | Every driver: seasons, races, how they ended, peak and final rating with range, race and team of each |
| `all_time_changes` | Every change of every driver, in eight parts that add up to it: race and qualifying against the teammate and the field, the gaps at the flag, the newcomer limit, the teammate rule; and what a new driver has still to learn |

- **Peak:** the highest rating held after a race, from the driver's 20th race on. Only drivers with 25 races or more have one, and a place.
- **Current or final:** the rating after the driver's last race. It is the peak or below it.
- **Likely range:** 1.28 standard deviations either way, 1.41 for a peak, because it is the highest of many ratings. For a peak the true level lies inside it in about
  four of five cases, for a current or final rating in about nine of ten.

The API serves the ranked drivers at `GET /ratings/all-time`; the site shows no points of a single race, because its race ratings answer another question: what
a driver did with the car that weekend.

## Settings

Fixed in `services/analysis/src/all_time/rating.rs`; every driver, team and season is rated with the same ones.

| Setting | Value |
|---|---:|
| New driver: level to be reached, uncertainty (SD) | the average, 131 |
| New driver: missing at the debut, races until about a third is left | 200, 30 |
| New car, uncertainty (SD) | -154 to the average, 197 |
| Driver: added uncertainty from race to race, over a winter (SD) | 9.4, 59.2 |
| Car: added uncertainty from race to race (SD) | 20 |
| Car: distance to the average kept over a winter | 0.817 |
| Weight of the field, of each teammate | 6.45, 0.299 |
| Difference between two cars at which a result counts half | 1000 |
| Weight of qualifying, of a sprint, against a race | 0.682, 0.686 |
| Own mistake, collision, as part of a defeat | 0.227, 0.127 |
| Gap at the flag: teammate, field | 0.365, 0.326 |
| Points per √place lost before the start | 50 |
