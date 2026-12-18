# Driver ratings

Job `ratings.drivers` rates every Grand Prix from 2018. The site shows every season since 2018: each race, the season, and the best drives of each season
(Analysis, Drivers, Best drives). Sprints are not rated. Every category asks the same question: what was to be expected of that car from that
place, and what did the driver do. **90 = exactly that.** More is beyond it and has no ceiling; all of it counts. The same data always give the same ratings
(every list is put in a fixed order before it is summed).

**Learned and fixed.** A few figures are learned from data: how a car is judged, the usual finish, the chance of a pass, the size of one unit, the season
rule. They come from the seasons 2018 to 2025 only (`LEARNED_THROUGH`); later races are rated with them and never change them. The weights are a judgement.

## Inputs (all from the analysis tables)

| Input | Source |
|---|---|
| Starters, grid, pit-lane start, position after lap 1, classification, cause of retirement | `race_event_drivers` |
| Qualifying classification and times set (a session the results source has no times for at all takes them from F1DB) | `qualifying_results` |
| Lap end times, positions, in- and out-laps, tyre and tyre age, track status | `laps` (race) |
| Neutralisations, the real start lap, stewards' decisions | `race_neutral`, `race_event_sessions`, `race_penalties` |
| Time lost at each stop | `pit_stops` |
| Lap scatter: the site's one consistency figure | `traffic_drivers` |
| Race pace: each driver's gap on clean laps (fuel, tyres, traffic taken out; wet laps against wet laps), its 80 % range and laps | `race_pace_drivers` |
| Qualifying pace of the main session | `car_quali_drivers` |
| Each driver's skill going into the weekend, qualifying and race | `driver_skills` |
| Circuit | `event_circuits` |
| Who was out on track when a red flag ended a part of qualifying | archived qualifying sessions (`track_status`, pit times) |
| Grid penalties with their time of publication, and the start of qualifying | `reference/grid_penalties`, `reference/sessions` |

## The car, without the drive that is rated

For qualifying and for the race each measured driver's gap less his own skill shows his car that weekend. The gaps are put on one scale: the middle car of the
weekend = 0, divided by the weekend's spread (half way between its own and the usual one, at least 0.6), because in the wet every gap stretches.
A team's figure is the mean of its drivers'.

- **Trend**: the team's figures of the earlier races of the season, weight e^(-k/5) for the k-th race back, and the last five of the season before at 0.25
  each, only under the same rules (eras 2017-2021, 2022-2025, 2026-2029).
- **Teammate**: what the teammate's own laps show of the car that day.
- **Teammate's qualifying** that weekend (for the race).

What each is worth is learned by least squares (ridge 2, values within 3), separately by how much is known of the car (summed trend weights below 0.01, 1.5, 3.5
and above) and by which of the sources exist: what best gave the car shown by the rated driver's own laps. How far that is usually off (1.4826 x the median
error) goes with it. Without enough cases (12): 0.7 x the trend. The rated drive is never used, and nothing from after the weekend is.

## Who is rated

A starter (not "did not start", not withdrawn before the start; a car withdrawn during the race started) who is classified at the finish. A driver who did not
finish is not rated and the race does not count in his season.

## Categories

`place_score(actual, potential, n)`: P1 = 100; at the potential 90; linear between; below it 90 - 60 x (actual - potential) / max(n - potential, 1), at least 30.
`beyond(u) = 90 + 12 u`, at least 30, no ceiling: u is in units of one standard deviation of all drives of 2018 to 2025.

| Category | Weight | Neutral | Score |
|---|---:|---:|---|
| Qualifying | 0.10 | 80 | `place_score(place by the time set, the place the car was good for, drivers with a time)` |
| Race pace | 0.20 | 90 | `beyond` of the pace against the car's |
| Racecraft | 0.14 | 87 | mean `place_score` of the start and every restart, less 10 per penalty that was his doing |
| Consistency | 0.16 | 80 | 80 + 35 x ln(the race's median lap scatter / his), at least 30 |
| Result | 0.18 | 90 | `beyond` of the finish against the usual one |
| Overtaking | 0.11 | 90 | `beyond` of the passes made less the passes likely |
| Defending | 0.11 | 90 | `beyond` of the places likely to be lost less those lost |

**Qualifying.** The place among the starters with a time (two at one place in the source: the one who got further, then the quicker). The car was good for 1 + the
drivers of other teams in quicker cars. A penalty that put him at the back whatever he did (pit lane, back of the grid, or 15 places and more in all) and that was published
before qualifying started: never below neutral. The same when a red flag ended the part of qualifying that decided his place
while he was out on track (nobody left the pits again in that part, and he was back within three minutes: the car that caused it is not). No time set: neutral, until a review says it was his own doing.

**Race pace.** (his car - his gap), less the field's median of that, shrunk by v / (v + e): v the usual variance, e from the range of his pace (at least the usual range of that
many laps: the quickest driver is the zero of the gaps and has no range of his own), the share of the race not seen on clean laps (0.35 x it) and half the variance of the car.
Needs 10 clean laps.

