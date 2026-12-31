package analysis

import (
	"cmp"
	"context"
	"errors"
	"math"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/history"
)

// The chance of winning after every lap since 1996: one race as it turned, a season's races side by side, and the wins and lost wins that
// were furthest from the chances. The chances, the turn and the laps that moved most come from the analysis job races.win_chance; the API
// ranks them over the years.

// ChanceDriver: a driver in one race. Step: the shade of the team's colour, by car number.
type ChanceDriver struct {
	Driver DriverRef `json:"driver"`
	Code   string    `json:"code"`
	Team   TeamRef   `json:"team"`
	Step   int       `json:"step"`
}

// TurningPointResponse: one race. Reason: why it has no chances (then nothing else is given).
type TurningPointResponse struct {
	Event history.Event `json:"event"`
	Laps  int           `json:"laps"`
	// the winner's id
	Winner string `json:"winner"`
	Reason string `json:"reason"`
	Turn   Turn   `json:"turn"`
	// in finishing order
	Drivers []RaceChance `json:"drivers"`
	// safety cars, virtual safety cars and red flags, measured from 2018; before, the laps the whole field ran slowly (kind slow)
	Neutral []Neutralisation `json:"neutral"`
	// the laps that moved the chances most, in order
	Runs []ChanceRun `json:"runs"`
	// how many races are ranked, and from which season on
	Ranked int           `json:"ranked"`
	From   int           `json:"from"`
	Checks []ChanceCheck `json:"checks"`
}

// Turn: the lap from which the winner stayed the favourite (0: from the start), the favourite before (an id), and what happened: never
// (in doubt), out, stop, pass, slow (the field was slowed), own_stop, stewards or pace.
type Turn struct {
	Lap   int     `json:"lap"`
	From  *string `json:"from"`
	Cause string  `json:"cause"`
}

// RaceChance: a driver's chance and place after every lap: first the start, last the result; shorter once the car was out. Best: the
// highest chance that held for three laps, after BestLap. Low: the lowest such chance, given for the winner. Rank: the place among all
// lost wins by Best, or among all winners by Low. Finish: null when the driver was not classified.
type RaceChance struct {
	ChanceDriver
	Grid    int       `json:"grid"`
	Finish  *int      `json:"finish"`
	Best    float64   `json:"best"`
	BestLap int       `json:"best_lap"`
	Low     *float64  `json:"low"`
	LowLap  *int      `json:"low_lap"`
	Rank    int       `json:"rank"`
	Chances []float64 `json:"chances"`
	Places  []int     `json:"places"`
	Stops   []int     `json:"stops"`
}

// ChanceRun: laps From to To, on which Driver's chance moved from Before to After. Slow: the field was slowed. Other: who moved most the
// other way. Out: drivers with a real chance who went out there. Drivers by id.
type ChanceRun struct {
	From        int      `json:"from"`
	To          int      `json:"to"`
	Driver      string   `json:"driver"`
	Before      float64  `json:"before"`
	After       float64  `json:"after"`
	PlaceBefore *int     `json:"place_before"`
	PlaceAfter  *int     `json:"place_after"`
	Stops       int      `json:"stops"`
	Slow        bool     `json:"slow"`
	Other       *string  `json:"other"`
	OtherStops  int      `json:"other_stops"`
	Out         []string `json:"out"`
}

// ChanceCheck: how far the chances can be trusted, over races of seasons that were not used for them: of the drivers given about Said, the
// share Won did win.
type ChanceCheck struct {
	Said float64 `json:"said"`
	Won  float64 `json:"won"`
}

type TurningPointsResponse struct {
	Season int           `json:"season"`
	Races  []TurningRace `json:"races"`
	// races that had turned before half distance, and those the favourite at the start won without ever losing the lead in the chances
	Early  int            `json:"early"`
	Never  int            `json:"never"`
	Facts  *TurningFacts  `json:"facts"`
	Checks []ChanceCheck  `json:"checks"`
	None   []TurningBlank `json:"none"`
}

// TurningRace: a race and its favourites in turn; Turn: the lap from which the winner stayed the favourite, 0 from the start.
type TurningRace struct {
	Event      string       `json:"event_key"`
	Round      int          `json:"round"`
	Name       string       `json:"name"`
	Laps       int          `json:"laps"`
	Turn       int          `json:"turn"`
	Winner     ChanceDriver `json:"winner"`
	Favourites []Favourite  `json:"favourites"`
}

