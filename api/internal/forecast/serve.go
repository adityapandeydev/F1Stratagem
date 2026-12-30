package forecast

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// Weekend is what a race weekend's forecasts said at every moment of it, the latest last.
type Weekend struct {
	Season  int      `json:"season"`
	Round   int      `json:"round"`
	Drivers []Driver `json:"drivers"`
	// Race and Qualifying: every moment a forecast is made at, also those still to come
	Race       []Moment `json:"race"`
	Qualifying []Moment `json:"qualifying"`
}

type Driver struct {
	ID   string `json:"id"`
	Code string `json:"code"`
	Name string `json:"name"`
	// the family name
	Short string `json:"short"`
	Team  string `json:"team"`
}

// Moment is one forecast of a session: before the weekend, after a session, or with the final grid.
type Moment struct {
	Route string `json:"route"`
	// "Before the weekend", "After practice 3", and the same in short: "Before", "FP3"
	Label string `json:"label"`
	Short string `json:"short"`
	// made; coming; missed: its time passed without a forecast
	State string `json:"state"`
	// the information it knew, and when it was made
	Until    *time.Time `json:"information_until"`
	IssuedAt *time.Time `json:"issued_at"`
	// how many sessions were simulated
	Simulated int `json:"simulated"`
	// the version to show first
	Expected string   `json:"expected"`
	RainMM   *float64 `json:"rain_mm"`
	// one version for a dry session and one for one in rain; before the weekend a race has the same twice, then only Dry is there
	Dry *Version `json:"dry"`
	Wet *Version `json:"wet"`
}

// Version is every driver's chances, the likeliest winner first.
type Version struct {
	Drivers []Chances `json:"drivers"`
}

type Chances struct {
	ID     string  `json:"id"`
	Win    float64 `json:"win"`
	Podium float64 `json:"podium"`
	// a place with points (the first ten); in qualifying a place in Q3
	Ten float64 `json:"ten"`
	// does not finish; null in qualifying
	Out *float64 `json:"out"`
	// points to be expected; null in qualifying
	Points *float64 `json:"points"`
	// the chance of every place, the first place first; a car that retires is placed behind those that finish
	Places []float64 `json:"places"`
	// the fewest places next to each other that hold 8 of 10 simulated sessions
	Low  int `json:"low"`
	High int `json:"high"`
}

// Titles are the title chances of one state of a season.
type Titles struct {
	Season int `json:"season"`
	// the last race counted and the next one; null before the first and after the last race
	AsOf         *Race     `json:"as_of"`
	Next         *Race     `json:"next"`
	IssuedAt     time.Time `json:"issued_at"`
	Simulated    int       `json:"simulated_seasons"`
	RacesLeft    int       `json:"races_left"`
	SprintsLeft  int       `json:"sprints_left"`
	Drivers      []Title   `json:"drivers"`
	Constructors []Title   `json:"constructors"`
	// what each likely winner of the next race makes of the drivers' title, the likeliest winner first
	IfWins []IfWins `json:"if_wins"`
	// null while more than one driver can still win
	Champion *Champion `json:"champion"`
}

type Race struct {
	EventKey string `json:"event_key"`
	Round    int    `json:"round"`
	Name     string `json:"name"`
}

type Title struct {
	ID string `json:"id"`
	// a team has no code
	Code   string  `json:"code"`
	Name   string  `json:"name"`
	Short  string  `json:"short"`
	Team   string  `json:"team"`
	Points float64 `json:"points"`
	Chance float64 `json:"chance"`
	// how many of the simulated seasons ended with this title
	Seasons int `json:"seasons"`
	// can still win on points; with a chance of 0 only very unlikely
	CanWin bool `json:"can_win"`
	// the points at the end: on average, and the range of 8 of 10 seasons
	Final float64 `json:"final"`
	Low   float64 `json:"low"`
	High  float64 `json:"high"`
}

