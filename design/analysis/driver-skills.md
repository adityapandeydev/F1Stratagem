# Driver skills

How much of a car's pace came from its driver. The project has one driver skill, from 1950 to today, and every page that needs one
uses it: the car-only figures, the driver ratings, the comparison across eras, the champions, the rookies and the driver swap.

Every driver and every car has a level. What is measured on track is always the two together. Two things take them apart:

- teammates drive the same car, so the gap between them belongs to the drivers;
- drivers change teams and take their level with them, which ties the cars, and through them all drivers, to each other.

```mermaid
flowchart LR
    A(["Driver A"]) -- "teammates in 2019" --- B(["Driver B"]) -- "teammates in 2021" --- C(["Driver C"]) -- "teammates in 2024" --- D(["Driver D"])
    E(["Driver E"]) -- "teammates in 2021" --- F(["Driver F"])
```

A and D never shared a car, but the three gaps between them add up to one. E and F are linked to nobody else: who of the two is
quicker is known, how they stand against the others is not.

**A weekend uses only what was known before it.** A later race never changes the skill of an earlier weekend.

| In this document | |
|---|---|
| [What is measured](#what-is-measured) | The speeds behind the skill, by period |
| [One scale for every year](#one-scale-for-every-year) | From a gap in % to points |
| [The levels](#the-levels) | What a driver and a car consist of |
| [One weekend](#one-weekend) | How a Grand Prix moves the levels |
| [Between weekends](#between-weekends) | Cars that change, winters, new drivers |
| [The skill](#the-skill) | From levels to % of a lap, and who uses which |
| [How sure a skill is](#how-sure-a-skill-is) | Links, limits, ranges |
| [Teammate gaps](#teammate-gaps) | The gaps shown on the site and the scatter taken from them |
| [Settings](#settings) | Every fixed number and its reason |

## What is measured

One session per Grand Prix for one lap and one for the race, each driver in % behind the quickest. A lap 15 % or more off is not a
measured lap. A session counts from five drivers on.

| | 1950-1995 | 1996-2017 | from 2018 |
|---|---|---|---|
| **One lap** | Best time of the weekend | Best qualifying lap, [moved to the final part](qualifying-pace.md#car-only-qualifying-pace) | the same |
| **Race** | Average lap from the finish | Lap times and stop laps | [Race pace](team-race-pace.md) |
| **In the rain** | the same | Gap between teammates only | the same |

- **One lap** uses the dry session with the most teams measured. 2003 to 2005 is not used: the lap was driven with the fuel for the race
  on board, in running order. For those seasons the skill comes from the race.
- **Average lap from the finish**: the race time over the laps. A lapped car is stopped by the flag about half a lap further than
  counted, so half a lap is added.
- **Lap times and stop laps** (1996-2017): a lap counts unless it is lap 1, a stop lap or the one after it, a lap under a safety car, or
  driven within 2 seconds of another car. The fit is that of the [race pace](team-race-pace.md#the-fit) without the tyre compounds, which
  those seasons do not record.
- **In the rain** a gap says as much of the track at that minute as of the car, so from 1996 only the gap between two teammates counts, up
  to 4 %.

How wet each Grand Prix was, $\omega$ from 0 to 1, comes from the tyres used since 2018 and from the reviewed conditions of every race since
1950 before that.

## One scale for every year

Fields were once much wider than today: 0.3 % of a lap says little in 1955 and a lot in 2025. Every gap is therefore divided by the
**usual gap between two teammates** $u$, the median of the three seasons before. Teammates share a car in every year, so the gap between
them means the same in every year. Seasons before and not after, so that nothing later enters.

The levels are counted in **points**: 400 points more than an opponent in an equal car means beating them ten times out of eleven, the scale
of the [all-time rating](all-time-rating.md). For driver $i$ in a car with the average gap $c$, in a session with the middle gap $m$:

```math
y_i = v \left( \frac{m - c}{u} + \frac{c - g_i}{u} \right)
```

- $g_i$ is the driver's gap. The first part is how far the car is ahead of the middle, the second how far the driver is ahead of the car.
- $v$ is what one usual gap is worth: **269 points on one lap and 192 in the race**. Both are measured from how often the driver with such a lead
  in the season's other races also beat the teammate in this one; seasons before and after 1996 give the same. One lap is worth more
  because a quicker driver is ahead more reliably there. An average lap from the finish counts 1.4 times as much: it shows only about two
  thirds of a real difference, since it also holds stops, traffic and laps driven slower with nothing left to gain.
- The first part is bent very slightly, $x / (1 + |x| / 100)$, so that a car many gaps behind does not count for ever more.

## The levels

| Part | Belongs to | Is |
|---|---|---|
| $R$ | driver | the level in the race |
| $E$ | driver | an extra on one lap: some are better on Saturday than on Sunday |
| $W$ | driver | an extra in the rain |
| $S$ | driver in one team | how they get on with that team's car; starts again in another team |
| $C$, $L$ | car | the level in the race, and its extra on one lap |

What is expected of a driver in the race and on one lap:

```math
\text{race} = (1 - 0.3\,\omega)(R + S) + \omega\,W + (1 - 0.45\,\omega)\,C
```

```math
\text{lap} = 1.4\,\big[(1 - 0.3\,\omega)(R + S) + \omega\,W + (1 - 0.45\,\omega)\,C\big] + (1 - 0.3\,\omega)\,E + (1 - 0.45\,\omega)\,L
```

- **1.4** is what a level counts on one lap against the race, $269 / 192$.
- **In the rain** a car's lead counts 0.55 and a driver's level 0.7 of what they count in the dry: less grip brings the field together, and some
  drivers are much better in the wet than their usual level says.
- **$S$ is part of the calculation, not of the skill.** A pair of teammates repeats its gap from year to year, but part of it does not follow
  the two into other teams. Kept apart, that part does not spoil the driver's own level. It is counted with the car: *this is the driver's own
  skill; how well a car suited them is not included.*

## One weekend

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 260}}}%%
flowchart TB
    before["<b>Known before the weekend</b><br/>level of every driver and car,<br/>and how sure each one is"] --> expect["Expected speed of every driver<br/>= driver + car"]
    speeds["<b>Measured speeds</b><br/>one lap and race"] --> diff{{"Measured less expected"}}
    expect --> diff
    diff --> share["Shared out over all levels at once:<br/>an unsure level moves more than a sure one"]
    share --> after["<b>Known after the weekend</b>"]
    after -- "a little less sure<br/>until the next race" --> before
```

All levels are written in one list $x$ with the covariance $P$, which holds how sure each level is and how the errors of two levels hang
together. $H$ is the table that adds the levels up to an expected speed, as above. After the weekend

```math
x' = x + K\,(y - Hx),
\qquad
K = P H^{\top} \left( H P H^{\top} + V \right)^{-1},
\qquad
P' = P - K H P
```

- $y - Hx$ is what was measured less what was expected. Nobody moves when everybody drives as expected.
- $K$ shares the surprise out. It is the choice with the smallest expected error (the Kalman filter): when a well-known driver is suddenly quick in
  a new car, the car moves; when an unknown driver beats a well-known teammate, the driver moves.
- $V$ is how much a speed scatters from one weekend to the next. The drivers of a session are only compared with each other: how quick the
  whole field was says nothing.

The scatter $V$ has three parts, in usual gaps:

| Part | One lap | Race | Shared by |
|---|---:|---:|---|
| The driver's own day | 1.10 | 1.23 (from the finish: 1.35) | nobody |
| The car's good or bad weekend | 0.74 | 0.93 | both its drivers; one lap and race share 0.6 of it |
| What else both drivers of a car have in common that day | 5.0 | 2.2 | both its drivers |

- A gap between two teammates contains only the first part. A gap between two cars contains all three. That is why teammates decide most of a
  driver's skill and the other cars little.
- A gap of more than five usual gaps to the teammate is trusted the less the larger it is: that is usually a car in trouble.
- In the rain the driver's own day scatters by 3.5 usual gaps on one lap and 1.5 in the race.

## Between weekends

- **From race to race** a driver's level becomes less sure by 13.9 points and a car's by 45, so a car can move up or down during a season. In
  a longer season by less each time, $\sqrt{16 / n}$ with the $n$ races of the season before, so that a season moves everybody as much whether
  it has 8 races or 24.
- **Over a winter** a driver becomes less sure by 20.9 points. A car keeps 0.8 of its distance to the average car, and its spread stays that
  of all cars.
- **How far apart cars are** is taken as the same in every season: 257 points, one standard deviation. A season's own races show how quick
  each of its cars is; the seasons before say nothing about it, because a car can change completely over one winter.
- **The average** of the grid of the season before is set back to nought every winter.
- **A driver away** for more than three seasons returns as they were at the last race.

**A new driver** starts weaker and learns. After $n$ Grands Prix

```math
200\,e^{-n/30}
```

points are still missing. They are taken off wherever a speed is expected, so a teammate does not look better only because the other one is
new. Nobody who raced in 1950 counts as new, because how long they had raced before is not known.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0"}}}}%%
xychart-beta
    title "What a new driver still has to learn, in points"
    x-axis "Grands Prix driven" 0 --> 100
    y-axis "points" 0 --> 200
    line [200, 143, 103, 74, 53, 38, 27, 19, 14, 10, 7]
```

## The skill

A level in points is turned into % of a lap of its season:

```math
s = -\frac{u}{v}\,\big(\text{level} - \text{points still missing}\big)
```

Lower is quicker, and 0 is the average driver of the grid. 100 points are 0.13 % of a lap in a race of 2026 and 0.28 % in one of 1996. For a
wet session the skill adds $\omega$ times what the rain adds for that driver.

Three views of the same calculation:

| Kind | Knows | Used by |
|---|---|---|
| `skills.weekend` | everything before that weekend | [Car-only race pace](car-only-race-pace.md), [qualifying pace](qualifying-pace.md), [driver ratings](driver-ratings.md), [champions](champions.md), [dominant cars](dominant-cars.md) |
| `skills.season_end` | everything up to the end of a season | [Driver swap](driver-swap.md) |
| `skills.full` | the whole career, as known today | Comparison across eras, [careers and fastest drivers](champions.md#the-fastest-drivers), [rookies](rookies.md) |

The whole career goes through the same weekends once more, from the last to the first, and corrects each by what came after it (the
Rauch-Tung-Striebel smoother). The measured speeds are stored once per season (`skills.speeds`, table `driver_speeds`), and all three views
read them.

**Two drivers of different years.** Each is as far from the average driver of their own season as their level says. The difference is given in % of a
lap of the later season, with the 80 % range from the joint covariance:

```math
\sigma_{A-D} = \sqrt{\sigma_A^2 + \sigma_D^2 - 2\,\sigma_{AD}}
```

$\sigma_{AD}$ is the error both share: whatever is wrong in a part of the chain both stand on moves both, and does not change who is ahead.
The chain shown is the shortest path of teammates and of a driver's own seasons. The skill uses every comparison, not only that path.

**What a driver brings** (from 2018): the ranks of the race and qualifying skill and of the rain part in that season, and four figures against
their own teammates over at least three races: tyre management (time lost per lap of tyre age on the same dry compound), starts (places
gained on the first lap, pit-lane starts left out), overtaking (passes per race) and consistency (difference of the lap scatter).

## How sure a skill is

- **Linked.** Two drivers are linked once they have been measured as teammates. The main group is the largest set of drivers linked to each
  other. A driver outside it has no place among the others.
- **By a single pair.** Where one pair of teammates is a driver's only link to the main group, the skill also has to hold without any assumption about new
  drivers: it is worked out again with that assumption switched off.
- **Never compared.** A driver without a teammate gap before the weekend has no skill to show. The calculation expects the average driver less what a
  new driver has still to learn.
- **For a car-only figure** a skill may be unsure by at most 0.25 % in the race ([why](car-only-race-pace.md#which-teams-are-published)) and 0.35 % on one
  lap from 2008 ([why](qualifying-pace.md#car-only-qualifying-pace)).

## Teammate gaps

The gaps the site shows between teammates, race by race, are a table of their own from 1996 (`teammates.unified`): driver B less driver A in % of
lap time. The rookies, the teammate pairs and the scatter below use it.

**Qualifying.** The two best valid times in the furthest part both took part in, a dry one preferred: the comparable session in 1996-2005,
Q2 or Q1 in 2006-2009 (Q3 then ran on race fuel), Q3, Q2 or Q1 from 2010. A time more than 5 % slower than its part's median is not
a competitive lap.

**Races.** From 2018 each driver's own [race pace](team-race-pace.md) with its range; sprints on dry and on wet tyres separately. From 1996 to 2017 the fit
described [above](#what-is-measured), kept only when it can tell the two drivers apart.

**Scatter of a gap from one session to the next.** The ranges of the car-only figures and the simulated swaps need it:

- *Race:* $2.5\,(\sigma_A^2 + \sigma_B^2) + 0.18^2$ with the variances of both drivers' stated ranges. Measured on 2018 to 2025: teammates' gaps scatter
  around their level of the season 2.5 times as much as the ranges say, and by another 0.18 % from their form on the day.
- *Qualifying:* one spread for the dry and one for the wet, starting at 0.45 % and 1.40 % and set again after every season from the gaps of the three
  seasons before against what the skills expected:

  ```math
  \sigma^2 = \frac{n\,\sigma_{\text{measured}}^2 + 300\,\sigma_{\text{start}}^2}{n + 300}
  ```

  With $n$ gaps the measured value counts $n$ times and the starting one 300 times, so about a season and a half of dry gaps weighs as much as
  the start. In the wet, with few gaps, the spread stays close to it. A new spread applies from the next season on and never backwards.

## Settings

Fixed in `services/analysis/src/level/`; every driver, team and season gets the same ones. "Forecast" means: chosen because the levels then best foretell
the speeds of the next race, on one half of the seasons at a time.

| Setting | Value | Why |
|---|---:|---|
| Points of one usual gap: one lap, race | 269, 192 | measured on real duels between teammates |
| A gap from the finish against one from lap times | 1.4 | measured: it shows about two thirds of the difference |
| How far apart cars are (SD), one lap extra | 257, 200 | measured from the speeds of all seasons |
| How far apart drivers' one-lap extras are (SD) | 55 | measured |
| The car's own weekend, one lap and race; shared by both | 0.74, 0.93; 0.6 | measured from two teammates' speeds |
| A car from race to race; its one-lap extra | 45, 45.7 | measured |
| What a car keeps over a winter | 0.8 | measured |
| How a driver gets on with a team's car (SD) | 75 | measured: about 0.4 usual gaps |
| In the rain: a car's lead, a driver's level, spread of the rain parts | 0.55, 0.7, 50 | measured on wet races |
| Unsureness of a new driver (SD); points missing at the debut; Grands Prix to learn | 131; 200; 30 | forecast |
| A new car against the average | -154 | forecast: new teams start behind |
| A driver from race to race; over a winter; one-lap extra over a winter | 13.9; 20.9; 32 | forecast |
| A driver's own day: one lap, finish, race | 1.10, 1.35, 1.23 | forecast |
| What both drivers of a car share besides | 5.0, 2.2 | forecast |
| Gap to the teammate from which it is trusted less | 5 usual gaps | forecast |

## What the skill does not show

- Drivers are only tied to each other through teammates and changes of team. Where the chain is thin, the range is wide.
- Good drivers tend to sit in good cars. What a driver brings that no teammate ever showed stays with the car.
- Whether a whole generation was better than another cannot be known from the drivers of one season.
- Before 1996 a race speed rests on the finishing time alone, stops and traffic included.
