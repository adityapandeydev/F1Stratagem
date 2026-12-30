// Package commands is the registry of service commands the backend may run. It is
// shared by the API (which validates requests and stores each job's rules) and the
// runner (which builds the program and arguments). Nothing outside this list can run,
// and arguments are checked against patterns and passed as an argument vector, never
// through a shell.
package commands

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/aditya/f1stratagem/api/internal/sealed"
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
	Group       string `json:"group"`
	MaxAttempts int    `json:"max_attempts"`
	// Once: an exit status is final, only a job that was lost (its runner stopped) is tried again.
	Once bool `json:"-"`
	// Partial are exit statuses of a job that did a part and left the rest for later: it failed, and what follows starts all the same.
	Partial    []int         `json:"-"`
	RetryDelay time.Duration `json:"-"`
	Timeout    time.Duration `json:"-"`
	// Argv builds the program and its arguments from validated args; root is the
	// repository root on the runner's machine.
	Argv func(root string, args map[string]string) []string `json:"-"`
	// Dir is the working directory, relative to root.
	Dir string `json:"-"`
	// Env is added to the runner's environment.
	Env []string `json:"-"`
	// Progress matches progress lines; its first two groups are done and total.
	Progress *regexp.Regexp `json:"-"`
	// Check validates what patterns cannot (e.g. sealed events); nil = nothing more.
	Check func(args map[string]string) error `json:"-"`
	// Then are the jobs requested when a job of this command succeeds.
	Then []FollowUp `json:"then"`
}

// FollowUp is a job requested by a succeeded job.
type FollowUp struct {
	Command string            `json:"command"`
	Args    map[string]string `json:"args"`
	// Carry hands arguments of the job on: the follow-up's argument -> the job's, left out when the job has none.
	Carry map[string]string `json:"carry"`
	// First: it goes ahead of the jobs already waiting.
	First bool `json:"-"`
}

// Request is the follow-up's arguments after a job with these.
func (f FollowUp) Request(job map[string]string) map[string]string {
	args := map[string]string{}
	for k, v := range f.Args {
		args[k] = v
	}
	for to, from := range f.Carry {
		if v, ok := job[from]; ok {
			args[to] = v
		}
	}
	return args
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
		if c.Then == nil {
			c.Then = []FollowUp{}
		}
		r.byName[c.Name] = &c
	}
	for _, c := range r.byName {
		for _, f := range c.Then {
			next, ok := r.byName[f.Command]
			if !ok || !c.canFollow(f, next) {
				panic("commands: " + c.Name + " is followed by an invalid request for " + f.Command)
			}
		}
	}
	return r
}

