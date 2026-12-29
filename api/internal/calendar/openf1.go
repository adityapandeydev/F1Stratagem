package calendar

import (
	"context"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"
	_ "time/tzdata" // Windows has no time zones of its own that Go can read
)

// OpenF1 has a season's sessions weeks before the official feed lists the season. It is read for a season the feed has
// never had; once the feed has it, the feed's weekends replace these.

// openF1Circuits: our circuit of each OpenF1 circuit key.
var openF1Circuits = map[int]string{
	2: "silverstone", 4: "hungaroring", 7: "spa", 9: "americas", 10: "albert_park", 14: "interlagos", 15: "catalunya",
	19: "red_bull_ring", 22: "monaco", 23: "villeneuve", 39: "monza", 46: "suzuka", 49: "shanghai", 55: "zandvoort",
	59: "istanbul", 61: "marina_bay", 63: "bahrain", 65: "rodriguez", 70: "yas_marina", 144: "baku", 147: "portimao",
	149: "jeddah", 150: "losail", 151: "miami", 152: "vegas", 153: "madring",
}

// openF1Names: races the official feed names differently.
var openF1Names = map[string]string{"Mexican Grand Prix": "Mexico City Grand Prix", "São Paulo Grand Prix": "Brazilian Grand Prix"}

type openF1Meeting struct {
	Key  int    `json:"meeting_key"`
	Name string `json:"meeting_name"`
}

type openF1Session struct {
	Meeting    int       `json:"meeting_key"`
	Circuit    int       `json:"circuit_key"`
	Name       string    `json:"session_name"`
	Start      time.Time `json:"date_start"`
	Offset     string    `json:"gmt_offset"`
	IsCanceled bool      `json:"is_cancelled"`
}

// start is when the session begins. OpenF1 has one offset for the whole weekend, the race day's, so a session before the
// clocks change is an hour out (Melbourne 2027). Its local time is right: that is read in the circuit's time zone.
func (s openF1Session) start(zone *time.Location) (time.Time, error) {
	var h, m, sec int
	if _, err := fmt.Sscanf(strings.TrimLeft(s.Offset, "+-"), "%d:%d:%d", &h, &m, &sec); err != nil {
		return time.Time{}, fmt.Errorf("offset %q: %w", s.Offset, err)
	}
	offset := time.Duration(h*3600+m*60+sec) * time.Second
	if strings.HasPrefix(s.Offset, "-") {
		offset = -offset
	}
	l := s.Start.UTC().Add(offset)
	return time.Date(l.Year(), l.Month(), l.Day(), l.Hour(), l.Minute(), l.Second(), 0, zone).UTC(), nil
}

// openF1Weekends puts the sessions together into race weekends, in the order of their races; testing has no race and is
// left out. zones: the time zone of each of our circuits.
func openF1Weekends(meetings []openF1Meeting, sessions []openF1Session, zones map[string]string) ([]weekend, error) {
	var out []weekend
	for _, m := range meetings {
		w := weekend{Name: m.Name, Sessions: []Session{}}
		if n, ok := openF1Names[m.Name]; ok {
			w.Name = n
		}
		mine := slices.DeleteFunc(slices.Clone(sessions), func(s openF1Session) bool { return s.Meeting != m.Key || s.IsCanceled })
		if !slices.ContainsFunc(mine, func(s openF1Session) bool { return s.Name == "Race" }) {
			continue
		}
		for _, s := range mine {
			id, ok := openF1Circuits[s.Circuit]
			if !ok {
				return nil, fmt.Errorf("%s: OpenF1 circuit %d is not known", m.Name, s.Circuit)
			}
			zone, err := time.LoadLocation(zones[id])
			if err != nil || zones[id] == "" {
				return nil, fmt.Errorf("%s: no time zone for %s", m.Name, id)
			}
			at, err := s.start(zone)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", m.Name, err)
			}
			w.CircuitID = id
			w.Sessions = append(w.Sessions, Session{Name: s.Name, StartUTC: at})
			if s.Name == "Race" {
				w.RaceDate = at.Truncate(24 * time.Hour)
			}
		}
		sort.SliceStable(w.Sessions, func(i, j int) bool { return w.Sessions[i].StartUTC.Before(w.Sessions[j].StartUTC) })
		out = append(out, w)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].RaceDate.Before(out[j].RaceDate) })
	for i := range out {
		out[i].Round = i + 1
	}
	return out, nil
}

// openF1 reads a season's weekends from OpenF1; none when the official feed had the season before (it is only away for now).
func (c *Calendar) openF1(ctx context.Context, season int) ([]weekend, error) {
	var had bool
	if err := c.pool.QueryRow(ctx, `select exists(select from ref.calendar_events where season = $1 and source = 'schedule')`, season).Scan(&had); err != nil || had {
		return nil, err
	}
	var meetings []openF1Meeting
	var sessions []openF1Session
	if err := c.get(ctx, fmt.Sprintf("%s/meetings?year=%d", c.src.OpenF1, season), &meetings); err != nil {
		return nil, err
	}
	if err := c.get(ctx, fmt.Sprintf("%s/sessions?year=%d", c.src.OpenF1, season), &sessions); err != nil {
		return nil, err
	}
	rows, err := c.pool.Query(ctx, `select circuit_id, min(timezone) from analysis.circuit_climate_current where timezone is not null group by 1`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	zones := map[string]string{}
	for rows.Next() {
		var id, zone string
		if err := rows.Scan(&id, &zone); err != nil {
			return nil, err
		}
		zones[id] = zone
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return openF1Weekends(meetings, sessions, zones)
}
