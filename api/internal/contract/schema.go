// Package contract derives JSON Schemas (draft 2020-12) from the API's Go response
// types, so the published contracts in contracts/ can never drift from the code: a test
// regenerates them and fails on any difference.
//
// Rules: a struct is an object with every json field required (fields tagged
// omitempty are optional) and no other properties; a pointer may also be null; slices
// are arrays; named structs go to $defs. Anonymous embedded structs are flattened, as
// encoding/json does.
package contract

import (
	"encoding/json"
	"reflect"
	"sort"
	"strings"
	"time"
)

// Schema returns the schema of v's type, titled title.
func Schema(title string, v any) map[string]any {
	g := &gen{defs: map[string]any{}}
	root := g.of(reflect.TypeOf(v))
	out := map[string]any{
		"$schema": "https://json-schema.org/draft/2020-12/schema",
		"title":   title,
	}
	for k, val := range root {
		out[k] = val
	}
	if len(g.defs) > 0 {
		out["$defs"] = g.defs
	}
	return out
}

// JSON renders a schema with sorted keys and a trailing newline.
func JSON(schema map[string]any) []byte {
	b, _ := json.MarshalIndent(schema, "", "  ")
	return append(b, '\n')
}

type gen struct{ defs map[string]any }

var timeType = reflect.TypeOf(time.Time{})

func (g *gen) of(t reflect.Type) map[string]any {
	switch {
	case t == timeType:
		return map[string]any{"type": "string", "format": "date-time"}
	case t.Kind() == reflect.Pointer:
		inner := g.of(t.Elem())
		if typ, ok := inner["type"].(string); ok && len(inner) == 1 {
			return map[string]any{"type": []string{typ, "null"}}
		}
		return map[string]any{"anyOf": []any{inner, map[string]any{"type": "null"}}}
	}
	switch t.Kind() {
	case reflect.String:
		return map[string]any{"type": "string"}
	case reflect.Bool:
		return map[string]any{"type": "boolean"}
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return map[string]any{"type": "integer"}
	case reflect.Float32, reflect.Float64:
		return map[string]any{"type": "number"}
	case reflect.Slice, reflect.Array:
		return map[string]any{"type": "array", "items": g.of(t.Elem())}
	case reflect.Map:
		return map[string]any{"type": "object", "additionalProperties": g.of(t.Elem())}
	case reflect.Struct:
		if t.Name() == "" {
			return g.object(t)
		}
		if _, ok := g.defs[t.Name()]; !ok {
			g.defs[t.Name()] = nil // reserve against recursion
			g.defs[t.Name()] = g.object(t)
		}
		return map[string]any{"$ref": "#/$defs/" + t.Name()}
	}
	panic("contract: unsupported type " + t.String())
}

func (g *gen) object(t reflect.Type) map[string]any {
	props := map[string]any{}
	required := []string{}
	g.fields(t, props, &required)
	sort.Strings(required)
	return map[string]any{"type": "object", "properties": props, "required": required, "additionalProperties": false}
}

func (g *gen) fields(t reflect.Type, props map[string]any, required *[]string) {
	for i := 0; i < t.NumField(); i++ {
		f := t.Field(i)
		tag := f.Tag.Get("json")
		if tag == "-" || (!f.IsExported() && !f.Anonymous) {
			continue
		}
		name, opts, _ := strings.Cut(tag, ",")
		if f.Anonymous && name == "" && f.Type.Kind() == reflect.Struct {
			g.fields(f.Type, props, required)
			continue
		}
		if name == "" {
			name = f.Name
		}
		props[name] = g.of(f.Type)
		if !strings.Contains(opts, "omitempty") {
			*required = append(*required, name)
		}
	}
}
