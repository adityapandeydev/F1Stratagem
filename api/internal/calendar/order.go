package calendar

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// Slot is one weekend of a fan calendar: the circuit that races on it every year, or the two or three that take turns
// (the first in Year 1, the second in Year 2, ...). Weekend 0: it has no weekend yet.
type Slot struct {
	Circuits []string `json:"circuits"`
	Weekend  int      `json:"weekend"`
}

// OrderRequest asks for the shortest season that keeps every rule. With every slot on a weekend and all races of the season
// there, the slots may move to any weekend; with fewer races than the season will have, they change places among the
// weekends in use; with some slots not on a weekend yet, those get one and the others stay where they are.
type OrderRequest struct {
	Slots []Slot `json:"slots"`
	// the races the season will have
	Races int `json:"races"`
}

// OrderResponse is the season found. Distances are kilometres a season, the mean of the years until the turns repeat.
type OrderResponse struct {
	Slots   []Slot  `json:"slots"`
	TotalKm float64 `json:"total_km"`
	// the season as it was sent (null: a slot had no weekend, or it broke a rule)
	WasKm *float64 `json:"was_km"`
	// no shorter season keeps every rule
	Proved bool `json:"proved"`
	// why no season was found
	None *string `json:"none"`
}

// orderProblems: what stops a set of slots from being ordered.
func orderProblems(req OrderRequest, venues map[string]*Venue) error {
	bad := func(format string, a ...any) error {
		return web.Errorf(http.StatusUnprocessableEntity, "invalid_calendar", format, a...)
	}
	if len(req.Slots) < 2 || len(req.Slots) > MaxRacesPerSeason || req.Races < len(req.Slots) || req.Races > MaxRacesPerSeason {
		return bad("an order needs 2 to %d races", MaxRacesPerSeason)
	}
	seen, week := map[string]bool{}, map[int]bool{}
	for _, s := range req.Slots {
		if len(s.Circuits) < 1 || len(s.Circuits) > MaxRotation {
			return bad("a weekend holds one to %d circuits", MaxRotation)
		}
		if s.Weekend < 0 || s.Weekend > Weekends || (s.Weekend > 0 && week[s.Weekend]) {
			return bad("weekend %d is outside the season or used twice", s.Weekend)
		}
		week[s.Weekend] = true
		for _, id := range s.Circuits {
			v, ok := venues[id]
			if !ok {
				return bad("%s is not a venue", id)
			}
			if seen[id] {
				return bad("%s is chosen twice: a venue appears once in a calendar", v.Name)
			}
			if v.Unavailable != nil {
				return bad("%s: %s", v.Name, *v.Unavailable)
			}
			seen[id] = true
		}
	}
	return nil
}

// slotProblem: the slots as the venues of one season to order. The distance between two slots is the mean over the years
// until their turns repeat; a weekend is blocked to a slot when the climate blocks it for any of its circuits.
func slotProblem(slots []Slot, venues map[string]*Venue, legs func(a, b string) float64) problem {
	n := len(slots)
	p := newProblem(make([][2]float64, n), func(i, weekend int) bool {
		return slices.ContainsFunc(slots[i].Circuits, func(id string) bool {
			c := venues[id].weekendClimate(weekend)
			return c != nil && c.Status == "blocked"
		})
	})
	for i := range slots {
		for j := range slots {
			p.dist[i][j] = meanLeg(slots[i].Circuits, slots[j].Circuits, legs)
		}
	}
	return p
}

// meanLeg: the distance from one weekend's circuit to another's, the mean of the years until both turns repeat.
func meanLeg(a, b []string, legs func(a, b string) float64) float64 {
	years := len(a) / gcd(len(a), len(b)) * len(b)
	t := 0.0
	for y := range years {
		t += legs(a[y%len(a)], b[y%len(b)])
	}
	return t / float64(years)
}

func (p *problem) length(order []int) float64 {
	t := 0.0
	for i := 1; i < len(order); i++ {
		t += p.dist[order[i-1]][order[i]]
	}
	return t
}

// allowed: some weekends for this order keep every rule.
func (p *problem) allowed(order []int) bool {
	var l layer
	for _, v := range order {
		var ok bool
		if l, ok = p.next(l, v); !ok {
			return false
		}
	}
	return done(l)
}

