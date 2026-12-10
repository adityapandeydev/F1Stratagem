// Package analysis serves the published analysis: a catalog of measures (from the database, so new measures appear
// without new routes) and the cards of each measure family. Sealed events are never served.
package analysis

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

type Store struct {
	pool    *pgxpool.Pool
	history *history.Store
}

func NewStore(pool *pgxpool.Pool) *Store { return &Store{pool: pool, history: history.NewStore(pool)} }

func notFound(format string, args ...any) error {
	return web.Errorf(http.StatusNotFound, "not_found", format, args...)
}

// ---- catalog --------------------------------------------------------------------------

type catalogFile struct {
	Measures []struct {
		Key         string `json:"key"`
		Measure     string `json:"measure"`
		Family      string `json:"family"`
		Group       string `json:"group"`
		Session     string `json:"session"`
		FirstSeason int    `json:"first_season"`
		EventCards  bool   `json:"event_cards"`
		SeasonCards bool   `json:"season_cards"`
	} `json:"measures"`
}

type wordingFile struct {
	Measures    map[string]map[string]string `json:"measures"`
	Statuses    map[string]string            `json:"statuses"`
	Reasons     map[string]map[string]string `json:"reasons"`
	Notes       map[string]string            `json:"notes"`
	DriverSkill map[string]string            `json:"driver_skill"`
	// RaceNotes: a short note under one race's cards, keyed by event then session (race or qualifying).
	RaceNotes map[string]json.RawMessage `json:"race_notes"`
}

// raceNote: the note for an event's session, as a reason of state "note" (none when there is no note).
func (w wordingFile) raceNote(event, session string) []Reason {
	raw, ok := w.RaceNotes[event]
	if !ok {
		return nil
	}
	var bySession map[string]string
	if json.Unmarshal(raw, &bySession) != nil || bySession[session] == "" {
		return nil
	}
	return []Reason{{State: "note", Code: "race_note", Session: session, Details: []map[string]string{}, Text: []string{bySession[session]}}}
}

func itoa(n int) string { return strconv.Itoa(n) }

// measure is a catalog entry with what the readers need.
type measure struct {
	CatalogMeasure
	stored string // the measure's stored name
}

type site struct {
	measures []measure
	wording  wordingFile
}

// routesOf lists the routes a family serves.
func routesOf(family string, eventCards, seasonCards bool) []string {
	var r []string
	switch family {
	case "pace":
		if eventCards {
			r = append(r, "events/{event}", "events/{event}/versions")
		}
		if seasonCards {
			r = append(r, "seasons/{season}", "seasons/{season}/events")
		}
	case "skills":
		r = append(r, "events/{event}", "drivers/{id}")
	}
	return r
}

func (s *Store) site(ctx context.Context) (site, error) {
	var catRaw, wordRaw []byte
	err := s.pool.QueryRow(ctx, `select catalog::text, wording::text from analysis.site_copy_current limit 1`).Scan(&catRaw, &wordRaw)
	if errors.Is(err, pgx.ErrNoRows) {
		return site{}, web.Errorf(http.StatusServiceUnavailable, "not_published", "the analysis catalog is not published yet")
	}
	if err != nil {
		return site{}, err
	}
	var cat catalogFile
	var out site
	if err := json.Unmarshal(catRaw, &cat); err != nil {
		return site{}, fmt.Errorf("catalog: %w", err)
	}
	if err := json.Unmarshal(wordRaw, &out.wording); err != nil {
		return site{}, fmt.Errorf("wording: %w", err)
	}
	for _, m := range cat.Measures {
		text := map[string]string{}
		title := m.Key
		if w, ok := out.wording.Measures[m.Measure]; ok {
			for k, v := range w {
				if k == "title" {
					title = v
				} else {
					text[k] = v
				}
			}
		}
		if m.Family == "skills" {
			title = map[string]string{"race": "Driver race skill", "qualifying": "Driver qualifying skill"}[m.Measure]
			for k, v := range out.wording.DriverSkill {
				text[k] = v
			}
		}
		out.measures = append(out.measures, measure{CatalogMeasure: CatalogMeasure{
			Key: m.Key, Family: m.Family, Group: m.Group, Session: m.Session, FirstSeason: m.FirstSeason,
			Routes: routesOf(m.Family, m.EventCards, m.SeasonCards), Title: title, Text: text,
		}, stored: m.Measure})
	}
	return out, nil
}

