# Reliability

How often cars broke down, what failed and whose engine they had, for every Grand Prix since 1950. Shown under
Analysis → Car → Reliability (a season, or one race with `?race=`) and, for every season, under History → Engines.

The analysis job `results.reliability` (`services/analysis/src/history/reliability.rs`) stores one row per car in
`analysis.reliability`; the API (`api/internal/history/reliability.go`) counts them.

```
GET /api/v1/seasons/{season}/reliability   one season by engine maker, team, race and part, with every season since 2018
GET /api/v1/history/reliability            every season since 1950, the five makers with the most starts, the longest runs
```

## What happened to a car

| Outcome | Meaning |
|---|---|
| `broke` | it stopped, or never started, because something on it failed |
| `crash` | an accident, a collision or damage from one |
| `other` | tyres and punctures, running out of fuel, the driver, a withdrawal |
| `no_cause` | it retired and the source gives no cause |
| `ran` | still running at the end, classified or too far behind to be; disqualified cars too |

Only `broke` counts as a breakdown. The share is breakdowns over starts.

- **Before the start.** A car that broke before the start counts as a start and a breakdown. One that did not start for
  another reason is left out.
- **Classified but stopped.** A car that stopped near the end and was still classified counts by its cause.
- **Shared cars** are one car, with the breakdown of whichever driver was in it.
- **Sprints** are not counted.

## Causes

From 2018 f1data's `config/retirements/retirements.csv` (F1DB, CC BY 4.0), because the results only say "Retired" from 2023;
before that the results' own status. `services/analysis/config/breakdown-parts.csv` gives every cause its group and the name
of the part shown:

| Group | Parts |
|---|---|
| `engine` | engine, turbo, hybrid system, ignition, injection, power loss |
| `systems` | cooling, oil, fuel system, electrical, throttle, exhaust |
| `drive` | gearbox, clutch, driveshaft, hydraulics |
| `chassis` | brakes, suspension, steering, wheels, wings, floor, handling, seat |
| `unnamed` | a failure whose part the source does not name |

`systems` stands apart because the source does not say whether the engine maker or the team was responsible. A cause missing
from the file is stored as `no_cause` and named when generating: add it to the file and generate again.

## Engine makers

The engine of each car as in the engine standings (f1data `config/engines/`), counted for the company that built it. A
maker's "1 in N starts" is all its starts over its `engine` failures.

A run without an engine failure is every start of every car with that engine over races in a row in which none of them had
one; the race that ends it is not part of it.

## Compared with other seasons

A season is "the most" or "the fewest since" the last earlier season with at least, or at most, its share. Nothing is said
when that season is under three seasons back.
