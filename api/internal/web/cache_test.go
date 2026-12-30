package web

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func ask(h http.Handler, url string, header ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", url, nil)
	for i := 0; i+1 < len(header); i += 2 {
		r.Header.Set(header[i], header[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

// counting answers with the parameters it sees and counts its calls.
func counting(calls *atomic.Int32) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		JSON(w, http.StatusOK, r.URL.RawQuery)
	})
}

func plenty() *Limiter { return NewLimiter(time.Millisecond, 1000) }

func TestOnlyTheRoutesParametersCount(t *testing.T) {
	var calls atomic.Int32
	h := NewCache(1<<20, plenty()).Wrap(func() int64 { return 1 })(counting(&calls), "session", "as_of")
	want := ask(h, "/x?as_of=2024-05&session=race").Body.String()
	for _, url := range []string{"/x?session=race&as_of=2024-05", "/x?session=race&as_of=2024-05&n=1", "/x?n=2&as_of=2024-05&session=race&session=sprint"} {
		if got := ask(h, url).Body.String(); got != want {
			t.Errorf("%s answered %s, want %s", url, got, want)
		}
	}
	if calls.Load() != 1 {
		t.Errorf("computed %d times", calls.Load())
	}
	if ask(h, "/x?session=sprint"); calls.Load() != 2 {
		t.Errorf("another session is another answer")
	}
}

func TestEqualRequestsShareOneComputation(t *testing.T) {
	var calls atomic.Int32
	release := make(chan struct{})
	h := NewCache(1<<20, plenty()).Wrap(func() int64 { return 1 })(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		<-release
		JSON(w, http.StatusOK, "done")
	}))
	var wg sync.WaitGroup
	for i := range 8 {
		wg.Go(func() {
			if w := ask(h, fmt.Sprintf("/x?n=%d", i)); w.Code != 200 || w.Body.String() != "\"done\"\n" {
				t.Errorf("%d %q", w.Code, w.Body)
			}
		})
	}
	time.Sleep(50 * time.Millisecond)
	close(release)
	wg.Wait()
	if calls.Load() != 1 {
		t.Errorf("computed %d times", calls.Load())
	}
}

func TestATagLastsUntilTheAnswerChanges(t *testing.T) {
	var version atomic.Int64
	answer := "a"
	page := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { JSON(w, http.StatusOK, answer) })
	h := NewCache(1<<20, plenty()).Wrap(version.Load)(page)
	tag := ask(h, "/x").Header().Get("ETag")
	version.Add(1)
	if w := ask(h, "/x", "If-None-Match", tag); w.Code != http.StatusNotModified {
		t.Errorf("a new version with the same answer: %d", w.Code)
	}
	if w := ask(NewCache(1<<20, plenty()).Wrap(version.Load)(page), "/x", "If-None-Match", tag); w.Code != http.StatusNotModified {
		t.Errorf("another server: %d", w.Code)
	}
	answer = "b"
	version.Add(1)
	if w := ask(h, "/x", "If-None-Match", tag); w.Code != 200 || w.Header().Get("ETag") == tag {
		t.Errorf("a changed answer: %d", w.Code)
	}
}

func TestOnlyComputedAnswersAreLimited(t *testing.T) {
	var calls atomic.Int32
	h := NewCache(1<<20, NewLimiter(time.Hour, 2)).Wrap(func() int64 { return 1 })(counting(&calls), "id")
	ask(h, "/x?id=1")
	ask(h, "/x?id=2")
	if w := ask(h, "/x?id=3"); w.Code != http.StatusTooManyRequests || w.Header().Get("Retry-After") == "" {
		t.Errorf("a third computation: %d", w.Code)
	}
	if w := ask(h, "/x?id=1"); w.Code != 200 {
		t.Errorf("an answer in memory: %d", w.Code)
	}
}

func TestARoutesOwnCacheControlIsKept(t *testing.T) {
	h := NewCache(1<<20, plenty()).Wrap(func() int64 { return 1 })(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=20")
		JSON(w, http.StatusOK, "x")
	}))
	for range 2 {
		if got := ask(h, "/x").Header().Get("Cache-Control"); got != "public, max-age=20" {
			t.Errorf("Cache-Control %q", got)
		}
	}
}
