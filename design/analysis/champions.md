# Champions and eras

Measurements that compare whole careers and seasons from 1950 on. They answer five questions:

| Question | Job | Page |
|---|---|---|
| How good was each champion's car? | `champions.cars` | Champions |
| How hard was the title to win? | `champions.cars` | Champions |
| How many wins would an average driver have taken in the same cars? | `drivers.same_car` | Champions |
| Who were the fastest drivers of all? | `drivers.fastest` | Across eras |
| When in a career are drivers at their best? | `drivers.careers` | Across eras, a driver's page |
| Which teammates were level, and which one-sided? | `teammates.pairs` | Across eras |

They are computed as of the latest race, so a new race can move an old figure slightly. The pages say so.

```mermaid
flowchart LR
    times["Qualifying times 1950 on<br/>Race pace 1996 on"] --> skill["Driver skill<br/>before each weekend"]
    times --> carpace["Each car's pace<br/>with the drivers out"]
    skill --> carpace --> season["Season figure of every car"] --> champ["Champions and their cars"]
    season --> odds["Title chances"]
    times --> whole["Driver skill<br/>over the whole career"] --> fastest["Fastest drivers"]
    times --> then["Driver skill<br/>of each season as known at its end"] --> careers["Careers"]
    then --> odds
    then --> same["The same car<br/>with an average driver"]
    gaps["Teammate gaps"] --> steps["How far apart<br/>drivers were"]
    gaps --> pairs["Teammate pairs"]
```

## Champions and their cars

Every season's cars in qualifying (from 1950) and in the race (from 1996), on two bases: **car only**, with the drivers taken out,
and **team pace**, as driven.

### One Grand Prix

A driver's skill is the one known before that weekend ([driver skills](driver-skills.md)). How well a car suited its driver is counted with the car.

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
  teams' through earlier teammates in half of its Grand Prix. 1950-1953 have team pace only.

### A driver

The main car of a season is the one of most of the driver's starts. Wins, podiums, poles and front rows are counted over four
spans: the career, the first 12 seasons, the title seasons and the other seasons. The best run is the 50 consecutive starts with
the most wins, then the most podiums.

## How hard was the title to win

For every title from 1996, the first season with race pace: the chance that the title would still have been won with an **average driver** in the champion's place,
with every rival, every car and the champion's teammate as they were.

