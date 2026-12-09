package jobs

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// MaxLogBody bounds one log upload from a runner.
const MaxLogBody = 1 << 20

// Routes registers the admin routes (signed-in admins) and the runner routes (runner
// token). With an empty token the runner routes answer 503.
func (s *Service) Routes(mux *http.ServeMux, runnerToken string) {
	admin := func(pattern string, h http.HandlerFunc) {
		mux.Handle(pattern, web.NoStore(auth.RequireAdmin(h)))
	}
	admin("GET /api/v1/admin/commands", func(w http.ResponseWriter, r *http.Request) {
		web.JSON(w, http.StatusOK, map[string]any{"commands": s.reg.List()})
	})
	admin("POST /api/v1/admin/jobs", s.create)
	admin("GET /api/v1/admin/jobs", s.list)
	admin("GET /api/v1/admin/jobs/{id}", withJob(s, func(w http.ResponseWriter, r *http.Request, j *Job) {
		web.JSON(w, http.StatusOK, j)
	}))
	admin("GET /api/v1/admin/jobs/{id}/log", withJob(s, func(w http.ResponseWriter, r *http.Request, j *Job) {
		after, _ := strconv.Atoi(r.URL.Query().Get("after"))
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		lines, err := s.Logs(r.Context(), j.ID, after, limit)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, map[string]any{"lines": lines})
	}))
	admin("GET /api/v1/admin/jobs/{id}/events", withJob(s, s.events))
	admin("POST /api/v1/admin/jobs/{id}/cancel", withJob(s, func(w http.ResponseWriter, r *http.Request, j *Job) {
		reply(w, r)(s.Cancel(r.Context(), j.ID))
	}))
	admin("POST /api/v1/admin/jobs/{id}/retry", withJob(s, func(w http.ResponseWriter, r *http.Request, j *Job) {
		reply(w, r)(s.Retry(r.Context(), j.ID))
	}))
	admin("GET /api/v1/admin/runners", func(w http.ResponseWriter, r *http.Request) {
		list, err := s.Runners(r.Context())
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, map[string]any{"runners": list})
	})

	runner := func(pattern string, h http.HandlerFunc) {
		mux.Handle(pattern, web.NoStore(requireRunner(runnerToken, h)))
	}
	runner("POST /internal/runner/hello", s.hello)
	runner("POST /internal/runner/claim", s.claim)
	runner("POST /internal/runner/jobs/{id}/heartbeat", s.heartbeat)
	runner("POST /internal/runner/jobs/{id}/log", s.log)
	runner("POST /internal/runner/jobs/{id}/finish", s.finish)
}

func reply(w http.ResponseWriter, r *http.Request) func(*Job, error) {
	return func(j *Job, err error) {
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, j)
	}
}

func jobID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, errNotFound
	}
	return id, nil
}

func withJob(s *Service, h func(http.ResponseWriter, *http.Request, *Job)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := jobID(r)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		j, err := s.Get(r.Context(), id)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		h(w, r, j)
	}
}

// ---- admin -------------------------------------------------------------------------

func (s *Service) create(w http.ResponseWriter, r *http.Request) {
	var req Request
	if err := web.Decode(w, r, &req); err != nil {
		web.Fail(w, r, err)
		return
	}
	// the control panel (one password) or an admin account
	if sess, ok := auth.FromContext(r.Context()); ok {
		req.RequestedBy = fmt.Sprintf("admin:%d", sess.User.ID)
	} else {
		req.RequestedBy = "control"
	}
	job, joined, err := s.Enqueue(r.Context(), req)
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	status := http.StatusCreated
	if joined {
		status = http.StatusOK
	}
	web.JSON(w, status, map[string]any{"job": job, "joined": joined})
}

func (s *Service) list(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	before, _ := strconv.ParseInt(q.Get("before"), 10, 64)
	limit, _ := strconv.Atoi(q.Get("limit"))
	list, err := s.List(r.Context(), Filter{Status: q.Get("status"), Command: q.Get("command"), Before: before, Limit: limit})
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	web.JSON(w, http.StatusOK, map[string]any{"jobs": list})
}