// polish shortens an order as long as turning a part of it round, or moving up to three races elsewhere, makes it shorter and
// still keeps every rule: the search runs out of time on long seasons, and this finds what it had no time for.
func (p *problem) polish(order []int, until time.Time) []int {
	n := len(order)
	cur, km := slices.Clone(order), p.length(order)
	for better := true; better && time.Now().Before(until); {
		better = false
		try := func(o []int) {
			if l := p.length(o); l < km-1e-6 && p.allowed(o) {
				cur, km, better = o, l, true
			}
		}
		for i := 0; i < n; i++ {
			for j := i + 1; j < n; j++ {
				o := slices.Clone(cur)
				slices.Reverse(o[i : j+1])
				try(o)
			}
		}
		for size := 1; size <= 3; size++ {
			for i := 0; i+size <= n; i++ {
				for at := 0; at <= n-size; at++ {
					if at == i {
						continue
					}
					part := slices.Clone(cur[i : i+size])
					rest := slices.Delete(slices.Clone(cur), i, i+size)
					try(slices.Insert(slices.Clone(rest), at, part...))
					slices.Reverse(part)
					try(slices.Insert(rest, at, part...))
				}
			}
		}
	}
	return cur
}

// turns: every order in which a weekend's circuits can take turns.
func turns(c []string) [][]string {
	if len(c) < 2 {
		return [][]string{c}
	}
	var out [][]string
	for i := range c {
		rest := slices.Delete(slices.Clone(c), i, i+1)
		for _, t := range turns(rest) {
			out = append(out, append([]string{c[i]}, t...))
		}
	}
	return out
}

// bestTurns: for a fixed order of the slots, who races first on each shared weekend so that all years together travel least
// (exact: each choice only touches its two neighbours). Equal travel keeps the order given.
func bestTurns(slots []Slot, legs func(a, b string) float64) []Slot {
	n := len(slots)
	all := make([][][]string, n)
	cost, from := make([][]float64, n), make([][]int, n)
	for i, s := range slots {
		all[i] = turns(s.Circuits)
		cost[i], from[i] = make([]float64, len(all[i])), make([]int, len(all[i]))
		if i == 0 {
			continue
		}
		for k, c := range all[i] {
			cost[i][k] = math.Inf(1)
			for j, b := range all[i-1] {
				if t := cost[i-1][j] + meanLeg(b, c, legs); t < cost[i][k]-1e-6 {
					cost[i][k], from[i][k] = t, j
				}
			}
		}
	}
	k := 0
	for j, c := range cost[n-1] {
		if c < cost[n-1][k]-1e-6 {
			k = j
		}
	}
	out := slices.Clone(slots)
	for i := n - 1; i >= 0; i-- {
		out[i].Circuits, k = all[i][k], from[i][k]
	}
	return out
}

// Order finds the shortest season of a set of slots (see OrderRequest).
func (c *Calendar) Order(ctx context.Context, req OrderRequest, now time.Time) (OrderResponse, error) {
	out := OrderResponse{Slots: []Slot{}}
	vs, err := c.Venues(ctx, now)
	if err != nil {
		return out, err
	}
	venues := map[string]*Venue{}
	for i := range vs.Venues {
		venues[vs.Venues[i].ID] = &vs.Venues[i]
	}
	if err := orderProblems(req, venues); err != nil {
		return out, err
	}
	// in one fixed order, so the same slots always get the same season
	slots := slices.Clone(req.Slots)
	slices.SortFunc(slots, func(a, b Slot) int { return strings.Compare(a.Circuits[0], b.Circuits[0]) })
	return c.kept(ctx, fmt.Sprint(req.Races, slots), func() OrderResponse { return orderSlots(ctx, slots, req.Races, venues) })
}