type Favourite struct {
	ChanceDriver
	From int `json:"from"`
	To   int `json:"to"`
}

// TurningBlank: a race without chances, and why.
type TurningBlank struct {
	Event  string `json:"event_key"`
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

// TurningFacts: what stands out in a season. Latest: the race that turned last, as a share of its laps; nil when none turned. Never: the
// driver who won most races without ever being in doubt. Lost: the highest chance that did not end in the win. Surprise: the winner with
// the lowest chance at the start.
type TurningFacts struct {
	Latest   *TurningRace   `json:"latest"`
	Never    *NeverInDoubt  `json:"never"`
	Lost     *ChanceExtreme `json:"lost"`
	Surprise *ChanceExtreme `json:"surprise"`
}

type NeverInDoubt struct {
	ChanceDriver
	Races int `json:"races"`
}

// ChanceExtreme: a driver's chance after a lap of a race. Place: the driver's place then, of Running cars.
type ChanceExtreme struct {
	Event   string       `json:"event_key"`
	Season  int          `json:"season"`
	Round   int          `json:"round"`
	Name    string       `json:"name"`
	Laps    int          `json:"laps"`
	Driver  ChanceDriver `json:"driver"`
	Chance  float64      `json:"chance"`
	Lap     int          `json:"lap"`
	Place   *int         `json:"place"`
	Running int          `json:"running"`
	Grid    int          `json:"grid"`
	Finish  *int         `json:"finish"`
}

type ComebacksResponse struct {
	AsOf  string `json:"as_of_event"`
	From  int    `json:"from"`
	Races int    `json:"races"`
	// every winner, the lowest chance first
	Comebacks []ChanceExtreme `json:"comebacks"`
	// every driver who was given at least even odds and did not win, the highest chance first
	Lost    []ChanceExtreme `json:"lost"`
	Seasons []TurningSeason `json:"seasons"`
	Checks  []ChanceCheck   `json:"checks"`
}

// TurningSeason: when a season's races turned, as shares of their laps. Middle: the middle race. Team: the team with the most wins; teams
// level on wins are split by second places, then third places.
type TurningSeason struct {
	Season int           `json:"season"`
	Middle float64       `json:"middle"`
	Team   TeamRef       `json:"team"`
	Wins   int           `json:"wins"`
	Turns  []TurningDate `json:"turns"`
}

type TurningDate struct {
	Event  string `json:"event_key"`
	Name   string `json:"name"`
	Winner string `json:"winner"`
	Lap    int    `json:"lap"`
	Laps   int    `json:"laps"`
}

// evenOdds: from here a driver was more likely to win than all the others together, so a win was there to be lost.
const evenOdds = .5

// chanceDigits: a chance is sent to a thousandth of a percent; the lowest ones are ranked before rounding.
const chanceDigits = 1e5

func chance(v float64) float64 { return math.Round(v*chanceDigits) / chanceDigits }

// chanceRow is a driver of a race with chances. The view `race_chances` gives them in finishing order, race by race.
type chanceRow struct {
	event, name, winner string
	season, round, laps int
	turn                int
	from                *string
	cause               string
	favouriteFrom       []int
	favourites          []string
	lowest              float64
	lowestLap           int
	d                   RaceChance
}

func (r chanceRow) share() float64 { return float64(r.turn) / float64(max(1, r.laps)) }

// extreme: driver d's chance after a lap of the race.
func extreme(race []chanceRow, d chanceRow, value float64, lap int) ChanceExtreme {
	e := ChanceExtreme{Event: d.event, Season: d.season, Round: d.round, Name: d.name, Laps: d.laps, Driver: d.d.ChanceDriver, Chance: value, Lap: lap,
		Place: placeAt(d.d.Places, lap), Grid: d.d.Grid, Finish: d.d.Finish}
	for _, o := range race {
		if len(o.d.Places) > lap {
			e.Running++
		}
	}
	return e
}

func placeAt(places []int, lap int) *int {
	if lap < 0 || lap >= len(places) || places[lap] <= 0 {
		return nil
	}
	return &places[lap]
}

// chanceRows reads the drivers of the races asked for (a condition on r, the race), races in order, drivers by finish.
func (s *Store) chanceRows(ctx context.Context, where string, args ...any) ([]chanceRow, error) {
	rows, err := s.pool.Query(ctx, `with steps as materialized (select event_key, driver_id, position_text ~ '^[0-9]+$' as classified, row_number() over (partition by event_key, constructor_id order by lpad(car_number, 4, '0'), driver_id) - 1 as step
			from analysis.event_results_current where session = 'race')
		select r.event_key, r.race_name, r.winner_id, r.season, r.round, r.laps, r.turn_lap, r.turn_from, r.turn_cause, r.favourite_from, r.favourites, r.lowest, r.lowest_lap,
			d.driver_id, d.name, coalesce(d.driver_code, ''), d.team_id, d.team_name, coalesce(s.step, 0)::int, d.grid, case when s.classified then d.finish end, d.best, d.best_lap,
			d.chances[1:coalesce(array_position(d.chances, null) - 1, cardinality(d.chances))], d.places[1:coalesce(array_position(d.chances, null) - 1, cardinality(d.chances))]::int[], d.stops
		from analysis.win_chance_races_current r join analysis.win_chance_drivers_current d using (output_id, event_key) left join steps s on s.event_key = d.event_key and s.driver_id = d.driver_id
		where r.reason is null and `+where+` order by r.event_key, d.finish nulls last, array_position(d.chances, null) desc, d.best desc`, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (chanceRow, error) {
		var r chanceRow
		var chances []float32
		err := row.Scan(&r.event, &r.name, &r.winner, &r.season, &r.round, &r.laps, &r.turn, &r.from, &r.cause, &r.favouriteFrom, &r.favourites, &r.lowest, &r.lowestLap,
			&r.d.Driver.ID, &r.d.Driver.Name, &r.d.Code, &r.d.Team.ID, &r.d.Team.Name, &r.d.Step, &r.d.Grid, &r.d.Finish, &r.d.Best, &r.d.BestLap, &chances, &r.d.Places, &r.d.Stops)
		r.d.Chances = make([]float64, len(chances))
		for i, v := range chances {
			r.d.Chances[i] = chance(float64(v))
		}
		return r, err
	})
}

// races splits the rows into their races.
func racesOf(rows []chanceRow) [][]chanceRow {
	var out [][]chanceRow
	for i, r := range rows {
		if i == 0 || rows[i-1].event != r.event {
			out = append(out, nil)
		}
		out[len(out)-1] = append(out[len(out)-1], r)
	}
	return out
}

func (s *Store) chanceChecks(ctx context.Context) ([]ChanceCheck, error) {
	rows, err := s.pool.Query(ctx, `select sum(said) / sum(laps), sum(won)::float8 / sum(laps) from analysis.win_chance_checks_current group by below having sum(laps) > 0 order by below`)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[ChanceCheck])
	if out == nil {
		out = []ChanceCheck{}
	}
	return out, err
}

