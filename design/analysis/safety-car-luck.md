# Safety-car luck

Who each safety car, virtual safety car and red flag of a Grand Prix moved, in dry races from 2018. Shown on Analysis,
Strategies, one race ("Who the safety car moved"), one neutralisation at a time.

```
GET /api/v1/events/{event}/safety-car-luck   every neutralisation of one Grand Prix, its cars and the cars left out
```

## The places (job `races.safety_car_luck`, `services/analysis/src/timing/sc_luck.rs`)

A car's place counts the stops it still had to make: a car that has not stopped yet is not really ahead of one that has.

1. The cost of a stop is the race's median time lost by a stop under green (`pits.stops`), long stops and stops with a penalty served
   left out: the figure of What a stop cost.
2. Before: when the neutralisation started, each car's gap to the first car on its last completed lap, plus every stop it
   still made afterwards at that cost:

   $\displaystyle \text{counted gap} = \text{gap} + \text{stops to come} \cdot \text{cost}$

   A car 15 s ahead that still owes a stop of 22 s is really 7 s behind.
   Some stops were never owed, because without the neutralisation the car would simply have stayed out. They are not counted: of several stops
   under it all but the first (a second red flag gives free tyres again); one in the last 15 % of the race by a car that had stopped before (hardly
   anybody stops that late without a cheap chance); and a stop within 8 laps of the fresh tyres a red flag allowed, or with a penalty served at it
   (a problem, not a plan).
3. After: the same at the end of the first green lap after it, with only the stops it made from then on.
4. Places are counted from 1 among the cars compared, and seconds from the first of them.

A cheaper stop under the neutralisation, and the gaps lost while the field was bunched up, show as places gained.

How each car took it: stopped under it; had just stopped (in the 8 laps before); stayed out while it still owed a stop
(the team's choice, drawn dashed); or had stopped earlier.

## Cars and neutralisations left out

| Case | Rule |
|---|---|
| Car retired later | not classified at the finish: the stops it still had to make are unknown |
| Car far behind | more than 3 laps behind the first car when it started |
| Car with no time | no lap end at the end of the first green lap |
| Car with many stops | three or more stops after it: damage, penalties or a problem |
| Wet race | any car on intermediate or wet tyres: stops there are for the weather |
| Early or late | started in the first 15 % of the race's laps (stops there are mostly for damage) or the last 5 % |
| To the flag | still out at the finish |
| No price | no usual stop under green in the race |
| Too few cars | fewer than 8 cars compared |

The limits (3 laps, 8 laps, three stops, 15 % and 5 %, 8 cars) are a judgement; each keeps out cases in which the stops do not follow a plan or
too little is left to compare.

The card also gives the time lost by the stops made under it against the green cost, from at least three **priced** stops (see
[pit stops](laps-and-races.md#pit-stops)): made before the cars queued up behind the safety car, with a car that stayed out within 10 s,
not long and without a penalty served. It also gives the share of cars that moved two places or more at the neutralisations of earlier
races (from 20 of them), so a race's card never changes as later races are added.

The places and seconds are those of that moment, not of the finish: the race went on, and tyres fitted under it were fresher.
