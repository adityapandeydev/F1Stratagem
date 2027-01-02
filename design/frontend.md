# Website

The website in `frontend/` shows what the API serves: pages made of cards, each with its method, its picture and its table. It
computes no measurement; it lays out, draws and explains figures.

React 19, TypeScript, Vite and Tailwind CSS 4, with `react-router` for pages and `motion` for springs. Every chart, track, 3D view
and globe is drawn by the site's own SVG and canvas code.

| Section | |
|---|---|
| [Pages](#pages) | What each address shows |
| [Structure](#structure) | Modules and how data reaches a card |
| [The card](#the-card) | Parts every card has |
| [How we measure](#how-we-measure) | Methods and glossary |
| [Motion](#motion) | How changes move |
| [Sharing and downloading](#sharing-and-downloading) | Pictures, links, tables, calendar files |
| [Charts and colour](#charts-and-colour) | Marks, tooltips, team colours |
| [Weekend and live timing](#weekend-and-live-timing) | The live page |
| [Lap explorer](#lap-explorer) | Laps side by side |

## Pages

| Address | Shows |
|---|---|
| `/` | **Weekend:** the current or next race weekend |
| `/championship` | **Season:** standings by driver, constructor, engine and nation after any round, the leader's season and who can still win the title (from 1991), the championship race as points, gaps, places or all three together, points by team, engine and nationality |
| `/season/without-luck` | Any season since 1996 with breakdowns, spoiled qualifyings, slow stops and safety cars taken out, each on or off; `?season=` |
| `/season/races` | The season under way, race by race |
| `/calendar` | The season's calendar and its route |
| `/analysis/:season/:view` | **Analysis:** one of 15 views; `?race=` shows one race, otherwise the season |
| `/laps` | The lap explorer |
| `/ratings/:season?/:round?` | **Ratings:** driver ratings of a season or a race, how each rating came together, and two drivers side by side; `/ratings/latest` leads to the newest rated race |
| `/ratings/all-time` | One rating for every driver's whole career since 1950, ranked by peak or by current rating, and who was rated highest at any time |
| `/ratings/best-drives` | The best rated drives of every season since 2018 |
| `/history/seasons` | **History:** every champion and every run of titles since 1950, titles under other points systems, the closest grids |
| `/history/seasons/:season` | One season: races, standings, statistics |
| `/history/seasons/:season/:round` | One race: results, qualifying, head-to-heads, circuit |
| `/history/{drivers, constructors, engines, nations, circuits}` | Directories: every career as one line with a bar for each season, or as a table |
| `/history/{across-eras, champions, comebacks, dominant-cars, rookies, strike-rate}` | The [views of every season at once](#views-of-every-season) |
| `/history/records/{drivers, constructors, engines, nations}` | **Records:** one record through the years with everybody who held it, first times by age, the fewest starts to every number, and every record as a tile; `?record=` opens one |
| `/history/records/rewatch` | **Rewatch:** the races worth watching again as thrillers, comebacks and masterclasses, each drawn once round its track, the result hidden until asked for; every race as a tile; `?list=` and `?race=` open one |
| `/history/drivers/:id`, `/history/circuits/:circuit` | One driver's career, down to every start; one circuit with its map, layouts and races |
| `/community`, `/community/calendars/:id` | **Community:** what was new on the cars at every weekend, on a car seen from above, and published fan calendars; one fan calendar |
| `/calendar/build` | The calendar builder, in three steps: start, choose and place, check and publish |
| `/garage` | **My garage:** the reader's own driver and team |
| `/methods` | How we measure, and the glossary |

The browser tab names what the page shows, the closest thing first: "Belgian GP 2024 · Race story · F1 Stratagem".

### Navigation

Six tabs, each for one question, so that a page has one place:

| Tab | Question | Menu |
|---|---|---|
| **Weekend** | What is happening now? | None, it is one page |
| **Season** | Where does the season under way stand? | The title: championship, without luck. The year: race by race, calendar |
| **Analysis** | Why did a race or a season go as it did? | The views of the car, the race and the drivers, and the lap explorer |
| **Ratings** | How good was each driver? | One season: season, race, head to head. All seasons: all time, best drives |
| **History** | How do all seasons compare? | Browse: seasons and the directories. Compare: the views of every season |
| **Community** | What do fans make, and what is new on the cars? | Fan calendars, build a calendar; car updates |

- **A tab** leads to the page last read in it, and the open tab to its first page. The white pill slides to the tab of the page that is open. A race of
  the season under way belongs to Season, an older one to History.
- **The menu** (`nav/Menu`) opens when the pointer rests on a tab for a tenth of a second, so passing over the tabs opens nothing. It shows every
  page of the tab with a small drawing and a picture of the page. The arrow down opens it from the keyboard, the arrows move in it and
  Escape closes it. On a wide touch screen the first tap opens it and the second follows the tab.
- **Analysis keeps its season and race** from view to view, in the menu, in the row above the view and in the lap explorer.
- **A phone** (up to 700 px) has the tabs in a bar at the bottom. A tap opens the tab's pages in a sheet above it.
- **Inside a tab** the row under the title (`nav/ViewNav`) holds the group and its pages, in Analysis and History alike.
- **The season's calendar and the fans' calendars** lead to each other: from the calendar to building one's own and to what others built, and
  from a fan calendar back to the real one.
- **Addresses from before a page moved** lead to its present place, with the choices and the card they name.

`nav/places.ts` is the one list of tabs, menus and addresses. The pictures of the menu are files in `public/menu`, two for each page (dark and light). They are
photographs of the site and do not change with it: `bun run menu:pictures` takes them again.

### My garage

A reader picks one driver and one team, each on its own. Anyone who has raced since 1950 can be picked, and nobody is picked beforehand.

- **The page** shows the driver left (or above) and the team right (or below): the career in figures, what both did at the circuit of
  the next race, their season race by race, the wins of every season, and the pages that open on them. A pick who no longer races
  shows the last season they drove.
- **The badge** beside the account button carries the colours and letters of the picks and opens the choice. Up to 1250 px wide
  the account button is ringed in the two colours instead, and what it opens leads to the page.
- **The picks change no figure and no order.** Places, rankings and choices stay the same for every reader.
- **Marks on the other pages** are off until the reader switches them on. A row names whom it is about (`data-driver`, `data-team`),
  and one rule (`garage/Marks`) lays a wash of the team's colour under it. The wash fades out on both sides without an edge, and in
  a row of coloured cells (`data-cells`) it ends before the first, because a tint there would read as another value.
- **Kept** in the browser, and with the account for a member.

**Search** opens from every page with the magnifier in the header or the `/` key. It finds drivers, teams, circuits, races, seasons and
pages, understands small typing mistakes and pairs such as "monza 2019", and is worked by keyboard alone. Before anything is typed it
offers the pages opened last, which are remembered on the device only.

### Analysis views

A row above every view holds the group (car, race, drivers) and its views in alphabetical order, with the season at its end; the season's races stand under it.

| View | Season | One race |
|---|---|---|
| **Race pace** | Every car against the quickest, team and car only, with every race on one board, coloured by the gap to the fastest or against the team's own average; what the car could do and what its drivers made of it; who developed their car; qualifying pace against race pace | Every car and driver; qualifying pace against race pace |
| **Qualifying pace** | The same for one lap; the places a tenth of a second was worth to every driver (from 1996) | Every car; each driver's runs; who a tenth more would have got past |
| **Car profile** | Who is best in slow, medium and fast corners, cars and drivers; what each circuit asks for; how the cars got quicker, in metres and by speed; the car through the season | The lap section by section, every corner, two laps compared |
| **Circuit fit** | What each car is good at, and which circuits suit it | What the circuit asks for, who it suits and what happened |
| **Top speed** | Each car on the straight and in the corners, linked | The same for one qualifying session, every lap's top speed, the tow, gear and engine speed |
| **Reliability** | What broke and where it sits on the car, race by race; engine by engine and car by car | The same for the cars that broke down in the race |
| **Race story** | Clear air and traffic, the lap every race turned on (from 1996), the most consistent drivers, safety cars by circuit, every race with its passes, interruptions and cars out | Every driver's chance of winning after every lap, the turning point, how close they came (all from 1996), positions lap by lap, gaps, lap times, every lap against the field, two drivers stint by stint, consistency, traffic, penalties |
| **Fastest laps** | Who was quickest at every race, over the lap and in each sector, in qualifying and in the race | Where every lap lost its time, sectors, qualifying part by part, speed traps |
| **Tyre degradation** | Who is easier on the tyres, which races ate the tyres | Time lost as the tyres age, by compound; every stint |
| **Strategies** | Pit crews, what a stop costs, stopping first or staying out | Every stint; every stop on one time line and car by car; what each plan was worth; the order before and after a safety car; stopping first or staying out |
| **Overtaking** | Passes by driver and race, who held off the most passes, starts, where it is hard to pass, how closely cars can follow | Who got away best, passes lap by lap, who was held off by whom, and where on the track they passed |
| **Teammates** | Head to head and pace gap of every pair | The same up to that race, with the gap in every session of the weekend |
| **Driver v Field** | Every driver measure by measure against the field, race pace standings | The same up to that race |
| **Cornering style** | Speed kept to the slowest point and gained to the exit, teammate against teammate | The same for one session, and two drivers through one corner |
| **Driver swap** | A driver of any season since 1996 in any car: pace, and from 2018 the season simulated with them in it (experimental) | The same for one race |

### Views of every season

They need no season or race and stand in History, under Compare.

| View | Shows |
|---|---|
| **Across eras** | Two drivers of any year compared, the teammate graph, the fastest drivers, teammate pairs, the best years of a career |
| **Champions** | Champions side by side, every title car since 1950, its rivals, how close the field was, how hard the title was to win, and how many wins an average driver would have taken in the same cars |
| **Comebacks** | The wins since 1996 that looked least likely, the wins that were lost, and when the races of every season were decided |
| **Dominant cars** | The best car of every season since 1950, and how far it was clear of the next |
| **Rookies** | Every first season since 1980 |
| **Strike rate** | Up to four careers since 1950 at the same race, in total and as a share of their starts; every driver by how long and how often |

A card that shows a gap has a switch between percent and the unit it was measured in: km/h for speed through corners, seconds a lap for pace. The API supplies the lap the seconds stand for;
teammate pairs and rookies, which span many seasons, use a lap of 90 s. Shares, chances and comparisons across eras are percent only.

## Structure

```mermaid
flowchart LR
    contracts["contracts/api/v1<br/>JSON Schemas"] -->|"bun run gen:api"| types["api/types<br/>TypeScript types"]
    api["API"] --> client["api/client, useApi"]
    types --> client
    client --> page["Page<br/>season, race and view pickers"]
    page --> card["Cards"]
    methods["methods/<br/>definitions and glossary"] --> card
    theme["theme/<br/>team colours"] --> card
    ui["ui/<br/>card, tooltips, states, time"] --> card
    motion["motion/<br/>engine"] -.->|"watches the page"| card
    share["share/<br/>pictures, links, tables"] --> card
```

| Module | Holds |
|---|---|
| `api/` | The client, the loading hook and the types generated from the API's contracts |
| `analysis/`, `championship/`, `seasons/`, `history/`, `ratings/`, `calendar/`, `community/`, `laps/`, `weekend/` | One folder per section: its pages, cards, charts and pictures |
| `nav/` | The tabs, their menus, the bar of a phone and the row inside a tab |
| `search/` | The search window, its matching and the pages opened last |
| `account/` | Sign-in and registration, in a dialog |
| `records/` | The records: the big chart, the ages, the fewest starts and the tiles; the races worth watching again |
| `garage/` | My garage: the picks, the badge, the choice, the page and the marks |
| `methods/` | The method of every card and the glossary |
| `ui/` | Card, notes, tooltips, empty and error states, buttons, dialogs, times |
| `motion/` | The motion engine, held pages, closing pop-ups |
| `share/` | Pictures, links to a card, tables as files |
| `theme/` | Team colours and team codes |
| `brand/`, `components/` | The logo, the opening, the header, the theme switch |

**Loading.** `useApi` cancels an older request when a newer one starts and keeps the previous data on screen, marked stale, until the
new data is in. A thin line under the header shows requests in flight. Responses are revalidated by ETag, so a page seen before
opens from the browser's copy when nothing changed.

**Code.** The first visit loads the shell and the page that was asked for. The code of every other page, and of each analysis view, is
fetched when it is first opened.

**Addresses.** Season, race, view and most choices are part of the address, so a page can be linked, reloaded and stepped back to.

**Times** are shown in the reader's own time zone with its short name.

## The card

```mermaid
flowchart TB
    subgraph c["Card"]
        head["Eyebrow, title, switches"]
        body["Chart, table or figures"]
        foot["? how it is measured · ! special cases · share · download"]
    end
```

- **? and !** open the card's notes. `?` gives the method in short labelled parts. `!` appears only when there is something to say:
  special cases and the reason behind every missing figure.
- **States.** Loading draws the card's outline. In the lap explorer the circuit's outline is driven round while its 3D picture is built. Empty says why there is nothing: the first season with data, a wet session, a
  measurement that was not possible. An error offers to try again.
- **Share and download** stand in the card's last row. A page that is one list, such as the all-time rating, has them once, beside
  its switches. Both take what is selected at that moment.
- **Ranges.** Where a figure is uncertain, its 80 % range is drawn with it, and orders that the ranges do not settle are said to be
  open.

## How we measure

Each card's method is defined once in `methods/` and used twice: in the card's `?`, with the figures of the season on screen, and on
the `/methods` page, in general terms, grouped by area (Weekend, Championship, Calendar, Car, Race, Drivers, Lap explorer, Ratings, History).
The glossary on the same page explains the terms; a term in a card's text opens its entry.

## Motion

One engine (`motion/engine.ts`) moves the page. Cards hold no motion code.

1. Just before a change (a click, or new data about to be drawn) it notes where every bar, dot, line, row and figure is.
2. When React has drawn the change, it moves each of them from its old place to its new one. Rows glide, figures count, and a
   card's height eases.

| Change | Motion |
|---|---|
| A switch, or new data in a card | Marks, rows and figures move to their new values |
| A new part of a card | Slides in from the side of the choice while the old part leaves on the other |
| Another season or race | The page keeps the old one until the new one has its data, then changes over once |
| A card scrolled to | Rises, then its data comes in |
| A pop-up, menu or tooltip | Opens, and closes the way it came |
| Another page | The page transition; the new page opens at its top, and Back returns to the place left |

The reader's reduced-motion setting turns all of it off.

## Sharing and downloading

**Pictures.** Each card can be drawn as a picture in three shapes (wide 1200 × 630, square 1080 × 1080, story 1080 × 1920), dark or
light, at twice the size for sharpness. The picture is the site's own markup, laid out in a hidden frame of the picture's size with
the site's styles, then painted on a canvas and saved as PNG. It carries the title, the season or race, the filters that were on and the
site's name. It is made in the browser and never uploaded.

**Links.** A card's link is the page's address, then the card and the position of its switches. Opening it sets the switches and
scrolls to the card, and stops as soon as the reader does something.

**Tables.** Each card gives the table behind it, as filtered on screen, as a CSV file. Individual lap times are not part of the
downloads.

**Calendar.** The season's calendar can be added to a personal calendar ([calendar.md](calendar.md#the-calendar-file)).

## Charts and colour

- **Team colours.** One colour per team and season, the same in light and dark mode. A colour with a contrast under 3 against the
  dark card is lifted in lightness, hue kept, until it reaches 3. Teammates wear shades of the team's colour.
- **Matrices** use one teal-to-rose scale, with the best value in purple.
- **Circuits** are drawn one way everywhere (`components/Track`): the road tilted on a wall of equal height, coloured by what the
  card shows. A circuit's own page draws its real heights instead, from the cars' positions, and says how much they are enlarged.
  Small outlines are one line of one thickness. The lap explorer draws its own road.
- **The car** is drawn from above in one way (`ui/CarTop`), its parts coloured by what the card shows.
- **Tooltips** are drawn by one layer (`ui/TipLayer`). A mark describes itself with `tip(...)`: who, the figure, its range, a
  comparison of two sides, or why there is no figure. They work with a pointer, a finger and the keyboard.
- **Light and dark** are chosen by the reader. Both use the same tokens, defined in `index.css`.
- **Layout.** Cards reflow from wide screens to phones; tables scroll inside their card.

## Weekend and live timing

The page follows the state of the weekend:

| State | Page |
|---|---|
| Between two race weekends | The Grand Prix, its dates and its circuit, with the first session's time and the countdown to it; every session with its time and its chance of rain, in the reader's time or the track's; five things the last race showed, marked on everybody's chance of winning lap by lap; the records that can fall this season, each with a line to the first race where it can happen. From three days before it, once the first forecast is made, the forecasts, the track and what the race can change stand below |
| From the end of the countdown to the end of the race | The live stage, every session, the forecasts, what this track does to a race and what the race can change in the championship |
| A session's time has come and it has not begun | The same, with the session "about to start" |
| The feed has been silent for two minutes | "No signal since" with the time of its last message; the clock and the last positions stay |

The chance of rain is how often it rains there at that time of year until about a week before, then the forecast for the hours of the
session. The light on the waiting page's circuit laps it once a minute and crosses the line as the minute turns.

The live stage has the session's clock with the parts of qualifying, the weather, the circuit with its height and the cars on it, coloured by
speed or team, the sectors and the top ten. A finished session shows its first three as the feed left them, or says that
the feed was not received. The session boxes show times and places only; predictions are on the forecast cards.
Under the flag stands the newest message of race control that concerns the whole session; blue flags, flags of one stretch of the track
and deleted lap times are left out.

A page left open changes by itself: the waiting page gives way to the live one as the countdown ends, whose cards were fetched
before, and a new forecast appears within a minute.

Live data arrives as server-sent events, about one snapshot a second. The track map moves the cars on a smooth curve through their positions, about three seconds behind the newest,
and keeps each car's trail of its current and previous lap in the page only.

## Lap explorer

Two or three laps of one weekend side by side: qualifying laps and runs from 2018, race and sprint laps from 2025. Everything follows
one playback time.

- **The road**, in 2D or 3D. The reader rides along behind a car, sits in one car with the other as a see-through ghost on the same
  line, sees the whole circuit, or freezes one corner, where every lap enters at the same moment. The road is coloured by who is faster, speed, gear or braking.
- **The lap turn by turn:** a bar for each turn with who gained and how much. A click opens the turn with its braking point,
  slowest speed and return to the throttle for each lap.
- **Cards below:** the time sector by sector, where the lap was won and why, and speed, pedals, gear and gap against distance.

3D shows the circuit as it stands: land, buildings, grandstands, woods, water and walls around the road, the sun of that place and
date, night races under lights and a wet road after rain. `laps/world/` draws it with three.js, which is loaded only when 3D is shown:

| Part | Does |
|---|---|
| `place.ts` | Reads the circuit's file from `public/surroundings`, one per layout, made by [`f1data surroundings build`](data-archive.md#surroundings-of-the-circuits) |
| `course.ts` | The road's middle and height, the cars' line, the land fitted to the road, a bridge where a lap crosses itself |
| `ground.ts`, `sky.ts`, `things.ts` | Land and road, sky and sun, everything that stands beside the road |
| `cars.ts` | One car model of our own in every team's colour, solid or as a ghost |
| `World.ts` | The cameras and what is drawn in each frame |

The car, the trees and the ground pictures are made by the scripts in `frontend/models` (Blender and Python). The credit to
OpenStreetMap stands on the picture, as its licence asks. A layout without a file is drawn as a road on open land.

3D needs WebGL 2. A browser without it gets 2D. The choice is remembered on the
device. On a slow device the picture is drawn at a lower resolution while it plays and sharp when it stands.

The laps are in the address, so a comparison can be linked. Two laps compared in Analysis open here with one click.

The position feed is uneven, so a lap is played at its measured speed and the positions only bend it, by the smoothest curve through
their differences (`laps/lapMath.ts`, shared with "Two laps compared"). Cars, gaps and turn times all use these times. The outline of the
circuit has the same unevenness: the road is laid out by its real length, so a metre driven is a metre of road (`laps/road.ts`). One clock
works out the time of a frame and paints that frame in the same step (`laps/clock.ts`); the figures around the picture follow about 15
times a second.

All laps of a session lie on the same 10 m grid ([telemetry](analysis/telemetry.md#lap-traces)), so a point of the track is the same
point for every lap.

## Forecasts

The race, qualifying and title forecasts on Weekend and the title chances on Championship are read from the API as the
[prediction engine](prediction-engine.md) published them. Each card says when its forecast was made and which sessions it knew.

The title card has three forms, chosen by the newest title forecast: bars while the title is open; one row for each driver
with the points today and at the end of the season once a driver's chance is above 95 %; the champion, with every race of the
season as a ring, once nobody else can reach them on points. A chance is never shown as 100 % before that.

- One forecast per moment, from before the first practice to the final grid. The page opens on the newest; earlier ones stay selectable.
- A forecast has a dry and a rain version. The expected one is shown first.
- A forecast that could not be made in time is named with the reason. It is not made afterwards.
- A forecast never changes once its session has started.

## Running

```
bun install
bun run dev          development server, http://localhost:5173
bun run build        type check and production build
bun run gen:api      TypeScript types from contracts/api/v1
bun run menu:pictures   the pictures of the menu, taken from the running site
```
