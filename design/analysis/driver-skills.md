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
qualifying session carries a reviewed label (dry, wet or mixed, uncertain) kept in f1data's history config. Old wet races do
not train skills; uncertain sessions never do.

**Availability.** From 2018 a gap exists from the end of its session's last lap. Before 2018 it exists from the day after the
race.

## The skill model

Two models with the same shape: race skill and qualifying skill.

For every driver and season a dry skill, and for every driver one wet adjustment. A teammate gap is modelled as

    gap = (skill_B - skill_A) + wet x (wet adjustment_B - wet adjustment_A)

where wet is 1 for a wet or mixed session. All terms are percent of lap time; lower is quicker.

Each gap has a measurement variance:

| Gap | Variance |
|---|---|
| Race from 2018 | 0.33 x (both drivers' stated range variances) + 0.36^2 |
| Race 1996-2017 | the pinned historical variance (calibration version) + 0.29^2 |
| Qualifying, dry | 0.45^2 |
| Qualifying, wet or mixed | 1.40^2 |

Three gentle priors keep the model well behaved:

- a driver's skill drifts between consecutive seasons by about 0.1 % per season;
- every season skill is pulled towards the average (0.5 % race, 0.375 % qualifying);
- every wet adjustment is pulled towards zero (0.25 %).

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
estimate: the model starts them at the average, and that starting point is not presented as a measured skill.

To my knowledge, this is the best way I've found to estimate it. Suggestions are welcome.
