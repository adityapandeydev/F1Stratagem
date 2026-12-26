package calendar

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/aditya/f1stratagem/api/internal/clock"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// The calendar as an iCalendar file (RFC 5545), for the calendar a person already uses: once as the file of one season, or
// as an address their calendar asks again and again, which always holds this season and the next one once it is published.

// icsChoices are the sessions each choice holds.
var icsChoices = map[string]struct {
	name string
	has  func(session string) bool
}{
	"all":        {"Every session", func(string) bool { return true }},
	"qualifying": {"Qualifying and race", func(s string) bool { return !strings.HasPrefix(s, "Practice") }},
	"race":       {"Races", func(s string) bool { return s == "Race" }},
}

// icsMinutes: how long an entry lasts. The schedule holds only starts; these are the slots the sessions are planned in.
func icsMinutes(session string) int {
	switch session {
	case "Race":
		return 120
	case "Sprint Qualifying":
		return 45
	}
	return 60
}

const icsTime = "20060102T150405Z"

// icsText escapes a text value.
var icsText = strings.NewReplacer(`\`, `\\`, ";", `\;`, ",", `\,`, "\n", `\n`)

// icsLine writes one content line, folded after 75 bytes without cutting a letter in two.
func icsLine(b *strings.Builder, line string) {
	room := 75
	for len(line) > room {
		cut := room
		for !utf8.RuneStart(line[cut]) {
			cut--
		}
		b.WriteString(line[:cut] + "\r\n ")
		line, room = line[cut:], 74
	}
	b.WriteString(line + "\r\n")
}

// ics writes the seasons as one calendar. An entry keeps its id for as long as the race stays at its circuit, so a moved
// session moves in the person's calendar; a cancelled weekend has no entries, which takes them away there.
func ics(seasons []SeasonCalendar, choice string, stamp time.Time) string {
	var b strings.Builder
	pick := icsChoices[choice]
	for _, l := range []string{"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//F1 Stratagem//Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
		"X-WR-CALNAME:" + icsText.Replace("F1 · "+pick.name), "REFRESH-INTERVAL;VALUE=DURATION:PT12H", "X-PUBLISHED-TTL:PT12H"} {
		icsLine(&b, l)
	}
	for _, season := range seasons {
		seen := map[string]int{}
		for _, w := range season.Weekends {
			seen[w.Circuit.ID]++
			if w.Status == Cancelled {
				continue
			}
			at := w.Circuit.ID
			if n := seen[at]; n > 1 { // a second weekend at the same circuit
				at += "-" + strconv.Itoa(n)
			}
			about := w.Name
			if w.Round != nil {
				about += fmt.Sprintf(", round %d of %d", *w.Round, season.Rounds)
			}
			entry := func(session, text string, when ...string) {
				icsLine(&b, "BEGIN:VEVENT")
				icsLine(&b, fmt.Sprintf("UID:%d-%s-%s@f1stratagem", season.Season, at, strings.ReplaceAll(strings.ToLower(session), " ", "-")))
				icsLine(&b, "DTSTAMP:"+stamp.UTC().Format(icsTime))
				for _, l := range when {
					icsLine(&b, l)
				}
				icsLine(&b, "SUMMARY:"+icsText.Replace(session+" · "+w.Circuit.Locality))
				icsLine(&b, "LOCATION:"+icsText.Replace(w.Circuit.Name+", "+w.Circuit.Locality+", "+w.Circuit.Country))
				icsLine(&b, "DESCRIPTION:"+icsText.Replace(text))
				icsLine(&b, "TRANSP:TRANSPARENT")
				icsLine(&b, "END:VEVENT")
			}
			if len(w.Sessions) == 0 { // the date is known, the times not yet
				if day, err := time.Parse(time.DateOnly, w.Date); err == nil {
					entry("Race", about+". The start times are not published yet.",
						"DTSTART;VALUE=DATE:"+day.Format("20060102"), "DTEND;VALUE=DATE:"+day.AddDate(0, 0, 1).Format("20060102"))
				}
				continue
			}
			for _, s := range w.Sessions {
				if !pick.has(s.Name) {
					continue
				}
				entry(s.Name, about, "DTSTART:"+s.StartUTC.UTC().Format(icsTime),
					"DTEND:"+s.StartUTC.UTC().Add(time.Duration(icsMinutes(s.Name))*time.Minute).Format(icsTime))
			}
		}
	}
	icsLine(&b, "END:VCALENDAR")
	return b.String()
}

// followed are the seasons of the address people subscribe to: this one and the next once it is published; before this
// year's calendar is there, the last one.
func (c *Calendar) followed(ctx context.Context, now time.Time) ([]SeasonCalendar, error) {
	var out []SeasonCalendar
	get := func(year int) error {
		s, err := c.Season(ctx, year, now)
		var e *web.Error
		if errors.As(err, &e) && e.Status == http.StatusNotFound {
			return nil
		}
		if err == nil {
			out = append(out, s)
		}
		return err
	}
	for _, year := range []int{now.Year(), now.Year() + 1} {
		if err := get(year); err != nil {
			return nil, err
		}
	}
	if len(out) == 0 {
		if err := get(now.Year() - 1); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (c *Calendar) icsRoutes(mux *http.ServeMux) {
	serve := func(w http.ResponseWriter, r *http.Request, read func(now time.Time) ([]SeasonCalendar, error)) {
		choice := r.URL.Query().Get("sessions")
		if choice == "" {
			choice = "all"
		}
		if _, ok := icsChoices[choice]; !ok {
			web.Fail(w, r, web.Errorf(http.StatusUnprocessableEntity, "invalid_sessions", "sessions must be all, qualifying or race"))
			return
		}
		now := clock.Now()
		seasons, err := read(now)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		stamp, name := now, "f1-calendar"
		if len(seasons) > 0 && seasons[0].CheckedAt != nil { // unchanged until the next calendar check
			stamp = *seasons[0].CheckedAt
		}
		if len(seasons) == 1 {
			name = fmt.Sprintf("f1-calendar-%d", seasons[0].Season)
		}
		if choice != "all" {
			name += "-" + choice
		}
		w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.ics"`, name))
		w.Header().Set("Cache-Control", "public, max-age=300")
		if _, err := w.Write([]byte(ics(seasons, choice, stamp))); err != nil {
			return
		}
	}
	mux.HandleFunc("GET /api/v1/calendar.ics", func(w http.ResponseWriter, r *http.Request) {
		serve(w, r, func(now time.Time) ([]SeasonCalendar, error) { return c.followed(r.Context(), now) })
	})
	mux.HandleFunc("GET /api/v1/seasons/{season}/calendar.ics", func(w http.ResponseWriter, r *http.Request) {
		serve(w, r, func(now time.Time) ([]SeasonCalendar, error) {
			season, err := strconv.Atoi(r.PathValue("season"))
			if err != nil || season < 1950 || season > 2100 {
				return nil, web.Errorf(http.StatusUnprocessableEntity, "invalid_season", "season must be a year from 1950")
			}
			s, err := c.Season(r.Context(), season, now)
			return []SeasonCalendar{s}, err
		})
	})
}
