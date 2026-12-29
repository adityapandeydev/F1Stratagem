# Calendar

The official calendar of every season, its travel against the shortest possible order, the calendar file, and the builder in
which fans make their own seasons. Code: `api/internal/calendar`, `frontend/src/calendar`.

## The official calendar

| Season | Source |
|---|---|
| Past | The published results: each weekend that ran |
| Current and next | The official schedule (Jolpica), with every session time |
| Next, while Jolpica does not have it | OpenF1; Jolpica's weekends replace these at the first check that finds them |

The first import of a season is its **planned** calendar. The API checks the schedule at every start and then weekly; later
checks move weekends and add the ones that joined. A weekend that moves by up to 21 days is recognised as the same weekend.

OpenF1 has one offset from UTC for a whole weekend, the race day's. Where the clocks change during the weekend its earlier sessions are an
hour out (Melbourne 2027). Its local times are right, so they are read in the circuit's own time zone.

Every weekend is `run`, `upcoming` or `cancelled`. A weekend counts as cancelled once its data will never come:

- it has no results and a later race of its season has them; or
- it left the official schedule and its date has passed; or
- 30 days have passed since its date.

Until then the season keeps its planned number of rounds.

```
GET /api/v1/seasons/{season}/calendar         every weekend, its sessions (UTC) and status
GET /api/v1/seasons/{season}/calendar/route   the route as raced against the shortest order
GET /api/v1/calendar/routes                   the same comparison for every season
GET /api/v1/circuits/{circuit}/rain           the chance of rain for one session
```

**Chance of rain.** Within nine days of a session: the highest hourly chance of the Open-Meteo forecast during its hours,
refreshed at most hourly. Earlier than that: the share of days with 1 mm of rain or more, over 30 years, within ten days of that
time of year.

## The calendar file

```
GET /api/v1/seasons/{season}/calendar.ics     one season, as a file
GET /api/v1/calendar.ics                      this season, and the next once it is published
```

`?sessions=all|qualifying|race` picks every session, qualifying and race, or races only. The file follows RFC 5545. An entry
keeps its id while the race stays at its circuit, so a moved session moves in the reader's calendar; a cancelled weekend has no
entries. The second address can be followed by a calendar app once the site is reachable from the internet.

## Climate

The analysis job `calendar.climate` holds each circuit's weather for each of the 42 weekends of a season, from daily Open-Meteo
history of 1996 to 2025. Weekend 1 is the first of March, weekend 42 the second of December.

| Figure | From |
|---|---|
| Cold | Share of years whose Friday to Sunday had a day with 0.5 cm of snow or more, or a top of 3 °C or less |
| Heat | Share of years with a day whose heat index reached 31 °C |
| Extreme heat | Share of years with a day of 40 °C or more |
| Rain | Share of days with 1 mm or more, within ten days of the Sunday |
| Typical weather | 10th, 50th and 90th percentile of the daily top, and the median low |

- **1 mm** is the usual limit of a day with rain in climate statistics; less often does not wet a track.
- **31 °C of heat index** is the limit at which the FIA declares a heat hazard. The heat index counts humidity in: 30 °C in Singapore are
  harder on a driver than 35 °C in a dry place.
- **Ten days either side** give 21 days of each year, more than 600 in all. The three days of the weekend alone would be too few for a
  share.
- **3 °C, 0.5 cm and 40 °C** are a judgement.

## Race laps

The analysis job `calendar.race_laps` says what a Grand Prix would be today at every circuit, on the layout last raced on.

| Figure | Raced there since 2018 | Not since 2018 |
|---|---|---|
| Laps | Those of the last race | The fewest that pass 305 km |
| Typical dry race lap | Measured: the middle of the clean laps of its dry races, carried to the latest cars | Estimated from the quickest qualifying laps |

Both come from one model:

```math
\ln\frac{\text{lap time}}{\text{length}} = \text{layout} + \text{season}
```

Per kilometre, a layout keeps its character when it is made longer or shorter; the logarithm says that a new generation of cars is
quicker by the same percentage everywhere, not by the same seconds. It is fitted by medians, so that a wet or interrupted race does not
move the rest. 305 km is the race distance of the rules. The estimate uses the quickest qualifying lap of every Grand Prix since 1950 and
adds the usual step to a race lap. A qualifying lap slower than the
winner's average race lap does not count. A circuit with a wet race only since 2018 (Istanbul) is estimated too.

Every lap carries its error, tested on laps the model did not know: 90 % of the measured races are within 2.2 % of what the others say. For
an estimate the last years of circuits with measured laps are hidden: 2.3 % with 10 years hidden, 3.7 % with 15, 4.0 % with 20. No
circuit can be tested further back than that, so the error of an older one may be larger than stated.

`manage simulation-inputs <folder>` writes these laps and the climate to files for the prediction engine.

## The builder

A fan calendar has no real years: its seasons are Year 1, 2, 3 and so on, each with the same 42 weekends. A venue is
**permanent** or shares a **weekend** with one or two others that take turns by year. The calendar repeats after as many years as
its turns need, and the strip of weekends shows one row per year of the largest turn: one row without shared weekends, two or three
as soon as circuits take turns.

| Step | What the reader does |
|---|---|
| Start | Sets the number of races and begins race by race, from the current season, from a published calendar or with a season filled in by region |
| Choose and place | Picks the next circuit by distance on the globe, shares a weekend between two or three circuits, drags races along the strip, asks for the best order or fills the rest of the season |
| Check and publish | Sees each rule kept or broken, the travel of every year, names, saves and publishes the calendar |

