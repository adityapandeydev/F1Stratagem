package calendar

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Sources of the check: the official schedule feed (Jolpica, which carries our circuit
// ids and every session time), OpenF1 for a season that is not in it yet, and
// bacinger/f1-circuits (MIT) for circuit locations; and the weather forecast (Open-Meteo, CC BY 4.0; free for non-commercial use).
type Sources struct {
	Schedule string // e.g. https://api.jolpi.ca/ergast/f1
	OpenF1   string // e.g. https://api.openf1.org/v1
	Bacinger string // e.g. https://raw.githubusercontent.com/bacinger/f1-circuits/master
	Forecast string // e.g. https://api.open-meteo.com/v1/forecast
	Client   *http.Client
}

func DefaultSources() Sources {
	return Sources{
		Schedule: "https://api.jolpi.ca/ergast/f1",
		OpenF1:   "https://api.openf1.org/v1",
		Bacinger: "https://raw.githubusercontent.com/bacinger/f1-circuits/master",
		Forecast: "https://api.open-meteo.com/v1/forecast",
		Client:   &http.Client{Timeout: 30 * time.Second},
	}
}

// known: weekends of a planned calendar that the schedule feed no longer lists, and the
// weekends it lists that were added later. Used only when a season is first imported
// after the change (2026: Bahrain and Saudi Arabia cancelled; the Bahrain Grand Prix
// moved to Sepang in October).
var known = map[int]struct {
	dropped []weekend
	added   []struct{ circuit, date string }
}{
	2026: {
		dropped: []weekend{
			{Name: "Bahrain Grand Prix", CircuitID: "bahrain", RaceDate: day("2026-04-12")},
			{Name: "Saudi Arabian Grand Prix", CircuitID: "jeddah", RaceDate: day("2026-04-19")},
		},
		added: []struct{ circuit, date string }{{"sepang", "2026-10-04"}},
	},
}

func day(s string) time.Time {
	t, err := time.Parse(time.DateOnly, s)
	if err != nil {
		panic(err)
	}
	return t
}

func (c *Calendar) get(ctx context.Context, url string, v any) error {
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "calendar-check")
	res, err := c.src.Client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: %s", url, res.Status)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(v)
}

type feedCircuit struct {
	CircuitID   string `json:"circuitId"`
	CircuitName string `json:"circuitName"`
	Location    struct {
		Lat      string `json:"lat"`
		Long     string `json:"long"`
		Locality string `json:"locality"`
		Country  string `json:"country"`
	} `json:"Location"`
}

type feedTime struct{ Date, Time string }

type feedRace struct {
	Round            string      `json:"round"`
	RaceName         string      `json:"raceName"`
	Circuit          feedCircuit `json:"Circuit"`
	Date             string      `json:"date"`
	Time             string      `json:"time"`
	FirstPractice    *feedTime   `json:"FirstPractice"`
	SecondPractice   *feedTime   `json:"SecondPractice"`
	ThirdPractice    *feedTime   `json:"ThirdPractice"`
	SprintQualifying *feedTime   `json:"SprintQualifying"`
	Sprint           *feedTime   `json:"Sprint"`
	Qualifying       *feedTime   `json:"Qualifying"`
}

func (r feedRace) weekend() (weekend, error) {
	round, err := strconv.Atoi(r.Round)
	if err != nil {
		return weekend{}, fmt.Errorf("round %q: %w", r.Round, err)
	}
	date, err := time.Parse(time.DateOnly, r.Date)
	if err != nil {
		return weekend{}, fmt.Errorf("date %q: %w", r.Date, err)
	}
	w := weekend{Round: round, Name: r.RaceName, CircuitID: r.Circuit.CircuitID, RaceDate: date, Sessions: []Session{}}
	for _, s := range []struct {
		name string
		t    *feedTime
	}{
		{"Practice 1", r.FirstPractice}, {"Practice 2", r.SecondPractice}, {"Practice 3", r.ThirdPractice},
		{"Sprint Qualifying", r.SprintQualifying}, {"Sprint", r.Sprint}, {"Qualifying", r.Qualifying},
		{"Race", &feedTime{r.Date, r.Time}},
	} {
		if s.t == nil || s.t.Date == "" || s.t.Time == "" {
			continue
		}
		t, err := time.Parse(time.RFC3339, s.t.Date+"T"+s.t.Time)
		if err != nil {
			continue
		}
		w.Sessions = append(w.Sessions, Session{Name: s.name, StartUTC: t.UTC()})
	}
	sort.SliceStable(w.Sessions, func(i, j int) bool { return w.Sessions[i].StartUTC.Before(w.Sessions[j].StartUTC) })
	return w, nil
}

// Check brings the calendar up to date and records the check: every circuit (with its
// bacinger location), past seasons from the published results, and this season and the
// next from the official schedule. A season's first import is its planned calendar; later
// imports update it and add the weekends that joined it.
func (c *Calendar) Check(ctx context.Context, now time.Time) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	var id int64
	if err := c.pool.QueryRow(ctx, `insert into ref.calendar_checks default values returning id`).Scan(&id); err != nil {
		return "", err
	}
	summary, err := c.check(ctx, now)
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	if _, e := c.pool.Exec(context.WithoutCancel(ctx), `
		update ref.calendar_checks set finished_at = now(), ok = $2, summary = $3, error = nullif($4, '') where id = $1`,
		id, err == nil, summary, msg); e != nil && err == nil {
		err = e
	}
	return summary, err
}

