package web

import (
	"bytes"
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

// Cache keeps successful GET responses in memory, keyed by path and the route's own
// parameters, for one data version. A new data version empties it. Requests for the same
// answer that is not in memory wait for one computation. Responses carry an ETag made of
// their content, so browsers revalidate (Cache-Control: no-cache, unless the route says
// otherwise) and get 304 Not Modified until the answer itself changes, also after a
// restart and from another server.
type Cache struct {
	mu       sync.Mutex
	version  int64
	entries  map[string]*list.Element
	order    *list.List // front = most recently used
	bytes    int
	maxBytes int
	work     singleflight.Group
	limit    *Limiter
}

// Wrap puts a route behind a cache. params are the query parameters the route reads:
// any other is removed before the route sees the request, so it can neither change the
// answer nor make a second copy of it.
type Wrap func(h http.Handler, params ...string) http.Handler

// computeLimit stops an answer that takes too long to compute; it stays under the
// server's write timeout, so the client still gets the error.
const computeLimit = 20 * time.Second

type cached struct {
	key    string
	body   []byte
	header http.Header
	etag   string
}

// NewCache holds at most maxBytes of response bodies. limit is how many answers one
// address may have computed; answers in memory are not counted.
func NewCache(maxBytes int, limit *Limiter) *Cache {
	return &Cache{entries: map[string]*list.Element{}, order: list.New(), maxBytes: maxBytes, limit: limit}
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

func (b *bufferedWriter) entry(key string) *cached {
	sum := sha256.Sum256(b.body.Bytes())
	return &cached{key: key, body: b.body.Bytes(), header: b.header, etag: `"` + hex.EncodeToString(sum[:12]) + `"`}
}

// Wrap serves routes through the cache; version gives the current data version.
func (c *Cache) Wrap(version func() int64) Wrap {
	return func(h http.Handler, params ...string) http.Handler {
		slices.Sort(params)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			v, query := version(), known(r, params)
			key := r.URL.Path + "?" + query
			e, ok := c.get(v, key)
			if !ok {
				if ok, wait := c.limit.Allow(ClientIP(r)); !ok {
					tooMany(w, r, wait)
					return
				}
				// the work is shared, so it goes on when the client that started it leaves
				out, _, _ := c.work.Do(strconv.FormatInt(v, 10)+" "+key, func() (any, error) {
					ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), computeLimit)
					defer cancel()
					ask := r.Clone(ctx)
					ask.URL.RawQuery = query
					buf := &bufferedWriter{header: http.Header{}, status: http.StatusOK}
					h.ServeHTTP(buf, ask)
					if buf.status == http.StatusOK {
						c.put(v, buf.entry(key))
					}
					return buf, nil
				})
				buf := out.(*bufferedWriter)
				if buf.status != http.StatusOK {
					for k, vals := range buf.header {
						w.Header()[k] = slices.Clone(vals)
					}
					w.WriteHeader(buf.status)
					w.Write(buf.body.Bytes())
					return
				}
				e = buf.entry(key)
			}
			for k, vals := range e.header {
				w.Header()[k] = slices.Clone(vals)
			}
			w.Header().Set("ETag", e.etag)
			if e.header.Get("Cache-Control") == "" {
				w.Header().Set("Cache-Control", "no-cache")
			}
			if match := r.Header.Get("If-None-Match"); match != "" && etagMatches(match, e.etag) {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("Content-Length", strconv.Itoa(len(e.body)))
			w.WriteHeader(http.StatusOK)
			if r.Method != http.MethodHead {
				w.Write(e.body)
			}
		})
	}
}

// known is the request's query with only the route's parameters, each once and in a fixed order.
func known(r *http.Request, params []string) string {
	if r.URL.RawQuery == "" || len(params) == 0 {
		return ""
	}
	asked, kept := r.URL.Query(), url.Values{}
	for _, p := range params {
		if v := asked.Get(p); v != "" {
			kept.Set(p, v)
		}
	}
	return kept.Encode()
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
