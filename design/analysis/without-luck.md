# Without luck

The championships since 1996 once more, with the luck of every driver and team taken out. Shown on Season, Without luck: the standings beside
the real ones, the moments that counted most, every race, and who wins each title. The job `season.without_luck` works it out after every race.

```
GET /api/v1/seasons/{season}/without-luck   standings with each choice of luck taken out, every race, every piece of luck
GET /api/v1/without-luck                    who wins each title without luck, since 1996
```

```mermaid
flowchart LR
    breaks["Breakdowns"] --> again["Each race<br/>in its new order"]
    quali["Spoiled<br/>qualifyings"] --> again
    stops["Slow stops"] --> again
    sc["Safety cars"] --> again
    learned["What became of such<br/>places in real races"] --> again
    again --> points["Points, 2,000 times"] --> title["Standings<br/>and titles"]
```

## What luck is

Luck is what neither the driver nor the team decided. The rules are the same for everybody, and luck that helped is taken out like luck that hurt.

| Kind | What counts | From |
|---|---|---|
| Breakdown | The car failed. So does a tyre that failed, and a crash the car caused | 1996 |
| Spoiled qualifying | The car failed before a proper lap was set | seasons with entries in `config/car-failures.csv` |
| Slow stop | A green stop at least 2 s longer in the pit lane than the race's usual one; shorter delays are normal. The time in the pit lane, because the time lost on track also holds laps behind slower cars | 2018 |
| Safety car | The places a safety car, virtual safety car or red flag moved, from [safety-car luck](safety-car-luck.md) | 2018 |

Collisions and mistakes, grid penalties, sprints and points changed by the stewards stay as they were. So does staying out while a stop is still
owed: that is the team's choice. A swap on the restart lap between two cars on equally good tyres is racing. Whoever was put out of a championship stays out of it, and with no points where all of them were taken.

`config/car-failures.csv` names, each with its source, the crashes a car caused and the qualifyings it spoiled. No feed publishes those
causes. A season without entries works like any other, it only has no spoiled qualifyings.

## How a race is run again

The real finishing order is the start, and only what luck moved is moved back.

- **A broken car comes back** at the place it held while it was still well: two laps before its last, or before it began to slow down
  ([held off](held-off.md#cars-that-stop)). Its place at the flag is drawn from where cars in that place at that share of the distance really
  finished, in all races up to the end of that season. A lead after one lap is therefore worth less than one on the last lap.
- **A safety car that came out for a broken car never happens** when that breakdown is undone: every place it moved goes back for every car,
  with the restart and what happened at it. The two belong together when the field was slowed within two usual laps of the car's last full
  lap and nobody had crashed at the same time; after that the car cannot be told from other reasons.
- **Any other place won or lost** goes back with the chance that it was still there at the flag. Places fade, because quicker cars come back:

  $\displaystyle \text{kept} = \left(1 - \frac{l}{2}\right)^{2 \cdot \text{share of the race left}}$

  $l$ is fitted on the places moved by safety cars since 2018, by least squares; the power makes two halves of a race fade as much as one
  whole one. In 2026 half of a place is left from half distance, and 97 % from the last lap.
- **A spoiled qualifying** is replaced by one of the driver's own qualifying places of that season, drawn at random. The finish follows the grid
  only in part:

  $\displaystyle \text{new finish} = \text{finish} \cdot \left(\frac{\text{usual place}}{\text{place started}}\right)^{g}$

  $g$ is fitted on cars that started elsewhere than they qualified, through penalties, so that it holds what the grid place does and not how
  good the car was. It is about 0.27. A car without a time counts from where it started.

Then the points of that season are given for the new order. A season that is over never changes: it learns only from races up to its end. 2018
learns what has been measured since then from 2018 and 2019 together, because one season has too few safety cars.

## 2,000 runs

Nobody knows where a car would have finished, so each race is run 2,000 times with the same fixed random numbers every time. That many runs hold the share of titles to
about one point in a hundred. The page shows the average points, the middle 8 of 10 runs as a line, and how often each wins the title. Level
on points, more wins decide, then the real order.

Every combination of the four kinds is stored, so a switch on the page changes the picture without another calculation. The figure of one
moment is the same race with only that one undone.

## What it does not say

- It is no forecast and no rating. Nobody drives differently in it, and no team changes its plan.
- Safety cars in wet races, in the first 15 % and in the last 5 % of a race are not measured, so they stay in.
- Before 2018 only breakdowns are known, so those titles are less complete.
