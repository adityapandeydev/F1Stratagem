# Race simulator

The simulator runs a Grand Prix lap by lap, thousands of times. It keeps one number per car, its race time so far; the
running order is the order of those times. Everything that happens in a race changes them.

It is written in Rust (`kernels/race`) and driven by `predictor/race_sim.py`. What it is given (stops, wear, passing,
safety cars) is described in [race inputs](race-inputs.md).

Where a fixed number rests on a measurement, the measurement is given: dry races of 2018 to 2025, unless the text says
otherwise. The others are a judgement and are named as one.

## One simulated race

```mermaid
flowchart TD
    subgraph given ["What the simulator is given"]
        direction LR
        pace["Race pace<br/>of every car"] ~~~ grid["Starting grid"] ~~~ inputs["Stops, tyre wear,<br/>passing, safety cars"]
    end
    given --> start["Start<br/>0.25 s per grid place + start noise"]
    start --> plan["Each car's stops planned,<br/>its team's tyre wear drawn"]
    plan --> lap{"Next lap:<br/>neutralised?"}
    lap -->|"no"| time["Lap time added<br/>pace + tyre wear + noise"]
    time --> battle["Front to back:<br/>pass, or be held up"]
    battle --> pit["Stops due now:<br/>pit loss added, new tyres"]
    pit --> more{"Laps left?"}
    lap -->|"safety car or red flag"| close["Due stops taken,<br/>field closes up"]
    lap -->|"virtual safety car"| vsc["Due stops taken,<br/>gaps kept"]
    close --> more
    vsc --> more
    more -->|"yes"| lap
    more -->|"no"| flag["Order at the flag"]
    flag --> count["Thousands of races counted:<br/>the chance of every position"]
```

## The start

A car in grid place $g$ begins with

```math
T_i = 0.25\,(g_i - 1) + \sigma_{\text{start}} \cdot n_i \quad \text{seconds}
```

- $n_i$ is a random number with mean 0 and spread 1 from the normal distribution, a new one for every car. Small
  differences are common in it and large ones rare.
