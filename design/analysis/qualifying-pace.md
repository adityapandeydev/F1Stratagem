# Qualifying pace

Two measurements per qualifying session from 1996: team qualifying pace (the car with its drivers) and car-only qualifying
pace (after adjusting for the drivers' estimated contributions).

## Times and conditions

Every driver's valid time in every part (segment) of qualifying, and each segment's conditions: from 2018 a segment is wet or
mixed when any of its laps ran on intermediate or wet tyres, and uniform when every lap ran on the same kind of tyre (all dry
or all wet, all known); before 2018 the reviewed labels in f1data's history config. A time more than 5 % slower than its
segment's median is not a competitive lap. The limit cuts cool-down and broken-off laps and hardly anything else: of the dry gaps
between teammates that remain, fewer than 1 in 200 is over 3 %.

A session's class: dry, wet (2018 on, every segment wet and uniform), mixed, uncertain or unknown.

## Team qualifying pace

Each team's quickest valid lap across the eligible segments, from either driver, as the gap to the quickest team in percent
and seconds. In a dry session the quickest lap may come from any segment, so a team knocked out early had fewer chances to set
a time on a faster track. A single lap has no range.

When conditions changed during the session, only one segment is compared: the latest uniform segment every measured team ran
(2018 on). A mixed session before 2018, or one with no such segment, is unmeasured with that reason. Dry sessions count in
the season tables.

A diagnostic second figure fits the teams' best lap $t$ per segment, when every pair of consecutive segments shares at least four
teams:

```math
100 \ln t = \text{team} + \text{segment}
```

The logarithm turns a sum into percentages: a track that is 0.5 % quicker makes every car 0.5 % quicker, whatever its lap time.

## Car-only qualifying pace

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 280}}}%%
flowchart TB
    start{"Dry or uncertain,<br/>in two parts or more?"}
    start -- "yes" --> last["Each driver's best lap<br/>of the last part reached"]
    last --> move["Moved to the final part<br/>by what the track gained"]
    start -- "no" --> one["One part of the session<br/>for the whole field"]
    move --> gap["Gap to the quickest,<br/>less the driver's qualifying skill"]
    one --> gap
    gap --> car["<b>The car</b><br/>its drivers, the surer one counting more"]
```

**Knockout sessions** (dry or uncertain, two or more segments): each driver's best lap of the latest segment they ran is moved
to the final segment by how much the track improved. The improvement from one segment to the next is the median gain of the
"bubble" drivers who went through: the slowest five advancing from Q1 to Q2 and the slowest three from Q2 to Q3, plus anyone
tied with the last of them; from 2018 only those on the same tyre in both segments.

```math
\text{gain} = 100 \cdot \frac{t_1 - t_2}{t_1},
\qquad
t_{\text{moved}} = t \left(1 - \frac{\text{gain}}{100}\right)
```

- $t_1$ and $t_2$ are one driver's best laps in the two segments, $t$ the lap to be moved.
- **Why the slowest who go through.** They have to push in both segments. A quick car can go through without its best lap, and its
  gain would then be partly held-back pace.
- **Why the median.** One mistake or one perfect lap does not move it.
- **What it gives.** An unmoved lap from an earlier segment is on average 0.4 % slower than the same driver's next one; a moved lap
  is typically within 0.3 % of it and leans to neither side.

The uncertainty of that improvement comes from earlier dry knockout sessions of the same qualifying format era (2006-2009,
2010-2017, 2018 on), counted separately per transition. Until five such sessions exist, deliberately wide defaults are used
(0.6 % per driver, 0.4 % between sessions; the largest values any era shows are 0.53 and 0.38) and the card says the segment
calibration is still building. When a session has
fewer than two bubble drivers, the era's typical improvement from those earlier sessions is used; with neither, the
transition is unknown and the laps that would need it are left out, with the reason.

**Other sessions** compare one segment for the whole field: the mixed session's comparison segment, otherwise Q1 or the
single session.

For each driver:

```math
c = g - (s + w)
```

$c$ is the car estimate, $g$ the gap of the moved lap, $s$ the driver's skill on one lap and $w$ what the rain adds to it, which counts only in a wet
segment. Both are as known before the weekend ([driver skills](driver-skills.md)); how well the car suited the driver is counted with the car. A team's car combines its
drivers by generalised least squares, as in [car-only race pace](car-only-race-pace.md#the-teams-car). The uncertainty includes the
skills' joint uncertainty, single-lap variation ($\tau_q^2 / 2$), and the shared uncertainty of the segment
improvements both drivers were moved through. The quickest car is 0. The 80 % range, the chance of being the quickest car and the rank
range come from 4,000 joint draws keyed by the session.

$\tau_q$ is how far one qualifying gap between teammates usually lies from what their skills say, measured anew for every season from the three before it
([how](driver-skills.md#teammate-gaps)): 0.47 to 0.59 % in the dry since 2018, and about 1.4 % in the wet, with the track
changing by the minute. Half the variance belongs to each driver.

Publication follows the strong-link rule of [car-only race pace](car-only-race-pace.md#which-teams-are-published) with a limit of 0.35 % in place of
0.25 %. A one-lap skill is less sure than a race skill, because a weekend gives one lap to compare and not a whole race. The value is a judgement: at 0.35 %
nearly every car of 2024 to 2026 has a figure, and the wider doubt shows in its 80 % range.

Before 2008 no car has a figure: teammates were usually further apart then, so a one-lap skill is less sure. A fifth
to a third of the field would be missing, on some days the quickest car, and the order of the others would mislead. The cars of those seasons show the
reason instead of a figure. Dry sessions count in the season tables.
