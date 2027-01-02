# Five things the race showed

The five rarest things the last Grand Prix had in it, each in one sentence with a small picture and a link to the card that has more. Shown on
the Weekend page between two race weekends. The job `races.findings` works them out for every Grand Prix from 2018; `GET /findings` serves
the latest.

```mermaid
flowchart LR
    stored["Stored measurements<br/>of every race"] --> best["The race's best<br/>of 14 kinds"]
    best --> rare["How many races<br/>had as much"]
    rare --> five["The five rarest"]
    five --> card["In the order of the laps,<br/>on the chances of winning"]
```

## The choice

Every kind has one size, and a larger size is rarer. Laps, seconds and places cannot be compared with each other, but how rare they are can:

$$
\text{share} = \frac{\text{races with at least as much}}{\text{races that can be compared}}
$$

Only races up to this one are counted, this one included, so a later race never changes what an earlier one showed. A race in which nothing
of a kind happened still counts as compared; one where it could not be measured does not. The five smallest shares are kept. Nobody is the
subject of more than two of them, so that one driver's race does not fill the card.

| Kind | Size | Compared since |
|---|---|---|
| Turning point | Fewest laps left when the winner became the favourite for good | 1996 |
| Slump | Chance of winning lost within three laps, with at least two places | 1996 |
| Fall from pole | Places lost by the flag | 1996 |
| Climb | Cars a driver had ahead and still beat | 1996 |
| First lap | Places won | 1996 |
| Pace | Seconds a lap the winner was quicker than the next driver, in comparable laps | 1996 |
| Did not finish | Share of the starters | 1996 |
| Held off | Chance of a pass that did not happen | 2018 |
| Undercut | Seconds won by stopping first, from behind the other car to ahead of it | 2018 |
| Stop behind the safety car | Places won | 2018 |
| Traffic | Seconds lost behind slower cars | 2018 |
| Stint | Share of the race on one set of tyres | 2018 |
| Slow stop | Seconds more than the race's middle stop | 2018 |
| Passes | Passes on the track | 2018 |

A slump is something that happened on the track. Laps with an own stop, laps on which the field is slowed and cars that did not reach the
flag are left out, because places change there for other reasons. Two places are needed because one changes hands whenever two cars fight. A
stop or an undercut with a penalty in it is left out: its time is the penalty's.

Nothing is measured again here. The figures come from the [turning point](turning-point.md), [Rewatch](rewatch.md), [held off](held-off.md)
and the [laps, stops and passes](laps-and-races.md) of the race, so the card never says anything else than the cards it links to. None of
them is a rating.

## On the card

The five stand in the order of their laps; what is about the whole race stands last and has no mark. Above them is everybody's chance of
winning after every lap with the five laps marked. "One race in 37" is the share turned over. It is left out when more than half the races
had as much, and for kinds with fewer than 20 races to compare.

The title names who took the win and on which lap. It also names who lost it when a slump of the five hit a driver who was more likely to
win than all others together.