Races can be ordered by hand at any time. The best order is a button and never applied by itself.

### Rules

| Rule | Value |
|---|---|
| Races in a season | 16 to 24 |
| Season | Weekend 1 to weekend 42 |
| Races on consecutive weekends | At most 3 |
| Free weekends after three in a row | At least 2 |
| Free weekends after one or two | At least 1 |
| Summer break | At least 4 consecutive free weekends in July and August |
| Shared weekend | 2 or 3 venues; at most half of a season's races |
| A venue | Appears once in a calendar |
| Cold | Blocks a weekend when the cold share is 30 % or more |
| Heat | Warns from 50 % of years with heat, or 30 % with extreme heat |

The limits on cold and heat are a judgement. Cold blocks and heat only warns, because a race can be run in the heat, as many are, but not
in snow.

### The shortest order

The builder looks for the order of venues with the least travel (great-circle kilometres) that keeps every rule.

1. **States.** After each race the search keeps every reachable state: the weekend, how many races in a row it ends, and
   whether the summer break has been taken. An order is dropped as soon as no state can finish the season, or when a venue can no
   longer be placed before the cold closes it.
2. **Branch and bound.** Depth first, nearest venue first. A partial route is dropped when

   $\displaystyle D + M + \ell \ge D_{\text{best}}$

   $D$ is the travel so far, $M$ the length of the minimum spanning tree of the venues left, $\ell$ the cheapest link to them and
   $D_{\text{best}}$ the best route found. The tree is the shortest net that joins the venues at all. A route through them can never be
   shorter, so nothing that is dropped could have won.

3. **Weekends.** For the best order, dynamic programming over the same states spreads the races as evenly as the rules allow
   (least squared difference from the even gap: squared, so that one long wait counts more than several short ones).

In the builder the search orders all years at once: the distance between two weekends is the mean over the years until their turns
repeat, and a weekend is closed to a shared slot when the climate closes it for any of its circuits. What it may move depends on
the calendar:

| Calendar | The search |
|---|---|
| Every race placed | Moves the races to any weekend the rules allow; the weekends stay when the best order fits them |
| Still being filled | Changes the places of the races among the weekends in use |
| Some races without a weekend | Gives those a weekend; the placed ones stay |

For the order found, it then sets who races first on each shared weekend, exactly, so that all years together travel least, and
searches again with those turns, up to three times. One search has two seconds. After it, the order is shortened further by turning
parts of it round and moving up to three races at a time. An order is called the shortest only when the search finished and no
weekend is shared.

At most three searches run at once, and a search stops when its visitor leaves. One address can ask for 60 new orders in a row and
then one every two seconds; an order already found does not count.

Real seasons use the same search with 30 seconds, in the background, and the result is stored. Their route as raced is shown
beside the shortest order, with the rules the real calendar breaks.

### Saving and publishing

```
GET    /api/v1/calendar/venues            venues with their climate by weekend, and the rules
POST   /api/v1/calendar/check             check a calendar against the rules, year by year
POST   /api/v1/calendar/order             the best order, or the rest of a season
GET    /api/v1/calendars                  published calendars
GET    /api/v1/calendars/mine             the signed-in member's own
POST   /api/v1/calendars                  save a new one
GET    /api/v1/calendars/{id}
PUT    /api/v1/calendars/{id}             save a new revision
DELETE /api/v1/calendars/{id}
POST   /api/v1/calendars/{id}/publish     and /unpublish
```

- The builder works without an account; saving needs one. An account holds up to 50 calendars.
- Every save is a new revision. Only a calendar whose current revision breaks no rule can be published; a later revision that
  breaks one goes back to draft.
- A published calendar can be read by everyone, under Community.

## Simulated seasons

Nothing is simulated when a reader asks. After each real race weekend the prediction engine races every circuit on every weekend its
climate allows, with the cars and drivers of that moment: 2,000 seasons, the same 2,000 behind every race. Season $k$ of any calendar is
then the sum of season $k$ of its races:

```math
\text{points}_k = \sum_{\text{races } r} \text{points}_{r,k}
```

This gives points, wins, title chances and the race after which nobody can catch the leader. The same number $k$ means the same form of
cars and drivers behind every race, so a car that is stronger than thought stays so from one race to the next; adding up races drawn
apart would let that even out and make the title look safer than it is. With 2,000 seasons a chance is known to about one percentage point.

```
manage calendar-races <calendar-races.json>   replace the simulated races by those of a file (contracts/import/v1)
POST /api/v1/calendar/simulate                one to three years of a calendar, added up (about 20 ms a year)
```

| Rule | |
|---|---|
| Import | Whole or not at all: the checksum, every race's places, and the calendar the file adds up itself |
| Copies | One, in the schema `forecast`: an import replaces the races before it |
| Equal points | More wins, then more second places and so on; a full tie goes to the one listed first |
| Not in it | Sprints, grid penalties; rain changes qualifying only |
| Estimated | A circuit not raced since 2018 is simulated as an average circuit and marked on the page |
| Kept | The years added up last stay in memory until the next import; nothing is stored with a calendar, so a page always shows the newest races |

The page of a fan calendar shows, for each year: the title chances with the points of eight seasons in ten, for drivers and teams; every
race with its winners; the points each team gains or loses against the real calendar of the season, simulated the same way over as many races,
with the margin the simulation alone can move them by; and the race that decides the title. The builder's last step follows every change with
the title chances of the year on screen and opens the same cards. A list of calendars names the most frequent champion of Year 1.
