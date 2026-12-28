# Race inputs

The [race simulator](race-simulator.md) needs to know how races behave: how often cars pass, how long a stop takes, how
fast tyres wear, how often a safety car comes out and how often cars retire. All of it is learned from races that
finished before the season of the forecast, or before the forecast itself where the table says so.

```mermaid
flowchart LR
    laps[("Race laps<br/>2018 on")] --> pass["Passing"]
    laps --> stops["Stops and pit loss"]
    laps --> wear["Tyre wear"]
    laps --> neutral["Neutralisations"]
    jol[("Results, laps, stops<br/>1996 on")] --> neutral
    jol --> stops
    jol --> ret["Retirements"]
    causes[("Retirement causes")] --> ret
    fp["This weekend's practice"] --> wear
    pass --> sim["Race simulator"]
    stops --> sim
    wear --> sim
    neutral --> sim
    ret --> out["Outcomes"]
```

| Input | Learned from | Up to |
|---|---|---|
| Pass model | Dry races since 2018 | The season start |
| Circuit's passing | The same | The forecast |
| Driver attack and defence | Dry races since 2019 | The forecast |
| Held-up gaps | Dry races since 2018 | The season start |
| Stops, pit loss, wear | Dry races of the tyre era (from 2022 for 18-inch tyres) | The season start |
| Team wear | Dry races of the tyre era | The forecast |
| Neutralisations | Races since 1996 | The season start |
| Retirements | Races since 1996 | The forecast |

## Shrinking

A circuit has few races, so its own numbers are uncertain. They are pulled towards the typical value, as if the circuit
had $k$ more ordinary races:

```math
\hat{x} = \frac{\sum x_r + k \cdot \bar{x}}{n + k}
```

$x_r$ is the value of race $r$, $n$ the number of races at the circuit and $\bar{x}$ the typical value of all circuits.
With $n = k$ races the circuit's own figure counts half; with none, the circuit is an ordinary one.

Counts are treated the same way. With $O$ events seen at a circuit and $E$ expected from the rates of those seasons, the
circuit's factor is

```math
f = \frac{O + k}{E + k}, \qquad \frac{1}{k} = \frac{\sum \left[(O - E)^2 - E\right]}{\sum E^2}
```

where $1/k$ is how much circuits truly differ, beyond what chance alone would show. If they do not differ, every factor
is 1.

- Events are compared with those expected and not counted alone, because some seasons had more of them everywhere.
- Chance alone makes $(O - E)^2$ about as large as $E$. What is left after taking $E$ off is the real difference, and
  dividing by $E^2$ makes it a share.
- The more circuits differ, the smaller is $k$ and the more a circuit's own count is believed. So the data set the
  strength of the pull, not a judgement.

## Passing

