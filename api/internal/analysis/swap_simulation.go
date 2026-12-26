package analysis

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/jobs"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// What a driver swap comes to: the season simulated lap by lap with the driver in the car (analysis service, job swap.season).
//
// Every driver of a season in every car of it, in the place of the car's lead driver, is there already. Any other swap (another
// driver replaced, a driver of another season) is simulated when somebody asks for it: a job in the queue, done in seconds by the
// runner and kept. A driver of another season is asked for twice, the seat on the page first and then their row of the table.

const (
	// swaps waiting before no more are taken
	maxSwapsWaiting = 20
	// how long a failed swap is not asked for again by itself
	swapFailedFor = 10 * time.Minute
)

// The states of a simulation.
const (
	simReady = "ready"
	// can be asked for (POST)
	simAsk = "ask"
	// in the queue, or being simulated
	simWaiting = "waiting"
	simRunning = "running"
	simFailed  = "failed"
	// cannot be simulated, or not now
	simNone = "unavailable"
)

// SwapSimulation is a swap over the season or at one race.
type SwapSimulation struct {
	Status string  `json:"status"`
	Reason *string `json:"reason"`
	// simulated seasons behind the figures, and the last race of the season in them
	Draws int    `json:"draws"`
	AsOf  string `json:"as_of_event"`
	// the driver in the car, over the replaced driver's Grands Prix in it (or the one race)
	Car *SimulatedSeat `json:"car"`
	// the driver as they were, simulated the same way: every Grand Prix of their own season
	Own *SimulatedOwn `json:"own"`
	// what really happened: the driver's own season or race; for a driver of another season the replaced driver's
	Real *SwapReal `json:"real"`
}

type SimulatedSeat struct {
	Races int `json:"races"`
	// the chance of each place in a race, P1 first; with retired they add up to 1
	Places  []float64 `json:"places"`
	Retired float64   `json:"retired"`
	// over the races finished
	AverageFinish *float64 `json:"average_finish"`
	// one race: the expected points of the Grand Prix
	Points *float64 `json:"points"`
	// whole season only
	Total *SimulatedSeason `json:"total"`
}

// SimulatedSeason is the driver's whole season: the middle of the simulated points with the range eight of ten seasons are in, and
// the championship.
type SimulatedSeason struct {
	Points   float64 `json:"points"`
	PointsLo float64 `json:"points_lo"`
	PointsHi float64 `json:"points_hi"`
	// the middle championship place, and the chance of the title
	Place int     `json:"place"`
	Title float64 `json:"title"`
}

type SimulatedOwn struct {
	Team   TeamRef `json:"team"`
	Season int     `json:"season"`
	SimulatedSeat
}

type SwapReal struct {
	Driver DriverRef `json:"driver"`
	// the championship place, or the place in the race; null when not classified
	Place  *int    `json:"place"`
	Points float64 `json:"points"`
}

// SwapSimulationMatrix is every driver in every car, simulated. Status and Reason are about the visitor's row when there is one.
type SwapSimulationMatrix struct {
	Status string             `json:"status"`
	Reason *string            `json:"reason"`
	Draws  int                `json:"draws"`
	AsOf   string             `json:"as_of_event"`
	Races  int                `json:"races"`
	Rows   []SwapSimulatedRow `json:"rows"`
}

type SwapSimulatedRow struct {
	Driver string              `json:"driver"`
	Season int                 `json:"season"`
	Cells  []SwapSimulatedCell `json:"cells"`
}

type SwapSimulatedCell struct {
	Car      string    `json:"car"`
	Replaces DriverRef `json:"replaces"`
	Own      bool      `json:"own"`
	// the season's middle points, or the race's expected points
	Points        float64  `json:"points"`
	AverageFinish *float64 `json:"average_finish"`
	// null at one race
	Title *float64 `json:"title"`
}

// SwapAsk names a swap: a seat, or without car and replacing a driver of another season in every car.
type SwapAsk struct {
	Season    int    `json:"season"`
	Driver    string `json:"driver"`
	From      int    `json:"from"`
	Car       string `json:"car"`
	Replacing string `json:"replacing"`
}