func (c *Calendar) check(ctx context.Context, now time.Time) (string, error) {
	var notes []string
	n, err := c.circuits(ctx)
	if err != nil {
		return "", fmt.Errorf("circuits: %w", err)
	}
	notes = append(notes, n...)
	seeded, err := c.pastSeasons(ctx, now.Year())
	if err != nil {
		return "", fmt.Errorf("past seasons: %w", err)
	}
	if seeded > 0 {
		notes = append(notes, fmt.Sprintf("%d past seasons from the results", seeded))
	}
	for _, season := range []int{now.Year(), now.Year() + 1} {
		n, err := c.schedule(ctx, season)
		if err != nil {
			return strings.Join(notes, "; "), fmt.Errorf("schedule %d: %w", season, err)
		}
		notes = append(notes, n)
	}
	return strings.Join(notes, "; "), nil
}

// circuits adds or refreshes every circuit of the schedule feed, located in
// bacinger/f1-circuits where it has the circuit (nearest within 5 km).
func (c *Calendar) circuits(ctx context.Context) ([]string, error) {
	var feed struct {
		MRData struct {
			CircuitTable struct{ Circuits []feedCircuit } `json:"CircuitTable"`
		} `json:"MRData"`
	}
	if err := c.get(ctx, c.src.Schedule+"/circuits.json?limit=200", &feed); err != nil {
		return nil, err
	}
	var places []struct {
		ID  string  `json:"id"`
		Lat float64 `json:"lat"`
		Lon float64 `json:"lon"`
	}
	var notes []string
	if err := c.get(ctx, c.src.Bacinger+"/f1-locations.json", &places); err != nil {
		notes = append(notes, "bacinger locations unavailable: "+err.Error())
	}
	batch := &pgx.Batch{}
	for _, f := range feed.MRData.CircuitTable.Circuits {
		lat, _ := strconv.ParseFloat(f.Location.Lat, 64)
		lon, _ := strconv.ParseFloat(f.Location.Long, 64)
		code, ok := countryCode(f.Location.Country)
		if !ok {
			notes = append(notes, fmt.Sprintf("circuit %s: no country code for %q (using %s)", f.CircuitID, f.Location.Country, code))
		}
		var bacinger *string
		best := 5.0
		for _, p := range places {
			if d := km(lat, lon, p.Lat, p.Lon); d < best {
				best, bacinger = d, &p.ID
			}
		}
		batch.Queue(`
			insert into ref.circuits (id, name, locality, country, country_code, latitude, longitude, bacinger_id)
			values ($1, $2, $3, $4, $5, $6, $7, $8)
			on conflict (id) do update set name = $2, locality = $3, country = $4, country_code = $5, latitude = $6,
			  longitude = $7, bacinger_id = coalesce($8, ref.circuits.bacinger_id), updated_at = now()`,
			f.CircuitID, f.CircuitName, f.Location.Locality, f.Location.Country, code, lat, lon, bacinger)
	}
	if len(feed.MRData.CircuitTable.Circuits) == 0 {
		return notes, errors.New("the schedule feed listed no circuits")
	}
	return notes, c.pool.SendBatch(ctx, batch).Close()
}

// km is the great-circle distance between two points.
func km(lat1, lon1, lat2, lon2 float64) float64 {
	rad := math.Pi / 180
	a := math.Pow(math.Sin((lat2-lat1)*rad/2), 2) +
		math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Pow(math.Sin((lon2-lon1)*rad/2), 2)
	return 2 * 6371 * math.Asin(math.Sqrt(a))
}

// pastSeasons imports every finished season that has no calendar yet from the published
// results: each weekend that ran, as planned. The planned calendars of past seasons and
// their cancellations are not recorded; a season's calendar is what ran.
func (c *Calendar) pastSeasons(ctx context.Context, current int) (int, error) {
	tag, err := c.pool.Exec(ctx, `
		insert into ref.circuits (id, name)
		select distinct circuit_id, circuit_id from analysis.event_results_current
		where session = 'race' and circuit_id is not null and season < $1
		on conflict (id) do nothing`, current)
	if err != nil {
		return 0, err
	}
	_ = tag
	var seasons int
	err = c.pool.QueryRow(ctx, `
		with ran as (
		  select distinct on (event_key) season, round, race_name, circuit_id, race_date
		  from analysis.event_results_current
		  where session = 'race' and season < $1 and circuit_id is not null and race_date is not null
		    and season not in (select season from ref.calendar_events)
		  order by event_key),
		ins as (
		  insert into ref.calendar_events (season, planned_round, round, name, circuit_id, race_date, origin, source)
		  select season, round, round, coalesce(race_name, ''), circuit_id, race_date, 'planned', 'results' from ran
		  on conflict do nothing returning season)
		select count(distinct season) from ins`, current).Scan(&seasons)
	return seasons, err
}