A battle is a pair of cars in consecutive places, less than 2.5 s apart at the end of a lap, with this lap and the next
one green and neither car stopping. [99 % of passes](race-simulator.md#battles) begin that close. It counts as a pass
when the car behind is ahead a lap later. The coefficients of the [pass formula](race-simulator.md#battles) are fitted
on all battles by logistic regression.

The pace difference used in the fit is not the one measured in that race but the one the model would have forecast: ten
draws per battle from the forecast made at the time. The simulator works with forecast pace, so the fit has to as well.
Ten is a judgement: enough to spread the uncertainty over the fit.

The circuit's term compares its share of passes with the typical share $s$:

```math
C = \ln \frac{(\text{passes} + 400\,s) / (\text{battles} + 400)}{s}
```

The logarithm makes twice as many passes as usual and half as many equally large, with opposite signs, and an ordinary
circuit 0. The 400 are [battles of an ordinary circuit](#shrinking), a judgement: about one race's worth, as a dry race
has 374 on average.

### Driver attack and defence

In the forecast after qualifying, each driver has an attack and a defence. They come from the three timing lines of a
lap: two cars less than 2.5 s apart at one line, and whether they have changed places at the next.

```math
\text{logit}\, P(\text{reversed}) = \text{gap band} + \gamma \Delta + \text{sector} + A_{\text{behind}} - D_{\text{ahead}}
```

$\Delta$ is the difference in pace and $\gamma$ its weight, $A$ the attack of the driver behind and $D$ the defence of
the driver ahead. Both terms have a normal prior with spread 0.3 around zero and are limited to ±0.6. A driver without
history has 0. On this scale 0.3 multiplies the odds of a pass by 1.35 and 0.6 by 1.8, so a driver matters but never
decides alone. Both numbers are a judgement.

### Held-up gaps

A car that is faster than the car ahead and stays close behind it for several laps is held up. The simulator takes the
distribution of the gaps those cars keep (21 quantiles, from 0.35 s to 8 s) and the average length of a hold. At least
1,000 such laps are needed, a judgement. 21 quantiles are one for every 5 % of the laps, from the closest to the
furthest; between them the simulator draws evenly. Quantiles keep the shape of the real gaps, many short ones and a few
long ones.

## Stops

| Value | How |
|---|---|
| Number of stops | The most common count at the circuit, shrunk by 2 races towards all circuits |
| Other counts | Per pace group (1 to 8, 9 to 14, rest): the chance of one stop more or fewer, from finishers since 2014 |
| When | Average share of the race distance of the first, second and third stop, from cars that stopped under green; used from qualifying on, with 30 cars per count. Otherwise stints of equal length |
| Pit loss | Median time lost by a green-flag stop against the cars that stayed out, shrunk by 2 races |
| Slow stops | Every stop's pit lane time against its race's median, since 2014 |
| Loss under a safety car | Median neutralised loss divided by the median green one |

- The pull of 2 races is a judgement. It is a weak one, as these values partly repeat: a circuit's pit loss at one visit
  and at the next have a correlation of 0.54.
- Medians, because one stop with a stuck wheel would move a mean.
- 2014 is the first season of the hybrid cars. The pace groups and the 30 cars are a judgement.

## Tyre wear

Wear is the lap time a car loses per lap of tyre age, in % of a lap.

- **Before the weekend and after practice** the wear of a past race is read with an effect for every lap shared by the
  field, so no fuel rate is assumed. **From qualifying on** it comes from the [race pace fit](pace-model.md#race-pace).
- **Practice** gives a first look at this weekend: the median slope of the long runs, with fuel added back. A long run
  needs 5 laps on 4 tyre ages, and a session 3 long runs, a judgement. Its correlation with the wear in the race is 0.51
  on 18-inch tyres and was 0.38 on the 13-inch ones, so it helps but does not decide.
- **The forecast** combines the two. The weights are fitted on earlier races, once there are 15 with both values:

```math
\text{wear} = a + b \cdot \text{practice wear} + c \cdot \text{circuit's past wear}, \qquad 0 \le \text{wear} \le 0.3
```

Without practice the circuit's past wear is used. The limits are a judgement: tyres do not get quicker with age, and 0.3
is about five times the usual wear. $a$, $b$ and $c$ are fitted by least squares.

### Team wear

Some cars are kinder to their tyres. A race gives each team's difference from the field through

```math
100 \ln t = \text{lap} + \text{stint} + \text{wear}_{\text{compound}} \cdot \text{age} + \delta_{\text{team}} \cdot \text{age} + \text{noise}
```

on clean laps out of traffic. $\delta_{\text{team}}$ is the team's difference. The effect of each lap takes up fuel and
track, which are the same for everybody, and the effect of each stint the driver's own pace. A team's next race is
predicted by the average of its earlier ones, weighted by how recent and how well measured they are, and pulled to zero
by how much teams differ lastingly. Each simulation draws the team's difference once from that average and its spread,
shared by both cars. The model needs 20 races, a judgement. Teams differ lastingly by 0.010 % of a lap per lap of age
and by another 0.020 % from race to race, so one race says little about the next.

## Neutralisations

Races since 2018 carry the track status. Before that, a neutralisation is read from lap times: a lap whose median is
more than 10 % slower than the race's typical lap (25 % for lap 1, which begins from a standstill). In 2018, which has
both, this finds the right number in 18 of 20 races.

The chance that one begins on a lap is

```math
h_{\text{lap}} = h_{0} \cdot f_{\text{circuit}}
```

with one base rate $h_0$ for laps 1 and 2 and one for all later laps, both from the last three seasons, and $f$ the
circuit's [factor](#shrinking) from all races since 1996. The first two laps are apart because far more begin there: for
2027 the rate is 16 % a lap, and 1.8 % afterwards. Three seasons keep the base rate up to date and are a judgement; the
circuit's factor needs all the races there are, because a circuit has only one a year. The mix of safety car, virtual
safety car and red flag, their lengths and the share of red flags that end a race are those observed since 2018.

## Retirements

The chance to retire has two sources:

```math
P_i = r_{\text{incident}} \cdot f_{\text{circuit}} + r_{\text{mechanical}} \cdot f_{\text{team}}
```

The two are added, because a car retires from one or the other. An incident depends on where the race is, a failure on
who built the car.

- **Base rates** come from the last three seasons. Retirements without a known cause are shared out like the known ones.
- **The circuit's factor** compares its incidents with those expected, since 1996.
- **The team's factor** compares its mechanical failures this season with those expected. It starts from last season's,
  of which 42 % of the difference to 1 is kept, with the weight of 4 expected failures. 42 % is how much of it repeated
  from one season to the next from 2014 to 2022. A weight of 4 lets teams differ by about half of the usual rate
  ($1/\sqrt{4}$), close to the 0.04 around 0.10 measured.

## Race length and lap time

The number of laps comes from the table of race distances (f1data's `config/circuits/race-distances.csv`), or else from
the most laps completed in an earlier race on the same layout. The typical lap is the median of the best laps in this
weekend's dry qualifying times the usual ratio of race to qualifying laps (about 1.075, steady from 2018 to 2024 with a
spread of 1.5 %). Before qualifying it is the green lap of the latest dry race on the layout.
