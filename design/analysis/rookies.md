# Rookies

Every driver's first season from 1980, Grand Prix by Grand Prix, against the teammate in the same car or against an average
driver, and what the typical rookie gains over it. Shown under Analysis → Drivers → Rookies.

The analysis job `skills.rookies` (`services/analysis/src/rookies.rs`) writes one output as of the latest race into
`analysis.rookie_seasons`, `rookie_gaps`, `rookie_figures`, `rookie_curves` and `rookie_stages`. The API
(`api/internal/analysis/rookies.go`) adds names:

```
GET /api/v1/rookies?from=1996|1980&session=qualifying|race&against=average|teammate
```

| Debut | Sessions | Against |
|---|---|---|
| from 1996 | qualifying and race | the average driver or the teammate |
| 1980-1995 | qualifying | the teammate |

Before 1996 there are no lap times and only the plain gap is shown; asking for either is refused.

## Who is a rookie

A driver in the first season with 8 starts or more, with fewer than 8 starts before it. A start is a start as in
[driver skills](driver-skills.md). A driver with 8 or more before the first full season is listed as left out. Eight is a judgement:
fewer do not show how a season develops, and somebody who already has them is no longer new.

The season's Grands Prix are numbered on from the starts before it, so a number is the Grand Prix of the driver's career. A
Grand Prix counts when the driver started it or has a qualifying gap there.

## The gap

Percent of lap time, plus = the rookie is slower.

- **From 1996** the unified teammate table ([driver skills](driver-skills.md)): main qualifying (the first session in
  2003-2005) and the race.
- **1980-1995** each driver's best qualifying time of the weekend (f1data's `qualifying_times_early`) against the drivers of the
  same entrant and constructor.
- **Two teammates** at one Grand Prix: the mean of the counted gaps.
- **Against the average driver**: the gap plus the teammate's [skill](driver-skills.md#the-skill) against the average driver of that season, as the whole career shows it.
  A later season can therefore move an earlier figure slightly.

A gap is counted when the session was dry and the two were no more than 5 % apart. The others are stored and drawn with their
reason (`wet`, `unclear`, `apart`). There is no weather record before 1996: every session counts. In the wet a gap says as much of the
track as of the drivers, and more than 5 % is a car in trouble, not a pace.

## Figures of a rookie

From 8 counted qualifying sessions or 5 races.

| Figure | How |
|---|---|
| Season | median of the counted gaps |
| First five, and after | medians of the gaps at Grands Prix 1-5 and from 6, each from three or more |
| Line | at each Grand Prix a straight line fitted to the gaps around it: Gaussian weights 2.5 Grands Prix wide, a unit ridge on the slope, and three rounds that weigh down gaps far from the line |

Medians, because a season holds a few laps that went wrong, and they would move a mean. The line weighs a Grand Prix by its distance:

```math
w = e^{-\frac{1}{2}\left(\frac{n - x}{2.5}\right)^2}
```

for Grand Prix $n$ seen from Grand Prix $x$: the one before counts 0.92, the fifth before 0.14. The width of 2.5 is a judgement: narrower,
the line follows single weekends; wider, it no longer shows when somebody improved.

**Ranges (80 %).** The scatter $s$ is $1.4826 \times$ the median distance of all gaps from their own rookie's median, per period,
session and basis; the factor turns a median distance into a standard deviation. The standard error of a median of $n$ gaps is

```math
\text{error} = 1.2533\,\frac{s}{\sqrt{n}}
```

It shrinks with the root of the number of gaps, as for a mean; $1.2533 = \sqrt{\pi/2}$ is what a median is less exact than a mean when
the gaps are normally spread. The season's range adds the uncertainty of the teammate's skill; the change's range combines the two
parts. A rookie "clearly gained" or "clearly fell back" when the change is larger than its range; about one in ten passes by chance in
each direction.

## The typical rookie

- **The curve**: at Grands Prix 1 to 20 the median and quartiles over the rookies, each with the mean gap of that Grand Prix and
  its neighbours.
- **The three stages**: Grands Prix 1-3 (mean), 4-12 and from 13 (medians), the median over the rookies measured in all three, so
  the change is not caused by slower drivers losing their seat. None under ten rookies.
- **The gain**: the median of those rookies' own change from the first stage to the last, with its 80 % range by rank: the changes in
  order, from place

  ```math
  \frac{n}{2} - 1.2816\,\frac{\sqrt{n}}{2} \quad\text{to}\quad \frac{n}{2} + 1.2816\,\frac{\sqrt{n}}{2}
  ```

  Every rookie's change lies above or below the true middle like a coin toss, so $n/2$ of them are expected below it, give or take
  $\sqrt{n}/2$; 1.2816 of these steps either way hold 80 %. No shape of the changes is assumed. The page claims a gain only when the
  whole range is one. It is not the difference of the two stage medians, which are over the same rookies but not the same middle rookie.