func (s *Store) TurningPoint(ctx context.Context, event string) (TurningPointResponse, error) {
	out := TurningPointResponse{Drivers: []RaceChance{}, Neutral: []Neutralisation{}, Runs: []ChanceRun{}, Checks: []ChanceCheck{}}
	var err error
	if out.Event, err = s.history.EventByKey(ctx, event); err != nil {
		return out, err
	}
	err = s.pool.QueryRow(ctx, `select laps, coalesce(winner_id, ''), coalesce(reason, ''), (select count(*) from analysis.win_chance_races_current where reason is null)::int,
		(select min(season) from analysis.win_chance_races_current) from analysis.win_chance_races_current where event_key = $1`, event).Scan(&out.Laps, &out.Winner, &out.Reason, &out.Ranked, &out.From)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, notFound("the chances of %s are not worked out", event)
	}
	if err != nil || out.Reason != "" {
		return out, err
	}
	rows, err := s.chanceRows(ctx, `r.event_key = $1`, event)
	if err != nil {
		return out, err
	}
	ranks, err := s.lostRanks(ctx, event)
	if err != nil {
		return out, err
	}
	for _, r := range rows {
		d := r.d
		if d.Driver.ID == r.winner {
			out.Turn = Turn{Lap: r.turn, From: r.from, Cause: r.cause}
			d.Low, d.LowLap = &r.lowest, &r.lowestLap
		}
		d.Rank = ranks[d.Driver.ID]
		out.Drivers = append(out.Drivers, d)
	}
	neutral, err := s.pool.Query(ctx, `select n.kind, n.from_lap, n.to_lap from analysis.race_neutral_current n join analysis.race_event_sessions_current e using (session_id)
		where e.event_key = $1 and e.session = 'race' order by n.start_s`, event)
	if err != nil {
		return out, err
	}
	if out.Neutral, err = pgx.CollectRows(neutral, func(row pgx.CollectableRow) (n Neutralisation, err error) {
		return n, row.Scan(&n.Kind, &n.FromLap, &n.ToLap)
	}); err != nil {
		return out, err
	}
	if out.Event.Season < laps2018 {
		var slow []int
		if err := s.pool.QueryRow(ctx, `select slow_laps from analysis.win_chance_races_current where event_key = $1`, event).Scan(&slow); err != nil {
			return out, err
		}
		out.Neutral = slowSpells(slow)
	}
	runs, err := s.pool.Query(ctx, `select from_lap, to_lap, driver_id, before, after, place_before, place_after, stops, slow, other_id, other_stops, out_ids
		from analysis.win_chance_runs_current where event_key = $1 order by from_lap, to_lap`, event)
	if err != nil {
		return out, err
	}
	if out.Runs, err = pgx.CollectRows(runs, pgx.RowToStructByPos[ChanceRun]); err != nil {
		return out, err
	}
	out.Checks, err = s.chanceChecks(ctx)
	return out, err
}