// schedule imports a season from the official schedule feed, or from OpenF1 while the feed does not have it.
func (c *Calendar) schedule(ctx context.Context, season int) (string, error) {
	var feed struct {
		MRData struct {
			RaceTable struct{ Races []feedRace } `json:"RaceTable"`
		} `json:"MRData"`
	}
	if err := c.get(ctx, fmt.Sprintf("%s/%d.json?limit=100", c.src.Schedule, season), &feed); err != nil {
		return "", err
	}
	sched := make([]weekend, 0, len(feed.MRData.RaceTable.Races))
	for _, r := range feed.MRData.RaceTable.Races {
		w, err := r.weekend()
		if err != nil {
			return "", err
		}
		sched = append(sched, w)
	}
	source := "schedule"
	if len(sched) == 0 {
		var err error
		if sched, err = c.openF1(ctx, season); err != nil {
			return fmt.Sprintf("%d: not on the schedule yet; OpenF1: %v", season, err), nil
		}
		source = "openf1"
	}
	if len(sched) == 0 {
		return fmt.Sprintf("%d: not on the schedule yet", season), nil
	}
	tx, err := c.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	// a circuit new to the schedule
	for _, r := range feed.MRData.RaceTable.Races {
		f := r.Circuit
		lat, _ := strconv.ParseFloat(f.Location.Lat, 64)
		lon, _ := strconv.ParseFloat(f.Location.Long, 64)
		code, _ := countryCode(f.Location.Country)
		if _, err := tx.Exec(ctx, `
			insert into ref.circuits (id, name, locality, country, country_code, latitude, longitude)
			values ($1, $2, $3, $4, $5, $6, $7) on conflict (id) do nothing`,
			f.CircuitID, f.CircuitName, f.Location.Locality, f.Location.Country, code, lat, lon); err != nil {
			return "", err
		}
	}
	rows, err := tx.Query(ctx, `select id, round, circuit_id, race_date from ref.calendar_events where season = $1`, season)
	if err != nil {
		return "", err
	}
	have, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (stored, error) {
		var s stored
		return s, r.Scan(&s.ID, &s.Round, &s.CircuitID, &s.RaceDate)
	})
	if err != nil {
		return "", err
	}
	first := len(have) == 0
	pairs := match(sched, have)
	matched := map[int64]bool{}
	var added []string
	for i, w := range sched {
		sessions, _ := json.Marshal(w.Sessions)
		if j := pairs[i]; j >= 0 {
			matched[have[j].ID] = true
			if _, err := tx.Exec(ctx, `
				update ref.calendar_events set round = $2, name = $3, race_date = $4, sessions = $5, on_schedule = true,
				  source = $6, updated_at = now() where id = $1`,
				have[j].ID, w.Round, w.Name, w.RaceDate, sessions, source); err != nil {
				return "", err
			}
			continue
		}
		origin := "planned"
		if !first || isKnownAdded(season, w) {
			origin = "added"
			added = append(added, w.Name)
		}
		if _, err := tx.Exec(ctx, `
			insert into ref.calendar_events (season, round, name, circuit_id, race_date, sessions, origin, source)
			values ($1, $2, $3, $4, $5, $6, $7, $8)`,
			season, w.Round, w.Name, w.CircuitID, w.RaceDate, sessions, origin, source); err != nil {
			return "", err
		}
	}
	dropped := 0
	for _, s := range have {
		if !matched[s.ID] {
			dropped++
			if _, err := tx.Exec(ctx, `update ref.calendar_events set round = null, on_schedule = false, updated_at = now() where id = $1`, s.ID); err != nil {
				return "", err
			}
		}
	}
	if first {
		for _, w := range known[season].dropped {
			if _, err := tx.Exec(ctx, `
				insert into ref.calendar_events (season, name, circuit_id, race_date, origin, on_schedule, source)
				values ($1, $2, $3, $4, 'planned', false, 'history') on conflict do nothing`,
				season, w.Name, w.CircuitID, w.RaceDate); err != nil {
				return "", err
			}
			dropped++
		}
		// planned rounds: the planned weekends in date order
		if _, err := tx.Exec(ctx, `
			update ref.calendar_events e set planned_round = p.n from (
			  select id, row_number() over (order by race_date) n from ref.calendar_events
			  where season = $1 and origin = 'planned') p
			where e.id = p.id`, season); err != nil {
			return "", err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	note := fmt.Sprintf("%d: %d on the schedule", season, len(sched))
	if source == "openf1" {
		note += " of OpenF1"
	}
	if first {
		note += " (first import)"
	}
	if len(added) > 0 {
		note += ", added " + strings.Join(added, ", ")
	}
	if dropped > 0 {
		note += fmt.Sprintf(", %d off the schedule", dropped)
	}
	return note, nil
}

func isKnownAdded(season int, w weekend) bool {
	for _, a := range known[season].added {
		if a.circuit == w.CircuitID && a.date == w.RaceDate.Format(time.DateOnly) {
			return true
		}
	}
	return false
}
