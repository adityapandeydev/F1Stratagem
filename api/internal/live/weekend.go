package live

import (
	"encoding/json"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// Weekend is what the sessions of the latest weekend on the feed ended with, or stand at. In memory like the snapshots: the
// next weekend replaces it, and a restart forgets it.
type Weekend struct {
	Meeting  string           `json:"meeting"`
	Sessions []WeekendSession `json:"sessions"`
}

// WeekendSession is one session: its first three, how many drivers and laps, and the weather.
type WeekendSession struct {
	Name string `json:"name"`
	Type string `json:"type"`
	// the circuit's local time
	Start   string       `json:"start"`
	Top     []SessionTop `json:"top"`
	Drivers int          `json:"drivers"`
	Laps    int          `json:"laps"`
	// air temperature, the latest reading
	Air *float64 `json:"air"`
	// it rained at some time while the session ran
	Wet bool `json:"wet"`
}

type SessionTop struct {
	Code string  `json:"code"`
	Name string  `json:"name"`
	Team string  `json:"team"`
	Best *string `json:"best"`
	Gap  *string `json:"gap"`
}

type sessionSnapshot struct {
	Session struct {
		Name    string `json:"name"`
		Type    string `json:"type"`
		Start   string `json:"start"`
		Meeting string `json:"meeting"`
		Status  string `json:"status"`
	} `json:"session"`
	Weather struct {
		Air  *float64 `json:"air"`
		Rain bool     `json:"rain"`
	} `json:"weather"`
	Drivers []struct {
		SessionTop
		Position int  `json:"position"`
		Laps     *int `json:"laps"`
	} `json:"drivers"`
}

// take adds a snapshot to the weekend; one of another meeting or season starts a new weekend.
func (w *Weekend) take(body []byte) {
	var s sessionSnapshot
	if json.Unmarshal(body, &s) != nil || s.Session.Name == "" || s.Session.Meeting == "" || len(s.Session.Start) < 4 {
		return
	}
	if w.Meeting != s.Session.Meeting || len(w.Sessions) > 0 && w.Sessions[0].Start[:4] != s.Session.Start[:4] {
		*w = Weekend{Meeting: s.Session.Meeting}
	}
	now := WeekendSession{Name: s.Session.Name, Type: s.Session.Type, Start: s.Session.Start, Top: []SessionTop{}, Air: s.Weather.Air,
		Wet: s.Weather.Rain && s.Session.Status == "Started"}
	sort.SliceStable(s.Drivers, func(i, j int) bool { return s.Drivers[i].Position < s.Drivers[j].Position })
	for _, d := range s.Drivers {
		if d.Laps != nil && *d.Laps > 0 {
			now.Drivers++
			now.Laps += *d.Laps
		}
		if d.Position >= 1 && d.Position <= 3 && len(now.Top) < 3 && (now.Type == "Race" || d.Best != nil && *d.Best != "") {
			now.Top = append(now.Top, d.SessionTop)
		}
	}
	for i := range w.Sessions {
		if old := &w.Sessions[i]; old.Start == now.Start {
			now.Wet = now.Wet || old.Wet
			if now.Air == nil {
				now.Air = old.Air
			}
			*old = now
			return
		}
	}
	w.Sessions = append(w.Sessions, now)
}

func (h *Hub) sessions(w http.ResponseWriter, _ *http.Request) {
	h.mu.Lock()
	out := Weekend{Meeting: h.weekend.Meeting, Sessions: append([]WeekendSession{}, h.weekend.Sessions...)}
	h.mu.Unlock()
	web.JSON(w, http.StatusOK, out)
}
