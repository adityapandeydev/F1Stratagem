package analysis

import "testing"

func TestMedianRange80(t *testing.T) {
	seq := func(n int) []float64 {
		v := make([]float64, n)
		for i := range v {
			v[i] = float64(i + 1)
		}
		return v
	}
	// the binomial's 80 % places: 4 values 1-4 (87.5 %), 10 values 3-8 (89 %), 17 values 6-12 (86 %)
	for n, want := range map[int][2]float64{4: {1, 4}, 10: {3, 8}, 17: {6, 12}} {
		lo, hi := medianRange80(seq(n))
		if lo == nil || *lo != want[0] || *hi != want[1] {
			t.Errorf("%d values: %v %v, want %v", n, lo, hi, want)
		}
	}
	for n := range 4 {
		if lo, _ := medianRange80(seq(n)); lo != nil {
			t.Errorf("%d values must have no range", n)
		}
	}
}
