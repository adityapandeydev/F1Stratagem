package web

import (
	"net/http"
	"strconv"
	"sync"
	"time"
)

// Limiter is a token bucket per key (an IP address): `burst` requests at once, then one
// every `every`. Kept in memory; buckets unused for 10 minutes are dropped.
type Limiter struct {
	mu      sync.Mutex
	buckets map[string]*bucket
	every   time.Duration
	burst   float64
	now     func() time.Time
	sweep   time.Time
}

type bucket struct {
	tokens float64
	last   time.Time
}

func NewLimiter(every time.Duration, burst int) *Limiter {
	return &Limiter{buckets: map[string]*bucket{}, every: every, burst: float64(burst), now: time.Now}
}

// Allow takes a token for key; when none is left it returns false and how long until
// the next one.
func (l *Limiter) Allow(key string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if now.Sub(l.sweep) > time.Minute {
		for k, b := range l.buckets {
			if now.Sub(b.last) > 10*time.Minute {
				delete(l.buckets, k)
			}
		}
		l.sweep = now
	}
	b, ok := l.buckets[key]
	if !ok {
		b = &bucket{tokens: l.burst, last: now}
		l.buckets[key] = b
	}
	b.tokens = min(l.burst, b.tokens+float64(now.Sub(b.last))/float64(l.every))
	b.last = now
	if b.tokens >= 1 {
		b.tokens--
		return true, 0
	}
	return false, time.Duration((1 - b.tokens) * float64(l.every))
}

// Limit applies the limiter per client address, answering 429 with Retry-After.
func (l *Limiter) Limit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ok, wait := l.Allow(ClientIP(r)); !ok {
			tooMany(w, r, wait)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func tooMany(w http.ResponseWriter, r *http.Request, wait time.Duration) {
	w.Header().Set("Retry-After", strconv.Itoa(int(wait.Seconds())+1))
	Fail(w, r, Errorf(http.StatusTooManyRequests, "rate_limited", "too many requests, try again shortly"))
}
