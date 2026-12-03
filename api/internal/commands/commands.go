// Package commands is the registry of service commands the backend may run. It is
// shared by the API (which validates requests and stores each job's rules) and the
// runner (which builds the program and arguments). Nothing outside this list can run,
// and arguments are checked against patterns and passed as an argument vector, never
// through a shell.
package commands

import (
	"fmt"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"
)

type Arg struct {
	Name     string `json:"name"`
	Help     string `json:"help"`
	Pattern  string `json:"pattern"`
	Required bool   `json:"required"`
	re       *regexp.Regexp
}

type Command struct {
	Name string `json:"name"`
	Help string `json:"help"`
	Args []Arg  `json:"args"`
	// Group: at most one running job per group ("" = no limit).
	Group       string        `json:"group"`
	MaxAttempts int           `json:"max_attempts"`
	RetryDelay  time.Duration `json:"-"`
	Timeout     time.Duration `json:"-"`
	// Argv builds the program and its arguments from validated args; root is the
	// repository root on the runner's machine.
	Argv func(root string, args map[string]string) []string `json:"-"`
	// Dir is the working directory, relative to root.
	Dir string `json:"-"`
	// Env is added to the runner's environment.
	Env []string `json:"-"`
	// Progress matches progress lines; its first two groups are done and total.
	Progress *regexp.Regexp `json:"-"`
}

type Registry struct {
	byName map[string]*Command
}

// New builds a registry; it panics on a malformed entry (a programming error).
func New(cmds ...Command) *Registry {
	r := &Registry{byName: map[string]*Command{}}
	for i := range cmds {
		c := cmds[i]
		if c.Name == "" || c.Argv == nil || c.Timeout <= 0 {
			panic("commands: incomplete entry " + c.Name)
		}
		if _, dup := r.byName[c.Name]; dup {
			panic("commands: duplicate " + c.Name)
		}
		if c.MaxAttempts < 1 {
			c.MaxAttempts = 1
		}
		if c.Args == nil {
			c.Args = []Arg{}
		}
		for j := range c.Args {
			c.Args[j].re = regexp.MustCompile("^(?:" + c.Args[j].Pattern + ")$")
		}
		r.byName[c.Name] = &c
	}
	return r
}

func (r *Registry) Get(name string) (*Command, bool) {
	c, ok := r.byName[name]
	return c, ok
}

// Names lists the commands, sorted.
func (r *Registry) Names() []string {
	out := make([]string, 0, len(r.byName))
	for n := range r.byName {
		out = append(out, n)
	}
	sort.Strings(out)
	return out
}

// List returns the commands, sorted by name.
func (r *Registry) List() []*Command {
	out := []*Command{}
	for _, n := range r.Names() {
		out = append(out, r.byName[n])
	}
	return out
}

// Validate checks args: only declared ones, required ones present, each matching its
// pattern in full.
func (c *Command) Validate(args map[string]string) error {
	known := map[string]*Arg{}
	for i := range c.Args {
		known[c.Args[i].Name] = &c.Args[i]
	}
	for k, v := range args {
		a, ok := known[k]
		if !ok {
			return fmt.Errorf("%s takes no argument %q", c.Name, k)
		}
		if len(v) > 200 || !a.re.MatchString(v) {
			return fmt.Errorf("argument %s: %q does not match %s", k, v, a.Pattern)
		}
	}
	for _, a := range c.Args {
		if _, ok := args[a.Name]; a.Required && !ok {
			return fmt.Errorf("argument %s is required", a.Name)
		}
	}
	return nil
}

// DedupeKey identifies identical requests: the command and its sorted arguments.
func (c *Command) DedupeKey(args map[string]string) string {
	keys := make([]string, 0, len(args))
	for k := range args {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	b.WriteString(c.Name)
	for _, k := range keys {
		fmt.Fprintf(&b, " %s=%s", k, args[k])
	}
	return b.String()
}

func exe(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

// analysisBin is the analysis service's release build.
func analysisBin(root string) string {
	return filepath.Join(root, "services", "analysis", "target", "release", exe("analysis"))
}

// Analysis are the analysis service's commands. Generate is safe to retry: it holds
// a lock, reconciles abandoned jobs and publishes in one transaction.
func Analysis() []Command {
	return []Command{
		{
			Name:        "analysis.generate",
			Help:        "Compute and publish every analysis output whose inputs or algorithm changed.",
			Args:        []Arg{{Name: "kind", Help: "only outputs of this kind (e.g. standings)", Pattern: `[a-z]+(\.[a-z]+)*`}},
			Group:       "analysis",
			MaxAttempts: 2,
			RetryDelay:  time.Minute,
			Timeout:     6 * time.Hour,
			Argv: func(root string, a map[string]string) []string {
				argv := []string{analysisBin(root), "generate"}
				if k, ok := a["kind"]; ok {
					argv = append(argv, "--kind", k)
				}
				return argv
			},
			Progress: regexp.MustCompile(`computed (\d+) of (\d+)`),
		},
		{
			Name:        "analysis.standings-check",
			Help:        "Compare every season's final standings with the results source's table; fails on an undocumented difference.",
			Group:       "analysis",
			MaxAttempts: 1,
			Timeout:     30 * time.Minute,
			Argv: func(root string, _ map[string]string) []string {
				return []string{analysisBin(root), "standings-check"}
			},
		},
	}
}

// Default is the registry the API and runner use.
func Default() *Registry { return New(Analysis()...) }
