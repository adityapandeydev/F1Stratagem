# Qualifying forecast

The qualifying forecast gives every driver's chance of every place in qualifying, before the weekend and after each
session that comes before it. It forecasts the qualifying order itself. Grid penalties do not change it; they only decide
where a car starts the race.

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

$$
\mu_{i}^{\text{new}} = \mu_{i} + \sum_{f} w_{f} \cdot \frac{x_{if} - \bar{x}_{f}}{s_{f}}
$$

$x_{if}$ is fact $f$ of driver $i$; $\bar{x}_f$ and $s_f$ are the middle and spread of that fact in the seasons it was
learned from.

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

A gap is a driver's pace over all segments against the field's mean, in % of a lap, with the track's gain from segment to
segment taken out. It counts to at most 3 %. Wet qualifyings give places but no gaps. Every average is pulled a little to
the field's middle, as if the driver had 0.3 more races there:

$$
\bar{g} = \frac{\sum_{r} 2^{-a_r / h}\, g_r}{\sum_{r} 2^{-a_r / h} + 0.3}
$$

with $a_r$ the number of qualifyings since race $r$ and $h$ the half-life.

### Facts from this weekend's practice

Once a session has run, 17 more facts are read from the dry practice sessions so far. All are measured against the field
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

The weights belong to a season and a forecast moment (before the weekend, after FP1, FP2, FP3 or sprint qualifying). They
are learned from how far this same forecast missed in the dry qualifyings of the seasons before. With $Z$ the
standardised facts and $e$ the misses, each limited to 1.5 %:

$$
w = (Z^{\top} Z + 300\, I)^{-1} Z^{\top} (e - \bar{e})
$$

The 300 pulls every weight towards zero, so a fact needs many qualifyings of support before it moves a forecast. The
weights are stored in `qualifying_form.csv`. A season without its own rows uses the latest ones.

## The knockout

Each of the 10,000 simulations draws every driver's pace for the weekend from the joint distribution. It then runs the
three segments with the noise of single laps:

$$
\text{lap}_{i,q} = \text{pace}_{i} + \sigma_{Q} \cdot \sqrt{\frac{\nu}{\chi^2_{\nu,q}}} \cdot n_{i,q}, \qquad n_{i,q} \sim N(0, 1)
$$

$\chi^2_{\nu,q}$ is drawn once per segment and shared by everybody, so some segments are wild for the whole field. The
slowest cars of Q1 and Q2 leave and take the last places in the order of their laps. Ten cars reach Q3.

| Cars | Out in Q1 | Out in Q2 | In Q3 |
|---|---|---|---|
| 20 | 5 | 5 | 10 |
| 22 | 6 | 6 | 10 |

The knockout matters because a fast driver with one poor lap in Q1 starts sixteenth, not eleventh.

## Rain

The rain version uses the noise of wet qualifyings, which is larger than in the dry. The order spreads out and the
favourites are less sure. The mean pace is the same as after practice in the dry, with the same correction.

## Who is forecast

The entrants are the race drivers of the latest FIA entry list published by the cutoff. Without a list they are the
drivers of the event's latest session other than FP1, where reserve drivers run, or of the race before.
