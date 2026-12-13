# Other points systems

Every season's drivers' championship under the rules of every other era, each with its whole rulebook. Shown on a season's
page (History → Seasons → a season) and, as the list of titles that would change hands, on the Seasons list.

Computed by the API (`api/internal/history/pointsystems.go`) from the published results and standings.

```
GET /api/v1/seasons/{season}/points-systems   one season under every system, with the title rivals race by race
GET /api/v1/history/points-systems            every finished season's title that a system changes
```

## The systems

| System | Points | Results that count |
|---|---|---|
| 2010–today | 25-18-15-12-10-8-6-4-2-1 | every race |
| 2003–09 | 10-8-6-5-4-3-2-1 | every race |
| 1991–2002 | 10-6-4-3-2-1 | every race |
| 1961–90 | 9-6-4-3-2-1 | best 11 of 16 |
| 1950–59 | 8-6-4-3-2, 1 for the fastest lap | best 5 of 8 |

1960 had its own points (8-6-4-3-2-1) and is a system on its own page only.

The era a season belongs to is never re-scored: it is the published standings, so a season's own system always shows its
real champion.

## Applying a rulebook to another season

- **Results that count.** The number was set for the calendar of its time, so the same share of another calendar counts, to
  the nearest race: the best 10 of 16 for 1950–59, the best 17 of 24 for 1961–90. The rule of 1961–90 is the one of
  1981–90, that of 1950–59 the one of 1956–57.
- **Places.** Each finisher has the place he was paid for on the day, read off the points: a disqualified car's place can
  stay empty (Brazil 1983), and a car that could not score can hold a place or give it up.
- **Fastest lap.** One point under 1950–59, split between the drivers credited with it. None under the other systems.
- **Shared cars.** Their points are split under 1950–59 and worth nothing under every later system.
- **Shortened races.** A race paid at half points stays at half. Today's system pays its own points for the distance run:
  6-4-3-2-1 under a quarter, 13-10-8-6-5-4-3-2-1 under a half, 19-14-12-9-8-6-5-3-2-1 under three quarters. The five races
  and their distances are in `shortRaces`.
- **Double points** (the 2014 finale) and **sprints** belong to their own era and count in no other.
- **Exclusions** from a championship (1997) hold under every system.
- **Level on points:** more wins, then more second places, and so on.
