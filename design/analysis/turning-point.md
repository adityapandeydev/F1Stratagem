# Turning point and comebacks

Every driver's chance of winning a Grand Prix, after every lap since 1996. From these chances come the lap each race turned on, how close
every other driver came, the biggest comebacks and the biggest lost wins. Shown on Analysis → Race → Race story, and under History →
Compare → Comebacks. The job `races.win_chance` works them out after every race.

```mermaid
flowchart LR
    old["Lap times and pit stops<br/>1996 to 2017"] --> moment["Every car<br/>after every lap"]
    feed["Timing feed<br/>from 2018"] --> moment
    results["Results and<br/>qualifying"] --> moment
    earlier["Races of<br/>earlier seasons"] --> weights["What each figure<br/>is worth"]
    moment --> chance["Chance of winning"]
    weights --> chance
    chance --> turn["The turn"]
    chance --> best["Best and<br/>lowest chance"]
    best --> lists["Comebacks,<br/>lost wins"]
```

A race without any full lap at racing speed (Spa 2021) or without the needed records has no chances; the page then gives the reason.

## The chance

After a lap, each driver has a score $s_i$: a weighted sum of what is known when the lap ends. The chance follows from the scores of all
drivers still running:

```math
p_i = \frac{e^{s_i}}{\sum_j e^{s_j}}
```

This form gives every driver a chance above nought and makes the chances add up to 100 %, as they must when exactly one driver wins.

What goes into the score:

- **Where the car is:** the place, whether it leads, the gap to the first, and whether it is more than a lap or so (100 s) behind.
- **The stops to come:** the same gap once every car has paid for the stops it is still expected to make. Without this, a car that has
  not stopped yet would look like the leader it is not.
- **The pace:** the middle of the last ten free laps against the field, and the gap as it would be if half of that difference held for up
  to thirty more laps. Half, because a gap in pace rarely lasts.
- **The tyres and stops:** laps since the last stop, stops made.
- **From before the start:** the place on the grid, the gap to pole, and how the driver and the car had finished until then.

Gaps are measured against what can be made up in the laps left, $5\sqrt{n}$ seconds for $n$ laps: ten seconds are little with fifty laps to
go and decisive with three. The root is there because the ups and downs of single laps partly cancel out.

**Stops to come.** The average number that cars in the same state still made in the races learnt from, by the share of the race left and
the age of the tyres. A stop costs the middle value of the stops measured at that circuit before, or 22 s where fewer than ten were
measured. Behind a safety car it costs 60 % of that, because the field passes the pits slowly.

**Safety cars.** While the field is 18 % slower than its usual lap, the weights are different: gaps have closed up and mean less. After the
restart the difference fades, by half every two laps, because the gaps are still small then for the same reason.

**Not finishing.** No chance is higher than the chance that a car at the front lasts the laps left, taken from how often the first three
dropped out in earlier races.

## What it learns from

The weights are those under which the actual winners were most likely. They change through the race, because the grid says much at the
start and nothing at the end.

- **Only earlier seasons.** The chances of a season come from the seasons before it. A later race therefore never changes an earlier chance.
- **1996 to 2005.** These seasons have few or none before them, so each is learnt from the other nine.
- **Older races count less:** half after eight seasons, because cars, tyres and refuelling have changed.
- **Every race counts the same,** however many laps it has.

Every season also stores the test: of the drivers given a certain chance, how many won. No chance in it was learnt from the race it is
tested on. Of the drivers given about 70 %, 72 % won.

## The turn

The turn is the lap from which the winner stayed the favourite until the flag. A favourite counts from three laps on: a round of pit stops
moves the lead for a lap or two without deciding anything. The first and the last favourite always count.

What happened on that lap is read from the race: the favourite went out, had to stop, was passed, or lost the place behind a safety car;
the winner had stopped; or the stewards decided after the flag.

**The laps that moved it most** are neighbouring laps on which one driver's chance moved the same way. They are ranked by what was left of
the change three laps later against the three laps before, so a chance that jumps and falls back does not count. Up to four are shown, the
turn always among them.

## Comebacks and lost wins

- **A comeback** is ranked by the lowest chance the winner had in the race.
- **A lost win** is ranked by the highest chance of a driver who did not win, from 50 % on: below that, the others together were likelier
  to win.
- Both count only once they held for three laps, for the same reason as the favourite.
- **Very small chances are rough.** So few winners come from below a tenth of a percent that one in a thousand and one in ten thousand
  cannot be told apart by counting. The page says so beside the list.

**When the races were decided.** For every season, the middle race by the share of its distance at which it turned: half of the races
turned earlier, half later.

## Before 2018

Only the lap times and the pit stops of every car are recorded. What the track was like is not, so a safety car and a downpour are both
seen as slow laps, and shown as such.

## Related

[Rewatch](rewatch.md) · [Laps, tyres and race events](laps-and-races.md) · [Safety-car luck](safety-car-luck.md) · [History](history.md)
