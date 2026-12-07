package live

import (
	"bufio"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func server(t *testing.T) *httptest.Server {
	mux := http.NewServeMux()
	hub := New()
	mux.Handle("POST /internal/live/snapshot", requireToken("secret", hub.post))
	mux.HandleFunc("GET /api/live", hub.get)
	mux.HandleFunc("GET /api/live/stream", hub.stream)
	s := httptest.NewServer(mux)
	t.Cleanup(s.Close)
	return s
}

func postSnap(t *testing.T, s *httptest.Server, token, body string) int {
	req, _ := http.NewRequest("POST", s.URL+"/internal/live/snapshot", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode
}

func get(t *testing.T, url string) string {
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return string(b)
}

func TestLatestSnapshot(t *testing.T) {
	s := server(t)
	if got := get(t, s.URL+"/api/live"); !strings.Contains(got, `"live":false`) {
		t.Fatalf("before any snapshot: %s", got)
	}
	if c := postSnap(t, s, "wrong", `{"a":1}`); c != http.StatusUnauthorized {
		t.Fatalf("wrong token accepted: %d", c)
	}
	if c := postSnap(t, s, "secret", `not json`); c != http.StatusBadRequest {
		t.Fatalf("bad JSON accepted: %d", c)
	}
	if c := postSnap(t, s, "secret", `{"lap":1}`); c != http.StatusNoContent {
		t.Fatalf("snapshot refused: %d", c)
	}
	postSnap(t, s, "secret", `{"lap":2}`)
	if got := get(t, s.URL+"/api/live"); got != `{"lap":2}` {
		t.Fatalf("latest: %s", got)
	}
}

func TestStream(t *testing.T) {
	s := server(t)
	postSnap(t, s, "secret", "{\n  \"lap\": 1\n}")
	res, err := http.Get(s.URL + "/api/live/stream")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	lines := make(chan string, 10)
	go func() {
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			if l := sc.Text(); strings.HasPrefix(l, "data: ") {
				lines <- l
			}
		}
	}()
	want := func(s string) {
		select {
		case l := <-lines:
			if l != "data: "+s {
				t.Fatalf("got %q want %q", l, s)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("no event %s", s)
		}
	}
	want(`{"lap":1}`) // the latest, on connect
	time.Sleep(100 * time.Millisecond)
	postSnap(t, s, "secret", `{"lap":2}`)
	want(`{"lap":2}`)
}

func TestReadsArePublicAndPostingNeedsTheToken(t *testing.T) {
	mux := http.NewServeMux()
	New().Routes(mux, "secret")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/live", nil))
	if w.Code != http.StatusOK {
		t.Errorf("/api/live without a session returned %d, want 200", w.Code)
	}
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/internal/live/snapshot", strings.NewReader(`{"a":1}`)))
	if w.Code != http.StatusUnauthorized {
		t.Errorf("posting without the token returned %d, want 401", w.Code)
	}
}
