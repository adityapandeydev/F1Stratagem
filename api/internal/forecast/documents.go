// Package forecast stores what the prediction engine publishes and serves it: the forecasts of a weekend's qualifying and race, made
// again after every session, and who becomes champion. Nothing here forecasts; it adds up chances and names drivers and teams.
package forecast

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// The documents of contracts/import/v1, one JSON a line.
const (
	forecastSchema = "f1stratagem.import.forecast.v1"
	scoreSchema    = "f1stratagem.import.score.v1"
	titlesSchema   = "f1stratagem.import.title-chances.v1"
	headSchema     = "f1stratagem.import.ledger_head.v1"
)

// Routes are the moments of a weekend, in their order.
var Routes = []string{"pre_weekend", "after_FP1", "after_FP2", "after_SQ", "after_practice", "last", "after_grid"}

type forecastDocument struct {
	Event        string           `json:"event_key"`
	Session      string           `json:"session_type"`
	Route        string           `json:"route"`
	Condition    string           `json:"condition"`
	Expected     *bool            `json:"expected"`
	RainMM       *float64         `json:"rain_mm"`
	Anchor       *string          `json:"anchor_session"`
	Publication  string           `json:"publication_id"`
	Issued       time.Time        `json:"issued_at_utc"`
	Information  time.Time        `json:"information_cutoff_utc"`
	Simulated    int              `json:"simulated_races"`
	OutcomeNames []string         `json:"outcome_names"`
	Drivers      []forecastDriver `json:"drivers"`
}

type forecastDriver struct {
	ID        string    `json:"driver_id"`
	Number    string    `json:"driver_number"`
	Lineage   *string   `json:"lineage_id"`
	Points    *float64  `json:"expected_points"`
	Outcomes  []float64 `json:"outcome_probs"`
	Positions []float64 `json:"position_probs"`
}

type scoreDocument struct {
	Event       string    `json:"event_key"`
	Session     string    `json:"session_type"`
	Route       string    `json:"route"`
	Condition   string    `json:"condition"`
	Publication string    `json:"publication_id"`
	Result      string    `json:"result_version"`
	Observed    time.Time `json:"observed_utc"`
}

type titlesDocument struct {
	Season       int           `json:"season"`
	AsOf         *string       `json:"as_of_event"`
	Next         *string       `json:"next_event"`
	Publication  string        `json:"publication_id"`
	Issued       time.Time     `json:"issued_at_utc"`
	Information  time.Time     `json:"information_cutoff_utc"`
	Simulated    int           `json:"simulated_seasons"`
	Drivers      []titlesEntry `json:"drivers"`
	Constructors []titlesEntry `json:"constructors"`
	NextRace     []struct {
		Winner string  `json:"winner"`
		Chance float64 `json:"chance"`
		Titles []struct {
			Driver string  `json:"driver_id"`
			Chance float64 `json:"title_chance"`
		} `json:"title_chances"`
	} `json:"next_race"`
	Left []struct {
		Event  string `json:"event_key"`
		Sprint bool   `json:"sprint"`
	} `json:"events_left"`
}

type titlesEntry struct {
	Driver      string    `json:"driver_id"`
	Constructor *string   `json:"constructor_id"`
	Points      float64   `json:"points"`
	Final       float64   `json:"final_points"`
	Low         float64   `json:"final_points_low"`
	High        float64   `json:"final_points_high"`
	Title       float64   `json:"title_chance"`
	CanWin      bool      `json:"can_win"`
	Places      []float64 `json:"place_chances"`
}

type headDocument struct {
	Season   int     `json:"season"`
	Head     *string `json:"head_sha256"`
	Entries  int     `json:"entries"`
	Verified bool    `json:"verified"`
}

var eventKeyRe = regexp.MustCompile(`^\d{4}-\d{2}$`)

// sums: chances of the same thing add up to one.
func sums(what string, p []float64) error {
	total := 0.0
	for _, v := range p {
		if v < 0 || v > 1 || math.IsNaN(v) {
			return fmt.Errorf("%s: %v is not a chance", what, v)
		}
		total += v
	}
	if math.Abs(total-1) > 1e-6 {
		return fmt.Errorf("%s: the chances add up to %.6f", what, total)
	}
	return nil
}

func (d *forecastDocument) check() error {
	if !eventKeyRe.MatchString(d.Event) || d.Publication == "" || len(d.Drivers) == 0 {
		return fmt.Errorf("a forecast without its event, number or drivers")
	}
	if sealed.Is(d.Event) && !replaying() {
		return fmt.Errorf("%s is sealed", d.Event)
	}
	places := make([]float64, len(d.Drivers))
	for _, r := range d.Drivers {
		if len(r.Positions) != len(d.Drivers) {
			return fmt.Errorf("%s: %d places for %d drivers", r.ID, len(r.Positions), len(d.Drivers))
		}
		if err := sums(r.ID, r.Positions); err != nil {
			return err
		}
		if d.Session == "R" {
			if len(r.Outcomes) != len(d.OutcomeNames) || r.Points == nil {
				return fmt.Errorf("%s: a race forecast without how the race ends or the points", r.ID)
			}
			if err := sums(r.ID+" outcomes", r.Outcomes); err != nil {
				return err
			}
		}
		for k, v := range r.Positions {
			places[k] += v
		}
	}
	// somebody finishes in every place
	for k, v := range places {
		if math.Abs(v-1) > 1e-3 {
			return fmt.Errorf("place %d: the drivers' chances add up to %.4f", k+1, v)
		}
	}
	return nil
}

