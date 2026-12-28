# Champions and eras

Measurements that compare whole careers and seasons from 1950 on. They answer five questions:

| Question | Job | Page |
|---|---|---|
| How good was each champion's car? | `champions.cars` | Champions |
| How hard was the title to win? | `champions.cars` | Champions |
| Who were the fastest drivers of all? | `drivers.fastest` | Across eras |
| When in a career are drivers at their best? | `drivers.careers` | Across eras, a driver's page |
| Which teammates were level, and which one-sided? | `teammates.pairs` | Across eras |

They are computed as of the latest race, so a new race can move an old figure slightly. The pages say so.

```mermaid
flowchart LR
    gaps["Teammate gaps"] --> skill["Skill before each weekend"]
    times["Qualifying times 1950 on<br/>Race pace 1996 on"] --> carpace["Each car's pace<br/>with the drivers out"]
    skill --> carpace --> season["Season figure of every car"] --> champ["Champions and their cars"]
    season --> odds["Title chances"]
    gaps --> steps["Spread between drivers<br/>per era"] --> fastest["Fastest drivers"] --> careers["Careers"]
    gaps --> pairs["Teammate pairs"]
```

## Champions and their cars

Every season's cars in qualifying (from 1950) and in the race (from 1996), on two bases: **car only**, with the drivers taken out,
and **team pace**, as driven.

### One Grand Prix

A driver's skill is the one known before that weekend, from earlier teammate comparisons only ([driver skills](driver-skills.md)).

| Years | Qualifying | Race |
|---|---|---|
| 2018 on | [Qualifying pace](qualifying-pace.md) | [Team](team-race-pace.md) and [car-only](car-only-race-pace.md) race pace |
| 1996-2017 | Qualifying pace | Race pace from lap times and stop laps; dry races and races of undecided weather |
| 1950-1995 | Best times of the weekend | No lap data |

For 1950 to 1995 a lap 15 % or more off the quickest is not a measured lap, and a gap of 5 % or more between teammates is a car in
trouble. Both are left out; both limits are a judgement, wide enough for the large gaps of the fifties. The Indianapolis 500 is not
counted: other cars and other drivers raced there.

### A season

- A car's figure is the **median** of its Grand Prix figures, measured from the quickest regular car. The median, because one wet or
  broken weekend would move a mean of sixteen races and does not move the middle one. A regular car was measured in
  at least half of the season's Grand Prix; only regular cars are ranked. Cars within 0.005 % share a rank.
- **How close the field was:** the gaps of the second, third, middle and last regular car.
- **Range:** 80 % of 1,000 draws. Each draw resamples the Grand Prix, which shows how much the figure hangs on which races were held;
  on the car-only basis it also moves each driver's skill by its uncertainty.
- A season has car-only figures when at least two thirds of its regular cars, and at least three, have drivers linked to the other
  teams' through earlier teammates in half of its Grand Prix. 1950-1953 and 1996-1997 have team pace only.

### A driver

The main car of a season is the one of most of the driver's starts. Wins, podiums, poles and front rows are counted over four
spans: the career, the first 12 seasons, the title seasons and the other seasons. The best run is the 50 consecutive starts with
the most wins, then the most podiums.

## How hard was the title to win

For every title from 1998: the chance that the title would still have been won with an **average driver** in the champion's place,
with every rival, every car and the champion's teammate as they were.

A driver's pace in a season, in % of lap time behind, with the car's gap $c$ and the driver's skill $s$ in qualifying ($q$) and in the
race ($r$):

```math
p = \frac{(c_q + s_q) + (c_r + s_r)}{2}
```

Both sessions count the same: the grid and the race pace each say something the other does not. Drivers with at least half as many
starts as the busiest one take part. The chance of the title is

```math
P_i = \frac{e^{b\,p_i}}{\sum_j e^{b\,p_j}}
```

- **Why this form.** $e^{bp}$ is always above zero and the sum makes all chances together exactly 1. Only differences count: the
  same step in pace always multiplies the odds between two drivers by the same factor, wherever the two stand.
- **What the slope means.** $b$ is about $-8.4$. A driver 0.1 % of a lap slower over the season has $e^{-0.84} = 0.43$ times the chance.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0"}}}}%%
xychart-beta
    title "Chance of the title for the quicker of two drivers"
    x-axis "how much quicker over the season, % of a lap" 0 --> 0.5
    y-axis "%" 50 --> 100
    line [50, 60, 70, 78, 84, 89, 93, 95, 97, 98, 99]
