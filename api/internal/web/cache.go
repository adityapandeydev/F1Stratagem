package web

import (
	"bytes"
	"container/list"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Cache keeps successful GET responses in memory, keyed by URL, for one data version.
// A new data version empties it. Responses carry an ETag made of the process's start
// time and the data version, so browsers revalidate (Cache-Control: no-cache) and get
// 304 Not Modified until either changes.
type Cache struct {
	mu       sync.Mutex
	version  int64
	entries  map[string]*list.Element
	order    *list.List // front = most recently used
	bytes    int
	maxBytes int
	build    string
}

type cached struct {
	key         string
	body        []byte
	contentType string
}

// NewCache holds at most maxBytes of response bodies.
func NewCache(maxBytes int) *Cache {
	return &Cache{entries: map[string]*list.Element{}, order: list.New(), maxBytes: maxBytes,
		build: strconv.FormatInt(time.Now().UnixNano(), 36)}
}

func (c *Cache) get(version int64, key string) (*cached, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if version != c.version {
		return nil, false
	}
	el, ok := c.entries[key]
	if !ok {
		return nil, false
	}
	c.order.MoveToFront(el)
	return el.Value.(*cached), true
}

func (c *Cache) put(version int64, e *cached) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if version < c.version {
		return
	}
	if version > c.version {
		c.version, c.entries, c.bytes = version, map[string]*list.Element{}, 0
		c.order.Init()
	}
	if len(e.body) > c.maxBytes/8 {
		return
	}
	if old, ok := c.entries[e.key]; ok {
		c.bytes -= len(old.Value.(*cached).body)
		c.order.Remove(old)
	}
	c.entries[e.key] = c.order.PushFront(e)
	c.bytes += len(e.body)
	for c.bytes > c.maxBytes {
		last := c.order.Back()
		c.order.Remove(last)
		ev := last.Value.(*cached)
		delete(c.entries, ev.key)
		c.bytes -= len(ev.body)
	}
}

// Len is the number of cached responses (for tests).
func (c *Cache) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.entries)
}

type bufferedWriter struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (b *bufferedWriter) Header() http.Header         { return b.header }
func (b *bufferedWriter) WriteHeader(status int)      { b.status = status }
func (b *bufferedWriter) Write(p []byte) (int, error) { return b.body.Write(p) }

// Handler serves h through the cache; version gives the current data version.
func (c *Cache) Handler(version func() int64, h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			h.ServeHTTP(w, r)
			return
		}
		v := version()
		etag := fmt.Sprintf(`"%s.%d"`, c.build, v)
		if match := r.Header.Get("If-None-Match"); match != "" && etagMatches(match, etag) {
			w.Header().Set("ETag", etag)
			w.Header().Set("Cache-Control", "no-cache")
			w.WriteHeader(http.StatusNotModified)
			return
		}
		key := r.URL.RequestURI()
		e, ok := c.get(v, key)
		if !ok {
			buf := &bufferedWriter{header: http.Header{}, status: http.StatusOK}
			h.ServeHTTP(buf, r)
			if buf.status != http.StatusOK {
				for k, vals := range buf.header {
					w.Header()[k] = vals
				}
				w.WriteHeader(buf.status)
				w.Write(buf.body.Bytes())
				return
			}
			e = &cached{key: key, body: buf.body.Bytes(), contentType: buf.header.Get("Content-Type")}
			c.put(v, e)
		}
		w.Header().Set("Content-Type", e.contentType)
		w.Header().Set("ETag", etag)
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Length", strconv.Itoa(len(e.body)))
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodGet {
			w.Write(e.body)
		}
	})
}

func etagMatches(header, etag string) bool {
	for _, part := range strings.Split(header, ",") {
		p := strings.TrimSpace(part)
		if p == "*" || strings.TrimPrefix(p, "W/") == etag {
			return true
		}
	}
	return false
}
