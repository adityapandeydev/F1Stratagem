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

Before 1996 there are no lap times and no published driver skills; asking for either is refused.

## Who is a rookie

A driver in the first season with 8 starts or more, with fewer than 8 starts before it. A start is a start as in
[driver skills](driver-skills.md). A driver with 8 or more before the first full season is listed as left out.

The season's Grands Prix are numbered on from the starts before it, so a number is the Grand Prix of the driver's career. A
Grand Prix counts when the driver started it or has a qualifying gap there.

## The gap

Percent of lap time, plus = the rookie is slower.

- **From 1996** the unified teammate table ([driver skills](driver-skills.md)): main qualifying (the first session in
  2003-2005) and the race.
- **1980-1995** each driver's best qualifying time of the weekend (f1data's `qualifying_times_early`) against the drivers of the
  same entrant and constructor.
- **Two teammates** at one Grand Prix: the mean of the counted gaps.
- **Against the average driver**: the gap plus the teammate's skill that season from the full skill fit. That fit uses every
  season, so a later season can move an earlier figure slightly.

A gap is counted when the session was dry and the two were no more than 5 % apart. The others are stored and drawn with their
reason (`wet`, `unclear`, `apart`). There is no weather record before 1996: every session counts.

## Figures of a rookie

From 8 counted qualifying sessions or 5 races.

| Figure | How |
|---|---|
| Season | median of the counted gaps |
| First five, and after | medians of the gaps at Grands Prix 1-5 and from 6, each from three or more |
| Line | at each Grand Prix a straight line fitted to the gaps around it: Gaussian weights 2.5 Grands Prix wide, a unit ridge on the slope, and three rounds that weigh down gaps far from the line |

**Ranges (80 %).** The scatter `s` is 1.4826 x the median distance of all gaps from their own rookie's median, per period,
session and basis. The standard error of a median of `n` gaps is `1.2533 s / sqrt(n)`. The season's range adds the uncertainty
of the teammate's skill; the change's range combines the two parts. A rookie "clearly gained" or "clearly fell back" when the
change is larger than its range; about one in ten passes by chance in each direction.

## The typical rookie

- **The curve**: at Grands Prix 1 to 20 the median and quartiles over the rookies, each with the mean gap of that Grand Prix and
  its neighbours.
- **The three stages**: Grands Prix 1-3 (mean), 4-12 and from 13 (medians), the median over the rookies measured in all three, so
  the change is not caused by slower drivers losing their seat. None under ten rookies.
- **The gain**: the median of those rookies' own change from the first stage to the last, with its 80 % range by rank
  (`n/2 -+ 1.2816 sqrt(n)/2`). The page claims a gain only when the whole range is one. It is not the difference of the two stage
  medians, which are over the same rookies but not the same middle rookie.
