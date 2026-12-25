package calendar

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// SimulationRequest is a fan calendar's years, each with its races in any order.
type SimulationRequest struct {
	Seasons []UserSeason `json:"seasons"`
}

// Simulation is a fan calendar raced with the cars and drivers of the latest real race.
type Simulation struct {
	// the last real race known to it, and its season (the teams' colours are that season's)
	AsOfEvent string `json:"as_of_event"`
	Season    int    `json:"season"`
	// how many times each year was simulated
	Seasons int `json:"seasons"`
	// races of the real calendar of that season the teams' points are compared with
	RealRaces int             `json:"real_races"`
	Years     []SimulatedYear `json:"years"`
}

// SimulatedYear is one year of a calendar over all its simulated seasons. Chances are from 0 to 1.
type SimulatedYear struct {
	Year int `json:"year"`
	// by the chance of the title, then by points
	Drivers []SimulatedDriver `json:"drivers"`
	Teams   []SimulatedTeam   `json:"teams"`
	Races   []SimulatedRace   `json:"races"`
	// races left out: their weekend is closed by the climate
	Missing []UserRace `json:"missing"`
	// every simulated season's points of each team, by its id
	seasons map[string][]float32
}

type SimulatedDriver struct {
	Driver SimulatedName  `json:"driver"`
	Code   string         `json:"code"`
	Team   *SimulatedName `json:"team"`
	SimulatedFigures
}

type SimulatedTeam struct {
	Team SimulatedName `json:"team"`
	SimulatedFigures
	// points more or fewer than the same cars take on the real calendar, over as many races
	Gain *float64 `json:"gain"`
	// how far a gain can be off by the chance of the simulation alone, 95 times in 100
	GainMargin *float64 `json:"gain_margin"`
}

type SimulatedName struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// SimulatedFigures: average points, the range eight seasons in ten end in, how often champion, and races won in a season on average.
type SimulatedFigures struct {
	Points   float64 `json:"points"`
	PointsLo float64 `json:"points_lo"`
	PointsHi float64 `json:"points_hi"`
	Title    float64 `json:"title"`
	Wins     float64 `json:"wins"`
}

type SimulatedRace struct {
	Circuit string `json:"circuit"`
	Weekend int    `json:"weekend"`
	// not raced since 2018: simulated as an average circuit
	Estimated bool `json:"estimated"`
	// the chance of a wet qualifying
	WetQualifying float64 `json:"wet_qualifying"`
	// how often each driver wins, the favourite first; those who never do are left out
	Winners []SimulatedWinner `json:"winners"`
	// how often nobody can catch the leader any more after this race
	Decided float64 `json:"decided"`
}

type SimulatedWinner struct {
	Driver string  `json:"driver"`
	Chance float64 `json:"chance"`
}

// CalendarChampion: who is champion most often in a calendar's first year.
type CalendarChampion struct {
	Driver string  `json:"driver"`
	Team   string  `json:"team"`
	Season int     `json:"season"`
	Chance float64 `json:"chance"`
}

// maxSimulatedRaces: the most races of one year that are added up; the builder allows fewer.
const maxSimulatedRaces = MaxRacesPerSeason

// yearsAtOnce: the years added up at the same time; each reads about 0.6 MB and takes some 20 ms.
const yearsAtOnce = 2

// yearsKept: the years added up before that are kept, so that lists and visitors who come back cost nothing.
const yearsKept = 200

func summary(s simStanding) SimulatedFigures {
	sorted := slices.Clone(s.seasons)
	slices.Sort(sorted)
	at := func(q float64) float64 { return sorted[int(q*float64(len(sorted)-1)+.5)] }
	return SimulatedFigures{Points: s.points, PointsLo: at(.1), PointsHi: at(.9), Title: s.title, Wins: s.wins}
}

func byTitle(a, b SimulatedFigures) int {
	return cmp.Or(cmp.Compare(b.Title, a.Title), cmp.Compare(b.Points, a.Points))
}

