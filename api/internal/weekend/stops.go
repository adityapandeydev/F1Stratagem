package weekend

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/aditya/f1stratagem/api/internal/clock"
	"github.com/aditya/f1stratagem/api/internal/forecast"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// moving is a skip of a replay's clock on its way.
type moving struct {
	sync.Mutex
	to   string
	last string
}

// Stop is a time a replay can skip to.
type Stop struct {
	Name string    `json:"name"`
	At   time.Time `json:"at"`
}

// Clock is a replay's clock as its pages follow it.
type Clock struct {
	Now     time.Time `json:"now"`
	Running bool      `json:"running"`
	// where a skip is heading and the step it works on; empty when none is
	Going string `json:"going"`
	Doing string `json:"doing"`
	// why the last skip ended early
	Error string `json:"error"`
	Stops []Stop `json:"stops"`
}

// before a session, how early a skip ends
const lead = 2 * time.Minute

// stops are the next times worth skipping to: ten minutes on, shortly before the next session, and the next step of the timetable.
func stops(now time.Time, sessions []forecast.Session, next string, due time.Time, more bool) []Stop {
	out := []Stop{{"10 minutes on", now.Add(10 * time.Minute)}}
	for _, s := range sessions {
		if at := s.Start.Add(-lead); at.After(now) {
			out = append(out, Stop{"2 min before " + s.Name, at})
			break
		}
	}
	if more {
		out = append(out, Stop{"Next step: " + next, due})
	}
	return out
}

// open is the newest weekend opened in a replay.
func (s *Service) open(ctx context.Context) (string, []forecast.Session, []Step, error) {
	var key string
	var body []byte
	err := s.pool.QueryRow(ctx, `select w.event_key, c.sessions from ops.weekend_steps w
		join ref.calendar_events c on c.season || '-' || lpad(c.round::text, 2, '0') = w.event_key
		where w.step = $1 order by w.event_key desc limit 1`, opened).Scan(&key, &body)
	if err != nil {
		return "", nil, nil, fmt.Errorf("no weekend is open in this replay: %w", err)
	}
	var sessions []forecast.Session
	if err := json.Unmarshal(body, &sessions); err != nil {
		return "", nil, nil, err
	}
	return key, sessions, Timetable(key, sessions, true), nil
}

func (s *Service) clock(ctx context.Context) Clock {
	out := Clock{Now: clock.Now(), Running: clock.Running(), Stops: []Stop{}}
	s.moving.Lock()
	out.Going, out.Error = s.moving.to, s.moving.last
	s.moving.Unlock()
	key, sessions, steps, err := s.open(ctx)
	if err != nil {
		return out
	}
	_ = s.pool.QueryRow(ctx, `select command from ops.jobs where status = 'running' order by id limit 1`).Scan(&out.Doing)
	step, at, more, err := s.next(ctx, key, steps, out.Now)
	if err == nil {
		out.Stops = stops(out.Now, sessions, step.Name, at, more && at.After(out.Now))
	}
	return out
}

// skip takes the clock to a time, doing every step due on the way; it runs on from there.
func (s *Service) skip(to time.Time, name string) error {
	s.moving.Lock()
	defer s.moving.Unlock()
	if s.moving.to != "" {
		return web.Errorf(http.StatusConflict, "already_moving", "the clock is on its way to %s", s.moving.to)
	}
	if !to.After(clock.Now()) {
		return web.Errorf(http.StatusBadRequest, "bad_time", "the clock only goes forward")
	}
	s.moving.to, s.moving.last = name, ""
	go func() {
		ctx := context.Background()
		key, _, steps, err := s.open(ctx)
		if err == nil {
			err = s.advance(ctx, io.Discard, key, steps, "", to)
		}
		if err == nil {
			err = clock.Run()
		}
		s.moving.Lock()
		defer s.moving.Unlock()
		s.moving.to = ""
		if err != nil {
			s.moving.last = err.Error()
		}
	}()
	return nil
}

// Routes: a replay's clock, which its pages follow and move; outside a replay there are none.
func (s *Service) Routes(mux *http.ServeMux) {
	if !clock.Replay() {
		return
	}
	mux.Handle("GET /api/v1/clock", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		web.JSON(w, http.StatusOK, s.clock(r.Context()))
	})))
	mux.Handle("POST /api/v1/clock", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var ask struct {
			Run  *bool      `json:"run"`
			To   *time.Time `json:"to"`
			Name string     `json:"name"`
		}
		err := json.NewDecoder(io.LimitReader(r.Body, 1000)).Decode(&ask)
		switch {
		case err != nil:
			err = web.Errorf(http.StatusBadRequest, "bad_request", "the request must be JSON")
		case ask.To != nil:
			err = s.skip(*ask.To, ask.Name)
		case ask.Run != nil && *ask.Run:
			err = clock.Run()
		case ask.Run != nil:
			err = clock.Stop()
		}
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, s.clock(r.Context()))
	})))
}
