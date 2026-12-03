// Package migrations holds the SQL migrations of the schemas the API owns (app, and
// later ops and forecast). Files are applied in name order, each once.
package migrations

import "embed"

//go:embed *.sql
var Files embed.FS
