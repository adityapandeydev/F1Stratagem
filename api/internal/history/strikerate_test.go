package history

import (
	"slices"
	"testing"
)

func strikeCareer(id string, starts int, wins ...int) StrikeCareer {
	return StrikeCareer{StrikeSide: StrikeSide{Person: RecordPerson{ID: id}, Starts: starts}, At: StrikeStarts{Wins: wins}}
}

func TestStrikeRankingCountsTheShareNotTheTotal(t *testing.T) {
	short := strikeCareer("short", 40, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)
	long := strikeCareer("long", 100, 10, 20, 30, 40, 50, 60, 70, 80, 90, 91, 92, 93)
	few := strikeCareer("two starts", 2, 1, 2)
	none, better := strikeCareer("none", 90), strikeCareer("none but podiums", 30)
	better.At.Podiums = []int{4}
	var ids []string
	for _, p := range strikeRanking([]StrikeCareer{long, few, none, better, short}, "wins") {
		ids = append(ids, p.ID)
		if p.Place != len(ids) {
			t.Errorf("%s has place %d, want %d", p.ID, p.Place, len(ids))
		}
	}
	if want := []string{"short", "long", "none but podiums", "none"}; !slices.Equal(ids, want) {
		t.Errorf("got %v, want %v", ids, want)
	}
}

func TestStrikeLeaders(t *testing.T) {
	got := strikeLeaders([]StrikeCareer{
		// won at the same start as d, and was there first
		strikeCareer("z", 1, 1),
		strikeCareer("d", 1, 1),
		strikeCareer("a", 6, 2, 3),
		// equals a at the fourth start: stands behind until a's career ends
		strikeCareer("b", 9, 3, 4),
		// equals them later than b did
		strikeCareer("c", 12, 5, 6, 11),
	}, "wins")
	if want := []StrikeLeader{{"z", 1, 1}, {"a", 2, 6}, {"b", 7, 9}, {"c", 10, 12}}; !slices.Equal(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}