func (a SwapAsk) same() bool { return a.Driver == a.Replacing && a.From == a.Season }

func (a SwapAsk) args() map[string]string {
	out := map[string]string{"season": strconv.Itoa(a.Season), "driver": a.Driver, "from": strconv.Itoa(a.From)}
	if a.Car != "" {
		out["car"], out["replacing"] = a.Car, a.Replacing
	}
	return out
}

type simulatedSeason struct {
	output int64
	asOf   string
	draws  int
}

// simulatedSeason: the season's simulations, or why there are none.
func (s *Store) simulatedSeason(ctx context.Context, season int) (*simulatedSeason, *string, error) {
	if season < firstRacePaceSeason {
		return nil, reason("Races can be simulated from " + strconv.Itoa(firstRacePaceSeason) + ", the first season with measured race pace."), nil
	}
	var o simulatedSeason
	err := s.pool.QueryRow(ctx, `select output_id, as_of_event, draws from analysis.driver_swap_seasons_current where season = $1`, season).Scan(&o.output, &o.asOf, &o.draws)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, reason("The races of " + strconv.Itoa(season) + " are not simulated yet."), nil
	}
	if err != nil {
		return nil, nil, err
	}
	return &o, nil, nil
}

type simulatedRace struct {
	event   string
	places  []float64
	retired float64
	points  float64
}

