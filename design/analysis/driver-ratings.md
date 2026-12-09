# Driver ratings

Job `ratings.drivers` rates every Grand Prix from 2018 in race order; the site publishes 2026 only, per Grand Prix and for
the season (the mean of the unrounded race ratings over the rated Grands Prix, rounded once to one decimal). Sprints are
not rated. A deterministic scorecard: small fitted models say what was expected, fixed formulas turn evidence into
scores; the same data always give the same score.

## Categories

| Category | Weight | Evidence (natural unit) |
|---|---:|---|
| Qualifying | 0.14 | the car's qualifying figure minus his gap (% of lap) |
| Race pace | 0.14 | the car's race figure minus his race gap (%), clean comparable laps |
| Racecraft | 0.18 | lap-1 and restart places gained minus expected; -2 places per driver-fault penalty |
| Consistency | 0.18 | the race's median log lap scatter minus his |
| Result | 0.14 | expected minus actual place among the classified finishers |
| Overtaking | 0.11 | battles as the attacker: sum(passed - p) / sum p(1 - p) (log-odds) |
| Defending | 0.11 | battles as the defender: sum(p - passed) / sum p(1 - p) |

The car's figure never comes from the drive rated: it is the teammate's gap minus the teammate's pre-weekend skill
(`driver_skills`), variance = skill SD^2 + the session noise (tau_q^2/2 in qualifying, wet spread in a wet segment;
c x stated range variance + tau^2/2 in a race). No independent figure: no evidence.

Racecraft: the start's expected gain is a linear model of the grid third and the grid minus the car's expected place (the
rank of the car's qualifying figure: its drivers' qualifying gaps minus their pre-weekend skills), fitted on earlier
seasons; a restart's (two laps after a safety car, VSC or red flag ends, drivers not stopping) on its position minus the
car's place. Driver-fault penalties are recognised from the steward's reason (collisions, track limits, false starts,
pit-lane speeding, flags, erratic driving and the like; not unsafe releases).

Result: expected place = the rank among the classified finishers of w x grid + (1 - w) x the car's expected place, w fitted
on earlier seasons. A retired faster car drops out of the comparison. A green-flag stop more than 2 s over the race's median
loss moves the expectation down by the finishers who beat him by less than the excess (at most excess / 2 places). A
mechanical retirement is no evidence; an accident counts as last of the finishers (a collision with double variance).

Battles: lap 2 on, not the two laps after a neutralisation ends, neither car on an in- or out-lap, green: the attacker
ended the previous lap within 1.0 s of the car one place ahead. A run of such laps is one battle, ended by a pass on track
(o = 1), by dropping out of 1.0 s or a stop (o = 0). Chance p = logistic(b0 + b1 pace + b2 tyre / 10), pace = the
defender's median green lap minus the attacker's (% of the race median), tyre = tyre-age difference; fitted on earlier
seasons (2018 on itself), the intercept re-centred per race so the expected passes equal the race's passes; p held within
2-98 %. Lap-1 and restart position changes belong to racecraft only.

## From evidence to a score

Each driver has a prior per category, N(mu, s2): a new driver starts at the category centre c0 with s2 = tau^2. A race's
evidence (m, v) gives the posterior post = (mu/s2 + m/v) / (1/s2 + 1/v); no evidence leaves the prior (a leader who never
had to pass keeps his overtaking rating). Score = 100 / (1 + exp(-(ln 3 + 0.6 z))), z = (post - c0) / tau: 75 = what a
typical Formula One driver would have done in that car, 82.6 at +1, 90.9 at +2, 64.5 at -1. The prior then carries forward
with drift tau^2 / 40 per Grand Prix. c0 and tau come from 2018-2025 only (2026 never enters): each driver-season's evidence
pooled by precision, c0 their precision-weighted mean, tau^2 the DerSimonian-Laird between-driver variance. Overall = sum of
weight x score / 10.

## Tables and routes

`driver_ratings` (per Grand Prix and driver: overall and the seven scores), `driver_rating_evidence` (m, v, prior, posterior,
score and a plain account per category), `driver_rating_battles`, `driver_rating_seasons`, `driver_rating_constants` (c0, tau,
weights; the fitted models per season). API: `GET /api/v1/ratings/2026`, `GET /api/v1/ratings/2026/{round}`; other seasons
answer that ratings are published for 2026 only. The method assumes a driver's skill carries over between cars.