func (d *titlesDocument) check() error {
	if len(d.Drivers) == 0 || len(d.Constructors) == 0 || d.Publication == "" {
		return fmt.Errorf("title chances without drivers or teams")
	}
	for _, side := range [][]titlesEntry{d.Drivers, d.Constructors} {
		p := make([]float64, len(side))
		for i, e := range side {
			p[i] = e.Title
		}
		if err := sums("titles", p); err != nil {
			return err
		}
	}
	return nil
}

func text(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// Import stores documents, one JSON a line, all of them or none. A forecast takes the place of the one before it of the same moment,
// a score that of an earlier result, and title chances those of the same state of the season; the same documents again change nothing.
func Import(ctx context.Context, pool *pgxpool.Pool, in io.Reader) (string, error) {
	var forecasts, scores, titles, heads int
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		lines := bufio.NewReader(in)
		for {
			line, err := lines.ReadBytes('\n')
			if line = bytes.TrimSpace(line); len(line) > 0 {
				if err := store(ctx, tx, line, &forecasts, &scores, &titles, &heads); err != nil {
					return err
				}
			}
			if err == io.EOF {
				return nil
			}
			if err != nil {
				return err
			}
		}
	})
	return fmt.Sprintf("%d forecasts, %d scores, %d title chances, %d ledger heads stored", forecasts, scores, titles, heads), err
}

func store(ctx context.Context, tx pgx.Tx, line []byte, forecasts, scores, titles, heads *int) error {
	var kind struct {
		Schema string `json:"schema"`
	}
	if err := json.Unmarshal(line, &kind); err != nil {
		return fmt.Errorf("not a document: %w", err)
	}
	put := func(n *int, sql string, args ...any) error {
		tag, err := tx.Exec(ctx, sql, args...)
		*n += int(tag.RowsAffected())
		return err
	}
	switch kind.Schema {
	case forecastSchema:
		var d forecastDocument
		if err := json.Unmarshal(line, &d); err != nil {
			return err
		}
		if err := d.check(); err != nil {
			return fmt.Errorf("forecast %s %s %s %s: %w", d.Event, d.Session, d.Route, d.Condition, err)
		}
		return put(forecasts, `insert into forecast.sessions(event_key, session_type, route, condition, publication_id, issued_at, document)
			values ($1, $2, $3, $4, $5, $6, $7)
			on conflict (event_key, session_type, route, condition) do update set publication_id = excluded.publication_id,
				issued_at = excluded.issued_at, document = excluded.document, imported_at = now()
			where forecast.sessions.publication_id <> excluded.publication_id and forecast.sessions.issued_at <= excluded.issued_at`,
			d.Event, d.Session, d.Route, d.Condition, d.Publication, d.Issued, line)
	case scoreSchema:
		var d scoreDocument
		if err := json.Unmarshal(line, &d); err != nil {
			return err
		}
		return put(scores, `insert into forecast.scores(event_key, session_type, route, condition, publication_id, result_version, observed_at, document)
			values ($1, $2, $3, $4, $5, $6, $7, $8)
			on conflict (event_key, session_type, route, condition) do update set publication_id = excluded.publication_id,
				result_version = excluded.result_version, observed_at = excluded.observed_at, document = excluded.document, imported_at = now()
			where (forecast.scores.publication_id, forecast.scores.result_version) <> (excluded.publication_id, excluded.result_version)
				and forecast.scores.observed_at <= excluded.observed_at`,
			d.Event, d.Session, d.Route, d.Condition, d.Publication, d.Result, d.Observed, line)
	case titlesSchema:
		var d titlesDocument
		if err := json.Unmarshal(line, &d); err != nil {
			return err
		}
		if err := d.check(); err != nil {
			return fmt.Errorf("title chances of %d after %s: %w", d.Season, text(d.AsOf), err)
		}
		return put(titles, `insert into forecast.title_chances(season, as_of_event, next_event, publication_id, issued_at, document)
			values ($1, $2, $3, $4, $5, $6)
			on conflict (season, as_of_event) do update set next_event = excluded.next_event, publication_id = excluded.publication_id,
				issued_at = excluded.issued_at, document = excluded.document, imported_at = now()
			where forecast.title_chances.publication_id <> excluded.publication_id and forecast.title_chances.issued_at <= excluded.issued_at`,
			d.Season, text(d.AsOf), text(d.Next), d.Publication, d.Issued, line)
	case headSchema:
		var d headDocument
		if err := json.Unmarshal(line, &d); err != nil {
			return err
		}
		if !d.Verified {
			return fmt.Errorf("the ledger of %d does not add up", d.Season)
		}
		if d.Head == nil {
			return nil
		}
		return put(heads, `insert into forecast.ledger_heads(season, head_sha256, entries, document) values ($1, $2, $3, $4) on conflict do nothing`,
			d.Season, *d.Head, d.Entries, line)
	}
	return fmt.Errorf("a document of an unknown kind %q", kind.Schema)
}
