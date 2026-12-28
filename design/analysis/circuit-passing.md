# Overtaking by circuit

How many passes there are at each circuit, which circuits are harder or easier to pass at than most, and whether there is
more overtaking than the season before. Shown in Analysis → Overtaking, for a season or one race, from 2018 (the first
season with lap data).

Computed by the API (`api/internal/analysis/circuitpassing.go`) from stored measurements: the passes of every grand prix
and the turns they were placed at.

```
GET /api/v1/seasons/{season}/circuit-passing            the season's circuits, with every race there since 2018
GET /api/v1/seasons/{season}/circuit-passing?as_of=KEY  the same with the races up to that one only
```

## What counts

A pass is a position change on track between the ends of two laps, both cars running, neither stopping, the lap green.
Lap 1 is the start and is not counted. Passes on a restart after a safety car or a red flag are: how often a circuit brings
those out is part of what it is. Grands prix only, and a race stopped within ten laps is left out.

A car passed five times or more on one lap dropped back (a spin, a problem, a bad restart). Its passes count like every other;
the card of that circuit or race names the car, the lap and the turn where at least half of them were made.

A race is marked for rain when at least a tenth of its laps were on intermediates or wets. The mark changes no figure.

## Against the season before

The mean passes per race at the circuits raced in both seasons, so a change of calendar does not count as a change in the
racing. Two races at one circuit in a season count as their mean. The figure says that there was more or less passing, not
why.

## Harder or easier than most

```math
\ln(\text{passes} + 3) = \text{season} + \text{circuit} + \text{race}
```

- **Why a logarithm.** The step from 10 to 20 passes then counts about as much as the one from 50 to 100. Without it a few races with
  very many passes would decide everything.
- **Why 3 is added.** A race without a single pass has no logarithm, and between 0 and 2 passes there is hardly a difference. The value
  is a judgement.
- **Why the season.** Cars and tyres change; a circuit is judged against the other races of the same year.

The circuits are draws from a normal distribution and both variances are estimated from the races (`passLevels`), so a
circuit with few races is drawn towards the average:

```math
\text{level} = \bar d \cdot \frac{v_c}{v_c + v_r / n}
```

$\bar d$ is how far its $n$ races lie from their seasons on average, $v_c$ the variance between circuits and $v_r$ the one between races
at the same circuit. As the figures stand at the end of 2026, one race keeps a third of its difference, three races 0.6 of it and eight
races 0.8. The level is taken against the median circuit: one circuit like Monaco must not make all the ordinary ones look easy.

| Group | Rule |
|---|---|
| Harder than most | the 80 % range of its level is below the median circuit |
| Easier than most | the 80 % range is above it |
| No clear difference | the range covers it |
| Too few races to say | fewer than three races since 2018 |

The page also gives the share of the difference between races that comes from the circuit. It is about a third: the rest is
the day, so the circuits are grouped and every race is drawn, rather than ranked one by one.

A circuit keeps its races when its layout changes. The shares by turn add up races on the same layout only.
