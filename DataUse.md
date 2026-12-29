# Data use

What each source provides, what is measured from it, and where the website shows it.

| Section | |
|---|---|
| [Sources](#sources) | What comes from where |
| [From source to page](#from-source-to-page) | Each kind of raw data and what it becomes |
| [Pages and their data](#pages-and-their-data) | Every page with its measurements and first season |
| [Coverage](#coverage) | What can be shown for which years |
| [Not shown](#not-shown) | What the data cannot say |

## Sources

| Source | Provides | Years |
|---|---|---|
| FastF1 | Laps, sectors, tyres, positions, speed traps, track status, race control, weather, car and position telemetry | 2018 on |
| FastF1 live timing | The same during a session, shown and not stored | Live |
| Jolpica | Results, qualifying, sprints, standings, lap times, pit stops; the season schedule | 1950 on |
| F1DB | Circuit facts and drawings, engines, retirement causes, early qualifying times and fastest laps | 1950 on |
| OpenF1 | Laps missing from the main source; the next season's schedule until Jolpica has it | 2023 on |
| Open-Meteo | Observed weather, 30 years of climate, forecasts | 1950 on |
| FIA documents | Car updates, entry lists, tyre nominations, grid penalties | 2019 on |
| bacinger/f1-circuits | Circuit locations and outlines | All circuits |
| Natural Earth | Land outlines of the calendar's globe | |

Facts that no source states reliably are curated in `packages/f1data/src/f1data/config/`, each with its provenance: scoring rules,
championship penalties, engine makers, tyre compounds, circuit layouts and turns, weather of early races.

## From source to page

| Raw data | Becomes | Document |
|---|---|---|
| Race lap times, tyres, traffic | Race pace of every car on equal tyres and fuel | [Team race pace](design/analysis/team-race-pace.md) |
| Qualifying segment times | Qualifying pace of every car | [Qualifying pace](design/analysis/qualifying-pace.md) |
| Every driver's speed on one lap and in the race since 1950 | Driver skill, and each car with its drivers taken out | [Driver skills](design/analysis/driver-skills.md), [Car-only race pace](design/analysis/car-only-race-pace.md) |
| Lap flags and gaps | Clear air, time lost in traffic, consistency, tyre wear | [Laps and races](design/analysis/laps-and-races.md) |
| Pit entry and exit times | What each stop cost, crews, undercuts | [Pit crews](design/analysis/pit-crews.md) |
| Positions at every lap | Passes, starts, safety-car luck | [Laps and races](design/analysis/laps-and-races.md), [Starts](design/analysis/starts.md), [Safety-car luck](design/analysis/safety-car-luck.md) |
| Speed, throttle, brake, gear | Straights and corners, car envelope, cornering style, the lap explorer | [Telemetry](design/analysis/telemetry.md) |
| Car positions on track | Circuit maps, where passes were made, launches | [Telemetry](design/analysis/telemetry.md) |
| Results since 1950 | Standings, statistics, head-to-heads, points systems | [History](design/analysis/history.md), [Points systems](design/points-systems.md) |
| Retirement causes and engines | What broke, how often, whose engine | [Reliability](design/reliability.md) |
| All of the above since 2018 | Driver ratings | [Driver ratings](design/analysis/driver-ratings.md) |
| Results, qualifying, retirement causes and the measured speeds since 1950 | The all-time rating | [All-time rating](design/analysis/all-time-rating.md) |
| Daily weather 1996-2025 | The climate of every circuit on every weekend | [Calendar](design/calendar.md#climate) |
| Circuit coordinates | Travel of a season and its shortest order | [Calendar](design/calendar.md#the-shortest-order) |

## Pages and their data

| Page | Shows | From |
|---|---|---|
| **Weekend** | Schedule, chance of rain, live track map, timing, weather, race control; the forecasts | Current season |
| **Championship** | Standings after any round, the championship race, points by team, engine and nationality | Every season |
| **Race pace** | Team and car-only pace, development, qualifying against race pace | 2018 |
| **Qualifying pace** | Team and car-only pace | 1996 |
| | Every run of each driver | 2018 |
| **Car profile** | Sections, corners, envelope, the car through the season | 2018 |
| **Circuit fit** | Strengths of each car, what each circuit asks for | 2018 |
| **Top speed** | Speed traps, tow, gearing | 2018 |
| **Reliability** | Breakdowns by part, team and engine | 1950 |
| **Race story** | Positions, gaps, lap times, traffic, consistency, events | 2018 |
| **Fastest laps** | Quickest laps, sectors, speed traps, qualifying part by part | 2018 |
| **Tyre degradation** | Wear by compound, stint, team and driver | 2018 |
| **Strategies** | Stints, stops, crews, undercuts, plans, safety-car luck | 2018 |
| **Overtaking** | Passes, where they happen, how hard each circuit is, following | 2018 |
| | Starts | 2020 |
| **Teammates** | Results head to head | 1950 |
| | Pace gaps | 1996 |
| **Driver v Field** | Every driver's results and pace against the field | 1950, 1996 |
| **Across eras** | Two drivers compared, teammate pairs and graph | 1996 |
| | Fastest drivers, careers | 1950 in qualifying, 1996 in races |
| **Champions** | Title cars, rivals, how close the field was | 1950 |
| | How hard the title was to win | 1996 |
| **Rookies** | Every first season | 1980 |
| **Best drives**, **Ratings** | Six categories for every Grand Prix drive | 2018 |
| **Ratings, all time** | One rating for a whole career: its peak and where it stands today | 1950 |
| **Cornering style** | Lowest speed, return to throttle, speed gained | 2018 |
| **Driver swap** | Any driver since 1996 in any car: qualifying pace | 1996 |
| | Race pace, and the season simulated lap by lap | 2018 |
| **History** | Seasons, races, drivers, constructors, engines, nations, circuits, points systems, closest grids | 1950 |
| **Calendar** | The season, its route and the shortest order; the builder | 1950 |
| **Lap explorer** | Qualifying laps and runs | 2018 |
| | Race and sprint laps | 2025 |
| **Community** | Parts declared before each weekend | 2024 |
| | Published fan calendars | |

## Coverage

| Years | Available |
|---|---|
| 1950-1993 | Results, standings, fastest laps, best qualifying times; from these the driver skill and each car with its drivers taken out |
| 1994-1995 | Also qualifying classifications |
| 1996-2017 | Also race lap times: teammate gaps, race pace of the champions' cars, car-only qualifying pace |
| 2018 on | Also full timing and telemetry: every analysis view |
| 2025 on | Also the trace of every race lap |

Every page names its first season, and shows the reason for a figure that is missing.

## Not shown

- **Engine power, downforce and fuel load** are not published by the teams. The car profile shows what the car does on track instead.
- **Tyre temperatures and pressures** are not in any public feed.
- **Why a team chose a strategy.** The pages show what each plan was worth, not the reason behind it.

Forecasts are not measurements: they come from the [prediction engine](design/prediction-engine.md), and the pages say so.
