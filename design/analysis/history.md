# History

Every championship race since 1950: results, the standings after each round under that season's own rules, what every driver,
constructor, engine and nation had done by then, and the circuits. These tables feed the Championship and History sections.

```mermaid
flowchart LR
    results["Results, qualifying, sprints"] --> standings["Standings after every event"]
    rules["Scoring rules by season<br/>penalties"] --> standings
    results --> stats["Statistics after every event"]
    standings --> stats
    results --> groups["Tables by engine and nation"]
    engines["Engine of every car"] --> groups
    results --> h2h["Teammate head-to-heads"]
    facts["Circuit facts"] --> circuits["Circuits"]
```

| From | Data |
|---|---|
| 1950 | Race results, drivers' standings, fastest laps, circuits |
| 1958 | Constructors' standings (the title did not exist before) |
| 1994 | Qualifying classifications |
| 2021 | Sprints |

## Standings

Standings are computed after every event from the results, with the rules of that season:

- how many results count: all, the best N, or the best N of each half of the season;
- only a constructor's best-placed car scoring, where that was the rule;
- the constructors' own points scale, where it differed;
- shared cars, and races that did not count;
- exclusions and deductions, from the round after which they were decided.

Ties are broken by countback; a full tie is shown as a shared position. A team that entered under two names in one season keeps its
two entries.

`analysis standings-check` compares every season's final table with the results source. Where they differ, a note records the
difference and the sources that confirm ours, and the season's page shows it.

**Engines and nations.** There is no official championship for either.

| Table | Counts |
|---|---|
| Engines | Every point awarded for a car in a Grand Prix or sprint, added to the engine it used. Grouped as entered (TAG Heuer) or by the company that built it (Renault) |
| Nations | The drivers' championship points of each nationality's drivers |

## Statistics

After every event, one row for each participant with the event, the season to date and the career to date. Anyone's figures as of a race
are their latest row at or before it.

| Figure | Rule |
|---|---|
| Start | A Grand Prix row that is not a withdrawal. A driver who shared several cars in one race has one start, with the best result |
| Pole | The car that started from grid position 1. On the 2022 sprint weekends, the fastest qualifier |
| Fastest lap | The results source from 2004, F1DB before. Ties are credited to each driver |
| Points | As awarded at each race and sprint, before dropped results |
| Titles and runner-up places | Credited at the season's finale |
| Averages | Classified finishes; grid slots without pit-lane starts; qualifying positions; places gained |

Constructors, engines and nations are counted over every car of theirs.

## Teammate head-to-heads

Every pair of drivers who started for one constructor, at every race.

- **Qualifying:** the better qualifying position; without a classification, the better grid slot.
- **Race:** the better finish, when both were classified. Otherwise the pair is undecided, with the reason.

## Circuits

Every race carries its circuit facts: layout, type (street, road, permanent), direction, length, turns, laps and distance, from F1DB. From
2018 the layout and its numbered turns come from the archive's own layout register, so a changed track is a new layout.

A circuit's page shows its map, how its layout changed, every race held there and who was best at it.

## Grid penalties

`results.grid_penalties` holds every grid penalty of a Grand Prix or sprint from 2018: the places, the back of the grid or the pit
lane, the reason, and whose it is. Parts, settings and work on the car are the **car's**: any driver in it would have had the
penalty. An offence is the **driver's**.

- From 2019 the stewards' documents say it: the fact of each decision is sorted by its words. One that fits neither stops the job.
- 2018 comes from f1data's `config/penalties/grid-penalties-2018.csv`, with a source per row.
- A decision replaced by a later one is left out, and so is the penalty of a driver who did not race that weekend.

## Other points systems and reliability

- [Other points systems](../points-systems.md): every season's title under the rules of every era.
- [Reliability](../reliability.md): what broke, how often, and whose engine.
