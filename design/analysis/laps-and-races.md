# Laps, tyres and race events

What the timing feed says about every race and sprint since 2018: which laps can be compared, who ran in traffic, how steadily each
driver drove, how the tyres wore, what each stop cost and what happened on the way. These measurements feed the Race story, Tyre
degradation, Strategies, Overtaking and Fastest laps views, and the [driver ratings](driver-ratings.md).

```mermaid
flowchart LR
    feed["Timing feed"] --> laps["Every lap<br/>laps.session"]
    laps --> fit["Race pace fit"]
    laps --> stops["Pit stops"]
    laps --> events["Race events"]
    fit --> traffic["Clear air, traffic"]
    fit --> wear["Tyre wear"]
    laps --> cons["Consistency"]
    stops --> under["Undercuts"]
    events --> places["Where passes were made"]
```

## Every lap

`laps.session` stores each lap of every race, sprint, qualifying and sprint qualifying: time, sectors, position, tyre and its age, pit
flags, track status, speed traps, and the gap to the car ahead at the three timing lines. A race lap is **clean** when it passes
every rule of the [race pace fit](team-race-pace.md#which-laps-count); otherwise the first rule it fails is stored with it.

`weather.session` stores the feed's readings, about one a minute: air and track temperature, humidity, pressure, rain and wind. A
temperature of exactly 0 °C is a dropped reading.

## Clear air and traffic

Racing laps are green, after lap 1, without a pit stop, on a known tyre.

| State | Rule, at the three timing lines |
|---|---|
| Clear air | More than 2 s behind the car ahead at all of them |
| Traffic | Within 2 s at any of them, the car ahead a rival or a backmarker |
| Close | Within 1 s at any of them |

The time lost on a traffic lap is the lap time less what the race pace fit gives that driver, on that lap and those tyres, in clear air.

Over a season: the share of laps in clear air, and the loss in a typical race (the median, so one race behind a train does not set
the season).

## Consistency

How much a driver's lap times scatter once everything that is not the driver is taken out. One figure, used on every page.

1. **Counted laps:** free of yellow flags, safety car, VSC and red flag; not the start lap, a pit lap or the first lap after a
   restart; not a lap the whole field drove slowly (its median over 1.10 × the race's). Traffic and mistakes count.
2. **The field:** on every lap number with five or more drivers, the median of the counted laps is taken off.
3. **The run:** each run of three or more consecutive laps gets its own straight line, which takes off tyre wear and drift.

```math
s = \sqrt{\frac{\sum r^2}{n - 2k}}
```

in seconds, from at least 10 laps. $r$ is a lap's distance from the line of its run, $n$ the number of laps and $k$ the number of runs.

- **Why squares and a root.** One lap a second off says more against a steady drive than ten laps a tenth off.
- **Why $n - 2k$.** A straight line has two free numbers, its height and its slope, and always bends towards its own laps. Dividing by $n$
  alone would make a race in many short runs look steadier than it was.

A slower car is harder to drive at one pace: its laps scatter more whoever drives it. What a car as quick as his usually adds is learned from every drive of
2018 to 2025 (a line of $\ln(s / s_{\text{middle}})$, the scatter against the race's middle one, on [how quick the car was](driver-ratings.md#the-car-without-the-drive-that-is-rated)) and taken off:

```math
s_{\text{allowed}} = \frac{s}{e^{\beta c}}
```

in seconds, as it would be in the middle car. $c$ is how quick the car was, $\beta$ the slope of that line. The logarithm and the division belong together: a
poor car makes every driver's scatter larger by the same share, not by the same tenths, and the middle car ($c = 0$) divides by 1.

The pages rank by the figure with the car allowed for and show the measured one beside it. A race's figure uses the car as known that weekend (`car_scatter`).

A season's figure is the median of its races, so one wild race does not decide it. A driver is ranked with figures in at least half of them.

## Tyre wear

The [race pace fit](team-race-pace.md#the-fit) gives each compound's wear, in seconds per lap of tyre age, for the race. Each stint's
own wear is the slope of its clean laps against tyre age, with the fit's lap-by-lap effect (fuel, track) taken off.

**Who is easier on the tyres:** each stint's wear less the race's wear on the same compound, pooled over the season by the spread of
tyre age in each stint:

```math
\text{wear} = \frac{\sum_i A_i\,(r_i - r_{\text{race}})}{\sum_i A_i},
\qquad
A_i = \sum (a - \bar a)^2
```

$r_i$ is the wear of stint $i$, $a$ the tyre age on each of its laps. $A_i$ is the weight a slope earns: a stint of thirty laps shows the wear
far better than one of eight, by much more than the number of laps. The standard error comes from the scatter of the stints themselves.

A race in which all cars stopped at about the same time cannot separate wear from fuel; it shows that reason.

## Pit stops

A stop is an in-lap followed by an out-lap.

The time in the pit lane is pit exit less pit entry. The time lost is

```math
\text{lost} = t_{\text{car}} - t_{\text{others}} - d
```

$t_{\text{car}}$ is the car's time between two timing lines, $t_{\text{others}}$ that of the cars that stayed out, and $d$ how much slower or quicker than
them the driver usually is there (under green only). A stop costs more than the time in the lane, because the car also brakes for it and leaves it slowly;
comparing with the cars outside takes in all of that. The lines are the last sector line before the pit lane and the first one after it. The cars that stayed out are the ones that passed the
first line just before and just after the car, within 60 s; between the two, by its own moment. A safety car catches every car at another
place of its lap, so whole laps with the same number are not slow for equally long; cars at one place at one moment are.

- A stop is green, safety car, VSC or red, after the track status between the lines (while the car was in the pit lane, if that was not
  green). Red-flag stops have no time lost, nor has a car that stood in its garage for ten minutes or more.
- Under green, a car more than 5 % slower there than the cars round it is in trouble itself and is not compared with. A figure below
  zero is no figure.
- Under a safety car or VSC, a stop is **priced** only after the first three laps, before the queue has formed (the safety car out for
  150 s, or on the lap before), with the race neutralised while the car was in the lane, and with a car that stayed out within 10 s.
  Otherwise it is listed without a price, with the reason. A race's cost is the median of at least three priced stops.
- On cars that did not stop, where the answer is nought, the error is typically 0.5 s under green and 1 s under a safety car or VSC.

What a crew does with its stops over a season is in [pit crews](pit-crews.md).

## Undercuts and overcuts

A pair is two cars within 3 s at the end of the lap before the first one stops, the other stopping one to five laps later, every lap
between green, and neither stop more than 10 s over the race's median pit lane time.

```math
\text{gain} = \text{gap before the first stop} - \text{gap after the second}
```

Measured after both stops, because in between one car has stopped and the other has not. The car behind stopped first: an **undercut**, which worked when it came out ahead. The car ahead stopped first: an **overcut** by the
other, which worked when that car came out ahead. The chance by gap and laps apart is in
[pit crews](pit-crews.md#undercut-odds).

## Race events

| Event | Rule |
|---|---|
| Start | Grid slot after penalties against the place at the end of lap 1; pit-lane starts marked |
| Safety car, VSC, red flag | From the track status feed, with the leader's laps they covered |
| Penalties | From race control and the stewards' decisions: lap, kind and stated reason |
| Retirements | The cause from the retirement table (F1DB), else the feed's status |
| Passes | Below |

**A pass on track:** car A is behind car B at the end of a lap and ahead at the end of the next, both on track for both laps, neither on
an in-lap or out-lap, and no safety car, VSC or red flag. Lap 1 is counted as the start. A car slowing with a problem counts as
passed.

Where on the lap each pass was made is measured from the [positions](telemetry.md#where-passes-were-made).

## Car updates

`cars.updates` lists the parts each team declared to the FIA before every Grand Prix since the second race of 2024: the component, the
reason (performance, circuit specific, reliability, other), the change and its description, in the team's words.

## Related

[Starts](starts.md) · [Following](following.md) · [Overtaking by circuit](circuit-passing.md) · [Safety-car luck](safety-car-luck.md) ·
[Turning point](turning-point.md)