// simulatedYear adds up one year, or finds it added up already. Names are the ids; Gain is not set.
func (c *Calendar) simulatedYear(ctx context.Context, made string, races []UserRace) (SimulatedYear, error) {
	races = slices.Clone(races)
	slices.SortFunc(races, func(a, b UserRace) int { return cmp.Compare(a.Weekend, b.Weekend) })
	k, _ := json.Marshal(races)
	key := made + string(k)
	c.ymu.Lock()
	y, ok := c.years[key]
	c.ymu.Unlock()
	if ok {
		return y, nil
	}
	select {
	case c.adding <- struct{}{}:
		defer func() { <-c.adding }()
	case <-ctx.Done():
		return y, ctx.Err()
	}
	f, found, missing, err := c.simulatedRaces(ctx, races)
	if err != nil {
		return y, err
	}
	y = SimulatedYear{seasons: map[string][]float32{}, Drivers: []SimulatedDriver{}, Teams: []SimulatedTeam{}, Races: []SimulatedRace{}, Missing: missing}
	if missing == nil {
		y.Missing = []UserRace{}
	}
	if len(found) > 0 {
		sum := f.add(found)
		for i, d := range f.drivers {
			x := SimulatedDriver{Driver: SimulatedName{ID: d.Driver}, SimulatedFigures: summary(sum.drivers[i])}
			if d.Constructor != "" {
				x.Team = &SimulatedName{ID: d.Constructor}
			}
			y.Drivers = append(y.Drivers, x)
		}
		for i, t := range f.constructors {
			y.Teams = append(y.Teams, SimulatedTeam{Team: SimulatedName{ID: t}, SimulatedFigures: summary(sum.constructors[i])})
			for _, p := range sum.constructors[i].seasons {
				y.seasons[t] = append(y.seasons[t], float32(p))
			}
		}
		for i, r := range found {
			x := SimulatedRace{Circuit: r.circuit, Weekend: r.weekend, Estimated: r.estimated, WetQualifying: r.wet, Winners: []SimulatedWinner{}, Decided: sum.decided[i]}
			for d, chance := range sum.winners[i] {
				if chance > 0 {
					x.Winners = append(x.Winners, SimulatedWinner{f.drivers[d].Driver, chance})
				}
			}
			slices.SortStableFunc(x.Winners, func(a, b SimulatedWinner) int { return cmp.Compare(b.Chance, a.Chance) })
			y.Races = append(y.Races, x)
		}
		slices.SortStableFunc(y.Drivers, func(a, b SimulatedDriver) int { return byTitle(a.SimulatedFigures, b.SimulatedFigures) })
		slices.SortStableFunc(y.Teams, func(a, b SimulatedTeam) int { return byTitle(a.SimulatedFigures, b.SimulatedFigures) })
	}
	c.ymu.Lock()
	if c.years == nil || len(c.years) >= yearsKept {
		c.years = map[string]SimulatedYear{}
	}
	c.years[key] = y
	c.ymu.Unlock()
	return y, nil
}

// madeRaces says which races are imported: the last real race known to them, its season, the simulated seasons, and a key that changes
// with every import. errNoRaces when there are none.
func (c *Calendar) madeRaces(ctx context.Context) (asOf string, season, draws int, key string, err error) {
	err = c.pool.QueryRow(ctx, `select as_of_event, draws, places_sha256 from forecast.calendar_races_made`).Scan(&asOf, &draws, &key)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0, 0, "", errNoRaces
	}
	if err == nil {
		season, err = strconv.Atoi(asOf[:min(4, len(asOf))])
	}
	return asOf, season, draws, key, err
}

// simName is a driver as the results of the latest race have them.
type simName struct{ name, family, code string }

func (c *Calendar) simNames(ctx context.Context, asOf string, season int) (drivers map[string]simName, teams map[string]string, err error) {
	drivers, teams = map[string]simName{}, map[string]string{}
	// a driver or team missing in that race: as last named in the season
	rows, err := c.pool.Query(ctx, `select driver_id, driver_given_name || ' ' || driver_family_name, driver_family_name, coalesce(driver_code, ''), constructor_id, constructor_name
		from analysis.event_results_current where season = $1 and event_key <= $2 and session = 'race' and driver_id is not null order by event_key`, season, asOf)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, team, teamName string
		var n simName
		if err := rows.Scan(&id, &n.name, &n.family, &n.code, &team, &teamName); err != nil {
			return nil, nil, err
		}
		drivers[id], teams[team] = n, teamName
	}
	return drivers, teams, rows.Err()
}

