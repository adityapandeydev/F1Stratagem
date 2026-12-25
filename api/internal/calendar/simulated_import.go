package calendar

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

const racesSchema = "f1stratagem.import.calendar-races.v1"

// racesFile is contracts/import/v1/calendar-races.schema.json.
type racesFile struct {
	Schema      string          `json:"schema"`
	AsOfEvent   string          `json:"as_of_event"`
	SeasonRules int             `json:"season_rules"`
	Draws       int             `json:"draws"`
	Versions    json.RawMessage `json:"versions"`
	Drivers     []simDriver     `json:"drivers"`
	Points      []float64       `json:"points"`
	Places      struct {
		File   string `json:"file"`
		SHA256 string `json:"sha256"`
		Bytes  int64  `json:"bytes"`
	} `json:"places"`
	Races []struct {
		Circuit   string  `json:"circuit_id"`
		Layout    string  `json:"layout"`
		Weekend   int     `json:"weekend"`
		Estimated bool    `json:"estimated"`
		Wet       float64 `json:"wet_qualifying_chance"`
	} `json:"races"`
	Check struct {
		Races []struct {
			Circuit string `json:"circuit_id"`
			Weekend int    `json:"weekend"`
		} `json:"races"`
		DriverPoints []float64 `json:"driver_points"`
		DriverTitle  []float64 `json:"driver_title_chance"`
		Constructors []string  `json:"constructors"`
		TeamPoints   []float64 `json:"constructor_points"`
		TeamTitle    []float64 `json:"constructor_title_chance"`
	} `json:"check"`
}

// turned puts a race's places, given season after season, a driver at a time, and says what is wrong with them: in every season the
// drivers who finish take the places from 1 on, each once.
func turned(raw []byte, draws, drivers int) ([]byte, error) {
	out := make([]byte, len(raw))
	for k := range draws {
		var seen, finished uint64
		for d, p := range raw[k*drivers : (k+1)*drivers] {
			out[d*draws+k] = p
			if p == 0 {
				continue
			}
			if int(p) > drivers || seen&(1<<p) != 0 {
				return nil, fmt.Errorf("season %d: place %d twice or not possible", k, p)
			}
			seen |= 1 << p
			finished++
		}
		if seen != (1<<(finished+1))-2 {
			return nil, fmt.Errorf("season %d: a place is missing", k)
		}
	}
	return out, nil
}

