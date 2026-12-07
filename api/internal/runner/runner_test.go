package runner

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestLongOutputLinePreservesUTF8AndFollowingLines(t *testing.T) {
	var lines []string
	sink := lineSink{add: func(line string) { lines = append(lines, line) }}
	sink.Write([]byte(strings.Repeat("a", 3999)))
	sink.Write([]byte("界" + strings.Repeat("b", 4000) + "\r\nnext"))
	sink.finish()
	if len(lines) != 2 || !utf8.ValidString(lines[0]) || lines[0] != strings.Repeat("a", 3999)+" …" || lines[1] != "next" {
		t.Fatal("truncated log line broke encoding or lost subsequent output")
	}
}
