# Race simulator

The simulator runs a Grand Prix lap by lap, thousands of times. It keeps one number per car, its race time so far; the
running order is the order of those times. Everything that happens in a race changes them.

It is written in Rust (`kernels/race`) and driven by `predictor/race_sim.py`. What it is given (stops, wear, passing,
safety cars) is described in [race inputs](race-inputs.md).

## One simulated race

```mermaid
flowchart TD
    start["Start<br/>0.25 s per grid place + start noise"] --> plan["Each car's stops planned,<br/>its team's tyre wear drawn"]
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
```

## The start

A car in grid place $g$ begins with

$$
T_i = 0.25\,(g_i - 1) + \sigma_{\text{start}} \cdot n_i \quad \text{seconds}
$$

## A green lap

Every car is given its lap time:

$$
t_i = \frac{\text{pace}_i}{100} L + w_i \cdot a_i + \frac{0.55}{100} L \cdot n_i
$$

$L$ is the circuit's typical race lap in seconds, $w_i$ the car's tyre wear in seconds per lap, $a_i$ the age of its
tyres. The pace is relative to the field, so only the differences between cars matter.

## Battles

Cars are then taken from front to back. A car that began the lap less than 2.5 s behind the car ahead fights it. With
the gap $x$ in seconds and the difference in lap time $\Delta$ (behind minus ahead, so negative is faster), limited to
±3 s:

$$
\operatorname{logit} P(\text{pass}) = b_0 + b_1 x + b_2 \ln x + b_3 \Delta + b_4 \Delta x + b_5 C + A_{\text{behind}} - D_{\text{ahead}}
$$

| Term | Meaning |
|---|---|
| $C$ | How easy passing is at this circuit |
| $A$, $D$ | The attack of the driver behind and the defence of the driver ahead (forecast after qualifying) |

$\Delta$ includes the tyres, so a car on fresh tyres passes more easily. On its first flying lap after a green-flag stop
and within 1.5 s of the car ahead, a car gets the exit shift of the [race day values](race-forecast.md#race-day-values)
on top.

- **Passed.** The two change places. The passed car is at least 0.35 s behind and the passer stays behind the next car
  ahead. A car gains at most one place per lap.
- **Not passed.** The car behind cannot drive through the car ahead. From qualifying on it settles at a gap of its own,
  drawn from the gaps that held-up cars keep in real races, and stays there while its own pace would bring it closer. On
  each lap it may leave the gap to attack, with a chance of 1 divided by the usual length of such a hold. In the earlier
  forecasts it is held at 0.35 s.

This is how a fast car loses a race behind a slower one: its pace is there, but it is not used.

## Stops

One planned number of stops is drawn for the race from the circuit's usual number. Each car may leave that plan with a
chance that depends on where its pace ranks it. A stop is planned at a share of the race distance, moved by the car's own
noise:

$$
\text{lap}_j = \text{share}_j \cdot N + \sigma_{\text{stint}} \cdot n
$$

At the stop the car loses the circuit's pit loss plus a random slow-stop time taken from real stops, and starts again
with tyres of age 0. Every car stops at least once.

## Neutralisations

On every green lap a neutralisation begins with that lap's chance. Its kind and its length are drawn from those that
happened.

| | Safety car | Virtual safety car | Red flag |
|---|---|---|---|
| Field | Closes up to 0.52 s per car | Gaps stay | Closes up |
| Passing | none | none | none |
| Tyres | Stop possible at a reduced loss | Stop possible at a reduced loss | New tyres for everyone |
| End of race | no | no | With the observed chance the race is not restarted |

A car whose next stop is due within 6 laps takes it at once. A stop then costs less, because the others are slow: the
loss is multiplied by the ratio seen in real races (about 0.83 without data).

## Result

The order of the race times at the flag is the finishing order of that simulation. Cars that retire are placed
afterwards, so in the simulation they keep running and still hold up others.

## Random numbers

Every simulation has its own generator, seeded from the forecast's seed and its number. The result does not depend on how
many threads run. Before qualifying the numbers are tied to the lap, the car and the purpose, so two settings can be
compared on the same luck.

## Values fixed in the simulator

| Value | Setting |
|---|---|
| Gap within which cars fight | 2.5 s |
| Closest a car follows | 0.35 s |
| Grid spacing at the start | 0.25 s per place |
| Lap-to-lap noise | 0.55 % of a lap |
| Gap per car when a safety car ends | 0.52 s |
| A stop is taken early under a neutralisation | Within 6 laps |
