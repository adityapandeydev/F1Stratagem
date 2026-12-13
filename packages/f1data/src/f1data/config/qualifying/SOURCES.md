# Qualifying

Qualifying times of every driver at every Grand Prix from 1996, built by `f1data f1db tables` into
`external/f1db/tables/qualifying_times.parquet` from a pinned F1DB release (v2025.24.2, the last
before 2026; https://github.com/f1db/f1db, CC BY 4.0) next to the results source's (Jolpica) own
times. Jolpica holds times for only 7, 10, 7, 3, 4, 1 and 2 events of 1996-2002; F1DB for every one.

Before 1996, `external/f1db/tables/qualifying_times_early.parquet` holds one time per driver and Grand Prix of
1950-1995: the best qualifying time of the weekend as F1DB records it (the official classification time). It has
no second source to check against and no fuel or session detail; each row names the car's entrant that round (F1DB's
season entries), so works and privately entered cars of one constructor can be told apart; the Indianapolis 500 (1950-1960) is left out.

## Files

- `formats.csv`: `season_from,season_to,round_from,round_to,session,segment,fuel,basis,eligible,source`.
  The qualifying format of every season, session and segment: on what fuel it ran, whether a source
  states that (`stated`) or it is taken from the rules of the time (`assumed`), and whether teammates'
  times in it can be compared (`eligible`: low or free fuel only). Teammates are compared only within
  the same session or segment.
- `resolutions.csv`: the 42 times (1996-2017) where the two sources differ in the same session or
  segment, each settled by a third source: the value chosen, the basis (`third source`, `official and
  second source`, `ambiguous`) and the source. An ambiguous one keeps both values and no value to use.

## Table

One row per driver, event, session and segment: both sources' values (`f1db_ms`, `results_source_ms`),
the value to use (`time_ms`), the check (`agree`, `f1db only`, `settled: ...`, `differ`), the fuel and
its basis, and `comparable` (eligible session, a value to use, a known driver). Drivers are the results
source's ids, matched by date of birth and family name. The 2003-2004 main table repeats the grid
session and is left out. Sealed rounds are dropped by event before any row is used.

## Checks and open points

- Same-segment, same-driver agreement 1996-2025: 19,876 times equal within 1 ms; 2,726 only in F1DB.
- Third sources: mostly the Wikipedia race article (not independent of the databases in every case);
  formula1.com's archive and a second site for 4 (Sato 2007, Perez 2013, Vettel 2014, Button 2015).
  Two were laps deleted by the stewards (Hakkinen 2001, Villeneuve 2006): the official time is used.
  Bruni 2004 (grid session) stays ambiguous.
- From 2018 the analysis takes qualifying from the FastF1 sessions; 9 F1DB/Jolpica differences there
  are kept as `differ` with no value to use.
- Times only the results source holds (13; e.g. both Toyotas at Australia 2009, whose qualifying times
  were excluded) are kept as `results source only` and not used unless a resolution chooses them.
- A resolution applies only while both sources still hold the times it reviewed; a changed pair is
  flagged `review: the reviewed times changed` and not used until it is reviewed again.
- Fuel not stated by the sources read (marked `assumed`): 1996-2002, the first session of 2003 and
  2004, Q1 and Q2 of 2006-2009. A fit can be tested with and without the assumed sessions.
- 2005 rounds 7-19 (one lap on race fuel) and Q3 of 2006-2009 are not comparable.

## Updating

`f1data f1db download --release <tag>` then `f1data f1db tables --release <tag>`. While 2026 rounds
21-23 are sealed only releases in `f1db.ALLOWED_RELEASES` (none holds any 2026 race) can be downloaded.

## Pit stops (same release)

`external/f1db/tables/pit_stops.parquet`: every stop F1DB records from 1996 (lap, pit-lane time) with
its source, next to the results source's record (which starts in 2011); `pit_stop_events.parquet`: one
row per Grand Prix with where its stops come from. 1996-2017: 394 of 395 Grands Prix have stops; Italy
1997 has none (`coverage = none`: a driver's missing stop there is unknown, not proof he stayed out).
2011-2025: 12,138 stops agree on lap and time, 53 only in the results source, 8 only in F1DB, 1 differs
in time, none in lap. F1DB does not state where its pre-2011 stops come from. How a recorded stop maps
to the in-lap and out-lap is checked on modern races before it is used for older ones.
