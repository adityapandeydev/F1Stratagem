package calendar

import (
	"cmp"
	"context"
	"maps"
	"math"
	"slices"
	"sort"
	"time"
)

// problem is one season line to order: venues, the distances between them, which venue-weekends the climate blocks, and
// which weekends are in July or August (the summer break). Weeks are counted from 0 here: week k is weekend k+1.
type problem struct {
	dist    [][]float64
	blocked [][]bool
	summer  []bool
	// brk[a][b]: the free weeks strictly between race weeks a and b hold the summer break
	brk [][]bool
	// more[w][r][s]: the most races that can still follow a race in week w ending a run of r with summer-break state s,
	// such that the season still gets its summer break (-1: none can finish it); climate blocks ignored
	more [][4][2]int
	// only: the race weekends of the season (from 1, in order) when the races may just change places among them; the rules on
	// how weekends follow each other then do not come into it
	only []int
}

// blocked(v, w): the climate blocks venue v on weekend w (1 to Weekends).
func newProblem(coords [][2]float64, blocked func(v, weekend int) bool) problem {
	var p problem
	n := len(coords)
	p.dist = make([][]float64, n)
	for i := range coords {
		p.dist[i] = make([]float64, n)
		for j := range coords {
			p.dist[i][j] = km(coords[i][0], coords[i][1], coords[j][0], coords[j][1])
		}
	}
	p.blocked = make([][]bool, n)
	for v := range coords {
		p.blocked[v] = make([]bool, Weekends)
		for k := range p.blocked[v] {
			p.blocked[v][k] = blocked(v, k+1)
		}
	}
	p.summer = make([]bool, Weekends)
	for k := range p.summer {
		m := weekendSunday(k + 1).Month()
		p.summer[k] = m == time.July || m == time.August
	}
	const W = Weekends
	p.brk = make([][]bool, W)
	for a := range p.brk {
		p.brk[a] = make([]bool, W)
		for b := a + 1; b < W; b++ {
			p.brk[a][b] = p.breakBetween(a, b)
		}
	}
	p.more = make([][4][2]int, W)
	for w := W - 1; w >= 0; w-- {
		for r := 1; r <= MaxInARow; r++ {
			for s := 0; s < 2; s++ {
				best := -1
				if s == 1 {
					best = 0
				}
				if r < MaxInARow && w+1 < W && p.more[w+1][r+1][s] >= 0 {
					best = max(best, 1+p.more[w+1][r+1][s])
				}
				rest := RestAfterOther
				if r == MaxInARow {
					rest = RestAfterTriple
				}
				for b := w + 1 + rest; b < W; b++ {
					s2 := s
					if p.brk[w][b] {
						s2 = 1
					}
					if p.more[b][1][s2] >= 0 {
						best = max(best, 1+p.more[b][1][s2])
					}
				}
				p.more[w][r][s] = best
			}
		}
	}
	return p
}

// lastOpen[v]: the last season week the climate leaves open to venue v (-1: none).
func (p *problem) lastOpen(v int) int {
	for b := Weekends - 1; b >= 0; b-- {
		if !p.blocked[v][b] {
			return b
		}
	}
	return -1
}

// deadlinesKept: after the layer's earliest race week, the unplaced venues still fit before their last open weeks (sorted
// by that week, the i-th must have at least i weeks left).
func (p *problem) deadlinesKept(l layer, last []int, used []bool) bool {
	first := -1
	for w := range l {
		for r := 1; r <= MaxInARow && first < 0; r++ {
			if l[w][r][0] || l[w][r][1] {
				first = w
			}
		}
		if first >= 0 {
			break
		}
	}
	var d []int
	for v, u := range used {
		if !u {
			d = append(d, last[v])
		}
	}
	sort.Ints(d)
	for i, x := range d {
		if x-first < i+1 {
			return false
		}
	}
	return true
}

// fits: some state of the layer can still take n more races.
func (p *problem) fits(l layer, n int) bool {
	if p.only != nil {
		return true
	}
	for w := range l {
		for r := 1; r <= MaxInARow; r++ {
			for s := 0; s < 2; s++ {
				if l[w][r][s] && p.more[w][r][s] >= n {
					return true
				}
			}
		}
	}
	return false
}

// layer: the reachable states after placing some venues: [week][run 1..3][summer break done].
type layer [][4][2]bool