type IfWins struct {
	ID     string        `json:"id"`
	Chance float64       `json:"chance"`
	Titles []TitleChance `json:"titles"`
}

type TitleChance struct {
	ID     string  `json:"id"`
	Chance float64 `json:"chance"`
}

// Contracts are the published response schemas of the forecast routes.
var Contracts = map[string]any{"weekend-forecast": Weekend{}, "title-chances": Titles{}}

type Store struct{ pool *pgxpool.Pool }

func NewStore(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

func round4(v float64) float64 { return math.Round(v*1e4) / 1e4 }

// narrowest: the fewest places next to each other that together hold the share, the better places when two are as narrow.
func narrowest(p []float64, share float64) (low, high int) {
	low, high = 1, len(p)
	for from := range p {
		sum := 0.0
		for to := from; to < len(p); to++ {
			if sum += p[to]; sum >= share {
				if to-from < high-low {
					low, high = from+1, to+1
				}
				break
			}
		}
	}
	return low, high
}

// version adds up a document's chances.
func version(d *forecastDocument) *Version {
	out := &Version{Drivers: []Chances{}}
	for _, r := range d.Drivers {
		c := Chances{ID: r.ID, Places: make([]float64, len(r.Positions))}
		for k, p := range r.Positions {
			switch {
			case k == 0:
				c.Win = p
				fallthrough
			case k < 3:
				c.Podium += p
				fallthrough
			case k < 10:
				c.Ten += p
			}
			c.Places[k] = round4(p)
		}
		c.Win, c.Podium, c.Ten = round4(c.Win), round4(c.Podium), round4(c.Ten)
		c.Low, c.High = narrowest(r.Positions, .8)
		if len(r.Outcomes) > 0 {
			out := 0.0
			for i, name := range d.OutcomeNames {
				if name == "mechanical" || name == "incident_or_other" {
					out += r.Outcomes[i]
				}
			}
			out = round4(out)
			c.Out = &out
		}
		if r.Points != nil {
			p := math.Round(*r.Points*100) / 100
			c.Points = &p
		}
		out.Drivers = append(out.Drivers, c)
	}
	// level on wins, the next places decide, down to the last
	slices.SortStableFunc(out.Drivers, func(a, b Chances) int {
		for k := range a.Places {
			if c := cmp.Compare(b.Places[k], a.Places[k]); c != 0 {
				return c
			}
		}
		return strings.Compare(a.ID, b.ID)
	})
	return out
}

func same(a, b *Version) bool {
	return slices.EqualFunc(a.Drivers, b.Drivers, func(x, y Chances) bool { return x.ID == y.ID && slices.Equal(x.Places, y.Places) })
}

// Session is one of the calendar's.
type Session struct {
	Name  string    `json:"name"`
	Start time.Time `json:"start_utc"`
}

var shortNames = map[string]string{"Practice 1": "FP1", "Practice 2": "FP2", "Practice 3": "FP3", "Sprint Qualifying": "Sprint quali", "Sprint": "Sprint",
	"Qualifying": "Qualifying"}

func after(name string) string {
	switch name {
	case "Sprint":
		return "After the sprint"
	case "":
		return "After practice"
	}
	return "After " + strings.ToLower(name)
}

// Due is a forecast a weekend gets: of its qualifying (Q) or race (R), made after a session ("" = before the weekend; the race's own
// name = with the final grid), and only until Closes.
type Due struct {
	Target, Route string
	After         string
	Closes        time.Time
	label, short  string
}

// Plan lists the forecasts of a weekend with these sessions, in their order.
func Plan(sessions []Session, target string) []Due {
	at := func(name string) int {
		return slices.IndexFunc(sessions, func(s Session) bool { return s.Name == name })
	}
	quali, race := at("Qualifying"), at("Race")
	if quali < 1 || race < 0 {
		return nil
	}
	var out []Due
	add := func(route, from, label, short string, closes time.Time) {
		out = append(out, Due{Target: target, Route: route, After: from, Closes: closes, label: label, short: short})
	}
	add("pre_weekend", "", "Before the weekend", "Before", sessions[0].Start)
	for i, s := range sessions[:quali-1] {
		if route := map[string]string{"Practice 1": "after_FP1", "Practice 2": "after_FP2", "Sprint Qualifying": "after_SQ"}[s.Name]; route != "" {
			add(route, s.Name, after(s.Name), shortNames[s.Name], sessions[i+1].Start.Add(30*time.Minute))
		}
	}
	before := sessions[quali-1].Name
	if target == "Q" {
		add("last", before, after(before), shortNames[before], sessions[quali].Start)
		return out
	}
	add("after_practice", before, after(before), shortNames[before], sessions[quali].Start)
	add("last", "Qualifying", "After qualifying", "Qualifying", sessions[race].Start)
	add("after_grid", "Race", "With the final grid", "Final grid", sessions[race].Start)
	return out
}

// moments are a plan's forecasts, none filled in yet.
func moments(sessions []Session, target string, now time.Time) []Moment {
	out := []Moment{}
	for _, d := range Plan(sessions, target) {
		m := Moment{Route: d.Route, Label: d.label, Short: d.short, State: "coming"}
		if !now.Before(d.Closes) {
			m.State = "missed"
		}
		out = append(out, m)
	}
	return out
}

// Weekend reads a weekend's forecasts; one without any still says what is to come.
func (s *Store) Weekend(ctx context.Context, season, round int, now time.Time) (Weekend, error) {
	out := Weekend{Season: season, Round: round, Drivers: []Driver{}}
	var raw []byte
	err := s.pool.QueryRow(ctx, `select sessions from ref.calendar_events where season = $1 and round = $2`, season, round).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no round %d in %d", round, season)
	}
	if err != nil {
		return out, err
	}
	var sessions []Session
	if err := json.Unmarshal(raw, &sessions); err != nil {
		return out, err
	}
	out.Race, out.Qualifying = moments(sessions, "R", now), moments(sessions, "Q", now)

	rows, err := s.pool.Query(ctx, `select document from forecast.sessions where event_key = $1`, key(season, round))
	if err != nil {
		return out, err
	}
	docs, err := pgx.CollectRows(rows, pgx.RowTo[[]byte])
	if err != nil {
		return out, err
	}
	lineages := map[string]string{}
	for _, body := range docs {
		var d forecastDocument
		if err := json.Unmarshal(body, &d); err != nil {
			return out, err
		}
		list := out.Race
		if d.Session == "Q" {
			list = out.Qualifying
		}
		i := slices.IndexFunc(list, func(m Moment) bool { return m.Route == d.Route })
		if i < 0 {
			continue
		}
		m, v := &list[i], version(&d)
		m.State, m.Simulated, m.RainMM = "made", d.Simulated, d.RainMM
		m.IssuedAt, m.Until = &d.Issued, &d.Information
		if d.Condition == "dry" {
			m.Dry = v
		} else {
			m.Wet = v
		}
		if d.Expected != nil && *d.Expected || d.Expected == nil && d.Condition == "dry" {
			m.Expected = d.Condition
		}
		for _, r := range d.Drivers {
			lineages[r.ID] = text(r.Lineage)
		}
	}
	for _, list := range [][]Moment{out.Race, out.Qualifying} {
		for i := range list {
			m := &list[i]
			if m.Dry != nil && m.Wet != nil && same(m.Dry, m.Wet) {
				m.Wet, m.Expected = nil, "dry"
			}
			// one version alone is the one to show
			if m.Dry == nil && m.Wet != nil {
				m.Expected = "wet"
			} else if m.Wet == nil && m.Dry != nil {
				m.Expected = "dry"
			}
		}
	}
	if len(lineages) > 0 {
		out.Drivers, err = s.people(ctx, season, lineages)
	}
	return out, err
}

