# All-time rating

Job `ratings.all_time` gives every driver since 1950 one rating for the whole career. The site shows it under Ratings, All time. It is worked out race by
race: after each contest its drivers win points from each other or lose them, and the points are added to the rating. A race uses only what was known before it
and what happened that weekend, so a later race never changes an earlier rating.

**The scale.** 1500 is the average driver on the grid once every driver has settled in. 400 points more than an opponent, in equal cars, means ten wins to one:

```math
p = \frac{1}{1 + 10^{-d/400}}
```

$p$ is the chance of finishing ahead and $d$ the difference in points. It is the formula of the chess rating: only the difference counts, and $p$ and
$1 - p$ always add up to 1.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0"}}}}%%
xychart-beta
    title "Chance of finishing ahead in an equal car, in %"
    x-axis "points more than the opponent" 0 --> 600
    y-axis "%" 50 --> 100
    line [50, 57, 64, 70, 76, 81, 85, 88, 91, 93, 95, 96, 97]
```

| In this document | |
|---|---|
| [Inputs](#inputs) | What is read |
| [One contest](#one-contest) | From a weekend to points |
| [Between contests](#between-contests) | Cars that change, winters, long absences |
| [Special rules](#special-rules) | Teammate rule, newcomers, retirements, places lost before the start |
| [What is published](#what-is-published) | Peak, final or current rating, likely range |
| [Settings](#settings) | Every fixed figure |

## Inputs

| Input | Source |
|---|---|
| Classification, laps, race time and grid of every Grand Prix since 1950 and every sprint | `event_results` |
| Qualifying classification and times | `qualifying_results`, F1DB qualifying times |
| How a retirement came about | `results.reliability` |
| Measured speeds of every Grand Prix, one lap and race | `skills.speeds` ([driver skills](driver-skills.md#what-is-measured)) |
| How wet each Grand Prix was | the same |

The Indianapolis 500 of 1950 to 1960 is left out. Rounds kept back for scoring the forecasts are not read.

## One contest

The rating and the [driver skill](driver-skills.md) of the site are one calculation. Every driver has a level in the race, an extra on one lap and
an extra in the rain; every car a level and an extra on one lap; and what is expected of a driver is driver and car together. The skill
hears only speeds. The rating hears the results as well.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 260}}}%%
flowchart TB
    before["<b>Known before the race</b><br/>every driver and every car"] --> expect["What was to be expected"]
    result["<b>Results</b><br/>race and qualifying order,<br/>gaps at the flag"] --> solve
    speed["<b>Speeds</b><br/>one lap and race"] --> solve
    expect --> solve["Levels that explain the weekend best,<br/>all drivers and cars at once"]
    solve --> rules["Newcomer limit, teammate rule"]
    rules --> zero["Gains sized to equal the losses:<br/><b>every contest adds up to zero</b>"]
    zero --> rating["New ratings"]
```

1. **Compare.** Every driver is compared with every other, in the race and in qualifying, by the chance $p$ above.
2. **Weigh.** What a comparison counts:

   $\displaystyle w = \frac{1.34}{n - 1} \cdot \frac{1}{1 + (\Delta / 500)^2} + 0.105 [\text{teammate}]$

   - $n$ is the number of drivers and $\Delta$ how many points the two cars were apart before the race.
   - The first part is shared equally by all opponents, so a large field does not count more than a small one. The further two cars are
     apart, the more the cars decide and the less the result says about the drivers: all of it counts between equal cars, half at 500 points.
   - A teammate counts 0.105 on top. On a grid of 20 that makes one teammate worth two and a half other drivers.
   - Qualifying counts 0.99 and a sprint 0.69 of a race.