// breakBetween: the free weekends strictly between race weeks a and b hold SummerBreakWeekends consecutive July-August ones.
func (p *problem) breakBetween(a, b int) bool {
	run := 0
	for k := a + 1; k < b; k++ {
		if p.summer[k] {
			run++
			if run >= SummerBreakWeekends {
				return true
			}
		} else {
			run = 0
		}
	}
	return false
}

// next: the states after the next race is at venue v. A race on the week after the last continues the run (at most
// MaxInARow); otherwise it starts a new run after at least RestAfterOther free weekends (RestAfterTriple after a triple).
func (p *problem) next(l layer, v int) (layer, bool) {
	const W = Weekends
	out := make(layer, W)
	any := false
	if p.only != nil {
		at := 0
		for i, w := range p.only[:len(p.only)-1] {
			if l != nil && l[w-1][1][1] {
				at = i + 1
			}
		}
		if p.blocked[v][p.only[at]-1] {
			return out, false
		}
		out[p.only[at]-1][1][1] = true
		return out, true
	}
	if l == nil {
		for b := 0; b < W; b++ {
			if !p.blocked[v][b] {
				out[b][1][0], any = true, true
			}
		}
		return out, any
	}
	for a := 0; a < W; a++ {
		for r := 1; r <= MaxInARow; r++ {
			for s := 0; s < 2; s++ {
				if !l[a][r][s] {
					continue
				}
				if r < MaxInARow && a+1 < W && !p.blocked[v][a+1] {
					out[a+1][r+1][s], any = true, true
				}
				rest := RestAfterOther
				if r == MaxInARow {
					rest = RestAfterTriple
				}
				for b := a + 1 + rest; b < W; b++ {
					if p.blocked[v][b] {
						continue
					}
					s2 := s
					if s2 == 0 && p.brk[a][b] {
						s2 = 1
					}
					out[b][1][s2], any = true, true
				}
			}
		}
	}
	return out, any
}

func done(l layer) bool {
	for a := range l {
		for r := 1; r <= MaxInARow; r++ {
			if l[a][r][1] {
				return true
			}
		}
	}
	return false
}

// mst: the length of a minimum spanning tree over the given venues (Prim).
func (p *problem) mst(nodes []int) float64 {
	if len(nodes) < 2 {
		return 0
	}
	best := make([]float64, len(nodes))
	in := make([]bool, len(nodes))
	for i := range best {
		best[i] = math.Inf(1)
	}
	best[0] = 0
	total := 0.0
	for range nodes {
		k := -1
		for i := range nodes {
			if !in[i] && (k < 0 || best[i] < best[k]) {
				k = i
			}
		}
		in[k] = true
		total += best[k]
		for i := range nodes {
			if !in[i] && p.dist[nodes[k]][nodes[i]] < best[i] {
				best[i] = p.dist[nodes[k]][nodes[i]]
			}
		}
	}
	return total
}

// route is the result of a search: the order (indices of the venues given), each race's weekend, the travel, and whether
// the search proved it the shortest feasible order (false when stopped by the time limit; Bound is then the most the
// shortest can be below it).
type route struct {
	Order    []int
	Weekends []int
	Km       float64
	Proved   bool
	Bound    float64
	Feasible bool
}

// timedOut: the time ran out before any order was found, which says nothing about whether one exists.
func (r route) timedOut() bool { return !r.Feasible && !r.Proved }