func key(season, round int) string {
	return strconv.Itoa(season) + "-" + string([]byte{byte('0' + round/10), byte('0' + round%10)})
}

// people names drivers and their teams. The team is the one that the drivers of the same car raced for last: also right for a driver
// who has just changed teams or never raced. One nobody has a record of is called by the end of their id.
func (s *Store) people(ctx context.Context, season int, lineages map[string]string) ([]Driver, error) {
	rows, err := s.pool.Query(ctx, `select distinct on (driver_id) driver_id, coalesce(driver_code, ''), coalesce(driver_given_name, ''), coalesce(driver_family_name, ''),
			case when season = $2 then coalesce(constructor_name, '') else '' end
		from analysis.event_results_current where session = 'race' and driver_id = any($1) and season <= $2 order by driver_id, event_key desc`,
		slices.Sorted(mapKeys(lineages)), season)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	known, votes := map[string]Driver{}, map[string]map[string]int{}
	for rows.Next() {
		var d Driver
		var given string
		if err := rows.Scan(&d.ID, &d.Code, &given, &d.Short, &d.Team); err != nil {
			return nil, err
		}
		d.Name = strings.TrimSpace(given + " " + d.Short)
		known[d.ID] = d
		if l := lineages[d.ID]; l != "" && d.Team != "" {
			if votes[l] == nil {
				votes[l] = map[string]int{}
			}
			votes[l][d.Team]++
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []Driver{}
	for _, id := range slices.Sorted(mapKeys(lineages)) {
		d, ok := known[id]
		if !ok {
			words := strings.Split(id, "_")
			for i, w := range words {
				words[i] = strings.ToUpper(w[:1]) + w[1:]
			}
			d = Driver{ID: id, Name: strings.Join(words, " "), Short: words[len(words)-1]}
			d.Code = strings.ToUpper(d.Short[:min(3, len(d.Short))])
		}
		most := 0
		for _, team := range slices.Sorted(mapKeys(votes[lineages[id]])) {
			// a tie keeps the driver's own team
			if n := votes[lineages[id]][team]; n > most || n == most && team == known[id].Team {
				d.Team, most = team, n
			}
		}
		out = append(out, d)
	}
	return out, nil
}

func mapKeys[V any](m map[string]V) func(yield func(string) bool) {
	return func(yield func(string) bool) {
		for k := range m {
			if !yield(k) {
				return
			}
		}
	}
}

// Titles reads the title chances after a race (asOf an event key), or the season's latest.
func (s *Store) Titles(ctx context.Context, season int, asOf string) (Titles, error) {
	out := Titles{Season: season, Drivers: []Title{}, Constructors: []Title{}, IfWins: []IfWins{}}
	var body []byte
	err := s.pool.QueryRow(ctx, `select document from forecast.title_chances where season = $1 and ($2 = '' or as_of_event = $2) order by as_of_event desc limit 1`, season, asOf).Scan(&body)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no title chances for %d yet", season)
	}
	if err != nil {
		return out, err
	}
	var d titlesDocument
	if err := json.Unmarshal(body, &d); err != nil {
		return out, err
	}
	for _, x := range []struct {
		event *string
		to    **Race
	}{{d.AsOf, &out.AsOf}, {d.Next, &out.Next}} {
		if x.event == nil {
			continue
		}
		r := &Race{EventKey: *x.event}
		r.Round, _ = strconv.Atoi((*x.event)[5:])
		if err := s.pool.QueryRow(ctx, `select name from ref.calendar_events where season = $1 and round = $2`, season, r.Round).Scan(&r.Name); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return out, err
		}
		*x.to = r
	}
	out.IssuedAt, out.Simulated, out.RacesLeft = d.Issued, d.Simulated, len(d.Left)
	for _, e := range d.Left {
		if e.Sprint {
			out.SprintsLeft++
		}
	}
	// a driver's car stands for the team, as in a weekend's forecast
	cars, teams := map[string]string{}, map[string]string{}
	for _, e := range d.Drivers {
		cars[e.Driver] = text(e.Constructor)
	}
	rows, err := s.pool.Query(ctx, `select distinct on (constructor_id) constructor_id, constructor_name from analysis.event_results_current
		where session = 'race' and constructor_id is not null and season <= $1 order by constructor_id, event_key desc`, season)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			rows.Close()
			return out, err
		}
		teams[id] = name
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	people, err := s.people(ctx, season, cars)
	if err != nil {
		return out, err
	}
	by := map[string]Driver{}
	for _, p := range people {
		by[p.ID] = p
	}
	entry := func(e titlesEntry) Title {
		return Title{Points: e.Points, Chance: round4(e.Title), Seasons: int(math.Round(e.Title * float64(d.Simulated))), CanWin: e.CanWin, Final: math.Round(e.Final), Low: math.Round(e.Low), High: math.Round(e.High)}
	}
	for _, e := range d.Drivers {
		t, p := entry(e), by[e.Driver]
		t.ID, t.Code, t.Name, t.Short, t.Team = e.Driver, p.Code, p.Name, p.Short, p.Team
		if name := teams[text(e.Constructor)]; name != "" {
			t.Team = name
		}
		out.Drivers = append(out.Drivers, t)
	}
	for _, e := range d.Constructors {
		t := entry(e)
		t.ID, t.Name = text(e.Constructor), teams[text(e.Constructor)]
		t.Short, t.Team = t.Name, t.Name
		out.Constructors = append(out.Constructors, t)
	}
	for _, side := range [][]Title{out.Drivers, out.Constructors} {
		slices.SortStableFunc(side, func(a, b Title) int { return cmp.Or(cmp.Compare(b.Chance, a.Chance), cmp.Compare(b.Points, a.Points)) })
	}
	for _, w := range d.NextRace {
		x := IfWins{ID: w.Winner, Chance: round4(w.Chance), Titles: []TitleChance{}}
		for _, t := range w.Titles {
			x.Titles = append(x.Titles, TitleChance{ID: t.Driver, Chance: round4(t.Chance)})
		}
		out.IfWins = append(out.IfWins, x)
	}
	out.Champion, err = s.champion(ctx, out)
	return out, err
}