3. **Size the win.** At the flag a win counts more when the gap was large and less when it was small. The gap $g$ is taken in % of the winner's race (whole
   laps when lapped) against the usual gap $\bar g$ of the three seasons before:

   $\displaystyle \text{win} = 1 + \frac{k}{2}\left(\frac{2 g}{g + \bar g} - 1\right)$

   with $k = 0.365$ against a teammate and $0.326$ against the others. The usual gap changes nothing, a dead heat takes $k/2$ off, and however large a gap is, it never
   adds more than $k/2$: a race won by a lap is not twenty wins. 1950 to 1952 have no three seasons before them and take a fixed usual gap: 2.4 % of the race
   between teammates and 5.2 % between others, about the size measured then.
4. **Hear the speeds.** One lap and race speed of the weekend, exactly as the skill does, but with more scatter (2.21 usual gaps on one lap and 2.97 in the race against
   1.10 and 1.23). A result and the speed behind it share the same good or bad day; heard at full weight that day would count twice.
5. **Solve.** The levels of all drivers and cars that explain results and speeds best, given what was known before, are found together in five Newton steps. The
   unsure levels move more than the sure ones, and what the car explains moves the car.
6. **Balance.** The gains are sized to equal the losses, so every contest adds up to zero.

A driver without a proper lap in a part of qualifying (no time, or one more than 1.07 times the part's median) is compared only with those who were already out.

**One rating from three levels.** The rating is the driver as a whole: 0.595 of the race level, 0.405 of the one-lap level, and the rain part by its share of all
races, 0.148. A race and a qualifying are thus both in it, and a master of the rain gains by as much as it rains.

**In the rain** a car's lead counts 0.55 and a driver's level 0.7 of what they count in the dry, so beating a much better car in the wet is expected more often, and earns
less for the car and more for the driver's rain part.

## Between contests

A driver's level is two numbers added up, as in the [driver skill](driver-skills.md#between-weekends): the **lasting level** and the **form** they are in. The rating shows
their sum.

```mermaid
flowchart LR
    lasting["<b>Lasting level</b><br/>less sure by 11 points a race<br/>and 41.8 a winter"] --> sum(("+")) --> rating["<b>Rating</b>"]
    form["<b>Form</b><br/>up to 90 points either way (SD),<br/>half of it gone after a winter"] --> sum
    rating -- "off the usual level, and moving back to it<br/>race after race: 8 % of the way" --> lasting
```

- **The lasting level** becomes less sure by 11 points from race to race and by 41.8 over a winter.
- **Form** fades towards nought, 0.5 % from race to race and by half over a winter, and can be 90 points up or down (one standard deviation). That is twice as much
  as in the skill: results swing further than lap times.
- **The way back to the usual level** works as in the skill. It is added to a driver's gain before the rules below and before the gains are balanced, so what
  one driver wins by it the others lose, and the race still adds up to zero.
- **A car** becomes less sure by 45 points from race to race, so it can move up or down during a season, and keeps 0.8 of its distance to the average car over a winter. In a
  longer season each race adds a little less, so that every season moves everybody as much.
- How far apart cars are is taken as the same in every season, 257 points (one standard deviation). How quick a car is shows in its own races only.
- Before every season all drivers, their lasting and their usual level, are moved by the same amount, so that the average driver on the grid of the season before is at 1500 again, not counting
  what new drivers have still to learn.
- A driver who was away for more than three seasons returns with the level and the uncertainty held at the last race.

## Special rules

**The teammate rule.** It applies to a driver who beat the teammate, race and qualifying together, and would still lose points. Then

```math
\min\big(1,\; 2\,(1 - p)\big)
```

of the loss is taken away, where $p$ is the chance the driver had of beating that teammate: all of it against an equal or stronger teammate, a fifth
when nine wins in ten were expected. Beating the only driver in the same car is the clearest proof there is, and it should not cost points
because the car was slow; beating somebody who was expected to lose proves less.

**Not finishing.** A failure of the car, a disqualification or a stop that was someone else's doing does not count in the race. An own mistake counts 0.227 of a defeat against
everyone who finished, a collision 0.127.

**Places lost before the start.** A driver who starts further back than the place in qualifying (a penalty, a start from the pit lane) has a harder race:
$50 \sqrt{\text{places}}$ points. The root, because the first places lost cost the most: from there on the cars around are slower and easier to pass. Qualifying does not
count for a driver whose heavy penalty was known before it.

**Newcomers.** A new driver is weaker at first and learns with every race: after $n$ races $200 e^{-n/30}$ points are still missing
([the curve](driver-skills.md#between-weekends)). What is missing is taken off wherever a result or a speed is expected, so beating a newcomer earns less and losing to
one costs more. The published rating is the level driven at right now; the level to be reached is not shown.

- Nobody who raced in 1950 is a newcomer: how long they had raced before is not known.
- In the first five races a weekend moves a driver by less than 60 points, $60 \tanh(x / 60)$ of a change $x$. Small changes stay as they are and a single wild weekend does not make a star.

**Shared cars.** Until 1964 the drivers who shared a car count by their share of it.

## What is published

| Table | Holds |
|---|---|
| `all_time_ratings` | Every driver: seasons, races, how they ended, peak and final rating with range, race and team of each |
| `all_time_changes` | Every rating after every contest, its change, and what a new driver has still to learn |

- **Peak:** the highest rating held after a race, from the driver's 20th race on. Only drivers with 25 races or more have one, and a place. Before that a rating is
  still finding its level.
- **Current or final:** the rating after the driver's last race. It is the peak or below it.
- **Likely range:** 1.28 standard deviations either way, 1.41 for a peak, because it is the highest of many ratings. It is a cautious range: in simulated careers, where
  the true level is known, it holds that level in about 99 of 100. Real careers can hold surprises no simulation knows.

The API serves the ranked drivers at `GET /ratings/all-time`; the site shows no points of a single race, because its race ratings answer another question: what
a driver did with the car that weekend.

## Settings

Fixed in `services/analysis/src/all_time/mod.rs` and `services/analysis/src/level/`; every driver, team and season is rated with the same ones. "Forecast" means: chosen because
the ratings then best foretell the next contest, on one half of the seasons at a time.

| Setting | Value | Why |
|---|---:|---|
| New driver: unsureness (SD), missing at the debut, races until about a third is left | 131, 200, 30 | forecast |
| New car, against the average | -154 | forecast: new teams start behind |
| How far apart cars are (SD); one-lap extra | 257; 200 | measured from the speeds of all seasons |
| Car: from race to race; kept over a winter | 45; 0.8 | measured |
| Lasting level: from race to race; over a winter; one-lap extra over a winter | 11; 41.8; 20 | forecast |
| Form: spread (SD) | 90 | forecast |
| Weight of the field; of each teammate | 1.34; 0.105 | forecast |
| Difference between two cars at which a result counts half | 500 | forecast; from 350 to 1000 it hardly matters |
| Qualifying, sprint, against a race | 0.99, 0.686 | forecast |
| Own mistake, collision, as part of a defeat | 0.227, 0.127 | forecast |
| Gap at the flag: teammate, field | 0.365, 0.326 | forecast |
| Points per √place lost before the start | 50 | forecast |
| Scatter of a speed: one lap, race, in usual gaps | 2.21, 2.97 | forecast; a result and its speed share the same day |
| One lap as part of the whole; rain | 0.405; 0.148 | what qualifying counts of a weekend; the share of wet races |
| In the rain: a car's lead, a driver's level, spread of the rain parts (SD) | 0.55, 0.7, 50 | measured on wet races |
| Limit for a newcomer, and for how many races | 60, 5 | a judgement |
| Teammate rule, 20 races before a peak, 25 for a place | | a judgement |

The remaining settings, how speeds are measured and turned into points, how form fades and the way back, are those of the [driver skill](driver-skills.md#settings).

## What the rating does not show

It compares every driver with the drivers they raced. Whether the whole grid of one era was stronger than that of another cannot be read from results, because no
two eras ever raced each other.