```

There is one slope for every season, fitted by maximum likelihood: the value that makes the champions there were as likely as
possible. A weak pull to zero ($0.01 b^2$) only keeps it from running away. For each season the slope is fitted on the other seasons
only, so no title helps to predict itself.

| Figure | Meaning |
|---|---|
| Seat | The chance that the average driver wins in the champion's car |
| Car | That chance plus the teammate's: the car wins the title |
| Own | The chance given to the real champion |

## The fastest drivers

Every driver ranked by speed against teammates: qualifying from 1950, race pace from 1996.

### The step of an era

Teammate gaps were far larger in 1955 than they are today. Each season is therefore measured in steps of its own era, one step
being the standard deviation of a driver's speed:

```math
2\,d^2 = \mathrm{Var}(\bar g) - \overline{\sigma^2}
```

over pairs with five or more comparisons within a window of five seasons. $d$ is the step, $\bar g$ a pair's mean gap over a season and
$\overline{\sigma^2}$ how much of it is measurement error, on average.

- **Why the 2.** A gap is the difference of two drivers, so its variance is that of both together.
- **Why the error is taken off.** Gaps over few weekends lie apart by luck alone. Left in, that luck would pass for a wide field of
  drivers.
- **Why steps at all.** In qualifying one step is about 0.9 % of a lap in the fifties and 0.23 % since 2018. In plain percent the
  best drivers of the fifties would stand above every driver of today only because their whole field lay further apart.

### Skill

```math
g_{ab} = d_y\,(s_b - s_a),
\qquad
s = \text{own level} + \text{age curve} + \text{first two seasons}
```

$g_{ab}$ is the gap of two teammates in season $y$, $d_y$ the step of that season, $s$ a driver's skill in steps.

| Part | Prior |
|---|---|
| Own level | Average 0, SD 1 step, changing by 0.5 steps a year |
| Age curve | Straight lines between ages 18, 22, 26, 30, 34, 38, 42, 46 and 60, smooth |
| First two seasons | Shared by all drivers |

Every pair of teammates gives one observation a season, the mean gap, weighted by its number of comparisons. Everything is
solved together. Age is part of it because teammates are often of different ages: without the curve, a young driver beside an old
one would be judged on the wrong year of both. The values are those with which the skills best predict pairs of teammates left out of
the fit; the ages of the curve are a judgement, every four years where most drivers race.

### Ranking

A season's figure is the skill against the mean of that season's drivers. Two rankings: the **best three seasons** in a row (one
missing season allowed) and the **career**. A driver needs four measured seasons and 40 comparisons, a judgement: two good seasons
beside one teammate do not make a career. The 80 % ranges of the figure and of the place come from 4,000 joint draws.

## Careers

The same skills, season by season:

```math
\text{figure} = (s - \bar s_y)\,d_y
```

in % of lap time: the driver's skill less the average $\bar s_y$ of that season's drivers, turned back from steps into lap time.

A season with fewer than five comparisons shows its reason instead. The best three seasons come with the years they could lie in:
the same choice is made in each of 2,000 draws, from the 10th percentile of the first year to the 90th of the last.

**The typical career** shows how speed changes with the year in F1 and with age, from every driver with four measured seasons since
1980:

```math
\text{figure} = \text{driver's own level} + \text{effect of the year (or the age)}
```

It is solved within drivers, so quicker drivers staying longer does not bend the curve, and it uses a fit without an age curve, so
nothing is assumed about the answer. Ranges: 400 draws, each with the drivers resampled.

## Teammate pairs

Every two drivers with 15 or more counted sessions together since 1996, in dry qualifying or in the race.

- **Gap:** the mean $\bar g$ over their sessions, pulled towards level by its uncertainty:

  ```math
  \text{gap} = \bar g \cdot \frac{v}{v + e}
  ```

  $v$ is how much the true gaps of all pairs vary, $e$ the variance of the error of this one. A pair with many sessions keeps nearly
  all of its gap, one with few less of it. Without the pull the largest gaps would partly be luck.
- **Most one-sided:** the largest gap.
- **Closest:** the smallest gap still possible, the gap plus its 80 % range, so a pair is never called level for lack of data.

## The closest grids

Every season ranked by how far its middle team, and its last one, was behind the quickest, on team pace. A gap is given in percent
and in seconds on an 80-second lap, with its 80 % range and the places it could hold. Shown under History, Seasons.

## What the figures do not show

- Drivers are linked only through teammates. Where the chain is thin, the range is wide.
- A steady change of the whole field's level cannot be told from a steady change with age, so figures are always against the drivers
  of the same season.
- Before 1996 there is no race pace, and qualifying rests on each driver's best time of the weekend.
