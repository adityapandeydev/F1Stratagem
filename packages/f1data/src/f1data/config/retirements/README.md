# Retirement causes

`retirements.csv`: why each car stopped in a race or sprint from 2018 (one row per car with a cause: retirements,
did not start, disqualifications). From F1DB (`races-race-results`, `races-sprint-race-results`,
column `reasonRetired`; CC BY 4.0). The timing feed only says "Retired" from 2022, so the analysis job
`races.events` takes the cause from here and falls back to the timing feed's status. New races: `f1data f1db
update` adds the rows of the newest release and leaves the ones here, some corrected by hand, as they are.

Reviewed corrections in race-reviews.json apply to both normalized race result tables.
The original provider files remain unchanged. A numbered classification can coexist with
a stop. W with Did not start denotes a DNS. A team withdrawal after starting is R.
The cause column preserves part-level detail, including failures before a start.
The French GP 2019 car 8 is recorded as Withdrew and Mexico 2023 car 14 as Damage
from the accounts linked in race-reviews.json. The corresponding broad causes and
evidence for unclassified starters are in race-incident-labels.json.

`lone-crashes.csv`: the races from 2018 that ended in a crash or spin without another car, with what caused it.
`own_mistake` is `yes` only when the driver or the team said so or the reports leave no doubt; a failure of the car, a
puncture, debris, a touch by another car or a cause nobody named is `no`. `source` is the page that says it. Six plain
fields a line, no quotes and no commas inside a field. The driver ratings read it: a crash that is not in the list is
never held against a driver, so add a row when the cause of a new one is known. Collisions are not listed here: race
control and the stewards decide those (`collision_decisions` in the reference tables).
