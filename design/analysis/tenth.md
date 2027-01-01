# What a tenth was worth

How many places further up a driver would have qualified with 0.1 s more. Shown under Analysis → Qualifying pace, for one qualifying and for a
season, from 1996. The API counts it from the stored qualifying times; there is no job and no table of its own.

## The figure

0.1 s is taken off the driver's best time in the part of qualifying that decided the place. Everybody else keeps theirs. The cars this gets
past are the places it was worth.

Only the deciding part counts, because times of different parts do not compare: the track gets quicker from one to the next, and a driver in
Q3 may have saved tyres in Q1.

**Into the next part.** In Q1 and Q2 the tenth can be enough to go through. What the driver would have done there nobody knows, so the place
given is the last one of that part. That is the least it was worth.

**Who goes through.** The number follows the season's rules, not the number of cars that took part: with 19 cars in 2026, 16 still reach Q2.

| Seasons | Into Q2 | Into Q3 |
|---|---|---|
| 2006–2007, 2008 to round 4, 2013–2014, 2016, from 2026 | 16 | 10 |
| 2010–2012 | 17 | 10 |
| all others since 2006 | 15 | 10 |

2014 ended with exceptions: 14 in rounds 17 and 18, where two teams were missing, and 13 in round 19, because two cars that had reached Q3
were taken out of the results and everybody moved up. When Q3 was cancelled, Q2 decides the
first places.

**Before 2006** everybody was compared with everybody. The first races of 2005 added two laps up, and so does the figure.

**Places** are those of qualifying, before any grid penalty. A driver has no figure without a time in the deciding part, or when put back
after the session, because the place then says nothing about the time.

## Seasons compared

The line through the seasons is the average over every driver at every qualifying. A driver's own line has a point for each season with five
qualifyings or more; with fewer, one lucky Saturday would decide it.

## Served

| Route | Holds |
|---|---|
| `GET /events/{event}/tenth` | the parts with the last time that went through, every driver with place, new place and who was passed, the seasons |
| `GET /seasons/{season}/tenth` | every driver's qualifyings of the season, places gained, poles within a tenth, parts missed by a tenth, the seasons |
