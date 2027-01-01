# Held off

Who kept other cars behind on track, lap after lap, and how much that was worth. Shown under Analysis → Overtaking, for one race and for a
season. The job `races.held_off` works it out for every Grand Prix from 2018, when the lap data begins to name the tyres.

```mermaid
flowchart LR
    laps["Every lap: gaps,<br/>tyres, flags"] --> fights["Fights<br/>car behind car"]
    pace["Pace of the cars,<br/>circuit"] --> chance["Chance that each<br/>ends in a pass"]
    fights --> chance
    chance --> held["Held off =<br/>likely − lost"]
    stop["Cars that stop:<br/>failing from lap …"] --> held
```

## The figure

A fight is a car within 3 s behind another at the line, lap after lap, until it is past or no longer there. The fights and their chances are
those of the [driver ratings](driver-ratings.md), so both say the same about a race.

$$
\text{held off} = \sum_{\text{fights}} p \;-\; \text{places lost}
$$

$p$ is the chance that the fight ends with the car in front losing its place. The sum is what an average driver would have lost in the same
fights. A quick car kept behind where passing is easy counts for much, a queue in Monaco for little. That is also why drivers are ranked by
this figure and never by laps: by laps, the circuits where nobody can pass would fill the top.

Places lost at the start, in the pits and behind a safety car are no fights and are not in it.

## Teammates

A teammate behind counts like any other car. Nobody outside the team knows whether they were told to stay there, so the site draws them in
stripes and leaves the judgement to the reader.

## Cars that stop

A driver who retires counts up to the lap the car stopped on. A car that is breaking down is a different matter: it is not beaten, it lets
everybody past. Nothing counts for it from the lap on which both of these hold:

- it is more than 2 % slower than its own middle lap of the twelve before, each lap measured against the field's middle lap, so that rain,
  fuel and worn tyres do not look like a fault;
- it stays that slow on every lap until it stops, twelve laps at most. A car that is slow for longer is not breaking down, it is slow.

Without this rule cars that stop lose a place on 8.5 % of their last five laps with somebody behind; with it on 4.6 %, which is what they
lose over their whole race.

The rule does not touch a car that is classified, also when it stopped within the last tenth of the distance, nor a disqualified one. What
the chances are learned from stays the same with and without it.

## What is left out

- Sprints: too short to compare with a Grand Prix.
- Belgium 2021: three laps behind a safety car that the race's data does not mention. Nobody could be held off.

## Stored and served

| Table | One row |
|---|---|
| `analysis.race_fights` | a fight: who was in front, who behind, its laps with the gaps, its chance, the place after losing it |
| `analysis.race_fight_cars` | a starter: the last lap, and the lap from which the car was failing |

`GET /events/{event}/held-off` adds the fights of a race up by driver and joins the laps within 1 s behind to the blocks of the card.
`GET /seasons/{season}/held-off` adds up the races and gives every driver's eight best.
