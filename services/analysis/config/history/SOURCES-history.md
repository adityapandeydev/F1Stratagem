# Frozen driver-graph analysis settings

Copied from docs/analysis-research/driver-graph for F21 step 1a on 2026-12-05.

Historical conditions, review verdicts, and constructor aliases have their provenance in the [f1data history config](../../../../packages/f1data/src/f1data/config/history/SOURCES.md).

| file | rows | sha256 | from (research file: sha256) |
|---|---|---|---|
| driver-graph-settings.json | - | 6e88f2cd6f724d0a | e18_results.json: 19ae78398b97473a; PLAN.md / RESULTS.md (D13, D14, E16-E19) |

## pole-starters.csv

Events where every driver of the shared pole car carries grid 1 in the results source (1950s, 1964-09). The driver who
started the car is taken from F1DB v2026.22.0 `f1db-races-starting-grid-positions.csv` (position 1). The stats job stops
if a new event has several drivers on grid 1 and no row here.

## fastest-laps-1950-2003.csv

The fastest lap of every race before 2004 (713 races, 730 rows: a tie credits every driver who set it, e.g. seven at
the 1954 British GP), from F1DB v2026.22.0 `f1db-races-fastest-laps.csv` (position 1; CC BY 4.0). F1DB drivers are
matched to our driver ids within each race by surname (then given name, then car number). `car_number` is F1DB's car
when the driver has that car in our results, else empty (the driver's only car is credited). The same matching on
2004-2025 agrees with the results source's own fastest laps in all 455 races.