// canFollow: every argument handed on exists on both sides, and the follow-up always gets those it needs.
func (c *Command) canFollow(f FollowUp, next *Command) bool {
	arg := func(cmd *Command, name string) *Arg {
		if i := slices.IndexFunc(cmd.Args, func(a Arg) bool { return a.Name == name }); i >= 0 {
			return &cmd.Args[i]
		}
		return nil
	}
	for name := range f.Args {
		if arg(next, name) == nil {
			return false
		}
	}
	for to, from := range f.Carry {
		if arg(next, to) == nil || arg(c, from) == nil {
			return false
		}
	}
	for _, a := range next.Args {
		_, fixed := f.Args[a.Name]
		carried := f.Carry[a.Name] != "" && arg(c, f.Carry[a.Name]).Required
		if a.Required && !fixed && !carried {
			return false
		}
	}
	return len(f.Carry) > 0 || next.Validate(f.Args) == nil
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
	if c.Check != nil {
		return c.Check(args)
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

// manageBin is the API's administration program (make api-build).
func manageBin(root string) string { return filepath.Join(root, "api", "bin", exe("manage")) }

// dataRoot is the data archive the commands work on: F1_DATA_ROOT, else the repository's.
func dataRoot(root string) string {
	if p := os.Getenv("F1_DATA_ROOT"); p != "" {
		return p
	}
	return filepath.Join(root, "data")
}

// analysisBin is the analysis service's release build.
func analysisBin(root string) string {
	return filepath.Join(root, "services", "analysis", "target", "release", exe("analysis"))
}

// GroupArchive is the group of every command that reads or writes the data archive:
// one at a time, so a reader never sees a download half-applied (the analysis reads
// results, sprint and qualifying tables and session files, which a download replaces
// one by one) and the archive keeps one writer.
const GroupArchive = "archive"

// Analysis are the analysis service's commands. Generate is safe to retry: it holds
// a lock, reconciles abandoned jobs and publishes in one transaction.
func Analysis() []Command {
	return []Command{
		{
			Name: "analysis.generate",
			Help: "Compute and publish every analysis output whose inputs or algorithm changed (local database; the cloud copy only when asked).",
			Args: []Arg{{Name: "kind", Help: "only outputs of this kind (e.g. standings)", Pattern: `[a-z]+(\.[a-z]+)*`},
				{Name: "only", Help: "results: only the outputs made from results and standings", Pattern: `results|all`},
				{Name: "cloud", Help: "also copy the database to the cloud after publishing (default no)", Pattern: `yes|no`}},
			Group:       GroupArchive,
			MaxAttempts: 2,
			RetryDelay:  time.Minute,
			Timeout:     6 * time.Hour,
			Argv: func(root string, a map[string]string) []string {
				argv := []string{analysisBin(root), "generate"}
				if k, ok := a["kind"]; ok {
					argv = append(argv, "--kind", k)
				}
				if a["only"] == "results" {
					for _, k := range []string{"results", "standings", "stats", "teammates.h2h"} {
						argv = append(argv, "--kind", k)
					}
				}
				if a["cloud"] != "yes" {
					argv = append(argv, "--no-cloud-sync")
				}
				return argv
			},
			Progress: regexp.MustCompile(`computed (\d+) of (\d+)`),
		},
		{
			Name:        "analysis.standings-check",
			Help:        "Compare every season's final standings with the results source's table; fails on an undocumented difference.",
			Group:       GroupArchive,
			MaxAttempts: 1,
			Timeout:     30 * time.Minute,
			Argv: func(root string, _ map[string]string) []string {
				return []string{analysisBin(root), "standings-check"}
			},
		},
		{
			Name:        "analysis.results-check",
			Help:        "Compare every race and sprint result with a second source; fails on a difference that is not settled.",
			Group:       GroupArchive,
			MaxAttempts: 1,
			Timeout:     10 * time.Minute,
			Argv: func(root string, _ map[string]string) []string {
				return []string{analysisBin(root), "results-check"}
			},
		},
		{
			Name: "analysis.record-check",
			Help: "Record that a season's results were fetched again and everything made from them computed (after f1data.season-sweep).",
			Args: []Arg{{Name: "season", Help: "the season", Pattern: `\d{4}`, Required: true},
				{Name: "kind", Help: "the check in the summer break or the one at the end of the year", Pattern: `summer|year_end`, Required: true}},
			Group:       GroupArchive,
			MaxAttempts: 2,
			RetryDelay:  time.Minute,
			Timeout:     5 * time.Minute,
			Argv: func(root string, a map[string]string) []string {
				return []string{analysisBin(root), "record-sweep", "--kind", a["kind"], "--season", a["season"], "--no-cloud-sync"}
			},
		},
	}
}

// DriverSwap is the command behind a visitor's request; the site's public route makes it (analysis.Store.SimulationRoutes).
const DriverSwap = "analysis.driver-swap"

// Swaps simulate a driver swap somebody asked for. They read the database and the settings of the season's races, never the archive.
func Swaps() []Command {
	const id, year = `[a-z0-9_][a-z0-9_\-]{0,63}`, `\d{4}`
	return []Command{{
		Name: DriverSwap,
		Help: "Simulate a season with a driver in another car: one seat, or without car and replacing every car's lead driver replaced.",
		Args: []Arg{
			{Name: "season", Help: "the car's season", Pattern: year, Required: true},
			{Name: "driver", Help: "who is put in the car", Pattern: id, Required: true},
			{Name: "from", Help: "the season the driver is as good as", Pattern: year, Required: true},
			{Name: "car", Help: "the car", Pattern: id},
			{Name: "replacing", Help: "the driver whose seat it is", Pattern: id},
		},
		Check: func(a map[string]string) error {
			if (a["car"] == "") != (a["replacing"] == "") {
				return fmt.Errorf("a seat is a car and the driver replaced in it")
			}
			return nil
		},
		Group:       "swaps",
		MaxAttempts: 2,
		RetryDelay:  5 * time.Second,
		Timeout:     15 * time.Minute,
		Argv: func(root string, a map[string]string) []string {
			argv := []string{analysisBin(root), "driver-swap", "--season", a["season"], "--driver", a["driver"], "--from", a["from"]}
			if a["car"] != "" {
				argv = append(argv, "--car", a["car"], "--replacing", a["replacing"])
			}
			return argv
		},
	}}
}

// F1data are the data download commands (packages/f1data), the archive's only writers.
func F1data() []Command {
	const source = `fastf1|jolpica|openmeteo|rain|fia|f1db|facts`
	return []Command{
		{
			Name: "f1data.race-download",
			Help: "Download everything the archive keeps for one race weekend (and the one before it), " +
				"rebuild the reference, then update the analysis.",
			Args: []Arg{
				{Name: "event", Help: "season and round, e.g. 2027-05", Pattern: `\d{4}-\d{2}`, Required: true},
				{Name: "sources", Help: "only these sources, comma-separated (default: all)",
					Pattern: `(` + source + `)(,(` + source + `))*`},
				{Name: "previous", Help: "also the event before it (default yes)", Pattern: `yes|no`},
				{Name: "refresh_results", Help: "fetch the classified sessions again first (a corrected result)", Pattern: `yes|no`},
				{Name: "analysis", Help: "what to compute afterwards: all (default), or only the results", Pattern: `all|results`},
			},
			Check:       checkRaceDownload,
			Group:       GroupArchive,
			MaxAttempts: 3,
			RetryDelay:  15 * time.Minute, // a provider down or a FastF1 hourly limit; every step resumes
			Timeout:     12 * time.Hour,
			Argv: func(_ string, a map[string]string) []string {
				argv := []string{f1dataPython(), "-m", "f1data", "race", "download", a["event"]}
				if s, ok := a["sources"]; ok {
					argv = append(append(argv, "--sources"), strings.Split(s, ",")...)
				}
				if a["previous"] == "no" {
					argv = append(argv, "--no-previous")
				}
				if a["refresh_results"] == "yes" {
					argv = append(argv, "--refresh-results")
				}
				return argv
			},
			Progress: regexp.MustCompile(`step (\d+) of (\d+)`),
			Then:     []FollowUp{{Command: "analysis.generate", Carry: map[string]string{"only": "analysis"}}},
		},
		{
			Name: "f1data.season-sweep",
			Help: "Fetch every race of a season so far again and name the sessions that changed (hours: it waits for FastF1's hourly limit).",
			Args: []Arg{{Name: "season", Help: "the season", Pattern: `\d{4}`, Required: true}},
			Check: func(a map[string]string) error {
				if sealed.Season(a["season"]) {
					return fmt.Errorf("season %s has sealed events: no download may run in it until they are unsealed", a["season"])
				}
				return nil
			},
			Group:       GroupArchive,
			MaxAttempts: 3,
			RetryDelay:  15 * time.Minute, // run again it goes on where it was
			Timeout:     24 * time.Hour,
			Argv: func(_ string, a map[string]string) []string {
				return []string{f1dataPython(), "-m", "f1data", "race", "sweep", a["season"]}
			},
			Progress: regexp.MustCompile(`step (\d+) of (\d+)`),
		},
	}
}

// checkRaceDownload refuses rounds that cannot exist and any download in a season
// with a sealed event: besides the event itself, a download refetches the season's
// results and standings pages (which list every round run so far), its weather and its
// documents, so any event of that season would bring the sealed rounds in.
func checkRaceDownload(a map[string]string) error {
	if round, _ := strconv.Atoi(a["event"][5:]); round < 1 {
		return fmt.Errorf("event %s: rounds start at 1", a["event"])
	}
	if season := a["event"][:4]; sealed.Season(season) {
		return fmt.Errorf("season %s has sealed events: no download may run in it until they are unsealed", season)
	}
	return nil
}

// f1dataPython is the interpreter with f1data installed (F1DATA_PYTHON, read on the
// runner's machine), else python on the path.
func f1dataPython() string {
	if p := os.Getenv("F1DATA_PYTHON"); p != "" {
		return p
	}
	return "python"
}

// predictorPython is the interpreter with the predictor installed (PREDICTOR_PYTHON), else f1data's.
func predictorPython() string {
	if p := os.Getenv("PREDICTOR_PYTHON"); p != "" {
		return p
	}
	return f1dataPython()
}

// TryLater is the exit status of a forecast or score whose source did not answer: the same command again brings the rest.
const TryLater = 75

const eventPattern = `\d{4}-\d{2}`

// Forecasts are the commands around a race weekend's forecasts: made and scored by the predictor, then stored for the site. The
// predictor's work belongs to the archive's group: it reads the archive, and its own downloads write it.
func Forecasts() []Command {
	event := Arg{Name: "event", Help: "season and round, e.g. 2027-05", Pattern: eventPattern, Required: true}
	threads := os.Getenv("RAYON_NUM_THREADS")
	if threads == "" {
		threads = "10"
	}
	weekend := func(action string, target func(a map[string]string) string) func(string, map[string]string) []string {
		return func(_ string, a map[string]string) []string {
			return []string{predictorPython(), "-m", "predictor", "weekend", action, target(a)}
		}
	}
	ofEvent := func(a map[string]string) string { return a["event"] }
	predictor := func(c Command) Command {
		c.Args, c.Group = []Arg{event}, GroupArchive
		c.Env = []string{"RAYON_NUM_THREADS=" + threads, "PYTHONUNBUFFERED=1", "PYTHONUTF8=1"}
		return c
	}
	// a finished forecast goes on the site at once, before the longer jobs that wait
	publish := FollowUp{Command: "forecasts.publish", Carry: map[string]string{"event": "event"}, First: true}
	// a capture brings the sprint's result: the points before the race change the day before it
	sprint := FollowUp{Command: "analysis.generate", Args: map[string]string{"kind": "results.sprint"}}
	return []Command{
		predictor(Command{
			Name:        "predictor.capture",
			Help:        "Bring in what a weekend's sessions left behind and forecast every moment that is due.",
			MaxAttempts: 2,
			RetryDelay:  time.Minute,
			Once:        true, // the weekend's timetable asks again
			Partial:     []int{TryLater},
			Timeout:     8 * time.Hour,
			Argv:        weekend("capture", ofEvent),
			Then:        []FollowUp{publish, sprint},
		}),
		predictor(Command{
			Name:        "predictor.score",
			Help:        "After the race: compare the weekend's forecasts with what happened and learn from it, then the titles.",
			MaxAttempts: 2,
			RetryDelay:  time.Minute,
			Once:        true,
			Timeout:     8 * time.Hour,
			Argv:        weekend("score", ofEvent),
			Then:        []FollowUp{{Command: "predictor.titles", Carry: map[string]string{"event": "event"}}},
		}),
		predictor(Command{
			Name:        "predictor.titles",
			Help:        "Who becomes champion, from the standings as they are and every race left.",
			MaxAttempts: 2,
			RetryDelay:  time.Minute,
			Timeout:     time.Hour,
			Argv:        weekend("titles", func(a map[string]string) string { return a["event"][:4] }),
			Then:        []FollowUp{publish},
		}),
		{
			Name:        "forecasts.publish",
			Help:        "Store a weekend's forecasts, scores and title chances for the site.",
			Args:        []Arg{event},
			MaxAttempts: 3,
			RetryDelay:  time.Minute,
			Timeout:     15 * time.Minute,
			Argv: func(root string, a map[string]string) []string {
				return []string{manageBin(root), "forecasts", a["event"]}
			},
		},
		{
			Name:        "predictor.calendar",
			Help:        "After a race: the races of fan calendars with today's cars, every circuit on every weekend.",
			Args:        []Arg{event},
			Group:       GroupArchive,
			MaxAttempts: 2,
			RetryDelay:  time.Minute,
			Timeout:     2 * time.Hour,
			Env:         []string{"RAYON_NUM_THREADS=" + threads, "PYTHONUNBUFFERED=1", "PYTHONUTF8=1"},
			Argv: func(root string, a map[string]string) []string {
				return []string{predictorPython(), "-m", "predictor", "calendar", "simulate", a["event"], "--out", calendarFolder(root)}
			},
			Then: []FollowUp{{Command: "calendar.import"}},
		},
		{
			Name:        "calendar.import",
			Help:        "Replace the races of fan calendars by those made last.",
			MaxAttempts: 2,
			RetryDelay:  time.Minute,
			Timeout:     15 * time.Minute,
			Argv: func(root string, _ map[string]string) []string {
				return []string{manageBin(root), "calendar-races", filepath.Join(calendarFolder(root), "calendar-races.json")}
			},
		},
	}
}

// Yearly are the predictor's commands between two seasons, in their order after the year-end check.
func Yearly() []Command {
	threads := os.Getenv("RAYON_NUM_THREADS")
	if threads == "" {
		threads = "10"
	}
	yearly := func(name, help, season string, timeout time.Duration, args ...string) Command {
		return Command{
			Name: name, Help: help, Args: []Arg{{Name: "season", Help: season, Pattern: `\d{4}`, Required: true}},
			Group: GroupArchive, MaxAttempts: 2, RetryDelay: time.Minute, Once: true, Timeout: timeout,
			Env: []string{"RAYON_NUM_THREADS=" + threads, "OPENBLAS_NUM_THREADS=2", "PYTHONUNBUFFERED=1", "PYTHONUTF8=1"},
			Argv: func(_ string, a map[string]string) []string {
				return append(append([]string{predictorPython(), "-m", "predictor"}, args...), a["season"])
			},
		}
	}
	state := yearly("predictor.yearly-state", "What of these is done, needed or outdated: compares the stored files with the code and the data now.", "the new season", 5*time.Minute)
	state.Group, state.Once = "", false // it only reads: also while another job runs
	state.Argv = func(root string, a map[string]string) []string {
		return []string{predictorPython(), filepath.Join(root, "api", "internal", "commands", "yearly_state.py"), dataRoot(root), a["season"]}
	}
	settings := yearly("predictor.race-settings", "How a finished season's races run, then its driver swaps.", "the finished season", 12*time.Hour, "race-settings")
	settings.Then = []FollowUp{{Command: "analysis.generate", Args: map[string]string{"kind": "swap.season"}}}
	return []Command{
		state,
		yearly("predictor.yearly-values", "Measure and store the values a new season needs, on the seasons before it.", "the new season", 24*time.Hour, "yearly-values"),
		yearly("predictor.season-fit", "Fit everything a new season's forecasts need (hours; stopped, it goes on where it was).", "the new season", 24*time.Hour, "weekend", "prepare-season"),
		settings,
		yearly("predictor.calendar-prepare", "Fit the race model of a new season's fan calendars.", "the new season", 12*time.Hour, "calendar", "prepare"),
	}
}

// calendarFolder is where the simulated races of fan calendars are written before their import.
func calendarFolder(root string) string {
	return filepath.Join(dataRoot(root), "simulations", "calendar")
}

// PredictorPython is the interpreter with the predictor installed.
func PredictorPython() string { return predictorPython() }

// Default is the registry the API and runner use.
func Default() *Registry {
	return New(slices.Concat(Analysis(), Swaps(), F1data(), Forecasts(), Yearly())...)
}