// ImportRaces replaces the simulated races by those of a file of the predictor (calendar-races.json, its places beside it). Nothing
// changes unless the whole file is right: its checksum, every race's places, and the calendar added up in it.
func ImportRaces(ctx context.Context, pool *pgxpool.Pool, path string) (string, error) {
	body, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	var f racesFile
	if err := json.Unmarshal(body, &f); err != nil {
		return "", err
	}
	nd := len(f.Drivers)
	size := f.Draws * nd
	switch {
	case f.Schema != racesSchema:
		return "", fmt.Errorf("the file is %q, not %s", f.Schema, racesSchema)
	case sealed.Is(f.AsOfEvent):
		return "", fmt.Errorf("%s is sealed", f.AsOfEvent)
	case f.Draws < 1 || nd < 2 || nd > 60 || len(f.Races) == 0 || len(f.Points) == 0 || len(f.Points) > nd:
		return "", fmt.Errorf("%d seasons, %d drivers, %d races, %d places with points", f.Draws, nd, len(f.Races), len(f.Points))
	case f.Places.Bytes != int64(len(f.Races)*size) || filepath.Base(f.Places.File) != f.Places.File:
		return "", fmt.Errorf("%d bytes of places for %d races", f.Places.Bytes, len(f.Races))
	}
	in, err := os.Open(filepath.Join(filepath.Dir(path), f.Places.File))
	if err != nil {
		return "", err
	}
	defer in.Close()
	sum := sha256.New()
	places := io.TeeReader(bufio.NewReaderSize(in, 1<<20), sum)

	field := simField{asOf: f.AsOfEvent, draws: f.Draws, drivers: f.Drivers, constructors: f.Check.Constructors, points: f.Points}
	wanted := map[UserRace]int{}
	for i, r := range f.Check.Races {
		wanted[UserRace{r.Circuit, r.Weekend}] = i
	}
	check := make([]simRace, len(f.Check.Races))

	tx, err := pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `truncate forecast.calendar_races; delete from forecast.calendar_races_made`); err != nil {
		return "", err
	}
	next, stored := 0, 0
	_, err = tx.CopyFrom(ctx, pgx.Identifier{"forecast", "calendar_races"}, []string{"circuit_id", "weekend", "layout", "estimated", "wet_qualifying_chance", "places"},
		pgx.CopyFromFunc(func() ([]any, error) {
			if next == len(f.Races) {
				return nil, nil
			}
			r := f.Races[next]
			next++
			raw := make([]byte, size)
			if _, err := io.ReadFull(places, raw); err != nil {
				return nil, err
			}
			byDriver, err := turned(raw, f.Draws, nd)
			if err != nil {
				return nil, fmt.Errorf("%s, weekend %d: %w", r.Circuit, r.Weekend, err)
			}
			if i, ok := wanted[UserRace{r.Circuit, r.Weekend}]; ok {
				check[i] = simRace{circuit: r.Circuit, weekend: r.Weekend, places: byDriver}
			}
			packed, err := pack(byDriver)
			if err != nil {
				return nil, err
			}
			stored += len(packed)
			return []any{r.Circuit, int16(r.Weekend), r.Layout, r.Estimated, float32(r.Wet), packed}, nil
		}))
	if err != nil {
		return "", err
	}
	if n, _ := io.Copy(io.Discard, places); n != 0 {
		return "", fmt.Errorf("%d bytes too many in %s", n, f.Places.File)
	}
	if got := hex.EncodeToString(sum.Sum(nil)); got != f.Places.SHA256 {
		return "", fmt.Errorf("the checksum of %s is wrong", f.Places.File)
	}
	if err := f.sameAsChecked(field, check); err != nil {
		return "", err
	}
	drivers, _ := json.Marshal(f.Drivers)
	constructors, _ := json.Marshal(f.Check.Constructors)
	points, _ := json.Marshal(f.Points)
	if _, err := tx.Exec(ctx, `insert into forecast.calendar_races_made(as_of_event, season_rules, draws, drivers, constructors, points, versions, places_sha256, made_at)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, f.AsOfEvent, f.SeasonRules, f.Draws, drivers, constructors, points, []byte(f.Versions), f.Places.SHA256, info.ModTime().UTC()); err != nil {
		return "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	return fmt.Sprintf("%d races of %d seasons, as known after %s, made %s; %d MB stored", len(f.Races), f.Draws, f.AsOfEvent, info.ModTime().UTC().Format(time.DateTime), stored>>20), nil
}

// sameAsChecked adds up the calendar in the file and compares it with the file's own figures.
func (f *racesFile) sameAsChecked(field simField, races []simRace) error {
	for i, r := range races {
		if r.places == nil {
			return fmt.Errorf("race %d of the calendar to check is not in the file", i+1)
		}
	}
	for _, d := range f.Drivers {
		if d.Constructor != "" && !slices.Contains(f.Check.Constructors, d.Constructor) {
			return fmt.Errorf("%s drives for %s, which is not among the constructors", d.Driver, d.Constructor)
		}
	}
	got := field.add(races)
	for _, g := range []struct {
		what          string
		got           []simStanding
		points, title []float64
	}{{"driver", got.drivers, f.Check.DriverPoints, f.Check.DriverTitle}, {"constructor", got.constructors, f.Check.TeamPoints, f.Check.TeamTitle}} {
		if len(g.points) != len(g.got) || len(g.title) != len(g.got) {
			return fmt.Errorf("%d %s figures to check for %d", len(g.points), g.what, len(g.got))
		}
		for i, s := range g.got {
			if math.Abs(s.points-g.points[i]) > 1e-6 || math.Abs(s.title-g.title[i]) > 1e-6 {
				return fmt.Errorf("%s %d adds up to %.4f points and %.4f titles, the file says %.4f and %.4f", g.what, i+1, s.points, s.title, g.points[i], g.title[i])
			}
		}
	}
	return nil
}
