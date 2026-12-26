# Pace model

The pace model answers one question at any moment: how fast is every car and every driver now, and how sure is that?

It reads every session since 2018 in order and keeps a running estimate. Qualifying and race forecasts both start from it.

## What pace is made of

Pace is measured on a logarithmic scale, so a difference of 1 is about 1 % of a lap time. Lower is faster.

$$
y = 100 \cdot \ln(\text{lap time})
$$

A driver's pace in a session is a sum of parts:

$$
y_{d,s} = \text{car}_{c} + \text{driver}_{d} + \text{offset}_{c,k} + \text{weekend}_{c,e} + \text{race}_{d}\,[k = \text{race}] + \varepsilon_{s}
$$

| Part | Belongs to | Meaning |
|---|---|---|
| Car | Team (its lineage, so a renamed team continues) | The car's qualifying pace |
| Driver | Driver | What the driver adds in any car |
| Offset | Team and session type $k$ | How the team's practice, sprint qualifying, testing or race pace differs from its qualifying pace |
| Weekend | Team and event $e$ | How the car suits this weekend; gone at the next event |
| Race | Driver | How much better or worse the driver is in races than over one lap |
| Noise $\varepsilon$ | Session type | Everything else about one lap or one race |

Qualifying is the reference and has no offset. Two teammates share the car, its offsets and its weekend. That is what
separates a driver from a car: teammates differ only by the driver, and a driver who changes teams takes that part along.

## What each session gives

Lap times are only compared within a group of cars that ran under the same conditions.

| Session | Group | Value per driver |
|---|---|---|
| Qualifying, sprint qualifying | Each segment (Q1, Q2, Q3) apart | Best time of the segment |
| Practice, testing | The session | Best lap that is neither an in lap nor an out lap and was not deleted |
| Race | The race | [Race pace](#race-pace) on equal tyres and fuel |

A time more than 7 % behind the group's best is not a pace and is left out. One driver of the group is the reference and
the others enter as differences to them, so the track's own speed drops out.

A session counts as wet when more than 5 % of its timed laps were driven on intermediate or wet tyres. Wet sessions have
their own noise and share the offsets of the dry ones. The sprint is not read here; it enters through the [weekend
evidence](weekend-evidence.md).

### Race pace

Race laps are made comparable first. Clean laps of a dry race are green, timed and accurate, not lap 1, not an in or out
lap, and within 7 % of the race's median. All of them are fitted together:

$$
100 \ln t + 0.065 \cdot \text{lap} = \text{driver} + \text{compound} + \text{wear}_{\text{compound}} \cdot \text{tyre age} + \text{noise}
$$

- **Fuel** is a fixed 0.065 % per lap. Within a stint, fuel burn and tyre age rise together, so one race cannot separate
  them.
- **Wear** is one rate per compound with at least 30 laps and two tyre ages. The other compounds share one.
- Laps more than three robust standard deviations from the fit are removed and the fit is repeated, up to three times.
- A race whose drivers cannot all be compared keeps the largest group that can.
- A driver needs 20 clean laps before the weekend and after practice, and 5 in the race forecasts from qualifying on.
- In a wet or drying race, every lap gets an effect shared by the field, and so does the gap between slicks,
  intermediates and wets on the laps where two of them run.

The fit also gives its own estimation error. That error assumes independent laps, and laps of one stint are not: they
share the fuel, the tyre phase and the traffic. The understatement is measured by splitting drivers' races in two and
comparing the halves. The factor is about 7 to 8 on the variance, and it is measured again before every season on the
seasons before it (`stintnoise.STINT_SCALE`).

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

$$
P_{jj} \leftarrow P_{jj} + q_{j} \cdot \frac{\Delta}{14}
$$

**Winter.** At a season start cars and drivers get more variance. For cars it is multiplied in seasons with new technical
regulations (2022 and 2026). The first sessions of such a year therefore move the estimates a lot.

**A session.** With the differences $z$ of a group, the design $H$ that says which parts each driver has, and the noise
covariance $R$:

$$
v = z - H m, \qquad S = H P H^{\top} + R, \qquad K = P H^{\top} S^{-1}
$$

$$
m \leftarrow m + K v, \qquad P \leftarrow (I - K H)\, P
$$

$R$ holds the noise of the session type. For races before the weekend and from qualifying on it also holds the race
pace's own estimation covariance times the factor above.

**Odd sessions.** A crash, a red flag or a wrong tyre makes some sessions far off. The noise therefore follows a
Student-t distribution with $\nu$ degrees of freedom. For a group of $r$ differences the filter rescales the noise by

$$
\lambda = \frac{\nu + v^{\top} S^{-1} v}{\nu + r}
$$

so a session that does not fit what was expected moves the estimate less.

## Settings

The noise of each session type, the drifts, the starting spreads, the winter variances and $\nu$ are not chosen by hand.
For each season they are the values under which the sessions before 1 January of that season were most likely, each
predicted from the sessions before it:

$$
\hat\theta = \arg\max_{\theta} \sum_{g} \ln t_{\nu}\!\left(v_{g};\, 0,\, S_{g}\right)
$$

- The search works on the logarithms and repeats three methods in turn (Powell, L-BFGS-B, Nelder-Mead) until a full round
  gains less than 0.01.
- Each season starts from the settings of the season before, in a chain from 2019.
- The noise of a wet session type is fitted once there are three such sessions.
- Fitted settings are saved with a key that covers the code and the data, so nothing is fitted twice.

`predictor/program.py` records which parts appear, are reset and are observed. The Rust module in `kernels/pace` replays
that record for a set of settings, which is what makes the search possible.

## What leaves the pace model

At a cutoff the model gives the mean and the covariance of every entrant's pace, as qualifying and as race pace together.
The covariance matters as much as the mean: teammates move together, and an uncertain car makes both its drivers
uncertain. The forecasts draw from this joint distribution and never from each driver alone.

A driver or team without any history starts at the middle with the fitted starting spread.

| | Before the weekend | After practice | From qualifying on |
|---|---|---|---|
| Used for | Qualifying | Qualifying in the dry, all qualifying in rain, races before qualifying | Races |
| Race estimation error in $R$ | yes | no | yes |
| Clean race laps a driver needs | 20 | 20 | 5 |
