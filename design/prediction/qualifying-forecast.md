# Qualifying forecast

The qualifying forecast gives every driver's chance of every place in qualifying, before the weekend and after each
session that comes before it. It forecasts the qualifying order itself. Grid penalties do not change it; they only
decide where a car starts the race.

```mermaid
flowchart LR
    pace["Pace model<br/>mean and covariance"] --> corr["Correction<br/>form, circuit, practice"]
    corr --> draw["10,000 draws of<br/>everyone's pace"]
    draw --> q1["Q1"] --> q2["Q2"] --> q3["Q3"]
    q1 --> out["Position counts"]
    q2 --> out
    q3 --> out
```

## The correction

The [pace model](pace-model.md) knows how fast cars and drivers are in general. It has no memory of a circuit and does
not look at places. The correction adds what earlier qualifyings show beyond it, as one weighted sum per driver:

```math
\mu_{i}^{\text{new}} = \mu_{i} + \sum_{f} w_{f} \cdot \frac{x_{if} - \bar{x}_{f}}{s_{f}}
```

$\mu_i$ is the pace of driver $i$ in % of a lap, $x_{if}$ is fact $f$ of that driver and $w_f$ the weight of the fact;
$\bar x_f$ and $s_f$ are the middle and spread of that fact in the seasons it was learned from. Less the middle and
divided by the spread, facts in places, in % and in km/h have one unit, and their weights can be compared. A usual value
changes nothing.

### Facts from earlier qualifyings

| Fact | Meaning |
|---|---|
| Championship place | At the cutoff; last season's before round 1 |
| Driver's gap, three memories | Distance to the field, with weights that halve every 2, 8 and 25 qualifyings |
| Car's gap, three memories | The same for the mean of the team's drivers |
| Driver's and car's place | Recent places, halving every 3 qualifyings |
| Driver and car at this circuit | Their average gap in earlier visits; the 25-qualifying gap without one |
| Gap to the teammate, two memories | Halving every 8 and 30 qualifyings |
| New driver | No earlier dry qualifying |
| Season start | 1 divided by the round |
| The forecast itself | The driver's distance to the field in the pace model |

A gap is a driver's pace over all segments against the field's mean, in % of a lap, with the track's gain from segment
to segment taken out. It counts to at most 3 %, which only 10 of 3,054 dry gaps from 2018 to 2025 pass, so that one
failed session does not stay in a driver's average. Wet qualifyings give places but no gaps. Every average is pulled a
little to the field's middle, as if the driver had 0.3 more races there:

```math
\bar{g} = \frac{\sum_{r} 2^{-a_r / h}\, g_r}{\sum_{r} 2^{-a_r / h} + 0.3}
```

with $a_r$ the number of qualifyings since race $r$ and $h$ the half-life.

- $2^{-a_r / h}$ halves every $h$ qualifyings. The weight falls evenly, so no result drops out from one weekend to the
  next.
- 0.3 is a judgement: a single result of full weight keeps $1/1.3 = 77$ % of its gap, ten of them keep 97 %.
- The half-lives are a judgement as well: 2 is the form of the last weekends, 8 a third of a season, 25 about a whole
  one. Which of them says something about the next qualifying is left to the weights.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0, #e0862a, #2f9e77"}}}}%%
xychart-beta
    title "Weight of an earlier qualifying, in %"
    x-axis "qualifyings ago" 1 --> 25
    y-axis "%" 0 --> 100
    line [97.3, 94.6, 92, 89.5, 87.1, 84.7, 82.4, 80.1, 77.9, 75.8, 73.7, 71.7, 69.7, 67.8, 66, 64.2, 62.4, 60.7, 59, 57.4, 55.9, 54.3, 52.9, 51.4, 50]
    line [91.7, 84.1, 77.1, 70.7, 64.8, 59.5, 54.5, 50, 45.9, 42, 38.6, 35.4, 32.4, 29.7, 27.3, 25, 22.9, 21, 19.3, 17.7, 16.2, 14.9, 13.6, 12.5, 11.5]
    line [70.7, 50, 35.4, 25, 17.7, 12.5, 8.8, 6.2, 4.4, 3.1, 2.2, 1.6, 1.1, 0.8, 0.6, 0.4, 0.3, 0.2, 0.1, 0.1, 0.1, 0, 0, 0, 0]
