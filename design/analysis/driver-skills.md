# Driver skills

The car-only measurements need to know how much of a team's pace came from its drivers. Drivers are only ever compared
directly with their teammates, who drive the same car. So driver skill is estimated from teammate gaps, linked across the
grid by every driver who has had more than one teammate.

```mermaid
flowchart LR
    A(["Driver A"]) -- "teammates in 2019" --- B(["Driver B"]) -- "teammates in 2021" --- C(["Driver C"]) -- "teammates in 2024" --- D(["Driver D"])
    E(["Driver E"]) -- "teammates in 2021" --- F(["Driver F"])
```

A and D never shared a car, but the three gaps between them add up to one. E and F are linked to nobody else: who of the two is
quicker is known, how they stand against the others is not.

Every skill used for a weekend is estimated from comparisons made **before that weekend started**. A driver's later form never
reaches an earlier weekend.

## Teammate gaps

One table of teammate gaps from 1996, one row per team pair per session (Grand Prix, sprint, qualifying). The gap is
driver B minus driver A, in percent of lap time (drivers in id order). Percent, because a tenth of a second is more on a lap of 65
seconds than on one of 105.

**Qualifying.** The two drivers' best valid times in the furthest part of qualifying both took part in, preferring a dry one:
the comparable session in 1996-2005, Q2 or Q1 in 2006-2009 (Q3 then ran on race fuel), Q3, Q2 or Q1 from 2010. A time more than
5 % slower than its segment's median is not a competitive lap. Times before 2018 come from the official classification
(F1DB); from 2018 they are matched to the archived laps of their segment.

**Races from 2018.** From the team race pace of the race (see [team race pace](team-race-pace.md)): each driver's own pace and
its range. Sprints use their dry-tyre and wet-tyre laps separately.