A driver's pace in a season, in % of lap time behind, with the car's gap $c$ and the driver's skill $s$ in qualifying ($q$) and in the
race ($r$). The skill is the one known at the end of that season ([driver skills](driver-skills.md#the-skill)):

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
- **What the slope means.** $b$ is about $-7.0$. A driver 0.1 % of a lap slower over the season has $e^{-0.7} = 0.50$ times the chance.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0"}}}}%%
xychart-beta
    title "Chance of the title for the quicker of two drivers"
    x-axis "how much quicker over the season, % of a lap" 0 --> 0.5
    y-axis "%" 50 --> 100
    line [50, 59, 67, 74, 80, 85, 89, 92, 94, 96, 97]
```

There is one slope for every season, fitted by maximum likelihood: the value that makes the champions there were as likely as
possible. A weak pull to zero ($0.01 b^2$) only keeps it from running away. For each season the slope is fitted on the other seasons
only, so no title helps to predict itself.

| Figure | Meaning |
|---|---|
| Seat | The chance that the average driver wins in the champion's car |
| Car | That chance plus the teammate's: the car wins the title |
| Own | The chance given to the real champion |

## The same car with an average driver

For every winner since 1996: how many of their races an **average driver** would have won in the same cars, with every rival, every car and the teammate as they
were. What is left of the real wins is what the driver added. The card starts in 1996 because no driver's race skill is measured before.

### The car at a race

The speeds of qualifying and of the race ([driver skills](driver-skills.md)), in usual gaps between two teammates so that every season is on one scale, with the
season's skill of each driver taken out. Qualifying from 2003 to 2005 is not used: it was one lap with race fuel on board.

- **Read from the other races.** What the car was at a race comes from the season's other Grands Prix, the nearest counting most: a race $n$ rounds away counts
  $e^{-n^2/72}$. The race itself would credit the car with the winner's good day.
- **Why so wide.** One weekend says little about a car, so the weight falls to 61 % only after six races. A car that improves over a season still does so here.
- **Each weekend's own level** is taken out first, so a car that is missing somewhere gains or loses nothing by it.

### The chance to win

Everyone who started in a car that did not break down takes part. A car that fails wins with nobody in it; a driver who crashed could have won. Pace is the car plus the
skill, qualifying and race counted equally, and the chance has the form used for the titles above:

```math
P_i = \frac{e^{b\,(c_i + s_i)}}{\sum_j e^{b\,(c_j + s_j)}}
```

$b$ is fitted on who won all these races, for each season on the other seasons only. It is about $-1.5$: a driver and car one usual teammate gap slower have
$e^{-1.5} = 0.22$ times the chance. For the average driver $s_i$ is 0, because skills are measured against the average driver of the season's races.

| Figure | Meaning |
|---|---|
| An average driver | The chances of all races, added up over a season or over all of them |
| Added | The real wins less that: speed, racecraft, strategy and luck alike |
| Likely | 80 % of 400 draws: every skill moved by its error together with those it is tied to, in the car and in the driver alike, and $b$ fitted on races drawn with replacement |

A driver without a teammate to be compared with that season takes the skill of the nearest season within two years, and counts as average without one.

## The fastest drivers

Every driver ranked by speed against teammates: qualifying from 1950, race pace from 1996.

### How far apart drivers were

Teammate gaps were far larger in 1955 than they are today. How far apart drivers were at a time, the standard deviation $d$ of a driver's speed, comes from
pairs of teammates with five or more comparisons, within five seasons either way:

```math
2\,d^2 = \mathrm{Var}(\bar g) - \overline{\sigma^2}
```

$\bar g$ is a pair's mean gap over a season and $\overline{\sigma^2}$ how much of it is measurement error, on average.

- **Why the 2.** A gap is the difference of two drivers, so its variance is that of both together.
- **Why the error is taken off.** Gaps over few weekends lie apart by luck alone. Left in, that luck would pass for a wide field of
  drivers.

On one lap it was about 0.8 % in the fifties and is 0.22 % since 2018. The 80 % range comes from drawing the pairs again 400 times.

### Speed and steps

A driver's season is the [driver skill](driver-skills.md) as the whole career shows it, averaged over the races started in it, against the average driver of that season's races. It is counted in
**steps**: one step is how far apart drivers are, 191 points on one lap and 131 in the race.

- **Why steps at all.** In plain percent the best drivers of the fifties would stand above every driver of today only because their whole field lay further apart.
- **Why one step for every year.** The skill is already measured in the usual gap between teammates of its time, so the same step means as much in 1955 as in 2023.
- **Age is not assumed.** The lasting level may move over every winter and form from race to race, by as much for a young driver as for an old one. Only what a new driver still has
  to learn is expected, and it is part of the speed shown.

### Ranking

A season's figure is the skill against the mean of that season's drivers. Two rankings: the **best three seasons** in a row (one
missing season allowed) and the **career**. A driver needs four measured seasons and 40 comparisons, a judgement: two good seasons
beside one teammate do not make a career. Seasons with more comparisons count more. The 80 % ranges of the figure and of the place come from 1,000 joint draws of all
careers.

## Careers

The driver's skill season by season, in % of a lap of that season against its average driver, each season as known at its own end:
nothing a driver did later counts. The best three seasons marked in it are those of the fastest drivers, chosen from the whole career, so they can differ
a little from the highest part of the line.

A season with fewer than five comparisons shows its reason instead. The best three seasons come with the years they could lie in:
the same choice is made in each of the 1,000 draws, from the 10th percentile of the first year to the 90th of the last.

**The typical career** shows how speed changes with the year in F1 and with age, from every driver with four measured seasons since
1980:

```math
\text{figure} = \text{driver's own level} + \text{effect of the year (or the age)}
```

It is solved within drivers, so quicker drivers staying longer does not bend the curve. The skill knows nothing of age. That a new driver gains speed over the first
seasons is expected by the skill, so the start of the curve rests partly on it. Ranges: 400 draws, each with the drivers resampled.

## Teammate pairs

Every two drivers with 15 or more counted sessions together since 1996, in dry qualifying or in the race.

- **Gap:** the mean $\bar g$ over their sessions, pulled towards level by its uncertainty:

  $\displaystyle \text{gap} = \bar g \cdot \frac{v}{v + e}$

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