```

From the highest curve to the lowest: half-lives of 25, 8 and 2 qualifyings.

### Facts from this weekend's practice

Once a session has run, 16 more facts are read from the dry practice sessions so far. All are measured against the field
of the session.

| Fact | Meaning |
|---|---|
| Ideal lap: latest session, all sessions | Sum of the driver's best sectors |
| Best lap: latest session, all sessions | |
| Push pace | Best low-fuel laps with the compounds made equal |
| Gain | Ideal lap in the latest session less the first |
| Ideal lap against the teammate | |
| Softer tyre, tyre age | Of the best lap |
| Speed trap | Highest speed |
| Push laps | Laps within 3 % of the driver's best |
| Sprint qualifying | Best lap, if it has run |
| The car's ideal lap (latest and all), best lap and speed trap | Mean of the team's drivers |

After sprint qualifying the practice before it counts only through the pace model.

### Weights

The weights belong to a season and a forecast moment (before the weekend, after FP1, FP2, FP3 or sprint qualifying).
They are learned from how far this same forecast missed in the dry qualifyings of the seasons before. With $Z$ the
standardised facts and $e$ the misses, each limited to 1.5 %:

```math
w = (Z^{\top} Z + 300\, I)^{-1} Z^{\top} (e - \bar{e})
```

$Z^{\top} Z$ counts how much the facts varied and $Z^{\top}(e - \bar{e})$ how they went together with the misses; $I$ is
the identity matrix. The mean miss $\bar{e}$ is taken out, because an error shared by all drivers does not change their
order. The limit of 1.5 % is a judgement and keeps one spoilt lap from setting a weight.

The 300 pulls every weight towards zero, so a fact needs many qualifyings of support before it moves a forecast. A fact
on its own, seen in $n$ results, keeps the share $n / (n + 300)$ of its weight: half after 300 results, which is 15
qualifyings of 20 cars. The number is a judgement. The weights are stored in `qualifying_form.csv`, one set
per season. A season without its own set gets no forecast.

## The knockout

Each of the 10,000 simulations draws every driver's pace for the weekend from the joint distribution. It then runs the
three segments with the noise of single laps:

```math
\text{lap}_{i,q} = \text{pace}_{i} + \sigma_{Q} \cdot \sqrt{\frac{\nu}{\chi^2_{\nu,q}}} \cdot n_{i,q}, \qquad n_{i,q} \sim N(0, 1)
```

$\sigma_Q$ is the noise of one qualifying lap from the pace model, 0.26 % of a lap for 2027, and $n_{i,q}$ a normal
random number. The root makes the noise a [Student-t distribution](pace-model.md#how-the-estimate-moves), in which large
surprises are less rare than in the normal one: $\chi^2_{\nu,q}$ is around $\nu$, so the factor is around 1, and larger
whenever a small value is drawn. It is drawn once per segment and shared by everybody, so some segments are wild for the
whole field. The slowest cars of Q1 and Q2 leave and take the last places in the order of their laps. Ten cars reach Q3.

| Cars | Out in Q1 | Out in Q2 | In Q3 |
|---|---|---|---|
| 20 | 5 | 5 | 10 |
| 22 | 6 | 6 | 10 |

The knockout matters because a fast driver with one poor lap in Q1 starts sixteenth, not eleventh.

With 10,000 simulations, a chance near 50 % is exact to about 0.5 percentage points and every other chance to less.

## Rain

The rain version uses the noise of wet qualifyings, which is larger than in the dry: 0.65 % of a lap for 2027 against
0.26 %. The order spreads out and the favourites are less sure. The mean pace is the same as after practice in the dry,
with the same correction.

## Who is forecast

The entrants are the race drivers of the latest FIA entry list published by the cutoff. Without a list they are the
drivers of the event's latest session other than FP1, where reserve drivers run, or of the race before. With neither, as
before the first race of a season, there is no forecast.

Car numbers come from the event's sessions, then from the list. On some lists the sign of a footnote is read as one more
digit, so that 63 becomes 631. A driver keeps one number for a whole season, and no number has three digits, so the extra
digit is recognised and dropped.
