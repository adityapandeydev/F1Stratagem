package calendar

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/testdb"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// a race of given seasons: the drivers' places, season by season
func raced(seasons ...[]byte) simRace {
	n := len(seasons[0])
	r := simRace{places: make([]byte, n*len(seasons))}
	for k, s := range seasons {
		for d, p := range s {
			r.places[d*len(seasons)+k] = p
		}
	}
	return r
}

func TestSeasonsAreAddedRaceByRace(t *testing.T) {
	f := simField{draws: 2, points: []float64{25, 18, 15}, constructors: []string{"x", "y"},
		drivers: []simDriver{{"a", "x"}, {"b", "y"}, {"c", "y"}, {"d", ""}}}
	out := f.add([]simRace{
		raced([]byte{1, 2, 3, 4}, []byte{0, 1, 2, 3}),
		raced([]byte{1, 2, 3, 0}, []byte{1, 0, 2, 3}),
		raced([]byte{0, 1, 2, 3}, []byte{2, 3, 1, 0}),
	})
	near := func(what string, got, want float64) {
		t.Helper()
		if math.Abs(got-want) > 1e-12 {
			t.Errorf("%s: %v, want %v", what, got, want)
		}
	}
	// season 1: a 50, b 61, c 48; season 2: a 43, b 40, c 61
	near("a", out.drivers[0].points, 46.5)
	near("b's titles", out.drivers[1].title, .5)
	near("c's titles", out.drivers[2].title, .5)
	near("a's wins", out.drivers[0].wins, 1.5)
	near("x", out.constructors[0].points, 46.5)
	near("y", out.constructors[1].points, (61+48+40+61)/2.)
	near("a wins race 1", out.winners[0][0], .5)
	near("open to the last race", out.decided[2], 1)
}

func TestATieIsSettledByWinsThenTheOrderOfTheDrivers(t *testing.T) {
	f := simField{draws: 1, points: []float64{4, 2, 2}, drivers: []simDriver{{"a", ""}, {"b", ""}, {"c", ""}}}
	// a: second and third, b: a win; both 4 points
	if out := f.add([]simRace{raced([]byte{2, 1, 3}), raced([]byte{2, 0, 1})}); out.drivers[2].title != 1 {
		t.Errorf("c has the most points: %+v", out.drivers)
	}
	if out := f.add([]simRace{raced([]byte{2, 1, 0}), raced([]byte{2, 0, 0})}); out.drivers[1].title != 1 {
		t.Errorf("b has the win: %+v", out.drivers)
	}
	if out := f.add([]simRace{raced([]byte{1, 2, 0}), raced([]byte{2, 1, 0})}); out.drivers[0].title != 1 {
		t.Errorf("a is listed first: %+v", out.drivers)
	}
}

func TestATitleIsDecidedOnceNobodyCanCatchTheLeader(t *testing.T) {
	f := simField{draws: 1, points: []float64{10, 5}, drivers: []simDriver{{"a", ""}, {"b", ""}}}
	win := raced([]byte{1, 2})
	// 5 ahead with 3 to go, 10 with 2, 15 with 1: after the third
	if out := f.add([]simRace{win, win, win, win}); out.decided[2] != 1 {
		t.Errorf("%v", out.decided)
	}
	// 10 ahead with one race to go is still open: a tie is possible
	if out := f.add([]simRace{win, win, win}); out.decided[2] != 1 {
		t.Errorf("%v", out.decided)
	}
}

func TestSimulatedRacesAreImportedWholeOrNotAtAll(t *testing.T) {
	pool := testdb.New(t)
	ctx, c := context.Background(), New(pool, Sources{})
	if _, _, _, err := c.simulatedRaces(ctx, nil); !errors.Is(err, errNoRaces) {
		t.Fatalf("before any import: %v", err)
	}
	from := filepath.Join("..", "..", "..", "contracts", "import", "v1")
	body, err := os.ReadFile(filepath.Join(from, "calendar-races.example.json"))
	if err != nil {
		t.Fatal(err)
	}
	var ex racesFile
	if err := json.Unmarshal(body, &ex); err != nil {
		t.Fatal(err)
	}
	places, err := os.ReadFile(filepath.Join(from, "calendar-races.example.places.bin"))
	if err != nil {
		t.Fatal(err)
	}
	write := func(body string, places []byte) string {
		dir := t.TempDir()
		path := filepath.Join(dir, "calendar-races.json")
		if err := errors.Join(os.WriteFile(path, []byte(body), 0o644), os.WriteFile(filepath.Join(dir, ex.Places.File), places, 0o644)); err != nil {
			t.Fatal(err)
		}
		return path
	}
	if _, err := ImportRaces(ctx, pool, write(string(body), places)); err != nil {
		t.Fatal(err)
	}
	asked := []UserRace{}
	for _, r := range ex.Check.Races {
		asked = append(asked, UserRace{r.Circuit, r.Weekend})
	}
	f, races, missing, err := c.simulatedRaces(ctx, append(asked, UserRace{"nowhere", 1}))
	if err != nil || len(races) != len(asked) || len(missing) != 1 || missing[0].Circuit != "nowhere" {
		t.Fatalf("%d of %d races, missing %v: %v", len(races), len(asked), missing, err)
	}
	if err := ex.sameAsChecked(f, races); err != nil {
		t.Error(err)
	}
	other := append([]byte{}, places...)
	other[0], other[1] = other[1], other[0]
	twice := append([]byte{}, places...)
	twice[0] = twice[1]
	for name, x := range map[string]struct {
		body   string
		places []byte
	}{
		"checksum":      {string(body), other},
		"a place twice": {string(body), twice},
		"cut short":     {string(body), places[:len(places)-1]},
		"sealed":        {strings.Replace(string(body), ex.AsOfEvent, "2026-21", 1), places},
		"another kind":  {strings.Replace(string(body), racesSchema, "f1stratagem.import.forecast.v1", 1), places},
	} {
		if _, err := ImportRaces(ctx, pool, write(x.body, x.places)); err == nil {
			t.Errorf("%s: imported", name)
		} else {
			t.Logf("%s: %v", name, err)
		}
	}
	if _, races, _, err := c.simulatedRaces(ctx, asked); err != nil || len(races) != len(asked) {
		t.Errorf("a refused file changed the races before it: %d, %v", len(races), err)
	}
}