func orderSlots(ctx context.Context, slots []Slot, races int, venues map[string]*Venue) OrderResponse {
	out := OrderResponse{Slots: []Slot{}}
	legs := func(a, b string) float64 {
		return km(*venues[a].Latitude, *venues[a].Longitude, *venues[b].Latitude, *venues[b].Longitude)
	}
	placed, shared := []int{}, false
	for _, s := range slots {
		if s.Weekend > 0 {
			placed = append(placed, s.Weekend)
		}
		shared = shared || len(s.Circuits) > 1
	}
	slices.Sort(placed)
	complete, whole := len(placed) == len(slots), len(slots) == races
	// limits: what the kind of request adds to the rules (slots by their place in `slots`, which never changes)
	limits := func(p *problem) {
		switch {
		case complete && !whole:
			p.only = placed
		case !complete:
			for i, s := range slots {
				for w := range p.blocked[i] {
					p.blocked[i][w] = p.blocked[i][w] || (s.Weekend == 0 && slices.Contains(placed, w+1)) || (s.Weekend > 0 && s.Weekend != w+1)
				}
			}
		}
	}
	// the season as it came, when it keeps every rule
	var was []int
	p := slotProblem(slots, venues, legs)
	limits(&p)
	if complete {
		for i := range slots {
			was = append(was, i)
		}
		slices.SortFunc(was, func(a, b int) int { return slots[a].Weekend - slots[b].Weekend })
		if p.onWeekends(was, placed) {
			t := math.Round(p.length(was))
			out.WasKm = &t
		} else {
			was = nil
		}
	}
	cur, best := slots, math.Inf(1)
	var order []int
	var found []Slot
	for range 3 {
		r := p.search(ctx, searchLimit)
		if ctx.Err() != nil {
			return out
		}
		if r.Feasible {
			order = p.polish(r.Order, time.Now().Add(searchLimit/4))
		} else if order == nil && was != nil {
			order = p.polish(was, time.Now().Add(searchLimit/4))
		}
		if order == nil {
			why := "no order was found in the time the search may take: move a race, or take one off, and try again"
			if r.Proved {
				why = "no order of these circuits keeps every rule: the weekends the climate and the other races leave open are too few"
			}
			out.None = &why
			return out
		}
		out.Proved = r.Proved && !shared
		if was != nil && p.length(was) <= p.length(order)+0.5 {
			order = was
		}
		// who races first on a shared weekend, for this order; a better answer can make another order the shortest
		row := make([]Slot, len(order))
		for i, v := range order {
			row[i] = cur[v]
		}
		row = bestTurns(row, legs)
		t := 0.0
		for i := 1; i < len(row); i++ {
			t += meanLeg(row[i-1].Circuits, row[i].Circuits, legs)
		}
		if t >= best-0.5 {
			break
		}
		best = t
		weekends := placed
		if !complete || !p.onWeekends(order, placed) {
			weekends = p.weeks(order)
		}
		for i := range row {
			row[i].Weekend = weekends[i]
		}
		found = row
		if !shared {
			break
		}
		cur = slices.Clone(cur)
		for i, v := range order {
			cur[v].Circuits = row[i].Circuits
		}
		p = slotProblem(cur, venues, legs)
		limits(&p)
	}
	out.Slots, out.TotalKm = found, math.Round(best)
	return out
}

// onWeekends: the order keeps every rule on exactly these weekends (from 1, in order).
func (p *problem) onWeekends(order, weekends []int) bool {
	if len(weekends) != len(order) {
		return false
	}
	run, brk := 1, p.only != nil
	for i, w := range weekends {
		if p.blocked[order[i]][w-1] {
			return false
		}
		if i == 0 {
			continue
		}
		switch gap := w - weekends[i-1]; {
		case gap == 1:
			if run++; run > MaxInARow && p.only == nil {
				return false
			}
		case run >= MaxInARow && gap-1 < RestAfterTriple && p.only == nil:
			return false
		default:
			brk, run = brk || p.brk[weekends[i-1]-1][w-1], 1
		}
	}
	return brk
}

const (
	// searchLimit: the time one route search may take
	searchLimit = 2 * time.Second
	// searchesAtOnce: the searches running at the same time for all visitors; more wait their turn
	searchesAtOnce = 3
	// searchBurst and searchEvery: the new searches one address may start at once, then one every so often. Asking for a
	// season that was searched before is not counted.
	searchBurst = 60
	searchEvery = 2 * time.Second
	// searchCacheSize: the seasons kept, so that asking again is instant; the cache is emptied when full
	searchCacheSize = 2000
)

// addressKey carries the visitor's address to the route search.
type addressKey struct{}

// kept: the season for a key, searched once. A search that found none is not kept, nor one the visitor left.
func (c *Calendar) kept(ctx context.Context, key string, search func() OrderResponse) (OrderResponse, error) {
	c.smu.Lock()
	r, ok := c.searches[key]
	c.smu.Unlock()
	if ok {
		return r, nil
	}
	if address, ok := ctx.Value(addressKey{}).(string); ok {
		if ok, wait := c.perAddress.Allow(address); !ok {
			return r, web.Errorf(http.StatusTooManyRequests, "rate_limited", "too many new routes in a short time: try again in %d seconds", int(wait.Seconds())+1)
		}
	}
	select {
	case c.searching <- struct{}{}:
		defer func() { <-c.searching }()
	case <-ctx.Done():
		return r, ctx.Err()
	}
	r = search()
	if ctx.Err() != nil {
		return r, ctx.Err()
	}
	if r.None != nil {
		return r, nil
	}
	c.smu.Lock()
	if c.searches == nil || len(c.searches) >= searchCacheSize {
		c.searches = map[string]OrderResponse{}
	}
	c.searches[key] = r
	c.smu.Unlock()
	return r, nil
}

func (c *Calendar) orderRoute(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/calendar/order", func(w http.ResponseWriter, r *http.Request) {
		var req OrderRequest
		if err := web.DecodeLimit(w, r, &req, 64<<10); err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := c.Order(context.WithValue(r.Context(), addressKey{}, web.ClientIP(r)), req, time.Now().UTC())
		if r.Context().Err() != nil {
			return // the visitor left
		}
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, out)
	})
}
