# Historical conditions, reviews and constructor aliases

Curated from docs/analysis-research/driver-graph for F21 step 1a on 2026-12-05.
The research copies remain the Rust parity reference. Qualifying session formats and fuel are documented in [qualifying/formats.csv](../qualifying/formats.csv).

| file | rows | sha256 | from (research file: sha256) |
|---|---|---|---|
| race-conditions-1996-2017.csv | 395 | 1e46459f2434fa13 | dry_set_frozen_v2_1996_2017.csv: 9e875e3294b38e1c |
| qualifying-conditions-1996-2017.csv | 763 | 9f6e9be20d96001c | quali_teammate_gaps_1996_2026_segment_conditions.csv: cf0d110957893fdb; quali_segment_overrides_1996_2017.csv: 712f2ab37756257a; quali_review_verdicts_1996_2017.csv: b862a23216e48f83; quali_review_verdicts_addendum_1996_2017.csv: d063638448b19847 |
| qualifying-review-verdicts-1996-2017.csv | 167 | 99fa8b8181afdd36 | quali_review_verdicts_1996_2017.csv: b862a23216e48f83; quali_review_verdicts_addendum_1996_2017.csv: d063638448b19847 |
| race-review-verdicts-1996-2017.csv | 147 | 136e173b8136487c | review_hist_verdicts.csv: eeee91b5060cf3ce |
| team-aliases-f1db-jolpica.csv | 47 | 062ad25879a9c862 | team_aliases_f1db_to_jolpica.csv: 9f17223dbe89fc09 |

For 1996–2017, ERA5 and the Wikipedia wet-word screen triggered review. The source-backed verdict determines whether a session is dry, wet or mixed, or uncertain.
The skill fit uses the vetted dry sessions from this period.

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

## circuit-facts.csv

Every championship race's circuit facts from an F1DB CSV release, written by the analysis service's
`tools/circuit_facts.py`; the analysis stops when a race date here is not the results source's.
