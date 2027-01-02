# F1Stratagem

F1Stratagem is a Formula 1 analysis website. It measures how quick each car and each driver really was, tells the story of
every race from its own timing data, keeps the full championship history from 1950, and lets fans build and share their own
season calendars.

Every figure on the site is computed from recorded data, comes with its method one click away, and is replaced by a stated
reason when it cannot be measured.

## What the site does

| Section | Contents |
|---|---|
| **Weekend** | The current race weekend: countdown, session schedule, chance of rain, and during a session the live track map, timing and weather; the qualifying, race and title forecasts |
| **Championship** | Drivers, constructors, engines and nations after every round, the championship race as a chart, points by team, engine and nationality |
| **Analysis** | 19 views in three groups (below), for a whole season or one race |
| **History** | Every season, race, driver, constructor, engine, nation and circuit since 1950 |
| **Calendar** | The season's calendar and route, the same races in their shortest order, and the calendar builder |
| **Lap explorer** | Two or three laps of a weekend ridden side by side, metre by metre, on a flat or 3D track |
| **Community** | The parts each team brought to every weekend, and calendars published by fans |
| **Ratings** | Every Grand Prix drive since 2018 rated in six categories against what its car allowed, and one all-time rating for every career since 1950 |

### Analysis views

| Car | Race | Drivers |
|---|---|---|
| Race pace | Race story | Teammates |
| Qualifying pace | Fastest laps | Driver v Field |
| Car profile | Tyre degradation | Across eras |
| Circuit fit | Strategies | Champions |
| Top speed | Overtaking | Rookies |
| Reliability | | Best drives |
| | | Cornering style |
| | | Driver swap |

### On every card

- **?** explains how the figure is measured, **!** names the special cases behind it. The [How we measure](frontend/src/methods)
  page collects every method with a glossary.
- **Share** draws the card as a picture (wide, square or story; dark or light) with a link that opens it with the same filters.
- **Download** gives the table behind the card as a CSV file.
- The season calendar can be added to a personal calendar as an iCalendar file.

## How it works

```mermaid
flowchart LR
    sources["FastF1 · Jolpica · F1DB<br/>Open-Meteo · FIA documents"]
    f1data["f1data<br/>(Python)"]
    archive[("Data archive<br/>Parquet")]
    analysis["Analysis service<br/>(Rust)"]
    pg[("PostgreSQL")]
    api["API<br/>(Go)"]
    web["Website<br/>(React)"]
    live["Live timing bridge<br/>(Python)"]
    pred["Prediction engine<br/>(Python + Rust)"]

    sources --> f1data --> archive --> analysis --> pg --> api --> web
    archive --> pred -->|"forecasts, simulated races"| api
    live -->|"in memory only"| api
```

1. **f1data** downloads each race weekend, verifies it and writes it to the archive.
2. The **analysis service** reads the archive, computes every measurement whose inputs changed, and publishes them together in
   one transaction.
3. The **API** serves the published figures. It never reads the archive.
4. The **website** displays them. It does no measuring of its own.

| Component | Path | Technology |
|---|---|---|
| Website | [`frontend/`](frontend) | React 19, TypeScript, Vite, Tailwind CSS 4 |
| API and job runner | [`api/`](api) | Go (`net/http`), PostgreSQL (pgx) |
| Analysis service | [`services/analysis/`](services/analysis) | Rust (arrow-rs, Parquet, Postgres) |
| Live timing bridge | [`services/live/`](services/live) | Python (FastF1 live timing client) |
| Data archive | [`packages/f1data/`](packages/f1data) | Python (PyArrow, pandas) |
| Prediction engine | [`services/predictor/`](services/predictor) | Python with Rust kernels (PyO3) |

The full picture, with diagrams, is in [Architecture.md](Architecture.md).

## Status