// Simulate is a calendar's result, year by year.
func (c *Calendar) Simulate(ctx context.Context, req SimulationRequest, now time.Time) (Simulation, error) {
	var out Simulation
	if n := len(req.Seasons); n < 1 || n > 3 {
		return out, web.Errorf(http.StatusUnprocessableEntity, "invalid_calendar", "one to three years are simulated at a time")
	}
	for _, s := range req.Seasons {
		if len(s.Races) < 1 || len(s.Races) > maxSimulatedRaces {
			return out, web.Errorf(http.StatusUnprocessableEntity, "invalid_calendar", "a year has 1 to %d races", maxSimulatedRaces)
		}
		at := map[int]bool{}
		for _, r := range s.Races {
			if r.Weekend < 1 || r.Weekend > Weekends || at[r.Weekend] || len(r.Circuit) > 64 {
				return out, web.Errorf(http.StatusUnprocessableEntity, "invalid_calendar", "a race needs a weekend of its own, from 1 to %d", Weekends)
			}
			at[r.Weekend] = true
		}
	}
	asOf, season, draws, made, err := c.madeRaces(ctx)
	if errors.Is(err, errNoRaces) {
		return out, web.Errorf(http.StatusNotFound, "not_simulated", "The races of this season's cars have not been simulated yet.")
	}
	if err != nil {
		return out, err
	}
	drivers, teams, err := c.simNames(ctx, asOf, season)
	if err != nil {
		return out, err
	}
	out = Simulation{AsOfEvent: asOf, Season: season, Seasons: draws, Years: []SimulatedYear{}}
	real, err := c.realYear(ctx, made, season, now)
	if err != nil {
		return out, err
	}
	out.RealRaces = len(real.Races)
	for _, s := range req.Seasons {
		y, err := c.simulatedYear(ctx, made, s.Races)
		if err != nil {
			return out, err
		}
		// the kept year is shared: only copies are changed
		y.Year, y.Drivers, y.Teams = s.Year, slices.Clone(y.Drivers), slices.Clone(y.Teams)
		for i := range y.Drivers {
			d := &y.Drivers[i]
			n := drivers[d.Driver.ID]
			d.Driver.Name, d.Code = cmp.Or(n.name, d.Driver.ID), cmp.Or(n.code, d.Driver.ID)
			if d.Team != nil {
				d.Team = &SimulatedName{d.Team.ID, cmp.Or(teams[d.Team.ID], d.Team.ID)}
			}
		}
		for i := range y.Teams {
			t := &y.Teams[i]
			t.Team.Name = cmp.Or(teams[t.Team.ID], t.Team.ID)
			if r := real.seasons[t.Team.ID]; len(r) > 1 {
				gain, margin := gainOn(y.seasons[t.Team.ID], r, float64(len(y.Races))/float64(len(real.Races)))
				t.Gain, t.GainMargin = &gain, &margin
			}
		}
		out.Years = append(out.Years, y)
	}
	return out, nil
}

// gainOn is the average of a - b*scale over the same simulated seasons, and 1.96 standard errors of it.
func gainOn(a, b []float32, scale float64) (gain, margin float64) {
	n := float64(len(a))
	for k := range a {
		gain += (float64(a[k]) - float64(b[k])*scale) / n
	}
	for k := range a {
		d := float64(a[k]) - float64(b[k])*scale - gain
		margin += d * d / (n - 1)
	}
	return gain, 1.96 * math.Sqrt(margin/n)
}

// realYear is the real calendar of a season simulated the same way, without its sprints: every race that ran or is still to come. A race
// whose weekend was not simulated is left out.
func (c *Calendar) realYear(ctx context.Context, made string, season int, now time.Time) (SimulatedYear, error) {
	stops, err := c.seasonStops(ctx, season, now)
	if e := (*web.Error)(nil); errors.As(err, &e) && e.Status == http.StatusNotFound {
		return SimulatedYear{}, nil // no calendar of that season: nothing to compare with
	}
	if err != nil {
		return SimulatedYear{}, err
	}
	races := []UserRace{}
	for _, s := range stops {
		if d, err := time.Parse(time.DateOnly, s.Date); err == nil {
			races = append(races, UserRace{s.Circuit.ID, weekendOf(d)})
		}
	}
	return c.simulatedYear(ctx, made, races)
}

// champion of a calendar's first year; nil when nothing is simulated or the season is not yet long enough to be raced.
func (c *Calendar) champion(ctx context.Context, made string, season int, names map[string]simName, teams map[string]string, first []UserRace) (*CalendarChampion, error) {
	if len(first) < MinRacesPerSeason || len(first) > maxSimulatedRaces {
		return nil, nil
	}
	y, err := c.simulatedYear(ctx, made, first)
	if err != nil || len(y.Drivers) == 0 {
		return nil, err
	}
	best := y.Drivers[0]
	out := &CalendarChampion{Driver: cmp.Or(names[best.Driver.ID].family, best.Driver.ID), Season: season, Chance: best.Title}
	if best.Team != nil {
		out.Team = cmp.Or(teams[best.Team.ID], best.Team.ID)
	}
	return out, nil
}

func (c *Calendar) simulateRoute(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/calendar/simulate", func(w http.ResponseWriter, r *http.Request) {
		var req SimulationRequest
		if err := web.DecodeLimit(w, r, &req, 64<<10); err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := c.Simulate(r.Context(), req, time.Now().UTC())
		if r.Context().Err() != nil {
			return // the visitor left
		}
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, out)
	})
}
