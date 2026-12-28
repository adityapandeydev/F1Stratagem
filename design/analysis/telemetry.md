# Telemetry

What the cars' own data shows: where on the lap each car is quick, how it accelerates, brakes and corners, how each driver takes a
corner, and where passes happen. Car data (speed, throttle, brake, gear, engine speed) and positions arrive about four times a second,
from 2018.

| Measurement | Job | Pages |
|---|---|---|
| [Straights and corners](#straights-and-corners) | `telemetry.corners` | Car profile, Circuit fit, Fastest laps |
| [Speed through the corners](#speed-through-the-corners) | `telemetry.corner_speeds` | Car profile, Top speed |
| [Car envelope](#car-envelope) | `telemetry.envelope` | Car profile |
| [Cornering style](#cornering-style) | from `telemetry.corners` | Cornering style |
| [Top speed](#top-speed) | from `laps.session` | Top speed |
| [Lap traces](#lap-traces) | `telemetry.corners`, `telemetry.race_laps` | Lap explorer, Qualifying pace |
| [Where passes were made](#where-passes-were-made) | `telemetry.passes` | Overtaking |
| [Circuit maps](#circuit-maps) | `circuits.maps` | Every map on the site |

```mermaid
flowchart LR
    tel["Car data and positions"] --> ref["Reference lap<br/>median of the 5 quickest drivers"]
    ref --> align["Every lap laid on it<br/>every 10 m"]
    align --> sec["Sections and corners"]
    align --> apex["Speed through the corners"]
    align --> env["Car envelope"]
    align --> corner["Cornering style"]
    align --> trace["Lap explorer"]
```

## One lap, one ruler

Laps can be compared metre by metre only when they share a ruler. Each session has a **reference lap**: the median of its five
quickest drivers' laps. Every other lap is laid on it by its positions, or, where a car's position feed runs off its timing, by its
speed trace.

A driver's measured lap is the fastest clean one in free air: accurate, not deleted, green, on dry tyres, no car within 2 s ahead at
the start line and the two sector lines, and within 107 % of the session's fastest.

**Frozen speed.** The feed sometimes repeats one value while the car moves on. A lap with one speed repeated for over 4 s, or for
over 1 s while its positions disagree, is set aside and the driver's next lap within 1 % is taken, three at most. A driver with none
is left out, with the reason.

## Straights and corners

On the reference lap:

- a **straight** is at least 200 m at full throttle (98 % or more);
- everything between two straights is a **corner section**, named by the numbered turns in it.

| Type | Lowest speed on the reference lap |
|---|---|
| Slow | Under 120 km/h |
| Medium | 120 to 200 km/h |
| Fast | 200 km/h or more |

| Figure | Rule |
|---|---|
| Section time | The driver's time between its two ends. The car's measured speed gives the time from point to point; its positions correct it slowly (the mean difference within 300 m, points over 0.3 s off the lap's own clock left out); the official sector times hold it at both sector lines and the lap time at the finish. The sections add up to the lap time |
| Quickest in a section | The driver with the lowest section time; of two with the very same time, the one with the quicker lap |

## Speed through the corners

How fast every car and driver goes through every corner, and who is best in slow, medium and fast ones over a season, from the lowest speed (apex speed) at every numbered
turn in dry qualifying. Every page that judges speed in corners uses these figures.

1. **Laps:** every measured run lap within 1 % of the driver's own best, so a turn rests on several laps.
2. **A turn:** the lowest speed within 60 m of it, never past the middle to the next turn. A turn on a flat-out stretch says something of the engine and the wings, not of
   cornering: it is shown as flat and counts for no season.
3. **Its kind** comes from the field's own speed there (the eight quickest laps): the same limits as above.
4. **The track gets quicker:** what the same drivers gained from one part of qualifying to the next in that kind of turn is taken off, so nobody is slow for going out in the first part.
5. **One weekend:** each driver's mean speed at every turn, as the track was in the last part of the session.
6. **The season:** every turn has its speed and every driver his difference to it (least squares, one turn counting at most 12 km/h), so a missed weekend costs nobody anything.
   At least 8 turns in 3 sessions. A team is its quicker driver of each session.

Shown as km/h, or percent, slower than the best. Top speed shows the average of the three kinds, in percent.

**Braking points** come from the same laps: how far before the turn the driver begins to brake, and the speed there, for turns that take 30 km/h or more off.

1. **One lap:** two readings of the same moment are averaged; their errors have different causes and partly cancel. One is the first brake signal after the throttle was last open (half a step before it); the other is where the
   falling speed, drawn back, meets the speed before it. Under steady braking the square of the speed falls evenly with distance,

   ```math
   v^2 = v_0^2 - 2\,b\,x
   ```

   with $v_0$ the speed before, $b$ the braking and $x$ the distance since it began, so $v^2$ against distance is a straight line that can be drawn back to $v_0^2$; the
   speed itself would be a curve. Looked for up to 600 m back, never past the turn before; a car still braking from that turn has no braking point.
2. **One driver:** the middle one of the laps; none when under half of them braked. Two laps of one driver typically agree to 6.5 m, the middle of several is good to about 4 m.
3. **The order:** by the measured distance, the latest braker first.

## Car envelope

What a car does at each speed, from up to three laps per driver within 1 % of their best, in dry qualifying and sprint qualifying.

| Group | Bands | Figure |
|---|---|---|
| Acceleration | 150-200, 200-250, 250-300, over 300 km/h | $\sum \Delta v / \sum \Delta t$ at full throttle, DRS closed |
| Braking | Entry over 250, 150-250, under 150 km/h | speed lost / time, from 95 % of the zone's top speed to its lowest |
| Cornering | Slow, medium and fast turns | the [speed through the corners](#speed-through-the-corners) |

The acceleration is all speed gained over all time taken, and not the mean of many small steps: between two samples the speed often does not change at all, and
single steps are mostly rounding.

Below 150 km/h a car is at full throttle for too short a time to be measured. Because the data is sampled about four times a second,
absolute values read low. The cards show each car **against the session's median**, where that cancels: acceleration as km/h more
gained each second (at high speed a car gains so little that a percentage means nothing), braking in %, cornering in km/h, the mean over
the turns of that kind.

**What a circuit asks for:** the share of the reference lap at full throttle in each acceleration band, and braking zones and turns
per kilometre in each of their bands.

**Energy (2026 on):** on full-throttle stretches of 600 m or more, the acceleration over the last 30 % less that over the first 30 %.

## Cornering style

How each driver takes the slow and medium corner sections, on average over all of their laps within 1 % of their best. Per section:

| Figure | Meaning |
|---|---|
| Lowest speed | Speed kept to the slowest point |
| Back to full throttle | Metres from there until the throttle is fully open and stays open for 50 m |
| Speed gained | Speed at the section's end less the lowest speed |

Each is taken against the field's median in that section. A driver's figure is the median over the sections, with at least two. The
distance to full throttle is known to about 10 m.

## Top speed

The highest of a lap's four speed traps. A lap is **followed** when the car was within 1 s of another at a timing line, where a tow
(and DRS up to 2025) adds speed; the cards show the best with and without it.

- In races, green laps after lap 1 without a stop count. In qualifying, laps within 107 % of the fastest.
- A season's figure is the average over qualifying sessions of a car's best unfollowed top speed against the median team's, without
  its best and worst session when there are six or more.

## Lap traces

Each stored lap holds speed, throttle, brake, gear, height and time every 10 m of its session's reference lap.

| Laps | From |
|---|---|
| Each driver's fastest clean lap in qualifying and sprint qualifying | 2018 |
| The quickest lap of every qualifying run | 2018 |
| Every race and sprint lap | 2025 |

The [lap explorer](../frontend.md#lap-explorer) plays any two or three of a weekend side by side.

## Where passes were made

Takes each [counted pass](laps-and-races.md#race-events) and finds its moment. Every car's position is laid on the race's own line, which
gives its progress through the race; the pass is the last moment of the lap at which the passer's progress overtakes the other's. It
belongs to the numbered turn it led into, or to the turn just behind when it came within 2 % of a lap after it.

## Circuit maps

A map of every layout raced since 2018:

- **Outline** from the newest dry session on that layout: the five quickest drivers' fastest laps, averaged every 10 m, with the
  speed along it.
- **Turns** from the official map's numbering, checked against the outline.
- **Pit lane** from one car's stop in the race.
- **Zones:** where most of the quickest drivers had DRS open (2018 to 2025); the straight-mode zones (2026 on).

A circuit not raced since 2018 has an outline from bacinger/f1-circuits, without speed, turns or pit lane.