func (st site) measure(key string) (measure, error) {
	for _, m := range st.measures {
		if m.Key == key {
			return m, nil
		}
	}
	return measure{}, notFound("no measure %s", key)
}

func (m measure) ref() MeasureRef { return MeasureRef{Key: m.Key, Title: m.Title} }

func (s *Store) Catalog(ctx context.Context) (CatalogResponse, error) {
	st, err := s.site(ctx)
	if err != nil {
		return CatalogResponse{}, err
	}
	out := CatalogResponse{Statuses: st.wording.Statuses, Notes: st.wording.Notes, Measures: []CatalogMeasure{}}
	for _, m := range st.measures {
		out.Measures = append(out.Measures, m.CatalogMeasure)
	}
	return out, nil
}

// ---- names ----------------------------------------------------------------------------

// teamNames: constructor names of an event (or of a season's latest event per team when event is empty).
func (s *Store) teamNames(ctx context.Context, event string, season int) (map[string]string, error) {
	rows, err := s.pool.Query(ctx, `
		select distinct on (constructor_id) constructor_id, constructor_name from analysis.event_results_current
		where (($1 <> '' and event_key = $1) or ($1 = '' and season = $2)) and not (event_key = any($3))
		order by constructor_id, event_key desc`, event, season, sealed.Events)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		out[id] = name
	}
	return out, rows.Err()
}

func team(names map[string]string, id string) TeamRef {
	if n, ok := names[id]; ok && n != "" {
		return TeamRef{ID: id, Name: n}
	}
	return TeamRef{ID: id, Name: id}
}