**Races 1996-2017.** These seasons record lap times, lap numbers and pit-stop laps only. Crossing times are the running sum of
lap times. A lap counts unless it is lap 1, a stop lap or the lap after one, a neutral lap (the field's median lap more than
5 % slower than usual), or the car crossed the line 2 seconds or less behind another car. The fit is lap time = driver + a term
per lap number + a tyre-age slope, with up to two 3-sigma trims. A gap is kept only when the fit identifies the two drivers'
difference. It is the [race pace fit](team-race-pace.md#the-fit) without the compounds, which these seasons do not record.

**Conditions.** From 2018 a session is wet or mixed when any lap ran on intermediate or wet tyres. Before 2018 every race and
qualifying session carries a reviewed label (dry, wet or mixed, uncertain) kept in f1data's history config. Old wet or mixed
races and old races of uncertain weather train the race skill as wet observations, with the larger variance below.

**Availability.** From 2018 a gap exists from the end of its session's last lap. Before 2018 it exists from the day after the
race.

## The skill model

Two models with the same shape: race skill and qualifying skill.

For every driver and season a dry skill, for every driver one wet adjustment, and one effect per experience level shared by all
drivers. A teammate gap is modelled as

```math
g = (s_B + x_B) - (s_A + x_A) + \omega\,(w_B - w_A)
```

- $g$ is the gap, $s$ a driver's skill that season, $x$ the effect of their experience, $w$ their wet adjustment.
- $\omega$ is 1 for a wet or mixed session and 0 for a dry one.
- The car is not in the formula: both drove the same one, so it falls out of the difference. That is why only teammates are compared.

All terms are percent of lap time; lower is quicker. Experience is a driver's
Grand Prix starts before that race (every result from 1950; a withdrawal that never raced, or a driver excluded or injured
before the start, is not a start; a driver out on the first lap or disqualified after the race started), in four levels: 0-4, 5-19, 20-59, and 60 or more (the
reference, no effect). The experience effects are fitted with the skills from the same comparisons, so a newcomer's gap to an
experienced teammate is expected to be what newcomers have typically lost before, and a driver's skill at a weekend is their
season skill plus the effect of their experience at that weekend. The levels are a judgement: short at the beginning, where a driver
learns most, and long later.

Each gap has a measurement variance:

| Gap | Variance |
|---|---|
| Race from 2018 | $2.5 (\sigma_A^2 + \sigma_B^2) + 0.18^2$, with both drivers' stated range variances |
| Race 1996-2017, dry | $0.191 + 0.29^2$ |
| Race 1996-2017, wet, mixed or uncertain (a wet observation) | $0.191 + 0.97^2$ |
| Qualifying, dry | the square of the season's dry spread |
| Qualifying, wet or mixed | the square of the season's wet spread |

A gap counts by one over its variance, so an unsure one moves a skill less.

- **2.5 and 0.18** are measured on 2018 to 2025: teammates' gaps scatter around their level of the season 2.5 times as much as the
  ranges say, and by another 0.18 % from their form on the day.
- **0.191** is the usual variance of a race gap since 2018 when it is measured on laps in clear air alone, as these seasons are.
- **0.29 and 0.97** are how far a gap from lap times alone lies from the gap with tyres and fuel, on races since 2018 that can be
  measured both ways: 0.29 % in the dry, 0.97 % in the wet, where not knowing the tyres costs most.

The qualifying spreads start at 0.45 (dry) and 1.40 (wet) and are recalibrated at the end of every season: each qualifying
gap of the three seasons before is predicted from the comparisons available before its weekend, and the spread is set so the
predictions' stated uncertainty matches their actual errors, weighted towards the starting value when there are few gaps:

```math
\sigma^2 = \frac{n\,\sigma_{\text{measured}}^2 + 300\,\sigma_{\text{start}}^2}{n + 300}
```

With $n$ gaps the measured value counts $n$ times and the starting one 300 times, so 300 gaps, about a season and a half in the dry,
weigh as much as the start. In the wet, with few gaps, the spread stays close to it. The new spread applies from the next season's
first weekend; earlier weekends keep the spread they were computed with. The race model's variances stay fixed: its predictions
already match their errors.

Gentle priors keep the model well behaved:

- a driver's skill drifts between consecutive seasons by about 0.1 % per season;
- every season skill is pulled towards the average (0.5 % race, 0.375 % qualifying);
- every wet adjustment is pulled towards zero (0.25 %);
- every experience effect is pulled towards zero (0.5 %).

Written as one sum, the skills are the values that make this smallest:

```math
\sum_{\text{gaps}} \frac{(g - \hat g)^2}{\sigma_g^2}
+ \sum_{\text{seasons}} \frac{(s_y - s_{y-1})^2}{0.1^2}
+ \sum \frac{s^2}{L^2} + \sum \frac{w^2}{0.25^2} + \sum \frac{x^2}{0.5^2}
```

$\hat g$ is the gap the model expects, $L$ is 0.5 in the race and 0.375 in qualifying. The first part wants the skills to fit the gaps,
the others want them not to stray without a reason; a driver with many comparisons is ruled by the first, a driver with few by the
others.

- **Why a drift.** Without one a driver would have the same skill for a whole career; with a free skill each season, the link between
  the seasons, and with it between teammates of different years, would be lost. Across a gap of several seasons the allowed drift
  grows with the years.
- **Why a pull to the average.** Somebody who beats a teammate in three races is probably good, but not yet by all of that gap.
- **Where the values come from.** The drift and the pulls of skills and wet adjustments are those with which earlier gaps best predict
  the later ones of 2019 to 2021. The pull of the experience effects is a judgement: wide enough to let the comparisons decide.

With Gaussian priors one weighted least-squares solve gives the estimate, and its inverse gives the full joint uncertainty of
every skill.

## One fit per weekend

Each weekend has one race-skill fit and one qualifying-skill fit. The qualifying fit covers the weekend's qualifying entry
list: every driver in the qualifying classification, with or without a time. Every driver who starts the race takes part in
qualifying, so the race fit covers the same list (plus the race result's drivers, which only matters where old qualifying
records have gaps). Every driver in a list gets a current-season skill and a wet adjustment. Both fits use every comparison
available before the weekend started.

The car-only measurements take their drivers' numbers and joint uncertainty from these fits, and the stored skills are the
same numbers. A driver's shown skill and the skill that adjusted their car are the same.

The comparisons are those made before the weekend, but the entry list is the weekend's actual roster. The roster takes part
in the fit (every listed driver has a current-season skill pulled towards the average), so a corrected roster can move other
drivers' estimates slightly even when no comparison changed. The qualifying list is known on Saturday, so a race result never
changes a qualifying figure. A driver who set no qualifying time has no car-only qualifying figure.

## Stored skills

For every driver entered in every race since 1996, before that weekend: race and qualifying skill, wet adjustment, the
uncertainty of each, and the number of teammate comparisons behind them. A driver with no comparison yet has no prior
estimate: the model starts them at the average plus the effect of their experience level (a newcomer: what newcomers have
typically lost to experienced teammates), and that starting point is not presented as a measured skill.

## Drivers who never shared a team

Two drivers who never were teammates are compared through the chain of teammates linking them: the difference of their
skills and its uncertainty come from the same joint fit:

```math
\sigma_{A-D} = \sqrt{\sigma_A^2 + \sigma_D^2 - 2\,\sigma_{AD}}
```

$\sigma_{AD}$ is the error both skills share: whatever is wrong in a part of the network both stand on moves both, and does not
change who is ahead. When $\sigma_{A-D}$ is above 0.26 % of lap time (the weakest-linked tenth of the chains), the range shown uses it
widened 1.2 times, and the comparison is labelled as an estimate through the teammate chain. Such long chains miss a little more often
than they say: without the widening their 80 % range holds 72 %.

## Every driver-season (driver swap and comparison)

One more fit uses every comparison up to the latest race (sealed races left out) and gives every driver a skill in every
season they raced, with the joint covariance of all of them (`skills.full`, tables `full_skills`, `full_skill_cov`,
`full_skill_links`). The model, settings and experience levels are the weekend fit's, as of that race. It answers questions
that cross seasons: a driver of one year against a driver of another, and any driver-season in any car-season.

- **Comparing two driver-seasons**: the difference of their skills, with its 80 % range from the covariance (widened as above
  unless they were teammates that season). The chain shown is the shortest path of teammate pairings and a driver's own
  consecutive seasons linking them.
- **A driver in another car**: [Driver swap](driver-swap.md), with the skills as known at the end of the driver's season.
- **What a driver brings**: race and qualifying skill of that season and the wet adjustment (2018 on), and four figures against
  his own teammates race by race, 2018 on, at least three races each: tyre management (time lost per lap of tyre age on the
  same dry compound, weighted by the stints' spread of tyre age), starts (places gained on the first lap, pit-lane starts
  left out), overtaking (passes on track per race) and consistency (median of the lap-time scatter differences). Each is
  ranked among that season's drivers.

Skill is assumed to carry over to any car and year; how a driver suits one car more than another is not measured. Before 2018
race skill rests on race results and lap times without the tyre and fuel detail of later seasons.