// events streams a job as Server-Sent Events: "job" (status and progress, when they
// change), "log" (each line, id = its sequence number, so a reconnect with
// Last-Event-ID resumes), and "end" once the job has ended and its log is sent.
func (s *Service) events(w http.ResponseWriter, r *http.Request, j *Job) {
	rc := http.NewResponseController(w)
	rc.SetWriteDeadline(time.Time{}) // the stream outlives the server's write timeout
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	send := func(event, id string, v any) error {
		b, _ := json.Marshal(v)
		if id != "" {
			fmt.Fprintf(w, "id: %s\n", id)
		}
		fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, b)
		return rc.Flush()
	}
	ctx := r.Context()
	seq, _ := strconv.Atoi(r.Header.Get("Last-Event-ID"))
	var lastState string
	keepAlive := time.Now()
	for {
		changed := s.waitChange()
		cur, err := s.Get(ctx, j.ID)
		if err != nil {
			return
		}
		state := fmt.Sprintf("%s/%d/%#v/%t", cur.Status, cur.Attempt, cur.Progress, cur.CancelRequested)
		if state != lastState {
			if send("job", "", cur) != nil {
				return
			}
			lastState = state
		}
		for {
			lines, err := s.Logs(ctx, j.ID, seq, 500)
			if err != nil {
				return
			}
			for _, l := range lines {
				if send("log", strconv.Itoa(l.Seq), l) != nil {
					return
				}
				seq = l.Seq
			}
			if len(lines) < 500 {
				break
			}
		}
		if cur.Final() {
			send("end", "", map[string]string{"status": cur.Status})
			return
		}
		if time.Since(keepAlive) > 15*time.Second {
			if _, err := fmt.Fprint(w, ": keep-alive\n\n"); err != nil || rc.Flush() != nil {
				return
			}
			keepAlive = time.Now()
		}
		select {
		case <-ctx.Done():
			return
		case <-changed:
		case <-time.After(2 * time.Second):
		}
	}
}

// ---- runner ------------------------------------------------------------------------

func requireRunner(token string, h http.HandlerFunc) http.Handler {
	want := sha256.Sum256([]byte(token))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if token == "" {
			web.Fail(w, r, web.Errorf(http.StatusServiceUnavailable, "runner_disabled", "RUNNER_TOKEN is not configured"))
			return
		}
		got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		sum := sha256.Sum256([]byte(got))
		if !ok || subtle.ConstantTimeCompare(sum[:], want[:]) != 1 {
			web.Fail(w, r, web.Errorf(http.StatusUnauthorized, "bad_runner_token", "missing or wrong runner token"))
			return
		}
		h(w, r)
	})
}

func checkName(name string) error {
	if name == "" || len(name) > 100 {
		return web.Errorf(http.StatusUnprocessableEntity, "invalid_runner", "a runner name is required")
	}
	return nil
}

func (s *Service) hello(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name     string   `json:"name"`
		Commands []string `json:"commands"`
		Version  string   `json:"version"`
	}
	if err := web.Decode(w, r, &in); err != nil {
		web.Fail(w, r, err)
		return
	}
	if err := checkName(in.Name); err != nil {
		web.Fail(w, r, err)
		return
	}
	if err := s.Hello(r.Context(), in.Name, in.Commands, in.Version); err != nil {
		web.Fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) claim(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name        string   `json:"name"`
		Commands    []string `json:"commands"`
		WaitSeconds int      `json:"wait_seconds"`
	}
	if err := web.Decode(w, r, &in); err != nil {
		web.Fail(w, r, err)
		return
	}
	if err := checkName(in.Name); err != nil {
		web.Fail(w, r, err)
		return
	}
	wait := time.Duration(min(max(in.WaitSeconds, 0), 25)) * time.Second
	// A long-poll starts after its request body has been read. Reserve time to
	// write its response even when the original server write deadline is close.
	if err := http.NewResponseController(w).SetWriteDeadline(time.Now().Add(wait + 10*time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		web.Fail(w, r, err)
		return
	}
	job, err := s.WaitClaim(r.Context(), in.Name, in.Commands, wait)
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	if job == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	web.JSON(w, http.StatusOK, job)
}

func (s *Service) heartbeat(w http.ResponseWriter, r *http.Request) {
	id, err := jobID(r)
	var in Holder
	if err == nil {
		err = web.Decode(w, r, &in)
	}
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	cancel, err := s.Heartbeat(r.Context(), id, in)
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	web.JSON(w, http.StatusOK, map[string]bool{"cancel": cancel})
}

func (s *Service) log(w http.ResponseWriter, r *http.Request) {
	id, err := jobID(r)
	var in struct {
		Holder
		Lines    []Line    `json:"lines"`
		Progress *Progress `json:"progress"`
	}
	if err == nil {
		err = web.DecodeLimit(w, r, &in, MaxLogBody)
	}
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	if err := s.AppendLog(r.Context(), id, in.Holder, in.Lines, in.Progress); err != nil {
		web.Fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) finish(w http.ResponseWriter, r *http.Request) {
	id, err := jobID(r)
	var in struct {
		Holder
		Outcome
	}
	if err == nil {
		err = web.Decode(w, r, &in)
	}
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	reply(w, r)(s.Finish(r.Context(), id, in.Holder, in.Outcome))
}
