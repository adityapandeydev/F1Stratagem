# Calendar

The official calendar of every season, its travel against the shortest possible order, the calendar file, and the builder in
which fans make their own seasons. Code: `api/internal/calendar`, `frontend/src/calendar`.

## The official calendar

| Season | Source |
|---|---|
| Past | The published results: each weekend that ran |
| Current and next | The official schedule (Jolpica), with every session time |

The first import of a season is its **planned** calendar. The API checks the schedule at every start and then weekly; later
checks move weekends and add the ones that joined. A weekend that moves by up to 21 days is recognised as the same weekend.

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

## The builder

A fan calendar has no real years: its seasons are Year 1, 2, 3 and so on, each with the same 42 weekends. A venue is
**permanent** or shares a **rotation slot** with one or two others that take turns by year. The calendar repeats after as many
years as its rotations need, and shows one line per year of the largest rotation.

### Rules

| Rule | Value |
|---|---|
| Races in a season | 16 to 24 |
| Season | Weekend 1 to weekend 42 |
| Races on consecutive weekends | At most 3 |
| Free weekends after three in a row | At least 2 |
| Free weekends after one or two | At least 1 |
| Summer break | At least 4 consecutive free weekends in July and August |
| Rotation slot | 2 or 3 venues; at most half of a season's races |
| A venue | Appears once in a calendar |
| Cold | Blocks a weekend when the cold share is 30 % or more |
| Heat | Warns from 50 % of years with heat, or 30 % with extreme heat |

### The shortest order

The builder looks for the order of venues with the least travel (great-circle kilometres) that keeps every rule.

1. **States.** After each race the search keeps every reachable state: the weekend, how many races in a row it ends, and
   whether the summer break has been taken. An order is dropped as soon as no state can finish the season, or when a venue can no
   longer be placed before the cold closes it.
2. **Branch and bound.** Depth first, nearest venue first. A partial route is dropped when

   ```
   travel so far + minimum spanning tree of the venues left + cheapest link to them  >=  best route found
   ```

3. **Weekends.** For the best order, dynamic programming over the same states spreads the races as evenly as the rules allow
   (least squared difference from the even gap).

The search has two seconds per season line in the builder. When it finishes, the order is proved the shortest; when it runs
out of time, the page states how far above the shortest it can be at most.

At most three searches run at once, and a search stops when its visitor leaves. One address can ask for 60 new orders in a row and
then one every two seconds; an order already found does not count.

Real seasons use the same search with 30 seconds, in the background, and the result is stored. Their route as raced is shown
beside the shortest order, with the rules the real calendar breaks.

### Saving and publishing

```
GET    /api/v1/calendar/venues            venues with their climate by weekend, and the rules
POST   /api/v1/calendar/check             check a calendar and find its best order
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

## Waiting for the prediction engine

The championship simulated on a fan's calendar. The button and the result's place are on the page, disabled, with the reason.