// search: the shortest feasible order of all venues by branch and bound (depth first, nearest venues first; a partial
// route is dropped when its travel plus a minimum spanning tree of the rest and the cheapest link to it cannot beat the
// best found, or when no valid week is left for it). It stops at the time limit or when ctx ends.
func (p *problem) search(ctx context.Context, limit time.Duration) route {
	n := len(p.dist)
	best := route{Km: math.Inf(1)}
	deadline := time.Now().Add(limit)
	stopped := false
	used := make([]bool, n)
	order := make([]int, 0, n)
	last := make([]int, n)
	for v := range last {
		last[v] = p.lastOpen(v)
	}
	var nodes int
	var dfs func(cost float64, l layer)
	dfs = func(cost float64, l layer) {
		if stopped {
			return
		}
		nodes++
		if nodes&1023 == 1 && (time.Now().After(deadline) || ctx.Err() != nil) {
			stopped = true
			return
		}
		if len(order) == n {
			if done(l) && cost < best.Km {
				best.Km, best.Order, best.Feasible = cost, append([]int(nil), order...), true
			}
			return
		}
		rest := make([]int, 0, n)
		for v := 0; v < n; v++ {
			if !used[v] {
				rest = append(rest, v)
			}
		}
		bound := p.mst(rest)
		if len(order) > 0 {
			last := order[len(order)-1]
			link := math.Inf(1)
			for _, v := range rest {
				link = math.Min(link, p.dist[last][v])
			}
			bound += link
		}
		if cost+bound >= best.Km-1e-9 {
			return
		}
		cand := append([]int(nil), rest...)
		if len(order) > 0 {
			last := order[len(order)-1]
			sort.Slice(cand, func(i, j int) bool { return p.dist[last][cand[i]] < p.dist[last][cand[j]] })
		}
		for _, v := range cand {
			nl, ok := p.next(l, v)
			if !ok || !p.fits(nl, n-len(order)-1) {
				continue
			}
			used[v] = true
			kept := p.deadlinesKept(nl, last, used)
			used[v] = false
			if !kept {
				continue
			}
			add := 0.0
			if len(order) > 0 {
				add = p.dist[order[len(order)-1]][v]
			}
			used[v] = true
			order = append(order, v)
			dfs(cost+add, nl)
			order = order[:len(order)-1]
			used[v] = false
		}
	}
	dfs(0, nil)
	best.Proved = !stopped
	if !best.Feasible {
		return best
	}
	if stopped {
		all := make([]int, n)
		for i := range all {
			all[i] = i
		}
		best.Bound = math.Max(0, best.Km-p.mst(all))
	}
	best.Weekends = p.weeks(best.Order)
	return best
}

// weeks: the race weekends (1 to Weekends) of an order, spread as evenly as the rules allow (least squared difference between each gap and
// the even gap), found by dynamic programming over the same states. States are taken in order, so that of equally even
// spreads the same one is always chosen.
func (p *problem) weeks(order []int) []int {
	const W = Weekends
	n := len(order)
	even := float64(W-1) / float64(max(1, n-1))
	type key struct{ w, r, s int }
	inf := math.Inf(1)
	inOrder := func(m map[key]float64) []key {
		return slices.SortedFunc(maps.Keys(m), func(a, b key) int {
			return cmp.Or(cmp.Compare(a.w, b.w), cmp.Compare(a.r, b.r), cmp.Compare(a.s, b.s))
		})
	}
	cost := make([]map[key]float64, n)
	from := make([]map[key]key, n)
	cost[0], from[0] = map[key]float64{}, map[key]key{}
	for b := 0; b < W; b++ {
		if !p.blocked[order[0]][b] {
			cost[0][key{b, 1, 0}] = 0
		}
	}
	for i := 1; i < n; i++ {
		cost[i], from[i] = map[key]float64{}, map[key]key{}
		v := order[i]
		for _, k := range inOrder(cost[i-1]) {
			c := cost[i-1][k]
			try := func(b, r, s int) {
				if p.blocked[v][b] {
					return
				}
				g := float64(b-k.w) - even
				nk := key{b, r, s}
				if old, ok := cost[i][nk]; !ok || c+g*g < old {
					cost[i][nk], from[i][nk] = c+g*g, k
				}
			}
			if k.r < MaxInARow && k.w+1 < W {
				try(k.w+1, k.r+1, k.s)
			}
			rest := RestAfterOther
			if k.r == MaxInARow {
				rest = RestAfterTriple
			}
			for b := k.w + 1 + rest; b < W; b++ {
				s := k.s
				if s == 0 && p.brk[k.w][b] {
					s = 1
				}
				try(b, 1, s)
			}
		}
	}
	end, bc := key{}, inf
	for _, k := range inOrder(cost[n-1]) {
		if c := cost[n-1][k]; k.s == 1 && c < bc {
			end, bc = k, c
		}
	}
	if math.IsInf(bc, 1) {
		return nil
	}
	out := make([]int, n)
	for i := n - 1; i >= 0; i-- {
		out[i] = end.w + 1
		if i > 0 {
			end = from[i][end]
		}
	}
	return out
}
