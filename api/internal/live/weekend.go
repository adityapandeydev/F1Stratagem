package live

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// Weekend is what the sessions of the latest weekend on the feed ended with, or stand at. The next weekend
// replaces it.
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

// take adds a snapshot to the weekend; one of another meeting or season starts a new weekend. True while the session runs.
func (w *Weekend) take(body []byte) bool {
	var s sessionSnapshot
	if json.Unmarshal(body, &s) != nil || s.Session.Name == "" || s.Session.Meeting == "" || len(s.Session.Start) < 4 {
		return false
	}
	running := s.Session.Status == "Started"
	if w.Meeting != s.Session.Meeting || len(w.Sessions) > 0 && w.Sessions[0].Start[:4] != s.Session.Start[:4] {
		*w = Weekend{Meeting: s.Session.Meeting}
	}
	now := WeekendSession{Name: s.Session.Name, Type: s.Session.Type, Start: s.Session.Start, Top: []SessionTop{}, Air: s.Weather.Air,
		Wet: s.Weather.Rain && running}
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
			return running
		}
	}
	w.Sessions = append(w.Sessions, now)
	return running
}

// writeEvery: how often the weekend is written while a session runs. What a finished one ended with is written at once.
const writeEvery = 10 * time.Second

// load reads the weekend once. When the database does not answer it is tried again with the next request.
func (h *Hub) load(ctx context.Context) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.loaded {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	var body []byte
	err := h.pool.QueryRow(ctx, `select document from ops.live_weekend`).Scan(&body)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		slog.Warn("live weekend not read", "error", err)
		return
	}
	h.loaded = true
	if err == nil {
		_ = json.Unmarshal(body, &h.weekend)
		h.saved, _ = json.Marshal(h.weekend)
	}
}

// save writes the weekend when it changed.
func (h *Hub) save(ctx context.Context, running bool) {
	h.mu.Lock()
	body, err := json.Marshal(h.weekend)
	due := h.pool != nil && h.loaded && err == nil && len(h.weekend.Sessions) > 0 && !bytes.Equal(body, h.saved) && (!running || time.Since(h.wrote) >= writeEvery)
	if due {
		h.wrote = time.Now()
	}
	h.mu.Unlock()
	if !due {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if _, err := h.pool.Exec(ctx, `insert into ops.live_weekend(document) values ($1) on conflict (one) do update set document = excluded.document, updated_at = now()`, body); err != nil {
		slog.Warn("live weekend not written", "error", err)
		return
	}
	h.mu.Lock()
	h.saved = body
	h.mu.Unlock()
}

func (h *Hub) sessions(w http.ResponseWriter, r *http.Request) {
	h.load(r.Context())
	h.mu.Lock()
	out := Weekend{Meeting: h.weekend.Meeting, Sessions: append([]WeekendSession{}, h.weekend.Sessions...)}
	h.mu.Unlock()
	web.JSON(w, http.StatusOK, out)
}