// laps2018 is the first season with the state of the track on every lap.
const laps2018 = 2018

// slowSpells joins neighbouring slow laps.
func slowSpells(laps []int) []Neutralisation {
	out := []Neutralisation{}
	for i, lap := range laps {
		if i > 0 && laps[i-1] == lap-1 {
			*out[len(out)-1].ToLap = lap
			continue
		}
		from, to := lap, lap
		out = append(out, Neutralisation{Kind: "slow", FromLap: &from, ToLap: &to})
	}
	return out
}

// lostRanks: each driver's place among every lost win by the highest chance; the winner's among every winner by the lowest.
func (s *Store) lostRanks(ctx context.Context, event string) (map[string]int, error) {
	rows, err := s.pool.Query(ctx, `select driver_id, place from (select d.event_key, d.driver_id, row_number() over (partition by d.driver_id = r.winner_id
			order by case when d.driver_id = r.winner_id then r.lowest else -d.best end, d.event_key)::int as place
		from analysis.win_chance_drivers_current d join analysis.win_chance_races_current r using (output_id, event_key) where r.reason is null) x where event_key = $1`, event)
	if err != nil {
		return nil, err
	}
	out, id, place := map[string]int{}, "", 0
	_, err = pgx.ForEachRow(rows, []any{&id, &place}, func() error { out[id] = place; return nil })
	return out, err
}

// turningRace: a race and its favourites, from its drivers.
func turningRace(drivers []chanceRow) TurningRace {
	r, who := drivers[0], map[string]ChanceDriver{}
	for _, d := range drivers {
		who[d.d.Driver.ID] = d.d.ChanceDriver
	}
	out := TurningRace{Event: r.event, Round: r.round, Name: r.name, Laps: r.laps, Turn: r.turn, Winner: who[r.winner], Favourites: []Favourite{}}
	for i, id := range r.favourites {
		to := r.laps
		if i+1 < len(r.favouriteFrom) {
			to = r.favouriteFrom[i+1]
		}
		out.Favourites = append(out.Favourites, Favourite{ChanceDriver: who[id], From: r.favouriteFrom[i], To: to})
	}
	return out
}

// turningFacts picks what stands out in a season's races.
func turningFacts(races [][]chanceRow) *TurningFacts {
	if len(races) == 0 {
		return nil
	}
	f, never := TurningFacts{}, []NeverInDoubt{}
	latest := 0.
	for _, race := range races {
		if race[0].share() > latest {
			t := turningRace(race)
			latest, f.Latest = race[0].share(), &t
		}
		for _, d := range race {
			if d.d.Driver.ID != d.winner {
				if f.Lost == nil || d.d.Best > f.Lost.Chance {
					e := extreme(race, d, d.d.Best, d.d.BestLap)
					f.Lost = &e
				}
				continue
			}
			if len(d.d.Chances) > 0 && (f.Surprise == nil || d.d.Chances[0] < f.Surprise.Chance) {
				e := extreme(race, d, d.d.Chances[0], 0)
				f.Surprise = &e
			}
			if d.turn > 0 {
				continue
			}
			i := slices.IndexFunc(never, func(n NeverInDoubt) bool { return n.Driver.ID == d.winner })
			if i < 0 {
				i, never = len(never), append(never, NeverInDoubt{ChanceDriver: d.d.ChanceDriver})
			}
			never[i].Races++
		}
	}
	for i := range never {
		if f.Never == nil || never[i].Races > f.Never.Races {
			f.Never = &never[i]
		}
	}
	return &f
}

