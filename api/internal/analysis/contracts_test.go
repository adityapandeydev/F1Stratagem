package analysis

import (
	"bytes"
	"flag"
	"os"
	"path/filepath"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/contract"
)

var update = flag.Bool("update", false, "rewrite the analysis contracts in contracts/api/v1 from the Go types")

// TestContractsMatchTheCode fails when a schema in contracts/api/v1 differs from the
// Go type it describes. Run `go test ./internal/analysis -run Contracts -update` after
// changing a response type, and review the diff.
func TestContractsMatchTheCode(t *testing.T) {
	dir := filepath.Join("..", "..", "..", "contracts", "api", "v1")
	if *update {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for name, v := range Contracts {
		want := contract.JSON(contract.Schema(name, v))
		path := filepath.Join(dir, name+".schema.json")
		if *update {
			if err := os.WriteFile(path, want, 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		got, err := os.ReadFile(path)
		if err != nil {
			t.Errorf("%s: %v (run with -update)", name, err)
			continue
		}
		if !bytes.Equal(bytes.ReplaceAll(got, []byte("\r\n"), []byte("\n")), want) {
			t.Errorf("%s: contract differs from the Go type (run with -update and review the diff)", path)
		}
	}
}
