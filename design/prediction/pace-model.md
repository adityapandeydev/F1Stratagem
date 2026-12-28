# Pace model

The pace model answers one question at any moment: how fast is every car and every driver now, and how sure is that?

It reads every session since 2018 in order and keeps a running estimate. Qualifying and race forecasts both start from
it.

Measurements given beside a number are from the seasons 2018 to 2025, unless another season is named.

## What pace is made of

Pace is measured on a logarithmic scale, so a difference of 1 is about 1 % of a lap time. Lower is faster.

```math
y = 100 \cdot \ln(\text{lap time})
```

$\ln$ is the natural logarithm. With it the same percentage is the same difference on a short and on a long lap, so
circuits can be compared, and influences that each make a lap some percent slower can simply be added.

A driver's pace in a session is a sum of parts:

```math
y_{d,s} = \text{car}_{c} + \text{driver}_{d} + \text{offset}_{c,k} + \text{weekend}_{c,e} + \text{race}_{d}\,[k = \text{race}] + \varepsilon_{s}
```

| Part | Belongs to | Meaning |
|---|---|---|
| Car | Team (its lineage, so a renamed team continues) | The car's qualifying pace |
| Driver | Driver | What the driver adds in any car |
| Offset | Team and session type $k$ | How the team's practice, sprint qualifying, testing or race pace differs from its qualifying pace |
| Weekend | Team and event $e$ | How the car suits this weekend; gone at the next event |
| Race | Driver | How much better or worse the driver is in races than over one lap |
| Noise $\varepsilon$ | Session type | Everything else about one lap or one race |

Qualifying is the reference and has no offset. Two teammates share the car, its offsets and its weekend. That is what
separates a driver from a car: teammates differ only by the driver, and a driver who changes teams takes that part
along.

## What each session gives

Lap times are only compared within a group of cars that ran under the same conditions.