- $\sigma_{\text{start}}$ is how much starts differ, one of the [settings](race-forecast.md#settings) learned from
  earlier seasons.
- 0.25 s per place is a judgement. The grid places are 8 m apart, which a car covers in 0.25 s at about 115 km/h. The
  field then spreads out by itself through pace and battles: at the end of a real first lap the middle gap is 0.7 s.

## A green lap

Every car is given its lap time:

```math
t_i = \frac{\text{pace}_i}{100} L + w_i \cdot a_i + \frac{0.55}{100} L \cdot n_i
```

$L$ is the circuit's typical race lap in seconds, $w_i$ the car's tyre wear in seconds per lap, $a_i$ the age of its
tyres. The pace is relative to the field, so only the differences between cars matter.

- Pace and noise are in % of a lap, because the same difference between two cars costs more seconds on a long lap.
  $L / 100$ turns them into seconds.
- $w_i \cdot a_i$ makes a set of tyres lose the same time with every lap of its age. This is the form in which wear is
  [measured](race-inputs.md#tyre-wear).
- 0.55 % is about half a second on a 90 s lap. Clean laps of real races scatter around their driver's pace by 0.52 % in
  the middle race, and by 0.43 to 0.61 % in half of the races.
- Every lap draws a noise of its own. In real races good and poor laps come partly in runs, which the simulator does not
  copy.

## Battles

Cars are then taken from front to back. A car that began the lap less than 2.5 s behind the car ahead fights it. With
the gap $x$ in seconds and the difference in lap time $\Delta$ (behind minus ahead, so negative is faster), limited to
±3 s:

```math
\text{logit}\, P(\text{pass}) = b_0 + b_1 x + b_2 \ln x + b_3 \Delta + b_4 \Delta x + b_5 C + A_{\text{behind}} - D_{\text{ahead}}
```

$\text{logit}(P) = \ln \frac{P}{1 - P}$ is the logarithm of the odds. On this scale every influence can simply be added,
and the chance that comes out always lies between 0 and 1. The weights $b_0$ to $b_5$ are [learned from real
battles](race-inputs.md#passing).

| Term | Meaning |
|---|---|
| $x$ and $\ln x$ | The gap. The logarithm changes most at the smallest gaps, where the chance changes most as well: a third of the real battles closer than 0.5 s end in a pass, one in 14 from 0.5 to 1 s, one in 75 from 1 to 1.5 s |
| $\Delta$ | How much faster the car behind is |
| $\Delta x$ | Lets the effect of speed depend on the gap. Being 1 s a lap faster multiplies the odds by 2.7 at 0.25 s and by 10 at 2.5 s (2027, after qualifying) |
| $C$ | How easy passing is at this circuit |
| $A$, $D$ | The attack of the driver behind and the defence of the driver ahead (forecast after qualifying) |

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0, #e0862a, #2f9e77"}}}}%%
xychart-beta
    title "Chance of a pass on one lap"
    x-axis "gap at the start of the lap, seconds" 0.1 --> 2.5
    y-axis "%" 0 --> 80
    line [76.4, 64.6, 53.6, 43.6, 34.6, 27, 20.7, 15.7, 11.8, 8.8, 6.5, 4.8, 3.6, 2.6, 1.9, 1.4, 1.1, 0.8, 0.6, 0.4, 0.3, 0.2, 0.2, 0.1, 0.1]
    line [67.5, 53.1, 41.1, 31.1, 23.1, 16.9, 12.2, 8.8, 6.3, 4.5, 3.2, 2.3, 1.6, 1.2, 0.8, 0.6, 0.4, 0.3, 0.2, 0.2, 0.1, 0.1, 0.1, 0, 0]
    line [57.1, 41.3, 29.6, 20.9, 14.6, 10.1, 6.9, 4.8, 3.3, 2.2, 1.5, 1.1, 0.7, 0.5, 0.3, 0.2, 0.2, 0.1, 0.1, 0.1, 0, 0, 0, 0, 0]
```

From the highest curve to the lowest, the car behind is 1 s a lap faster, 0.5 s faster and equally fast. The curves are
the formula with the weights for 2027 after qualifying, at a circuit where passing is as easy as usual and between two
equal drivers.

- **2.5 s**: 99 % of the passes on green laps without a stop begin closer than that.
- **±3 s**: a bound, so that an extreme difference cannot make a pass certain. The race pace of only 5 in about 55,000
  real pairs this close differed by more.

$\Delta$ includes the tyres but not the lap's noise, so a car on fresh tyres passes more easily. On its first flying lap
after a green-flag stop and within 1.5 s of the car ahead, a car gets the exit shift of the [race day
values](race-forecast.md#race-day-values) on top. The battles the weights are learned from leave out the laps next to a
stop, so the formula alone does not know how easy these passes are: within 1.5 s they happen on 56 % of such laps,
against 9 % on other laps. Nine in ten passes on that lap begin within 1.5 s.

- **Passed.** The two change places. The passed car is at least 0.35 s behind and the passer stays behind the next car
  ahead. A car gains at most one place per lap; of the cars that gain places on the track on a real lap, 98 % gain
  exactly one.
- **Not passed.** The car behind cannot drive through the car ahead. From qualifying on it settles at a gap of its own,
  drawn from the gaps that held-up cars keep in real races, and stays there while its own pace would bring it closer. On
  each lap it may leave the gap to attack, with a chance of 1 divided by the usual length of such a hold. In the earlier
  forecasts it is held at 0.35 s.

  Held-up cars rarely sit right behind the car ahead: their middle gap is 0.8 s. A chance of $1/m$ on every lap makes a
  hold last $m$ laps on average, as long as nothing else ends it; real holds last about 10. 0.35 s is the closest
  because only 2 % of the cars that fail to pass are closer one lap later.

This is how a fast car loses a race behind a slower one: its pace is there, but it is not used.

## Stops

One planned number of stops is drawn for the race from the circuit's usual number. The field shares it, because cars in
one race mostly follow the same plan: between 63 and 83 % of the finishers, depending on their place on the grid, make
the race's most common number of stops. Each car may leave that plan with a chance that depends on where its pace ranks
it. A stop is planned at a share of the race distance, moved by the car's own noise:

```math
\text{lap}_j = \text{share}_j \cdot N + \sigma_{\text{stint}} \cdot n
```

$N$ is the number of laps, and the share says how much of the race is usually over at stop $j$. A share fits every circuit, a
lap number only one race length. The [usual shares](race-inputs.md#stops) for 2027 are 0.44 for one stop, and 0.26 and
0.63 for two. $\sigma_{\text{stint}}$ is the spread of planned stops, another of the
[settings](race-forecast.md#settings).

At the stop the car loses the circuit's pit loss plus a random slow-stop time taken from real stops, and starts again
with tyres of age 0. Every car stops at least once, because the rules ask for two different tyre compounds in a dry
race.

## Neutralisations

On every green lap a neutralisation begins with that lap's chance. Its kind and its length are drawn from those that
happened. Real races thus decide how often short and long ones occur, without a formula for it.

| | Safety car | Virtual safety car | Red flag |
|---|---|---|---|
| Field | Closes up to 0.52 s per car | Gaps stay | Closes up |
| Passing | none | none | none |
| Tyres | Stop possible at a reduced loss | Stop possible at a reduced loss | New tyres for everyone |
| End of race | no | no | With the observed chance the race is not restarted |

A car whose next stop is due within 6 laps takes it at once. A stop then costs less, because the others are slow: the
loss is multiplied by the ratio seen in real races (0.85 for 2027; about 0.83 without data).

## Result

The order of the race times at the flag is the finishing order of that simulation. Cars that retire are placed
afterwards, so in the simulation they keep running and still hold up others.

## Random numbers

Every simulation has its own generator, seeded from the forecast's seed and its number. The result does not depend on
how many threads run. Before qualifying the numbers are tied to the lap, the car and the purpose, so two settings can be
compared on the same luck.

## Values fixed in the simulator

| Value | Setting | Why |
|---|---|---|
| Gap within which cars fight | 2.5 s | 99 % of passes begin closer |
| Closest a car follows | 0.35 s | 2 % of the cars that fail to pass are closer a lap later |
| Grid spacing at the start | 0.25 s per place | A judgement: the time for 8 m at about 115 km/h |
| Lap-to-lap noise | 0.55 % of a lap | Near the scatter of clean laps, 0.52 % |
| Gap per car when a safety car ends | 0.52 s | Near the middle gap in real races, 0.48 s |
| A stop is taken early under a neutralisation | Within 6 laps | A judgement: near enough to its time that the cheaper stop is worth it |
