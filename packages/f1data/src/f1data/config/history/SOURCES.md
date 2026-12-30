# Historical conditions, reviews and constructor aliases

Reviewed conditions of every race and qualifying session from 1996 to 2017, and the constructor names of F1DB and Jolpica. Qualifying session formats and fuel are documented in [qualifying/formats.csv](../qualifying/formats.csv).

| file | rows | sha256 | made from (file: sha256) |
|---|---|---|---|
| race-conditions-1996-2017.csv | 395 | 1e46459f2434fa13 | dry_set_frozen_v2_1996_2017.csv: 9e875e3294b38e1c |
| race-conditions-1950-1995.csv | 570 | f2e162f698c3deae | the weather line of each race's Wikipedia article; Open-Meteo hourly rain; Jolpica and F1DB times |
| qualifying-conditions-1996-2017.csv | 763 | 9f6e9be20d96001c | quali_teammate_gaps_1996_2026_segment_conditions.csv: cf0d110957893fdb; quali_segment_overrides_1996_2017.csv: 712f2ab37756257a; quali_review_verdicts_1996_2017.csv: b862a23216e48f83; quali_review_verdicts_addendum_1996_2017.csv: d063638448b19847 |
| qualifying-review-verdicts-1996-2017.csv | 167 | 99fa8b8181afdd36 | quali_review_verdicts_1996_2017.csv: b862a23216e48f83; quali_review_verdicts_addendum_1996_2017.csv: d063638448b19847 |
| race-review-verdicts-1996-2017.csv | 147 | 136e173b8136487c | review_hist_verdicts.csv: eeee91b5060cf3ce |
| team-aliases-f1db-jolpica.csv | 47 | 062ad25879a9c862 | team_aliases_f1db_to_jolpica.csv: 9f17223dbe89fc09 |

For 1996–2017, ERA5 and the Wikipedia wet-word screen triggered review. The source-backed verdict determines whether a session is dry, wet or mixed, or uncertain.
For 1950–1995 a race is wet when the weather line of its article names rain, or when two measurements agree: at least 0.3 mm of rain
at the circuit between 11 and 17 h local time, and an average lap of the winner more than 4 % slower against the best qualifying lap
than usual in those years. On the reviewed races since 1996 the weather line finds 90 % of the wet races and calls 1 % of the dry
ones wet. `decided_by` says which of them decided. No qualifying session before 1996 has a label.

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

## result-corrections.csv, missing-results.csv, result-differences.csv

Reviewed race and sprint results, used by the analysis for every figure
([design](../../../../../../design/analysis/history.md#results)). Each line's `source` is the page that settles it: the race's
Wikipedia article, the official results on formula1.com, grandprix.com, oldracingcars.com or a race report of the time.

- `result-corrections.csv`: cars the results source has wrong. `was` is the place text the line was reviewed against; empty fields stay as they
  are. `R` is a retirement or a car not classified, `W` a car that did not start (as the official records count it: not there for the start that counted), `D` a disqualification, `-` a row that is another
  driver's.
- `missing-results.csv`: cars the results source lacks, such as the Formula 2 cars of the German Grands Prix of 1966 and 1969.
- `result-differences.csv`: where the results, after the two lists, differ from F1DB and are right.

## circuit-facts.csv

Every championship race's circuit facts from an F1DB CSV release, added by
`f1data f1db update`; the analysis stops when a race date here is not the results source's.