**Result.** A place counts by ln(classified finishers / place), so halving it always counts the same. The usual finish: least squares on his starting place among the
finishers (g, g^2), his car, and car x g. Places lost to slow stops are given back: the green-flag stops more than 2 s over the race's median loss add up to an
excess; the finishers on his lap count who beat him by less, at most one for every 2 s. A penalty served at a stop is not a slow stop. One unit is the spread in the race's own
conditions, dry or wet (more than a fifth of the laps on intermediate or wet tyres).

**Racecraft.** Start: place after lap 1 (or the lap of a start behind the safety car) against the grid slot. Restart: for each neutralisation that ended on lap E, the place at the end
of E + 2 against E, when he did not pit in between. Driver-fault penalty: a time penalty, drive-through, stop and go or black flag for collisions, track limits, leaving the track, forcing
another driver off, false starts, speeding in the pit lane, pit entry, blue and yellow flags, safety-car infringements, weaving, moving under braking, dangerous driving, unsafe
rejoins, not leaving a car's width (not unsafe releases: the team's).

**Consistency.** The lap scatter of the race story (`laps.traffic`): counted laps are at racing speed, the field's effect on each lap and each run's own drift are taken out.

**Overtaking and defending.** Every lap on which a car was within 3 s of one of the three cars ahead at the end of the lap before, both racing (green, no in- or out-lap, not the two laps
after a neutralisation, after the real start), is a moment; a lap before the feed's first track status counts as clear. The chance of a pass on it: logistic, unit penalty on the weights, on
ln gap, within 1 s, second or third car ahead, the two cars' trends, tyre ages and hardness (unknown on either car: no difference), both on wet tyres, one on them, yellow flag, seasons from
2022, and the circuit. Moments of the same two cars lap after lap (one lap missing does not end it) are one **fight**, over once there is a pass; its chance is a second
logistic on logit(1 - product of (1 - p)) and ln laps, so a fight can end in at most one pass however long it lasts. Overtaking needs a pass or a lap within a second of the car ahead,
defending a place lost or a lap with a car within a second behind.

## The race rating

The weighted mean of the categories that have a score (a category without one gives its weight to the others), divided by 10 = x. Up to 9 the rating is x; above, 10 - e^(9 - x): it nears 10, never reaches
it and keeps the order.

## The season

Worked out again after every race from the category scores of every published race, everything beyond 100 included, before any rating out of 10:
season score = (n x his mean + k x average) / (n + k) over the n races the category was measured in; then the weights; then once out of 10. Everyone starts as the average driver.
k = the variance of a drive from race to race / the variance between drivers (drivers with 5 races or more, less the noise in their means), and the average, per category, learned from 2018
to 2025 (`driver_rating_constants`: `season_races/`, `average/`).

## Best drives

The race ratings of a season ranked by the weighted mean; only drives with three quarters of the weight measured. Clear when the first drive stays first in 80 % of 2,000 trials with every
weight moved at random by up to a quarter (always the same draws), otherwise close.

## Review

A score that says nothing about the driver can carry a review with its reason. The effect of a reason is fixed, so the same reason always
gives the same rating:

| Reason | Effect |
|---|---|
| The car failed, stopped by someone else, nothing to gain | The category counts as neutral |
| Own mistake (qualifying only) | Last place, 30 |
| Custom, with the reason in words | A score from 0 to 150, or the race rating itself from 0 to 9.9, which then counts in every category. The only way to rate a driver who did not finish |

Every review is shown under the ! of its race. The ratings of a race are published with the race through 2026; from 2027 once they are
reviewed, or five days after the race.

## Storage

`driver_ratings`, `driver_rating_evidence` (score, basis measured, neutral or none, and an account in words), `driver_rating_facts` (what the pages show beside the scores),
`driver_rating_constants`. The kind keeps no versions: a new run takes the place of the one before. `app.rating_reviews` holds the reviews; `app.rating_store` one value per season and one for the best
drives, worked out again and replaced when the ratings, the reviews or the published races change. API: `GET /api/v1/ratings/{season}`, `/{season}/{round}`, `/drives`.