func (s *Store) driverNames(ctx context.Context, ids []string) (map[string]string, error) {
	out := map[string]string{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := s.pool.Query(ctx, `
		select distinct on (driver_id) driver_id, coalesce(driver_given_name, ''), coalesce(driver_family_name, '')
		from analysis.event_results_current where driver_id = any($1) order by driver_id, event_key desc`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, given, family string
		if err := rows.Scan(&id, &given, &family); err != nil {
			return nil, err
		}
		out[id] = strings.TrimSpace(given + " " + family)
	}
	return out, rows.Err()
}

func driver(names map[string]string, id string) DriverRef {
	if n := names[id]; n != "" {
		return DriverRef{ID: id, Name: n}
	}
	return DriverRef{ID: id, Name: id}
}

// ---- cards ----------------------------------------------------------------------------

// card reads a card's version (0: the current one) and the output holding that version's rows.
func (s *Store) card(ctx context.Context, stored, key string, version int) (Card, int64, error) {
	var c Card
	err := s.pool.QueryRow(ctx, `
		select card_key, version, status, revises_version, version_created_at, withdrawn
		from analysis.cards_current where measure = $1 and card_key = $2`, stored, key).
		Scan(&c.Key, &c.LatestVersion, &c.Status, &c.RevisesVersion, &c.CreatedAt, &c.Withdrawn)
	if errors.Is(err, pgx.ErrNoRows) {
		return Card{}, 0, notFound("no card %s", key)
	}
	if err != nil {
		return Card{}, 0, err
	}
	if version == 0 {
		version = c.LatestVersion
	}
	c.Version, c.Current = version, version == c.LatestVersion
	var out int64
	err = s.pool.QueryRow(ctx, `
		select output_id, revises_version, created_at from analysis.card_versions
		where measure = $1 and card_key = $2 and version = $3`, stored, key, version).Scan(&out, &c.RevisesVersion, &c.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Card{}, 0, notFound("card %s has no version %d", key, version)
	}
	if !c.Current {
		c.Withdrawn = false // withdrawal describes the current version only
	}
	return c, out, err
}

func (s *Store) Versions(ctx context.Context, key, event string) (CardVersionsResponse, error) {
	st, err := s.site(ctx)
	if err != nil {
		return CardVersionsResponse{}, err
	}
	m, err := st.measure(key)
	if err != nil {
		return CardVersionsResponse{}, err
	}
	if m.Family != "pace" {
		return CardVersionsResponse{}, notFound("%s has no versioned event cards", key)
	}
	rows, err := s.pool.Query(ctx, `
		select version, revises_version, created_at, published_rows from analysis.card_versions
		where measure = $1 and card_key = $2 order by version`, m.stored, event)
	if err != nil {
		return CardVersionsResponse{}, err
	}
	defer rows.Close()
	out := CardVersionsResponse{Measure: m.ref(), CardKey: event, Versions: []CardVersion{}}
	for rows.Next() {
		var v CardVersion
		if err := rows.Scan(&v.Version, &v.RevisesVersion, &v.CreatedAt, &v.PublishedRows); err != nil {
			return out, err
		}
		out.Versions = append(out.Versions, v)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Versions) == 0 {
		return out, notFound("no card %s for %s", event, key)
	}
	return out, nil
}

// ---- reasons --------------------------------------------------------------------------

var placeholder = regexp.MustCompile(`\{([a-z_]+)\}`)

// parseDetail: "k=v; k=v | k=v" -> one map per group (e.g. per driver).
func parseDetail(detail string) []map[string]string {
	out := []map[string]string{}
	for _, group := range strings.Split(detail, " | ") {
		m := map[string]string{}
		for _, kv := range strings.Split(group, "; ") {
			if k, v, ok := strings.Cut(kv, "="); ok {
				m[strings.TrimSpace(k)] = strings.TrimSpace(v)
			}
		}
		if len(m) > 0 {
			out = append(out, m)
		}
	}
	return out
}

// reasonText renders one detail group: the wording of code.<value> for the first detail value that has its own
// wording (e.g. not_strongly_linked.skill_sd), else of the code; placeholders are filled from the group (driver ids
// become names). A placeholder with no value leaves the plain code wording.
func reasonText(texts map[string]string, code string, group map[string]string, drivers map[string]string) string {
	keys := make([]string, 0, len(group))
	for k := range group {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	tmpl := ""
	for _, k := range keys {
		if t, ok := texts[code+"."+group[k]]; ok {
			tmpl = t
			break
		}
	}
	if tmpl == "" {
		tmpl = texts[code]
	}
	if tmpl == "" {
		tmpl = texts["other"]
	}
	missing := false
	out := placeholder.ReplaceAllStringFunc(tmpl, func(p string) string {
		k := p[1 : len(p)-1]
		v, ok := group[k]
		if !ok {
			missing = true
			return p
		}
		if k == "driver" {
			if n := drivers[v]; n != "" {
				return n
			}
		}
		return v
	})
	if missing && tmpl != texts[code] && texts[code] != "" && !placeholder.MatchString(texts[code]) {
		return texts[code]
	}
	return out
}

func (s *Store) reasons(ctx context.Context, st site, stored string, output int64, event string, names map[string]string) ([]Reason, error) {
	rows, err := s.pool.Query(ctx, `
		select state, code, coalesce(session, ''), coalesce(team_id, ''), coalesce(input, ''), coalesce(detail, '')
		from analysis.measure_reasons where output_id = $1 and measure = $2 and event_key = $3
		order by state, team_id, code, detail`, output, stored, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Reason{}
	var driverIDs []string
	for rows.Next() {
		var r Reason
		var teamID, detail string
		if err := rows.Scan(&r.State, &r.Code, &r.Session, &teamID, &r.Input, &detail); err != nil {
			return nil, err
		}
		if teamID != "" {
			t := team(names, teamID)
			r.Team = &t
		}
		r.Details = parseDetail(detail)
		for _, g := range r.Details {
			if d := g["driver"]; d != "" {
				driverIDs = append(driverIDs, d)
			}
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	drivers, err := s.driverNames(ctx, driverIDs)
	if err != nil {
		return nil, err
	}
	for i := range out {
		texts := st.wording.Reasons[out[i].State]
		groups := out[i].Details
		if len(groups) == 0 {
			groups = []map[string]string{{}}
		}
		out[i].Text = []string{}
		for _, g := range groups {
			out[i].Text = append(out[i].Text, reasonText(texts, out[i].Code, g, drivers))
		}
	}
	return out, nil
}