// simulatedRaces: a stored swap's Grands Prix.
func (s *Store) simulatedRaces(ctx context.Context, output int64, team, replaced, driver string, from int) ([]simulatedRace, error) {
	rows, err := s.pool.Query(ctx, `select event_key, place_probs::float8[], retired_prob::float8, points::float8 from analysis.driver_swap_races
		where output_id = $1 and team_id = $2 and replaced_id = $3 and driver_id = $4 and driver_season = $5 and not (event_key = any($6)) order by event_key`,
		output, team, replaced, driver, from, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []simulatedRace{}
	for rows.Next() {
		var r simulatedRace
		if err := rows.Scan(&r.event, &r.places, &r.retired, &r.points); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// seatOf adds races up: the chances are the average over them.
func seatOf(races []simulatedRace) *SimulatedSeat {
	if len(races) == 0 {
		return nil
	}
	out := &SimulatedSeat{Races: len(races), Places: []float64{}}
	n := float64(len(races))
	sum, classified := 0.0, 0.0
	for _, r := range races {
		if len(r.places) > len(out.Places) {
			out.Places = append(out.Places, make([]float64, len(r.places)-len(out.Places))...)
		}
		for i, p := range r.places {
			out.Places[i] += p / n
			sum += float64(i+1) * p
			classified += p
		}
		out.Retired += r.retired / n
	}
	if classified > 0 {
		out.AverageFinish = some(sum / classified)
	}
	return out
}

// simulated: a stored swap over the season or at one race; `in` keeps only the races it says yes to. nil when it is not stored.
func (s *Store) simulated(ctx context.Context, output int64, team, replaced, driver string, from int, round *int, in func(event string) bool) (*SimulatedSeat, bool, error) {
	var season SimulatedSeason
	var title []float64
	err := s.pool.QueryRow(ctx, `select points_p50, points_p10, points_p90, title_probs::float8[] from analysis.driver_swaps
		where output_id = $1 and team_id = $2 and replaced_id = $3 and driver_id = $4 and driver_season = $5`, output, team, replaced, driver, from).
		Scan(&season.Points, &season.PointsLo, &season.PointsHi, &title)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	races, err := s.simulatedRaces(ctx, output, team, replaced, driver, from)
	if err != nil {
		return nil, false, err
	}
	races = slices.DeleteFunc(races, func(r simulatedRace) bool { return !in(r.event) || (round != nil && roundOf(r.event) != *round) })
	seat := seatOf(races)
	if seat == nil {
		return nil, true, nil
	}
	if round != nil {
		seat.Points = &races[0].points
		return seat, true, nil
	}
	if len(title) > 0 {
		season.Title = title[0]
	}
	sum := 0.0
	for i, p := range title {
		if sum += p; sum >= 0.5 {
			season.Place = i + 1
			break
		}
	}
	seat.Total = &season
	return seat, true, nil
}

func (s *Store) SwapSimulated(ctx context.Context, q *jobs.Service, a SwapAsk, round *int) (SwapSimulation, error) {
	out := SwapSimulation{Status: simNone}
	if err := s.swapClosed(ctx, a.Season, a.From); err != nil {
		return out, err
	}
	o, why, err := s.simulatedSeason(ctx, a.Season)
	if o == nil {
		out.Reason = why
		return out, err
	}
	out.Draws, out.AsOf = o.draws, o.asOf
	st, err := s.starts(ctx, a.Season)
	if err != nil {
		return out, err
	}
	here := st[seatKey{a.Replacing, a.Car}]
	if len(here) == 0 {
		return out, notFound("%s did not race the %s in %d", a.Replacing, a.Car, a.Season)
	}
	inSeat := func(event string) bool { return slices.Contains(here, roundOf(event)) }
	var found bool
	if a.same() {
		// their season as it was is stored once, under the car of most of their starts
		var team string
		err = s.pool.QueryRow(ctx, `select team_id from analysis.driver_swaps where output_id = $1 and replaced_id = driver_id and driver_id = $2 and driver_season = $3`,
			o.output, a.Driver, a.Season).Scan(&team)
		if err == nil {
			out.Car, found, err = s.simulated(ctx, o.output, team, a.Driver, a.Driver, a.Season, round, inSeat)
		} else if errors.Is(err, pgx.ErrNoRows) {
			err = nil
		}
	} else {
		out.Car, found, err = s.simulated(ctx, o.output, a.Car, a.Replacing, a.Driver, a.From, round, inSeat)
	}
	if err != nil {
		return out, err
	}
	if err := s.compareWith(ctx, &out, a, round); err != nil {
		return out, err
	}
	switch {
	case out.Car != nil:
		out.Status = simReady
	case found:
		out.Reason = reason("The replaced driver did not start this race in this car.")
	default:
		if why, err := s.unknownSkill(ctx, a, true); why != nil || err != nil {
			out.Reason = why
			return out, err
		}
		if a.same() {
			out.Reason = reason("Not simulated: no lap of theirs could be compared with a teammate's in both the race and qualifying.")
			return out, nil
		}
		out.Status, out.Reason, err = s.swapQueue(ctx, q, a)
	}
	return out, err
}

// unknownSkill: why the driver (or the one replaced, who may take their seat) cannot be simulated; nil when they can.
func (s *Store) unknownSkill(ctx context.Context, a SwapAsk, seat bool) (*string, error) {
	need := []dseason{{a.Driver, a.From}}
	if seat && a.From == a.Season {
		need = append(need, dseason{a.Replacing, a.Season})
	}
	for _, d := range need {
		var kinds int
		if err := s.pool.QueryRow(ctx, `select count(distinct kind) from analysis.season_skills_current where season = $1 and driver_id = $2 and param = 'skill' and comparisons > 0`,
			d.season, d.driver).Scan(&kinds); err != nil {
			return nil, err
		}
		if kinds < 2 {
			p, err := s.people(ctx, d.season)
			if err != nil {
				return nil, err
			}
			return reason(p.ref(d.driver).Name + " has no measured race and qualifying skill in " + strconv.Itoa(d.season) + ": no teammate comparison in both."), nil
		}
	}
	return nil, nil
}

// compareWith adds the driver's own season, simulated the same way, and the real result.
func (s *Store) compareWith(ctx context.Context, out *SwapSimulation, a SwapAsk, round *int) error {
	p, err := s.people(ctx, a.Season)
	if err != nil {
		return err
	}
	who := a.Driver
	if a.From != a.Season {
		who = a.Replacing
	}
	real := SwapReal{Driver: p.ref(who)}
	if round == nil {
		err = s.pool.QueryRow(ctx, `select position, points from analysis.standings_current where season = $1 and championship = 'drivers' and entity_id = $2
			and not (event_key = any($3)) order by round desc limit 1`, a.Season, who, sealed.Events()).Scan(&real.Place, &real.Points)
	} else {
		err = s.pool.QueryRow(ctx, `select position, coalesce(points, 0)::float8 from analysis.event_results_current where season = $1 and session = 'race' and driver_id = $2
			and split_part(event_key, '-', 2)::int = $3 and not (event_key = any($4)) limit 1`, a.Season, who, *round, sealed.Events()).Scan(&real.Place, &real.Points)
	}
	if err == nil {
		out.Real = &real
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	// one race: only a race of the same season can be compared
	if a.same() || (round != nil && a.From != a.Season) {
		return nil
	}
	o, _, err := s.simulatedSeason(ctx, a.From)
	if o == nil {
		return err
	}
	var team TeamRef
	err = s.pool.QueryRow(ctx, `select team_id from analysis.driver_swaps where output_id = $1 and replaced_id = driver_id and driver_id = $2 and driver_season = $3`, o.output, a.Driver, a.From).Scan(&team.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	seat, _, err := s.simulated(ctx, o.output, team.ID, a.Driver, a.Driver, a.From, round, func(string) bool { return true })
	if seat == nil {
		return err
	}
	from := p
	if a.From != a.Season {
		if from, err = s.people(ctx, a.From); err != nil {
			return err
		}
	}
	if round != nil {
		st, err := s.starts(ctx, a.From)
		if err != nil {
			return err
		}
		if t, ok := ownCar(from, st, a.Driver, round); ok {
			team.ID = t.ID
		}
	}
	team.Name = from.teams[team.ID]
	out.Own = &SimulatedOwn{Team: team, Season: a.From, SimulatedSeat: *seat}
	return nil
}

// swapQueue: where a swap that is not stored stands.
func (s *Store) swapQueue(ctx context.Context, q *jobs.Service, a SwapAsk) (string, *string, error) {
	job, err := q.Latest(ctx, commands.DriverSwap, a.args())
	if err != nil {
		return "", nil, err
	}
	waiting, connected, err := q.Waiting(ctx, commands.DriverSwap)
	switch {
	case err != nil:
		return "", nil, err
	case job != nil && job.Status == "running":
		return simRunning, nil, nil
	case !connected:
		return simNone, reason("This swap is simulated when somebody asks for it, and the simulator is not running at the moment. Every driver of a season in every car of that season is ready."), nil
	case job != nil && job.Status == "queued":
		return simWaiting, nil, nil
	case job != nil && job.Status == "failed" && job.FinishedAt != nil && time.Since(*job.FinishedAt) < swapFailedFor:
		return simFailed, reason("The simulation did not work."), nil
	case waiting >= maxSwapsWaiting:
		return simNone, reason("Many swaps are waiting to be simulated. Try again in a few minutes."), nil
	}
	return simAsk, nil, nil
}

// AskSwap puts a swap in the queue, unless it is stored or there already.
func (s *Store) AskSwap(ctx context.Context, q *jobs.Service, a SwapAsk) (string, *string, error) {
	if err := s.swapClosed(ctx, a.Season, a.From); err != nil {
		return "", nil, err
	}
	o, why, err := s.simulatedSeason(ctx, a.Season)
	if o == nil {
		return simNone, why, err
	}
	seat := a.Car != ""
	if seat {
		got, err := s.SwapSimulated(ctx, q, a, nil)
		if err != nil || !slices.Contains([]string{simAsk, simFailed}, got.Status) {
			return got.Status, got.Reason, err
		}
	} else {
		if why, err := s.unknownSkill(ctx, a, false); why != nil || err != nil {
			return simNone, why, err
		}
		got, err := s.SwapSimulatedMatrix(ctx, q, a.Season, nil, a.Driver, a.From)
		if err != nil || !slices.Contains([]string{simAsk, simFailed}, got.Status) {
			return got.Status, got.Reason, err
		}
	}
	priority := 0
	if !seat {
		priority = -1 // the seats people look at first
	}
	if _, _, err := q.Enqueue(ctx, jobs.Request{Command: commands.DriverSwap, Args: a.args(), Priority: priority, RequestedBy: "site"}); err != nil {
		return "", nil, err
	}
	return simWaiting, nil, nil
}

func (s *Store) SwapSimulatedMatrix(ctx context.Context, q *jobs.Service, season int, round *int, visitor string, from int) (SwapSimulationMatrix, error) {
	out := SwapSimulationMatrix{Status: simNone, Rows: []SwapSimulatedRow{}}
	if from == season || visitor == "" {
		visitor, from = "", season
	}
	if err := s.swapClosed(ctx, season, from); err != nil {
		return out, err
	}
	o, why, err := s.simulatedSeason(ctx, season)
	if o == nil {
		out.Reason = why
		return out, err
	}
	out.Status, out.Draws, out.AsOf = simReady, o.draws, o.asOf
	p, err := s.people(ctx, season)
	if err != nil {
		return out, err
	}
	event := ""
	if round != nil {
		event = strconv.Itoa(season) + "-" + strconv.Itoa(100 + *round)[1:]
		if sealed.Is(event) {
			return out, notFound("no event %s", event)
		}
	}
	// the visitor takes the places of the lead drivers, who are the ones replaced in the season's own table
	rows, err := s.pool.Query(ctx, `with own as (select * from analysis.driver_swaps where output_id = $1),
			leads as (select distinct team_id, replaced_id from own where asked_at is null and replaced_id <> driver_id)
		select d.driver_id, d.driver_season, d.team_id, d.replaced_id, d.replaced_id = d.driver_id and d.driver_season = d.season, d.races,
			case when $2 = '' then d.points_p50 else r.points::float8 end, case when $2 = '' then d.average_finish else r.average_finish::float8 end,
			case when $2 = '' then d.title_probs[1]::float8 end
		from own d left join analysis.driver_swap_races r on r.output_id = d.output_id and r.team_id = d.team_id and r.replaced_id = d.replaced_id
			and r.driver_id = d.driver_id and r.driver_season = d.driver_season and r.event_key = $2
		where ($2 = '' or r.event_key is not null) and (d.driver_season = d.season or (d.driver_id = $3 and d.driver_season = $4))
			and (d.replaced_id = d.driver_id and d.driver_season = d.season or (d.team_id, d.replaced_id) in (select * from leads))
			and (d.asked_at is null or d.driver_season <> d.season)
		order by d.driver_season <> d.season desc, d.driver_id, d.team_id`, o.output, event, visitor, from)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var d, replaced string
		var y, races int
		var c SwapSimulatedCell
		if err := rows.Scan(&d, &y, &c.Car, &replaced, &c.Own, &races, &c.Points, &c.AverageFinish, &c.Title); err != nil {
			return out, err
		}
		c.Replaces = p.ref(replaced)
		if n := len(out.Rows); n == 0 || out.Rows[n-1].Driver != d || out.Rows[n-1].Season != y {
			out.Rows = append(out.Rows, SwapSimulatedRow{Driver: d, Season: y, Cells: []SwapSimulatedCell{}})
		}
		r := &out.Rows[len(out.Rows)-1]
		r.Cells = append(r.Cells, c)
		out.Races = max(out.Races, races)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	rows.Close()
	if visitor == "" {
		return out, nil
	}
	var missing int
	if err := s.pool.QueryRow(ctx, `select count(*) from (select distinct team_id, replaced_id from analysis.driver_swaps where output_id = $1 and asked_at is null and replaced_id <> driver_id) l
		where not exists (select 1 from analysis.driver_swaps d where d.output_id = $1 and d.team_id = l.team_id and d.replaced_id = l.replaced_id and d.driver_id = $2 and d.driver_season = $3)`,
		o.output, visitor, from).Scan(&missing); err != nil || missing == 0 {
		return out, err
	}
	a := SwapAsk{Season: season, Driver: visitor, From: from}
	if why, err := s.unknownSkill(ctx, a, false); why != nil || err != nil {
		out.Status, out.Reason = simNone, why
		return out, err
	}
	out.Status, out.Reason, err = s.swapQueue(ctx, q, a)
	return out, err
}

// SimulationRoutes serves the simulated swaps, never cached (a swap somebody asked for is there seconds later), and takes requests
// from anybody: one every `ask` of the limiter per address, and never a long queue.
func (s *Store) SimulationRoutes(mux *http.ServeMux, q *jobs.Service, ask *web.Limiter) {
	handle := func(pattern string, wrap func(http.Handler) http.Handler, f func(w http.ResponseWriter, r *http.Request) (any, error)) {
		mux.Handle(pattern, web.NoStore(wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			out, err := f(w, r)
			if err != nil {
				web.Fail(w, r, err)
				return
			}
			web.JSON(w, http.StatusOK, out)
		}))))
	}
	plain := func(h http.Handler) http.Handler { return h }
	year := func(y int) bool { return y >= 1950 && y <= 2100 }
	check := func(a SwapAsk) error {
		seat := idRe.MatchString(a.Car) && idRe.MatchString(a.Replacing)
		if !year(a.Season) || !year(a.From) || !idRe.MatchString(a.Driver) || !(seat || a.Car == "" && a.Replacing == "" && a.From != a.Season) {
			return invalid("swap", "a swap is a season, a driver and their season, and a car with the driver replaced in it")
		}
		return nil
	}
	read := func(r *http.Request) (a SwapAsk, round *int, err error) {
		v := r.URL.Query()
		a = SwapAsk{Driver: v.Get("driver"), Car: v.Get("car"), Replacing: v.Get("replacing")}
		if a.Season, err = intQuery(r, "season"); err != nil {
			return a, nil, err
		}
		if a.From, err = intQuery(r, "from"); err != nil {
			return a, nil, err
		}
		if a.From == 0 {
			a.From = a.Season
		}
		n, err := intQuery(r, "race")
		if n > 0 && n < 100 {
			round = &n
		}
		return a, round, err
	}
	handle("GET /api/v1/driver-swap/simulation", plain, func(_ http.ResponseWriter, r *http.Request) (any, error) {
		a, round, err := read(r)
		if err != nil {
			return nil, err
		}
		if err := check(a); err != nil {
			return nil, err
		}
		if a.Car == "" {
			return nil, invalid("swap", "a car and the driver replaced in it are needed")
		}
		return s.SwapSimulated(r.Context(), q, a, round)
	})
	handle("GET /api/v1/driver-swap/simulation/matrix", plain, func(_ http.ResponseWriter, r *http.Request) (any, error) {
		a, round, err := read(r)
		if err != nil {
			return nil, err
		}
		if !year(a.Season) || (a.Driver != "" && check(SwapAsk{Season: a.Season, Driver: a.Driver, From: a.From, Car: "x", Replacing: "x"}) != nil) {
			return nil, invalid("swap", "a season is needed, and a driver with their season if there is a visitor")
		}
		return s.SwapSimulatedMatrix(r.Context(), q, a.Season, round, a.Driver, a.From)
	})
	handle("POST /api/v1/driver-swap/simulation", ask.Limit, func(w http.ResponseWriter, r *http.Request) (any, error) {
		var a SwapAsk
		if err := web.Decode(w, r, &a); err != nil {
			return nil, err
		}
		if err := check(a); err != nil {
			return nil, err
		}
		status, why, err := s.AskSwap(r.Context(), q, a)
		return SwapAsked{Status: status, Reason: why}, err
	})
}

// SwapAsked answers a request.
type SwapAsked struct {
	Status string  `json:"status"`
	Reason *string `json:"reason"`
}
