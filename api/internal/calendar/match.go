package calendar

import "time"

// weekend is one race weekend as a schedule lists it.
type weekend struct {
	Round     int
	Name      string
	CircuitID string
	RaceDate  time.Time
	Sessions  []Session
}

// stored is a weekend already in the calendar.
type stored struct {
	ID        int64
	Round     *int
	CircuitID string
	RaceDate  time.Time
}

// matchDays: a weekend moved by up to this many days is the same weekend.
const matchDays = 21

// match pairs each schedule weekend with the stored weekend it is (index into stored, or
// -1 when new): the same circuit on the same date, else the same circuit and round, else
// the same circuit within three weeks (the nearest). A circuit can hold two weekends in a
// season (2020: Silverstone, the Red Bull Ring, Bahrain), hence the order.
func match(sched []weekend, have []stored) []int {
	out := make([]int, len(sched))
	used := make([]bool, len(have))
	for i := range out {
		out[i] = -1
	}
	pass := func(ok func(w weekend, s stored) bool) {
		for i, w := range sched {
			if out[i] >= 0 {
				continue
			}
			for j, s := range have {
				if !used[j] && s.CircuitID == w.CircuitID && ok(w, s) {
					out[i], used[j] = j, true
					break
				}
			}
		}
	}
	pass(func(w weekend, s stored) bool { return s.RaceDate.Equal(w.RaceDate) })
	pass(func(w weekend, s stored) bool { return s.Round != nil && *s.Round == w.Round })
	for i, w := range sched {
		if out[i] >= 0 {
			continue
		}
		best, gap := -1, time.Duration(matchDays*24+1)*time.Hour
		for j, s := range have {
			d := s.RaceDate.Sub(w.RaceDate).Abs()
			if !used[j] && s.CircuitID == w.CircuitID && d < gap {
				best, gap = j, d
			}
		}
		if best >= 0 {
			out[i], used[best] = best, true
		}
	}
	return out
}