// Routes registers the forecasts' routes. They are asked for again by every open page, so they are kept only for a moment (keep).
func (s *Store) Routes(mux *http.ServeMux, keep web.Wrap) {
	route := func(pattern string, f func(r *http.Request, season int) (any, error), params ...string) {
		mux.Handle(pattern, keep(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			season, err := strconv.Atoi(r.PathValue("season"))
			if err != nil || season < 1950 || season > 2100 {
				web.Fail(w, r, web.Errorf(http.StatusUnprocessableEntity, "invalid_season", "season must be a year from 1950"))
				return
			}
			out, err := f(r, season)
			if err != nil {
				web.Fail(w, r, err)
				return
			}
			w.Header().Set("Cache-Control", "public, max-age=20")
			web.JSON(w, http.StatusOK, out)
		}), params...))
	}
	route("GET /api/v1/seasons/{season}/rounds/{round}/forecast", func(r *http.Request, season int) (any, error) {
		round, err := strconv.Atoi(r.PathValue("round"))
		if err != nil || round < 1 || round > 99 {
			return nil, web.Errorf(http.StatusUnprocessableEntity, "invalid_round", "round must be a number from 1")
		}
		return s.Weekend(r.Context(), season, round, time.Now().UTC())
	})
	route("GET /api/v1/seasons/{season}/title-chances", func(r *http.Request, season int) (any, error) {
		asOf := r.URL.Query().Get("as_of")
		if asOf != "" && !eventKeyRe.MatchString(asOf) {
			return nil, web.Errorf(http.StatusUnprocessableEntity, "invalid_as_of", "as_of must be an event key like 2027-05")
		}
		return s.Titles(r.Context(), season, asOf)
	}, "as_of")
}