func (s *Store) TurningPoints(ctx context.Context, season int) (TurningPointsResponse, error) {
	out := TurningPointsResponse{Season: season, Races: []TurningRace{}, None: []TurningBlank{}, Checks: []ChanceCheck{}}
	rows, err := s.chanceRows(ctx, `r.season = $1`, season)
	if err != nil {
		return out, err
	}
	blank, err := s.pool.Query(ctx, `select event_key, race_name, reason from analysis.win_chance_races_current where season = $1 and reason is not null order by event_key`, season)
	if err != nil {
		return out, err
	}
	if out.None, err = pgx.CollectRows(blank, pgx.RowToStructByPos[TurningBlank]); err != nil {
		return out, err
	}
	if len(rows) == 0 && len(out.None) == 0 {
		return out, notFound("no chances worked out for %d", season)
	}
	races := racesOf(rows)
	for _, race := range races {
		out.Races = append(out.Races, turningRace(race))
		if race[0].share() < .5 {
			out.Early++
		}
		if race[0].turn == 0 {
			out.Never++
		}
	}
	out.Facts = turningFacts(races)
	out.Checks, err = s.chanceChecks(ctx)
	return out, err
}

// turningSeason: when a season's races turned, and the team with the most wins.
func turningSeason(races [][]chanceRow) TurningSeason {
	out, shares, teams := TurningSeason{Season: races[0][0].season, Turns: []TurningDate{}}, []float64{}, map[string]*[3]int{}
	names := map[string]TeamRef{}
	for _, race := range races {
		r := race[0]
		shares = append(shares, r.share())
		date := TurningDate{Event: r.event, Name: r.name, Lap: r.turn, Laps: r.laps}
		for _, d := range race {
			if d.d.Driver.ID == r.winner {
				date.Winner = d.d.Driver.Name
			}
			if d.d.Finish == nil || *d.d.Finish > 3 {
				continue
			}
			if teams[d.d.Team.ID] == nil {
				teams[d.d.Team.ID] = &[3]int{}
			}
			teams[d.d.Team.ID][*d.d.Finish-1]++
			names[d.d.Team.ID] = d.d.Team
		}
		out.Turns = append(out.Turns, date)
	}
	slices.Sort(shares)
	out.Middle = middle(shares)
	best := [3]int{}
	for id, n := range teams {
		if slices.Compare(n[:], best[:]) > 0 {
			best, out.Team, out.Wins = *n, names[id], n[0]
		}
	}
	return out
}

func (s *Store) Comebacks(ctx context.Context) (ComebacksResponse, error) {
	out := ComebacksResponse{Comebacks: []ChanceExtreme{}, Lost: []ChanceExtreme{}, Seasons: []TurningSeason{}, Checks: []ChanceCheck{}}
	rows, err := s.chanceRows(ctx, `true`)
	if err != nil {
		return out, err
	}
	if len(rows) == 0 {
		return out, notFound("no chances worked out yet")
	}
	races := racesOf(rows)
	out.AsOf, out.From, out.Races = rows[len(rows)-1].event, rows[0].season, len(races)
	for i := 0; i < len(races); {
		j := i
		for j < len(races) && races[j][0].season == races[i][0].season {
			j++
		}
		out.Seasons = append(out.Seasons, turningSeason(races[i:j]))
		i = j
	}
	for _, race := range races {
		for _, d := range race {
			if d.d.Driver.ID == d.winner {
				out.Comebacks = append(out.Comebacks, extreme(race, d, d.lowest, d.lowestLap))
			} else if d.d.Best >= evenOdds {
				out.Lost = append(out.Lost, extreme(race, d, d.d.Best, d.d.BestLap))
			}
		}
	}
	by := func(sign float64) func(a, b ChanceExtreme) int {
		return func(a, b ChanceExtreme) int {
			return cmp.Or(cmp.Compare(sign*a.Chance, sign*b.Chance), strings.Compare(a.Event, b.Event))
		}
	}
	slices.SortFunc(out.Comebacks, by(1))
	slices.SortFunc(out.Lost, by(-1))
	out.Checks, err = s.chanceChecks(ctx)
	return out, err
}
