# Engines

The engine of every car in every Grand Prix and sprint from 1950. The analysis service reads both
files at build time for its tables by engine.

## Files

- `engines.csv`: `season,constructor,driver,from_round,to_round,engine`, one row per team and season, keyed by
  the results source's constructor id.
  - A row with no rounds covers the whole season.
  - A row with rounds covers those rounds, for example a team that changed engine mid-season.
  - A row with a driver covers only that driver's car in those rounds, for example where a team's cars ran
    different engines.
  - A lookup takes the most specific row: driver and round first, then team and round, then the team's
    season row.
- `engine-builders.csv`: `engine,builder,note`, for engines entered under another company's name. The builder is
  the company whose engine design it was: TAG Heuer is a Renault, Petronas a Ferrari, RBPT and Honda RBPT
  Hondas. An engine not listed is its own builder.

## Source

- **Per-car engines:** F1DB release v2026.22.0, the race and sprint results with an engine per car
  (https://github.com/f1db/f1db, CC BY 4.0). Release archive SHA-256
  `f859964cb068a204944d6643096a8f6317c8c58b79c6a1df843d0891dc19d4ff`.
- **Sealed rows:** the 2026 rounds after round 20 were dropped from the release without being read.
- **Linking to our results:** each F1DB result was linked to a classified car in the results source by season,
  round, car number and driver name, which covered 26,230 of 26,313 Grand Prix rows and all 612 sprint rows.
- **Withdrawn entries:** the remaining 83 rows are all entries that were withdrawn, and none of them scored
  points. Each one takes the engine its team ran that season, or the driver's own entry where F1DB's entry
  list covers that round.
- **Teams with only withdrawn entries:** nine team-seasons consist only of withdrawn entries. Their engines
  come from the team's season entry.
- **Gaps:** two more rows fill gaps in a team's round ranges (Emeryson 1961, ATS 1963 round 4).

## Checks

- Where the results source's team name carries an engine (Cooper-Climax, Brabham-Repco and so on), 104
  team-seasons were compared with it. Four differences are the chassis maker's name, not an engine
  (Arzani-Volpini, Tec-Mec, Pratt & Whitney). The other four are single cars where the per-car record is the
  more precise one:
  - Cooper at the 1959 United States GP: Climax.
  - Pete Lovely's Cooper at the 1960 United States GP: Ferrari.
  - Gurney's Eagle at the 1967 Mexican GP: Weslake.
  - Cooper at the 1968 South African GP: Maserati.
- The 49 team-seasons with a mid-season change or mixed engines were checked against each season's entry
  table on Wikipedia. One case was decided against F1DB because two other sources agree: Pedro Rodriguez,
  Lotus, 1966 Mexican GP, BRM (F1DB has Climax). That car scored no points.
- The rebadged engines were checked the same way. Arrows' 1998-99 V10 is listed as Arrows' own: Arrows built
  it after buying Hart.

## Updating

- **Corrections:** when a source shows a value is wrong, change the row and note the case here. The analysis
  tables of that season are rebuilt on the next generate.
- **New seasons:** add the season's rows before its first race.
