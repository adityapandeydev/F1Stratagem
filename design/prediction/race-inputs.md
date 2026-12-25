# Race inputs

The [race simulator](race-simulator.md) needs to know how races behave: how often cars pass, how long a stop takes, how
fast tyres wear, how often a safety car comes out and how often cars retire. All of it is learned from races that finished
before the season of the forecast, or before the forecast itself where the table says so.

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

$$
\hat{x} = \frac{\sum x_r + k \cdot \bar{x}}{n + k}
$$

Counts are treated the same way. With $O$ events seen at a circuit and $E$ expected from the rates of those seasons, the
circuit's factor is

$$
f = \frac{O + k}{E + k}, \qquad \frac{1}{k} = \frac{\sum \left[(O - E)^2 - E\right]}{\sum E^2}
$$

where $1/k$ is how much circuits truly differ, beyond what chance alone would show. If they do not differ, every factor
is 1.

## Passing

A battle is a pair of cars in consecutive places, less than 2.5 s apart at the end of a lap, with this lap and the next
one green and neither car stopping. It counts as a pass when the car behind is ahead a lap later. The coefficients of the
[pass formula](race-simulator.md#battles) are fitted on all battles by logistic regression.

The pace difference used in the fit is not the one measured in that race but the one the model would have forecast: ten
draws per battle from the forecast made at the time. The simulator works with forecast pace, so the fit has to as well.

The circuit's term compares its share of passes with the typical share $s$:

$$
C = \ln \frac{(\text{passes} + 400\,s) / (\text{battles} + 400)}{s}
$$

### Driver attack and defence

In the forecast after qualifying, each driver has an attack and a defence. They come from the three timing lines of a lap:
two cars less than 2.5 s apart at one line, and whether they have changed places at the next.

$$
\operatorname{logit} P(\text{reversed}) = \text{gap band} + \gamma \Delta + \text{sector} + A_{\text{behind}} - D_{\text{ahead}}
$$

Both terms have a normal prior with spread 0.3 around zero and are limited to ±0.6. A driver without history has 0.

### Held-up gaps

A car that is faster than the car ahead and stays close behind it for several laps is held up. The simulator takes the
distribution of the gaps those cars keep (21 quantiles, from 0.35 s to 8 s) and the average length of a hold. At least
1,000 such laps are needed.

## Stops

| Value | How |
|---|---|
| Number of stops | The most common count at the circuit, shrunk by 2 races towards all circuits |
| Other counts | Per pace group (1 to 8, 9 to 14, rest): the chance of one stop more or fewer, from finishers since 2014 |
| When | Average share of the race distance of the first, second and third stop, from cars that stopped under green; used from qualifying on, with 30 cars per count. Otherwise stints of equal length |
| Pit loss | Median time lost by a green-flag stop against the cars that stayed out, shrunk by 2 races |
| Slow stops | Every stop's pit lane time against its race's median, since 2014 |
| Loss under a safety car | Median neutralised loss divided by the median green one |

## Tyre wear

Wear is the lap time a car loses per lap of tyre age, in % of a lap.

- **Before the weekend and after practice** the wear of a past race is read with an effect for every lap shared by the
  field, so no fuel rate is assumed. **From qualifying on** it comes from the [race pace fit](pace-model.md#race-pace).
- **Practice** gives a first look at this weekend: the median slope of the long runs, with fuel added back. A long run
  needs 5 laps on 4 tyre ages, and a session 3 long runs.
- **The forecast** combines the two. The weights are fitted on earlier races, once there are 15 with both values:

$$
\text{wear} = a + b \cdot \text{practice wear} + c \cdot \text{circuit's past wear}, \qquad 0 \le \text{wear} \le 0.3
$$

Without practice the circuit's past wear is used.

### Team wear

Some cars are kinder to their tyres. A race gives each team's difference from the field through

$$
100 \ln t = \text{lap} + \text{stint} + \text{wear}_{\text{compound}} \cdot \text{age} + \delta_{\text{team}} \cdot \text{age} + \text{noise}
$$

on clean laps out of traffic. A team's next race is predicted by the average of its earlier ones, weighted by how recent
and how well measured they are, and pulled to zero by how much teams differ lastingly. Each simulation draws the team's
difference once from that average and its spread, shared by both cars. The model needs 20 races.

## Neutralisations

Races since 2018 carry the track status. Before that, a neutralisation is read from lap times: a lap whose median is more
than 10 % slower than the race's typical lap (25 % for lap 1).

The chance that one begins on a lap is

$$
h_{\text{lap}} = h_{0} \cdot f_{\text{circuit}}
$$

with one base rate $h_0$ for laps 1 and 2 and one for all later laps, both from the last three seasons, and $f$ the
circuit's factor from all races since 1996. The mix of safety car, virtual safety car and red flag, their lengths and the
share of red flags that end a race are those observed since 2018.

## Retirements

The chance to retire has two sources:

$$
P_i = r_{\text{incident}} \cdot f_{\text{circuit}} + r_{\text{mechanical}} \cdot f_{\text{team}}
$$

- **Base rates** come from the last three seasons. Retirements without a known cause are shared out like the known ones.
- **The circuit's factor** compares its incidents with those expected, since 1996.
- **The team's factor** compares its mechanical failures this season with those expected. It starts from last season's,
  of which 42 % of the difference to 1 is kept, with the weight of 4 expected failures.

## Race length and lap time

The number of laps comes from the table of race distances (f1data's `config/circuits/race-distances.csv`), or else from the most laps completed
in an earlier race on the same layout. The typical lap is the median of the best laps in this weekend's dry qualifying
times the usual ratio of race to qualifying laps (about 1.075). Before qualifying it is the green lap of the latest dry
race on the layout.
