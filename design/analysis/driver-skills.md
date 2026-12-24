# Driver skills

The car-only measurements need to know how much of a team's pace came from its drivers. Drivers are only ever compared
directly with their teammates, who drive the same car. So driver skill is estimated from teammate gaps, linked across the
grid by every driver who has had more than one teammate.

Every skill used for a weekend is estimated from comparisons made **before that weekend started**. A driver's later form never
reaches an earlier weekend.

## Teammate gaps

One table of teammate gaps from 1996, one row per team pair per session (Grand Prix, sprint, qualifying). The gap is
driver B minus driver A, in percent of lap time (drivers in id order).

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
difference.

**Conditions.** From 2018 a session is wet or mixed when any lap ran on intermediate or wet tyres. Before 2018 every race and
qualifying session carries a reviewed label (dry, wet or mixed, uncertain) kept in f1data's history config. Old wet or mixed
races and old races of uncertain weather train the race skill as wet observations, with the larger variance below.

**Availability.** From 2018 a gap exists from the end of its session's last lap. Before 2018 it exists from the day after the
race.

## The skill model

Two models with the same shape: race skill and qualifying skill.

For every driver and season a dry skill, for every driver one wet adjustment, and one effect per experience level shared by all
drivers. A teammate gap is modelled as

    gap = (skill_B + experience_B - skill_A - experience_A) + wet x (wet adjustment_B - wet adjustment_A)

where wet is 1 for a wet or mixed session. All terms are percent of lap time; lower is quicker. Experience is a driver's
Grand Prix starts before that race (every result from 1950; a withdrawal that never raced, or a driver excluded or injured
before the start, is not a start; a driver out on the first lap or disqualified after the race started), in four levels: 0-4, 5-19, 20-59, and 60 or more (the
reference, no effect). The experience effects are fitted with the skills from the same comparisons, so a newcomer's gap to an
experienced teammate is expected to be what newcomers have typically lost before, and a driver's skill at a weekend is their
season skill plus the effect of their experience at that weekend.

Each gap has a measurement variance:

| Gap | Variance |
|---|---|
| Race from 2018 | 0.33 x (both drivers' stated range variances) + 0.36^2 |
| Race 1996-2017, dry | the pinned historical variance + 0.29^2 |
| Race 1996-2017, wet, mixed or uncertain (a wet observation) | the pinned historical variance + 0.97^2 |
| Qualifying, dry | the season's pinned dry spread^2 |
| Qualifying, wet or mixed | the season's pinned wet spread^2 |

The qualifying spreads start at 0.45 (dry) and 1.40 (wet) and are recalibrated at the end of every season: each qualifying
gap of the three seasons before is predicted from the comparisons available before its weekend, and the spread is set so the
predictions' stated uncertainty matches their actual errors, weighted towards the starting value when there are few gaps
(300 gaps weigh as much as the starting value). The new spread applies from the next season's first weekend; earlier weekends
keep the spread they were computed with. The race model's variances stay fixed: its predictions already match their errors.

Three gentle priors keep the model well behaved:

- a driver's skill drifts between consecutive seasons by about 0.1 % per season;
- every season skill is pulled towards the average (0.5 % race, 0.375 % qualifying);
- every wet adjustment is pulled towards zero (0.25 %);
- every experience effect is pulled towards zero (0.5 %).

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
skills and its uncertainty come from the same joint fit. When the stated SD of that difference is above 0.26 % of lap time
(the weakest-linked chains), the range shown uses the SD widened 1.2x (`skills::chain_comparison_sd`), and the comparison
is labelled as an estimate through the teammate chain.

## Every driver-season (driver swap and comparison)

One more fit uses every comparison up to the latest race (sealed races left out) and gives every driver a skill in every
season they raced, with the joint covariance of all of them (`skills.full`, tables `full_skills`, `full_skill_cov`,
`full_skill_links`). The model, settings and experience levels are the weekend fit's, as of that race. It answers questions
that cross seasons: a driver of one year against a driver of another, and any driver-season in any car-season.

- **Comparing two driver-seasons**: the difference of their skills, with its 80 % range from the covariance (widened as above
  unless they were teammates that season). The chain shown is the shortest path of teammate pairings and a driver's own
  consecutive seasons linking them.
- **A driver in another car**: the car's pace with its drivers taken out (as the car-only pace: each measured driver's gap
  minus his skill and wet share × wet adjustment, combined with weights 1 / (skill variance + race-day noise), the season's
  pinned spreads in `full_skill_noise`), plus the driver's skill and the car's wet share × his wet adjustment. Over a season:
  the median over the replaced driver's races in that car (at least three measured), with the standard error of that median
  (1.2533 × SD / √n) added to the skill uncertainty; or one race, only one the replaced driver started in that car (the
  exchanged driver's car is the one he started that race in). Within one season the replaced driver takes the other's car
  (the same figure for his car). The other drivers keep their measured pace, and the place in the pace order follows; the
  chance of each place is read from the normal range against the others' measured values. The replaced driver put back in his
  own car shows his measured pace.
- **Every driver in every car**: the same, the car's lead driver (the most measured sessions in it; with pace at the race, in
  one-race mode) replaced; a driver's own car shows his measured pace.
- **What a driver brings**: race and qualifying skill of that season and the wet adjustment (2018 on), and four figures against
  his own teammates race by race, 2018 on, at least three races each: tyre management (time lost per lap of tyre age on the
  same dry compound, weighted by the stints' spread of tyre age), starts (places gained on the first lap, pit-lane starts
  left out), overtaking (passes on track per race) and consistency (median of the lap-time scatter differences). Each is
  ranked among that season's drivers.

Skill is assumed to carry over to any car and year; how a driver suits one car more than another is not measured. Before 2018
race skill rests on race results and lap times without the tyre and fuel detail of later seasons. Finishing positions,
points and the championship of a swapped driver need the races simulated with him in the car; they are not produced here.

**Replay inputs.** `manage swap-inputs <season>` writes one season's inputs for simulating the races with a swapped driver
(`driver-swap-inputs/1`, deterministic, fingerprinted): every race's seats and measured gaps, each car's figure without its
drivers with its fit coefficients and race-day variance (the season median without its drivers where no driver of the car
was measured there), the season's driver-season skills and wet adjustments with their covariance, and a race-qualifying
cross covariance per driver-season. The two fits are separate, so the cross covariance is approximated: the correlation of
true race and qualifying skill is estimated from teammate differences (observed correlation divided by the square root of
the two reliabilities, each = observed variance / (observed variance + mean error variance)), and each driver-season's
correlation is that of the joint posterior of a bivariate normal prior with that correlation and each fit's own data
precision (posterior precision less the prior's).

With `--fit` the skills are those known before one weekend (`analysis skills-before --event <event>`), equal to the ones published for
that weekend. A real change of seats can then be simulated without knowing its result. A driver who changed cars from that weekend
on does not count in the figure of the new car: their own laps in it would give the answer away.
