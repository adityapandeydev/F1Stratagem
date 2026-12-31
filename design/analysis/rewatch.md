# Rewatch

How much every race since 1996 is worth watching again, with the reasons, and with the result hidden until the reader asks for it. Shown
under History → Records → Rewatch. The job `races.rewatch` works it out after every race.

```mermaid
flowchart LR
    chance["Chances of winning<br/>after every lap"] --> thrill["Thrillers"]
    chance --> back["Comebacks"]
    places["Places<br/>after every lap"] --> back
    laps["Lap times<br/>and pit stops"] --> pace["The winner's<br/>pure pace"]
    pace --> master["Masterclass"]
    thrill --> best["Best place<br/>in any list"]
    back --> best
    master --> best
```

A race can be worth it for three different reasons, and one score could not hold them: a masterclass is decided early, which is what a
thriller must not be. So there are three lists.

## The parts of a score

Every part is the share of all races that have less of it, from 0 to 100. A part of 90 means that nine of ten races had less. This puts laps,
chances and seconds on one scale without choosing how many laps are worth one second. It also means that a score can move by a little
when new races join.

What is not known for every season is shown, but is in no score: passes are counted from 2018 only, and an older race must not stand lower
because nobody counted them.

## Thrillers

Every race is in this list. The chances are those of the [turning point](turning-point.md); a race is open by as much as its favourite
falls short of 100 %.

| Part | Weight | Why |
|---|---|---|
| Open in the last third | 35 % | The end is what one stays for |
| Open over the whole race | 20 % | A race that was open early was worth watching then |
| Changes of the favourite | 20 % | A race can be open without anything happening; a change is something happening |
| The winner's lowest chance | 25 % | How far the race turned round |

## Comebacks

A race is in the list when its winner once had a chance of 10 % or less, or when one driver beat 15 or more cars that had been ahead. The
score is 60 % the winner's lowest chance and 40 % that drive through the field: the win is the rarer thing.

The drive through the field starts at the driver's lowest place. It counts the cars that were ahead there and finished behind. Cars that
went out are not counted, because nobody drove past them.

## Masterclass

A race that looks dull and is not: one driver far quicker than everybody, to the end.

**Pure pace.** Every lap is compared with the middle of the field on the same lap, so that fuel and the state of the track count for nobody.
Left out are:

- the first lap, and laps on which the whole field was slowed with the lap after them;
- laps into and out of the pits;
- laps more than 7 % from the middle of the field: a spin, damage or a fault in the timing.

A driver's pace is the average of what is left. A driver needs half of the race's laps to be compared, a race fifteen.

**The rule.** The winner must be clear of the next driver by 20 seconds or more over the distance, about one stop in the pits. The next driver
may be the teammate: whoever only had the best car has somebody in the same car close behind. And in the last third the winner must still be
quicker than the next driver, so a drive that was eased home is not in the list.

**The score** is 60 % the lead a lap, 20 % the share of laps on which the winner was quicker than everybody else, and 20 % the lead in the last
third. The gap to the teammate is shown, but is in no score, because a quick teammate would make the same drive look smaller.

## All races together

Over the three lists a race stands where its best place in one of them puts it; of two races with the same place, the better thriller is
ahead. A great comeback or a masterclass therefore counts as much as a thriller, although the lists are not equally long.

## Without the result

The words beside a race never say who won. The answer of the API holds the result, and the page shows it when asked. Shared pictures show it
only when it is open on the page.

## Before 2018

Only lap times and pit stops are known, not the state of the track. A safety car and a downpour are both seen as slow laps. Whether it
rained is known for every season.

## Related

[Turning point and comebacks](turning-point.md) · [Laps, tyres and race events](laps-and-races.md)