| Part | State |
|---|---|
| Data archive, analysis service, API, website, live timing bridge | Built |
| Prediction engine | Built. Its qualifying, race and title forecasts are on Weekend and Championship; its race simulator runs the driver swaps and the fan calendars |

The Community section also keeps a place for an F1 news feed, which is not built.

## Getting started

Requirements: Go 1.27+, a Rust toolchain, Python 3.10+ with [uv](https://docs.astral.sh/uv/), Bun, PostgreSQL, and
optionally GNU make (the Makefile wraps most commands below).

```powershell
# configuration
copy .env.example .env                      # then set DATABASE_URL and RUNNER_TOKEN

# data archive
uv pip install -e "packages/f1data[dev]"
f1data verify                               # audit an existing archive in data/

# analysis service: build it, create its tables, compute and publish
cd services/analysis
cargo build --release
cargo run --release -- db-migrate
cargo run --release -- generate             # --preview lists what would be computed

# API and job runner
cd api
go run ./cmd/migrate
go run ./cmd/api                            # http://127.0.0.1:8080
go run ./cmd/runner                         # in another terminal

# website
cd frontend
bun install
bun run dev                                 # http://localhost:5173
```

`make dev` starts the API, the job runner and the website together.

The archive is not distributed with the repository. Building it from scratch takes one to two days and needs an F1TV account
for FastF1; see [packages/f1data/README.md](packages/f1data/README.md).

## Running it through a year

With `WEEKEND_JOBS=yes` in `.env`, and the API and the job runner running, the race weekends and the two checks below run
by themselves ([design/backend.md](design/backend.md)). Every command can also be started by hand, stopped, and run again.
The examples are for the season 2027.

### Before the first race

```powershell
python -m fastf1 auth f1tv --authenticate       # sign in to F1 TV (in the browser)
f1data fastf1 discover --years 2027             # the season's schedule
f1data reference build
predictor weekend status 2027-01                # must say "season pack: ready"
```

If the season pack is missing or names missing values, run the steps of [the end of the year](#at-the-end-of-the-year).

### A race weekend

```powershell
predictor weekend capture 2027-05               # before the weekend, after every session, after the final grid
predictor weekend status 2027-05                # what is made, what is due, what went wrong
predictor weekend score 2027-05                 # from three hours after the race; also scores the race before again if its result changed
predictor weekend titles 2027                   # who becomes champion, from the new standings
f1data race download 2027-05 --refresh-results  # three and ten days after the race: the whole weekend, and the race before it
f1data race check 2027-05                       # what the archive still lacks
predictor calendar simulate 2027-05 --out data/simulations/calendar      # the races of the fan calendars, with today's cars
cd services/analysis; cargo run --release -- generate --no-cloud-sync    # every figure whose data changed
cd ../../api
go run ./cmd/manage forecasts 2027-05           # forecasts and scores into the database
go run ./cmd/manage calendar-races ../data/simulations/calendar/calendar-races.json
```

Every block starts in the repository's folder. [The runbook](services/predictor/RUNBOOK.md) says when to run each forecast
command and what every message means.

### The two checks of a season

In the middle of the summer break and on 31 December every race of the season is fetched again, because a result can
change weeks after its race.

```powershell
f1data race sweep 2027                          # hours: it waits when FastF1's hourly limit is reached
predictor weekend score 2027-14                 # the last race so far: every race whose result changed is scored again
cd services/analysis
cargo run --release -- generate --no-cloud-sync
cargo run --release -- standings-check          # the final standings against the results source
cargo run --release -- record-sweep --kind summer --season 2027 --no-cloud-sync      # on 31 December: --kind year_end
```

The fan calendars are then simulated and stored again with the two commands of a race weekend.

### At the end of the year

After the check of 31 December, in this order:

```powershell
predictor yearly-values 2028                    # the values that change from year to year
predictor weekend prepare-season 2028           # the season pack: everything the forecasts of 2028 need (hours)
predictor race-settings 2027                    # how the races of 2027 run, for the driver swaps (hours)
predictor calendar prepare 2028                 # the race model of the fan calendars (hours)
cd services/analysis; cargo run --release -- generate --kind swap.season --no-cloud-sync     # the driver swaps of 2027
```

A season without its yearly values or its season pack gets no forecast: the command stops and names what is missing.

### Tests

```powershell
cd api; go test ./...                       # uses a throwaway database when DATABASE_URL is set
cd services/analysis; cargo test --release
python -m pytest packages/f1data
python -m pytest services/predictor
cd frontend; bun run build                  # type check and production build
```

## Documentation

| Document | Contents |
|---|---|
| [Architecture.md](Architecture.md) | Components, data flow, storage, request flows |
| [DataUse.md](DataUse.md) | What each source provides and which measurements and pages use it |
| [design/frontend.md](design/frontend.md) | The website: pages, cards, motion, sharing |
| [design/backend.md](design/backend.md) | The API: routes, accounts, jobs, caching |
| [design/calendar.md](design/calendar.md) | The official calendar, the builder's rules and the route search |
| [design/data-archive.md](design/data-archive.md) | Sources, layout, integrity, extraction |
| [services/analysis/README.md](services/analysis/README.md) | The analysis service: jobs, modules, commands |
| [packages/f1data/README.md](packages/f1data/README.md) | Building and verifying the archive |
| [services/live/README.md](services/live/README.md) | The live timing bridge |
| [design/brand.md](design/brand.md) | The logo and its animation |

**How each figure is measured**

| Document | Contents |
|---|---|
| [Team race pace](design/analysis/team-race-pace.md) | Each car on equal tyres and fuel, in clear air |
| [Qualifying pace](design/analysis/qualifying-pace.md) | Team and car-only qualifying pace |
| [Car-only race pace](design/analysis/car-only-race-pace.md) | Race pace with the drivers taken out |
| [Combined pace](design/analysis/combined-pace.md) | One number per team and weekend |
| [Published tables](design/analysis/published-tables.md) | Season tables, reasons, corrections and status |
| [Who developed their car](design/analysis/development.md) | Each car from the first third of a season to the last |
| [Driver skills](design/analysis/driver-skills.md) | How much of the pace is the driver, since 1950; teammate gaps and driver comparison |
| [Driver swap](design/analysis/driver-swap.md) | A driver in another car: pace, and the season simulated lap by lap |
| [Champions and eras](design/analysis/champions.md) | Champions' cars, the same car with an average driver, fastest drivers, careers, teammate pairs, closest grids |
| [Rookies](design/analysis/rookies.md) | Every first season since 1980 |
| [Dominant cars](design/analysis/dominant-cars.md) | The best car of every season since 1950 and how far ahead it was |
| [Driver ratings](design/analysis/driver-ratings.md) | Six categories against what the car allowed |
| [All-time rating](design/analysis/all-time-rating.md) | One rating for a whole career, race by race since 1950 |
| [Laps, tyres and race events](design/analysis/laps-and-races.md) | Clean laps, traffic, consistency, tyre wear, stops, passes |
| [Turning point and comebacks](design/analysis/turning-point.md) | Every driver's chance of winning after every lap since 1996 |
| [Held off](design/analysis/held-off.md) | Who kept other cars behind on track, against the passes that were likely |
| [What a tenth was worth](design/analysis/tenth.md) | The places 0.1 s more would have gained in qualifying, since 1996 |
| [Rewatch](design/analysis/rewatch.md) | Every race since 1996 by how much it is worth watching again |
| [Five things the race showed](design/analysis/five-things.md) | The five rarest findings of a race, out of fourteen kinds |
| [Without luck](design/analysis/without-luck.md) | The championships since 1996 with breakdowns, slow stops and safety cars taken out |
| [Telemetry](design/analysis/telemetry.md) | Straights and corners, car envelope, cornering style, lap traces, circuit maps |
| [Circuit fit](design/analysis/circuit-fit.md) | What each car is good at and where that helps |
| [Overtaking by circuit](design/analysis/circuit-passing.md) | Where it is hard to pass |
| [Following](design/analysis/following.md) | Time lost close behind another car |
| [Starts](design/analysis/starts.md) | Who gets away best |
| [Pit crews and undercuts](design/analysis/pit-crews.md) | Quick and dependable crews, undercut odds |
| [Safety-car luck](design/analysis/safety-car-luck.md) | Who each neutralisation moved |
| [History](design/analysis/history.md) | Results, standings, statistics, circuits |
| [Points systems](design/points-systems.md) | Every title under every era's rules |
| [Reliability](design/reliability.md) | What broke, how often, and whose engine |

**How the forecasts are made**

| Document | Contents |
|---|---|
| [Prediction engine](design/prediction-engine.md) | How a forecast is made, when, and from what |
| [Pace model](design/prediction/pace-model.md) | How fast every car and driver is, and how sure that is |
| [Qualifying forecast](design/prediction/qualifying-forecast.md) | Form, practice and the knockout |
| [Race forecast](design/prediction/race-forecast.md) | The two race models, the grid and its penalties, dry and rain |
| [Race simulator](design/prediction/race-simulator.md) | A race lap by lap: battles, stops, safety cars |
| [Race inputs](design/prediction/race-inputs.md) | What is learned about passing, stops, tyres, neutralisations and retirements |
| [Weekend evidence](design/prediction/weekend-evidence.md) | What practice and the sprint change |
| [Championship](design/prediction/championship.md) | The rest of a season, simulated |
| [Forecast ledger](design/prediction/forecast-ledger.md) | How forecasts are recorded, scored and published |
| [Evaluation](design/prediction/evaluation.md) | How forecasts are measured on past seasons |
| [services/predictor/README.md](services/predictor/README.md) | The code: modules and commands |
| [services/predictor/RUNBOOK.md](services/predictor/RUNBOOK.md) | Running a race weekend |

**Planned:** [News and upgrade intelligence](design/news-intelligence.md)

## Data sources

| Source | Data | Licence |
|---|---|---|
| [FastF1](https://github.com/theOehrly/Fast-F1) | Timing, telemetry, weather and race control, 2018 on; live timing | Library MIT; data subject to Formula 1's terms |
| [Jolpica](https://github.com/jolpica/jolpica-f1) | Results, standings and lap times, 1950 on; the season schedule | CC BY-NC-SA 4.0 |
| [F1DB](https://github.com/f1db/f1db) | Circuit facts and drawings, engines, retirement causes, early qualifying times and fastest laps | CC BY 4.0 |
| [OpenF1](https://openf1.org/) | Laps missing from the main source, 2023 on | Data subject to Formula 1's terms |
| [Open-Meteo](https://open-meteo.com/) | Observed weather, climate and forecasts | CC BY 4.0 |
| [FIA](https://www.fia.com/documents) | Car presentations, entry lists, tyre nominations, penalties | All rights reserved; documents are not redistributed |
| [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) | Circuit locations and outlines | MIT |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | What stands around the circuits | ODbL 1.0, © OpenStreetMap contributors |
| [Terrain tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) | Height of the land around the circuits | Open data, see its list of sources |
| [racetrack-database](https://github.com/TUMFTM/racetrack-database) | Width of the road at many circuits | LGPL 3.0 |
| [Poly Haven](https://polyhaven.com/license) | Pictures of ground, sky and a fir tree | CC0 |

Weather data by Open-Meteo.com.

## License

No licence has been chosen yet.

## Disclaimer

F1Stratagem is an unofficial project and is not associated in any way with the Formula 1 companies. F1, FORMULA ONE,
FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and related marks are trade marks of Formula One Licensing B.V.

---

Built by a Formula 1 fan, for Formula 1 fans.