func TestTheGainOnTheRealCalendar(t *testing.T) {
	gain, margin := gainOn([]float32{30, 50, 40}, []float32{20, 20, 20}, 1.5)
	if gain != 10 || math.Abs(margin-1.96*10/math.Sqrt(3)) > 1e-9 {
		t.Errorf("%v %v", gain, margin)
	}
}

func TestAFanCalendarIsSimulated(t *testing.T) {
	pool := testdb.New(t)
	testdb.WithAnalysis(t, pool)
	ctx, c, now := context.Background(), New(pool, Sources{}), time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	ask := SimulationRequest{Seasons: []UserSeason{{Year: 2, Races: []UserRace{{"monza", 20}, {"monaco", 1}, {"nowhere", 3}}}}}
	var e *web.Error
	if _, err := c.Simulate(ctx, ask, now); !errors.As(err, &e) || e.Status != http.StatusNotFound {
		t.Fatalf("before any import: %v", err)
	}
	// four races, two seasons, two drivers of two teams and one of none
	put := func(made string, drivers string) {
		t.Helper()
		if _, err := pool.Exec(ctx, `delete from forecast.calendar_races_made`); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `insert into forecast.calendar_races_made(as_of_event, season_rules, draws, drivers, constructors, points, versions, places_sha256, made_at)
			values ('2026-20', 2026, 2, $1, '["x", "y"]', '[25, 18]', '{}', $2, now())`, drivers, made); err != nil {
			t.Fatal(err)
		}
	}
	put("first", `[{"driver_id":"a","constructor_id":"x"},{"driver_id":"b","constructor_id":"y"},{"driver_id":"c","constructor_id":null}]`)
	for _, r := range []struct {
		circuit   string
		weekend   int
		estimated bool
		places    simRace
	}{{"monaco", 1, false, raced([]byte{1, 2, 3}, []byte{1, 2, 0})}, {"monza", 20, true, raced([]byte{2, 1, 3}, []byte{0, 1, 2})}} {
		packed, err := pack(r.places.places)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `insert into forecast.calendar_races(circuit_id, weekend, layout, estimated, wet_qualifying_chance, places) values ($1, $2, '', $3, 0.25, $4)`, r.circuit, r.weekend, r.estimated, packed); err != nil {
			t.Fatal(err)
		}
	}
	// the first season is a tie on everything, which goes to a; in the second b is ahead
	for range 2 {
		out, err := c.Simulate(ctx, ask, now)
		if err != nil {
			t.Fatal(err)
		}
		y := out.Years[0]
		if y.Year != 2 || len(y.Races) != 2 || y.Races[0].Circuit != "monaco" || !y.Races[1].Estimated || y.Races[1].Winners[0] != (SimulatedWinner{"b", 1}) || len(y.Missing) != 1 {
			t.Errorf("%+v", y)
		}
		if d := y.Drivers[0]; d.Driver.ID != "b" || d.Title != .5 || d.Points != 43 || d.Wins != 1 || y.Drivers[2].Team != nil {
			t.Errorf("%+v", y.Drivers)
		}
	}
	if x, err := c.champion(ctx, "first", 2026, nil, nil, ask.Seasons[0].Races); x != nil || err != nil {
		t.Errorf("a season of three races has no champion: %+v %v", x, err)
	}
	// new races replace what was kept
	put("second", `[{"driver_id":"z","constructor_id":"x"},{"driver_id":"b","constructor_id":"y"},{"driver_id":"c","constructor_id":null}]`)
	if out, err := c.Simulate(ctx, ask, now); err != nil || out.Years[0].Drivers[1].Driver.ID != "z" {
		t.Errorf("after an import: %+v %v", out, err)
	}
	for name, bad := range map[string][]UserSeason{"no year": {}, "no race": {{Year: 1}}, "a weekend twice": {{Year: 1, Races: []UserRace{{"monza", 4}, {"monaco", 4}}}}, "weekend 43": {{Year: 1, Races: []UserRace{{"monza", 43}}}}} {
		if _, err := c.Simulate(ctx, SimulationRequest{Seasons: bad}, now); !errors.As(err, &e) || e.Status != http.StatusUnprocessableEntity {
			t.Errorf("%s: %v", name, err)
		}
	}
}
