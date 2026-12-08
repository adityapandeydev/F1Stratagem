# Retirement causes

`retirements.csv`: why each car stopped in a race or sprint from 2018 (one row per car with a cause: retirements,
did not start, disqualifications). Built once from F1DB v2026.22.0 (`races-race-results`, `races-sprint-race-results`,
column `reasonRetired`; CC BY 4.0). The timing feed only says "Retired" from 2022, so the analysis job
`races.events` takes the cause from here and falls back to the timing feed's status. New races: add rows from the
next F1DB release.
