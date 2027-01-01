package analysis

import (
	"reflect"
	"testing"
)

// a qualifying of n cars with the times of each part (0: none), in the order of the places.
func qualifying(season, round int, times ...[3]int) []tenthRow {
	rows := make([]tenthRow, len(times))
	for i, t := range times {
		rows[i] = tenthRow{season: season, round: round}
		rows[i].Driver.ID, rows[i].Place = string(rune('a'+i)), i+1
		for k := range t {
			if t[k] > 0 {
				rows[i].q[k] = &t[k]
			}
		}
	}
	return rows
}

func TestTenthKnockout(t *testing.T) {
	var times [][3]int
	for i := range 20 {
		q := [3]int{90000 + 200*i}
		if i < 15 {
			q[1] = 89000 + 200*i
		}
		if i < 10 {
			q[2] = 88000 + 200*i
		}
		times = append(times, q)
	}
	times[1][2] = 88060                       // a hundredth and more behind pole: a tenth is pole
	times[11][1], times[10][1] = 90840, 90835 // 11th and 12th 35 and 40 ms behind the last car that went through
	times[9][1] = 90800                       //
	times[15][0], times[14][0] = 93050, 93000 // the first car out in the first part
	rows := qualifying(2024, 1, times...)
	if cut := weigh(rows); cut != [2]int{10, 15} {
		t.Fatalf("through %v", cut)
	}
	for _, c := range []struct {
		place, to, part int
		next            bool
	}{{1, 1, 3, false}, {2, 1, 3, false}, {5, 5, 3, false}, {11, 10, 2, true}, {12, 10, 2, true}, {13, 13, 2, false}, {16, 15, 1, true}, {17, 17, 1, false}} {
		r := rows[c.place-1]
		if r.To == nil || *r.To != c.to || r.Part != c.part || r.Next != c.next {
			t.Errorf("place %d: to %v part %d next %v", c.place, r.To, r.Part, r.Next)
		}
	}
	if !reflect.DeepEqual(rows[11].Past, []string{"k"}) {
		t.Errorf("past %v", rows[11].Past)
	}
}

func TestIntoSecond(t *testing.T) {
	for _, c := range [][3]int{{2006, 1, 16}, {2008, 4, 16}, {2008, 5, 15}, {2009, 1, 15}, {2012, 9, 17}, {2014, 16, 16}, {2014, 18, 14}, {2014, 19, 13}, {2015, 1, 15}, {2016, 2, 16}, {2025, 24, 15}, {2026, 1, 16}} {
		if got := intoSecond(c[0], c[1]); got != c[2] {
			t.Errorf("%d round %d: %d, not %d", c[0], c[1], got, c[2])
		}
	}
}

func TestTenthSpecial(t *testing.T) {
	// the last part never ran: the middle one decided the front too
	rows := qualifying(2015, 16, [3]int{90000, 89000}, [3]int{90100, 89050}, [3]int{90200})
	weigh(rows)
	if rows[1].Part != 2 || *rows[1].To != 1 || rows[1].Next {
		t.Errorf("no last part: %+v", rows[1].TenthCar)
	}
	// a place without a time, and one put back behind it after a time in the last part
	rows = qualifying(2007, 1, append(make([][3]int, 0), [3]int{90000, 89000, 88000}, [3]int{90100, 89100})...)
	rows[0].Place, rows[1].Place = 1, 2
	put := qualifying(2007, 1, [3]int{90000, 89000, 88500})[0]
	put.Place, put.Driver.ID = 22, "z"
	rows = append(rows, put)
	weigh(rows)
	if rows[1].To != nil || rows[2].To != nil {
		t.Error("no time in the part that decided the place, or put back: nothing to count")
	}
	// one part only, everybody against everybody
	rows = qualifying(2003, 1, [3]int{80000}, [3]int{80050}, [3]int{80090}, [3]int{80300})
	weigh(rows)
	if *rows[2].To != 1 || rows[2].Part != 0 || *rows[3].To != 4 {
		t.Errorf("%+v", rows[2].TenthCar)
	}
	text := "1:17.345"
	if got := lapMS(&text); got == nil || *got != 77345 {
		t.Errorf("time %v", got)
	}
}
