// Package live relays live timing: the live bridge posts a snapshot about once a second, readers get the latest one or a
// stream of them. Snapshots live in memory only; each replaces the one before, and nothing is stored. What a weekend's sessions
// ended with is kept beside them, also in memory.
package live

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// Hub holds the latest snapshot and the open streams.
type Hub struct {
	mu      sync.Mutex
	latest  []byte
	at      time.Time
	readers map[chan []byte]struct{}
	weekend Weekend
}

func New() *Hub { return &Hub{readers: map[chan []byte]struct{}{}} }

// maxSnapshot bounds one posted snapshot.
const maxSnapshot = 4 << 20

// stale is how long a snapshot is served after the bridge stops posting.
const stale = 2 * time.Minute

// Routes: POST /internal/live/snapshot (bridge, runner token), GET /api/live (latest), GET /api/live/stream (events),
// GET /api/live/weekend (the weekend's sessions so far).
// Reading is public: every page of the site is free to use without an account (accounts are only for saving calendars
// across devices and running calendar simulations).
func (h *Hub) Routes(mux *http.ServeMux, token string) {
	mux.Handle("POST /internal/live/snapshot", web.NoStore(requireToken(token, h.post)))
	mux.Handle("GET /api/live", web.NoStore(http.HandlerFunc(h.get)))
	mux.Handle("GET /api/live/weekend", web.NoStore(http.HandlerFunc(h.sessions)))
	mux.Handle("GET /api/live/stream", web.NoStore(http.HandlerFunc(h.stream)))
}

func (h *Hub) post(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxSnapshot+1))
	var compact bytes.Buffer
	if err != nil || len(body) > maxSnapshot || json.Compact(&compact, body) != nil {
		web.Fail(w, r, web.Errorf(http.StatusBadRequest, "bad_snapshot", "the snapshot must be JSON of at most 4 MiB"))
		return
	}
	body = compact.Bytes()
	h.mu.Lock()
	h.latest, h.at = body, time.Now()
	h.weekend.take(body)
	for ch := range h.readers {
		select {
		case ch <- body:
		default: // a slow reader skips this one; the next snapshot replaces it anyway
		}
	}
	h.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

func (h *Hub) current() []byte {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.latest == nil || time.Since(h.at) > stale {
		return nil
	}
	return h.latest
}

func (h *Hub) get(w http.ResponseWriter, r *http.Request) {
	b := h.current()
	if b == nil {
		web.JSON(w, http.StatusOK, map[string]any{"live": false})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(b)
}

func (h *Hub) stream(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{}) // a stream outlives the server's write timeout
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Connection", "keep-alive")
	ch := make(chan []byte, 2)
	h.mu.Lock()
	h.readers[ch] = struct{}{}
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.readers, ch)
		h.mu.Unlock()
	}()
	send := func(b []byte) bool {
		if _, err := w.Write([]byte("data: ")); err != nil {
			return false
		}
		w.Write(b)
		w.Write([]byte("\n\n"))
		return rc.Flush() == nil
	}
	if b := h.current(); b != nil && !send(b) {
		return
	}
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case b := <-ch:
			if !send(b) {
				return
			}
		case <-ping.C:
			if _, err := w.Write([]byte(": ping\n\n")); err != nil || rc.Flush() != nil {
				return
			}
		}
	}
}

func requireToken(token string, h http.HandlerFunc) http.Handler {
	want := sha256.Sum256([]byte(token))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		sum := sha256.Sum256([]byte(got))
		if token == "" || !ok || subtle.ConstantTimeCompare(sum[:], want[:]) != 1 {
			web.Fail(w, r, web.Errorf(http.StatusUnauthorized, "bad_runner_token", "missing or wrong runner token"))
			return
		}
		h(w, r)
	})
}