| Session | Group | Value per driver |
|---|---|---|
| Qualifying, sprint qualifying | Each segment (Q1, Q2, Q3) apart | Best time of the segment |
| Practice, testing | The session | Best lap that is neither an in lap nor an out lap and was not deleted |
| Race | The race | [Race pace](#race-pace) on equal tyres and fuel |

A time more than 7 % behind the group's best is not a pace and is left out. The sport's own 107 % rule draws the line at
the same place, and only 13 of 6,853 dry qualifying times were slower. One driver of the group is the reference and the
others enter as differences to them, so the track's own speed drops out.

A session counts as wet when more than 5 % of its timed laps were driven on intermediate or wet tyres. The exact line
hardly matters: in only 17 of 839 sessions the share lay between 0 and 20 %. Wet sessions have their own noise and share
the offsets of the dry ones. The sprint is not read here; it enters through the [weekend evidence](weekend-evidence.md).

### Race pace

Race laps are made comparable first. Clean laps of a dry race are green, timed and accurate, not lap 1, not an in or out
lap, and within 7 % of the race's median. All of them are fitted together:

```math
100 \ln t + 0.065 \cdot \text{lap} = \text{driver} + \text{compound} + \text{wear}_{\text{compound}} \cdot \text{tyre age} + \text{noise}
```

- **Fuel** is a fixed 0.065 % per lap. Within a stint, fuel burn and tyre age rise together, so one race cannot separate
  them. The value is the time a lap gains from the fuel burnt on the lap before, about 0.06 s on a 90 s lap. It is the
  same for every car, so it cannot favour one.
- **Wear** is one rate per compound with at least 30 laps and two tyre ages. The other compounds share one. A rate is a
  slope, and a slope needs two ages; 30 laps is a judgement.
- Laps more than three robust standard deviations from the fit are removed and the fit is repeated, up to three times.
  The robust one is $1.4826 \times$ the median error, which a few slow laps do not move. Of ordinary scatter about 3
  laps in 1,000 lie that far out, so what is removed is mostly traffic and mistakes. Three deviations and three rounds
  are a judgement.
- A race whose drivers cannot all be compared keeps the largest group that can.
- A driver needs 20 clean laps before the weekend and after practice, and 5 in the race forecasts from qualifying on.
  Both are a judgement.
- In a wet or drying race, every lap gets an effect shared by the field, and so does the gap between slicks,
  intermediates and wets on the laps where two of them run.

The fit also gives its own estimation error. That error assumes independent laps, and laps of one stint are not: they
share the fuel, the tyre phase and the traffic. The understatement is measured by splitting drivers' races in two and
comparing the halves. The factor is about 7 to 8 on the variance, and it is measured again before every season on the
seasons before it (`stintnoise.STINT_SCALE`; 8.3 for 2027). A variance is a squared error, so 8 means that the real
error is nearly three times ($\sqrt{8} = 2.8$) what the fit says.

## How the estimate moves

Between sessions every part drifts a little, which is the same as saying that old evidence slowly loses weight. The
estimate is a Kalman filter: a mean $m$ and a covariance $P$ over all parts.

```mermaid
flowchart LR
    prior["Estimate after<br/>the last session"] --> drift["Time passes<br/>uncertainty grows"]
    drift --> winter["Season start<br/>cars and drivers grow more"]
    winter --> event["New event<br/>weekend part reset"]
    event --> obs["Session read<br/>estimate moves"]
    obs --> next["Estimate after<br/>this session"]
    next -.-> prior
```

**Time.** After $\Delta$ days each part's variance grows by its drift:

```math
P_{jj} \leftarrow P_{jj} + q_{j} \cdot \frac{\Delta}{14}
```

$P_{jj}$ is the variance of part $j$: how unsure the estimate is, squared. $q_j$ is its drift per 14 days, the usual
time between two races. The variance and not the error grows evenly, because small independent changes add up their
variances. For 2027 a car drifts by 0.07 % of a lap in 14 days and a driver by 0.04 %, so older results of a car lose
their weight sooner.

**Winter.** At a season start cars and drivers get more variance. For cars it is multiplied in seasons with new
technical regulations (2022 and 2026). The first sessions of such a year therefore move the estimates a lot. Learned
from the winters so far, a car moves by 0.11 % of a lap over an ordinary winter and by 0.70 % under new rules.

**A session.** With the differences $z$ of a group, the design $H$ that says which parts each driver has, and the noise
covariance $R$:

```math
v = z - H m, \qquad S = H P H^{\top} + R, \qquad K = P H^{\top} S^{-1}
```

```math
m \leftarrow m + K v, \qquad P \leftarrow (I - K H)\, P
```

- $v$ is the surprise: what the session showed less what was expected.
- $S$ is how large a surprise was to be expected, from the doubt about the estimate ($H P H^{\top}$) and the noise of
  the session ($R$).
- $K$ is the share of the surprise that is believed. It is the doubt divided by the whole of $S$: near 1 when little was
  known before, near 0 when the session is noisy.
- $P$ shrinks after every session, because something was learned. $I$ is the identity matrix.

A filter of this kind needs only the last estimate and the new session. It never has to read the old sessions again.

$R$ holds the noise of the session type. For races before the weekend and from qualifying on it also holds the race
pace's own estimation covariance times the factor above.

**Odd sessions.** A crash, a red flag or a wrong tyre makes some sessions far off. The noise therefore follows a
Student-t distribution with $\nu$ degrees of freedom. For a group of $r$ differences the filter rescales the noise by

```math
\lambda = \frac{\nu + v^{\top} S^{-1} v}{\nu + r}
```

so a session that does not fit what was expected moves the estimate less.

$v^{\top} S^{-1} v$ measures the surprise and is about $r$ for an ordinary session, which makes $\lambda$ about 1. For
2027, $\nu$ is 6.7: a session of 19 differences that surprises three times as much as usual in this measure has its
noise multiplied by 2.5. A small $\nu$ expects odd sessions often; with a very large one the t distribution becomes the
normal one and every session is taken at its word.

## Settings

The noise of each session type, the drifts, the starting spreads, the winter variances and $\nu$ are not chosen by hand.
For each season they are the values under which the sessions before 1 January of that season were most likely, each
predicted from the sessions before it:

```math
\hat\theta = \arg\max_{\theta} \sum_{g} \ln t_{\nu}\!\left(v_{g};\, 0,\, S_{g}\right)
```

$\theta$ stands for all settings together, $g$ for one group of times and $t_\nu$ for the chance of the surprise $v_g$
under them. The chances of all groups are multiplied; the sum of the logarithms has its highest point at the same
settings and stays in the range of ordinary numbers. Each group is predicted before it is read, so settings that only
explain the past gain nothing.

- The search works on the logarithms and repeats three methods in turn (Powell, L-BFGS-B, Nelder-Mead) until a full
  round gains less than 0.01. Logarithms keep every variance above 0. The methods get stuck in different places, so one
  helps the other on. A gain of 0.01 makes the data only 1 % more likely.
- Each season starts from the settings of the season before, in a chain from 2019.
- The noise of a wet session type is fitted once there are three such sessions, a judgement.
- Fitted settings are saved with a key that covers the code and the data, so nothing is fitted twice.

The noise says how much each kind of session tells about pace. For 2027, in % of a lap:

| Qualifying | Sprint qualifying | FP3 | FP2 | FP1 | Testing | Wet qualifying |
|---:|---:|---:|---:|---:|---:|---:|
| 0.26 | 0.30 | 0.32 | 0.39 | 0.48 | 0.88 | 0.65 |

Weights go with the square of the noise, so by the noise alone a dry qualifying says three times as much as FP1 and six
times as much as a wet one.

`predictor/program.py` records which parts appear, are reset and are observed. The Rust module in `kernels/pace` replays
that record for a set of settings, which is what makes the search possible.

## What leaves the pace model

At a cutoff the model gives the mean and the covariance of every entrant's pace, as qualifying and as race pace
together. The covariance matters as much as the mean: teammates move together, and an uncertain car makes both its
drivers uncertain. The forecasts draw from this joint distribution and never from each driver alone.

A driver or team without any history starts at the middle with the fitted starting spread.

| | Before the weekend | After practice | From qualifying on |
|---|---|---|---|
| Used for | Qualifying | Qualifying in the dry, all qualifying in rain, races before qualifying | Races |
| Race estimation error in $R$ | yes | no | yes |
| Clean race laps a driver needs | 20 | 20 | 5 |
