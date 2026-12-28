# Circuit fit

What each car (and driver) is good at on the lap, which circuits that suits on paper, and what happened when it raced
there. Shown in Analysis → Circuit fit, for a season or one race, from 2018 (the first season with car telemetry).

Computed by the API (`api/internal/analysis/circuitfit.go`) from stored measurements: the corner and straight times of
every dry qualifying session, and the car-only qualifying and race pace.

```
GET /api/v1/seasons/{season}/circuit-fit            the season
GET /api/v1/seasons/{season}/circuit-fit?as_of=KEY  the season as it stood at that race
```

Every figure reads as a lap time does: minus is quicker.

## Strengths

Each driver's fastest clean lap of dry qualifying is split into straights (at least 200 m at full throttle) and the
corner sections between them, by lowest speed: slow under 120 km/h, medium 120–200, fast 200 and over. A car's lap is the
average of its drivers'.

For each session and kind of section:

- **Against the field**: the time against the session's median car (or driver), in %.
- **Against its own lap**: the same minus the gap over the whole lap, so a quick car's strengths and weaknesses show.

A season figure is the mean over the sessions, with an 80 % range (normal, from the spread between sessions) from three
sessions on. Drivers with fewer than three sessions are left out. Fast corners are few, so their figures are the least
certain. A few words sum up each car from its figures against the field (`fitVerdict`).

## On paper

For a circuit, each kind's share of the quickest lap's time is compared with the season's average circuit:

```math
\text{fit} = T \sum_k (a_k - \bar a_k)\,\frac{s_k}{100}
```

- $T$ is the lap time, so the fit is in seconds a lap.
- $a_k$ is the share of the lap's time spent in kind $k$ here (slow, medium, fast, straight) and $\bar a_k$ that of the season's average
  circuit. Only the difference counts: what every circuit asks for is already in the car's average pace.
- $s_k$ is the car's strength against its own lap, in %, at the OTHER circuits. A car 0.5 % quicker in slow corners gains 0.04 s at a
  circuit where 8 seconds more of the lap are slow corners.

The circuit's own session is always left out, or the fit would partly say what already happened there; at least three others are
needed. With `as_of`, only the sessions up to that race exist, so its fit comes from the races before it.

It is not a forecast. A circuit is called good or bad for a car only from 0.08 s a lap (as shown, to 0.01 s); a smaller figure is
about as often wrong as right and stays grey. The page says how many of the season's calls were right.

## What happened

The car-only gap of each race (the drivers' skill taken out) minus the car's own average gap, with the shift the whole
field shared that weekend (the median of those differences) taken out, turned into seconds with that race's lap time. The shared shift
is there because every gap is measured to the quickest car: when that car is another one, or further ahead, all gaps move and no car
has changed.
Weekends the season's pace table does not count (wet or managed) have no figure.

## Circuit types

From the quickest lap's mix, tried in this order:

| Type | Rule |
|---|---|
| Slow and twisty | at least 50 % in slow corners and at most 42 % on straights |
| Flowing | at least 24 % in medium and fast corners |
| Flat out | at least 55 % on straights |
| Stop and go | any other |

The types only group the circuits on the page; no figure depends on them. Their limits are a judgement.
