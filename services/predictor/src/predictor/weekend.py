"""Operating a race weekend: the season pack, capture, score and status (RUNBOOK.md).

    predictor weekend prepare-season 2027      once, before the season's first event
    predictor weekend capture 2027-05          at every cutoff (the same command each time)
    predictor weekend score 2027-05            once the results are in (again after a revision)
    predictor weekend status 2027-05           what was captured, what is due or missed and why

Season pack. A season's settings are fitted on data before 1 January of the season, at
every cutoff, as the walk-forward fits them (pace settings chain, race settings per
route cutoff, the simulator's per-season tables). Fitting them in every capture would
take hours (the fit-cache key hashes whole reference tables, which every in-season
ingest rewrites), so `prepare-season` fits each model of the plan once per cutoff and
seed batch and saves it; a capture loads it, fits only the in-season parts the
walk-forward fits at every race (retirements), and forecasts. A pack is refused when
the predictor's code or the pre-season data differ from those it was built with.

Issuances (review 2026-11-30). Every forecast names the input state it read: a hash of
its cutoff, roster, grid, the session snapshots in view, the reference tables and the
inputs still missing. A capture forecasts the current state of every open route if it
has not been forecast yet, so new information (the entry list, a session that was
missing, the final grid or a revised one) makes a new issuance and an interrupted one is
completed under the same identity. An entry issued before its window closes is "live"
(nothing missing) or "incomplete" (an input due by the cutoff is not in the archive);
after it, "late". A route's official forecast of a weekend is its latest issuance whose
every prescribed slot (model, role, condition, seed batch) is live: all on the same
inputs. The race after the grid waits for the final grid. After the window, a capture
writes a late issuance only when there is no official one.

Rehearsal. A data root with REHEARSAL.json is a rehearsal: the clock may be set
(--now) and `capture` fetches by linking the source archive's sessions available at
that time instead of downloading; everything else runs as on a live weekend.
"""

import hashlib
import io
import json
import os
import pickle
import subprocess
import sys
import time
from dataclasses import replace
from pathlib import Path

import numpy as np
import pandas as pd

from . import conditions, live, shadow
from .archive import Archive, ArchiveView
from .ledger import Ledger, backup as backup_files, canonical, key_of, sha256_bytes, sha256_file

FIRST_HISTORY_SEASON = 2018           # the walk-forward's warm-up season
REHEARSAL_MARK = "REHEARSAL.json"
BACKUP_ENV = "F1_FORECAST_BACKUP"
# the router keys that can serve a cutoff (ChampionRouter.route), warmed in the pack
ROUTE_KEYS = {"pre_weekend": ("pre_weekend", "pre_weekend_wet"),
              "last": ("last", "after_session", "after_session_wet"),
              "after_practice": ("after_practice",),
              "after_grid": ("after_grid",)}
REFERENCE_FILES = ("events", "sessions", "entrants", "drivers", "teams", "circuits", "entry_lists",
                   "starting_grids", "grid_penalties", "qualifying_history")
FETCH_TIMEOUT_S = 6 * 3600            # a whole supplementary download, or a score's
WEATHER_TIMEOUT_S, WEATHER_DAYS = 5 * 60, 7
ESSENTIAL_TIMEOUT_S = 90 * 60         # the whole download a capture's forecasts wait for
MODEL_FIA_CATEGORIES = ("entry_list", "starting_grid", "decision", "infringement")   # what fia_extract reads
CAPTURE_HOLDBACK_MINUTES = 120        # a session is fetched two hours after its scheduled start
RESULTS_HOLDBACK_MINUTES = 180        # a race, three hours after its start
DOCUMENTS_FROM_DAYS = 4               # an event's FIA documents: from 4 days before its first session
ISSUANCE_INPUTS = ("roster_source", "roster", "band_rank", "grid", "sessions", "reference_tables",
                   "expected_condition", "expected_since")


# ----------------------------------------------------------------------------- roots and clock
def forecasts_root(data_root):
    return Path(data_root) / "forecasts"


def is_rehearsal(data_root):
    return (Path(data_root) / REHEARSAL_MARK).is_file()


def clock(data_root, now=None):
    """The time a command runs at: the real time, or `now` in a rehearsal only."""
    if now is None:
        return pd.Timestamp.now(tz="UTC")
    if not is_rehearsal(data_root):
        raise PermissionError("--now is only for a rehearsal data root (REHEARSAL.json): a live entry's issue "
                              "time is the real time")
    out = pd.Timestamp(now)
    return out.tz_localize("UTC") if out.tzinfo is None else out.tz_convert("UTC")


# ----------------------------------------------------------------------------- fingerprints
OPERATIONS = frozenset({"weekend.py", "ledger.py", "live.py", "cli.py", "publish.py", "__main__.py"})   # fit nothing


def source_hash(path):
    """SHA-256 of a source file with its line endings as LF: a git checkout or merge that
    rewrites line endings (core.autocrlf) is not a change of the code."""
    return sha256_bytes(Path(path).read_bytes().replace(b"\r\n", b"\n"))


def package_fingerprint(models_only=False):
    """Everything a forecast's code is: every source file of the predictor package, the
    native modules, and the Python and library versions. models_only: without the
    modules that only operate weekends (OPERATIONS): the code a season pack's fits ran,
    so a pack stays valid when only those change (every entry records the full one)."""
    import numpy
    import pandas
    import predictor_native
    import predictor_race_native
    import scipy
    package = Path(__file__).resolve().parent
    parts = [(p.name, source_hash(p)) for p in sorted(package.iterdir()) if p.suffix in (".py", ".csv")
             and not (models_only and p.name in OPERATIONS)]
    for module in (predictor_native, predictor_race_native):
        folder = Path(module.__file__).resolve().parent
        parts += [(p.name, sha256_file(p)) for p in sorted(folder.iterdir()) if p.suffix in (".pyd", ".so", ".dll")]
    parts += [("python", sys.version), ("numpy", numpy.__version__), ("scipy", scipy.__version__),
              ("pandas", pandas.__version__)]
    return sha256_bytes(json.dumps(parts).encode())


def _season_of(frame):
    if "season" in frame:
        return pd.to_numeric(frame.season, errors="coerce")
    if "event_key" in frame:
        return pd.to_numeric(frame.event_key.astype(str).str[:4], errors="coerce")
    return None


def preseason_parts(root, season):
    """{part: SHA-256} of the data a season pack is fitted on: the reference rows of
    earlier seasons, table by table, and every archived session before `season` (its
    files' SHA-256 in the f1data manifests)."""
    from .fitcache import READ_FILES
    root = Path(root)
    parts = {}
    for name in REFERENCE_FILES:
        path = root / "reference" / f"{name}.parquet"
        if not path.is_file():
            continue
        frame = pd.read_parquet(path)
        seasons = _season_of(frame)
        if seasons is None:
            continue
        frame = frame[seasons < season].astype(str)
        frame = frame.sort_values(list(frame.columns), kind="stable").reset_index(drop=True)
        parts[f"reference/{name}"] = hashlib.sha256(
            pd.util.hash_pandas_object(frame, index=False).to_numpy().tobytes()).hexdigest()
    sessions = []
    for folder in sorted(p for p in (root / "sessions").iterdir() if p.is_dir() and p.name.isdigit()
                         and int(p.name) < season):
        for manifest in sorted(folder.glob("*/manifest.json")):
            files = json.loads(manifest.read_text(encoding="utf-8")).get("files", {})
            sessions.append((manifest.parent.name, sorted((n, e.get("sha256")) for n, e in files.items()
                                                          if n.startswith(READ_FILES))))
    parts["sessions"] = sha256_bytes(json.dumps(sessions).encode())
    return parts


def preseason_fingerprint(root, season):
    return sha256_bytes(canonical(preseason_parts(root, season)).encode())


def revised_parts(pack_parts, root, season):
    """The parts of the pre-season data that differ now from the pack's. Earlier rows
    can be revised after the pack is built (f1data resolves a driver of an earlier
    season from a later one: Hirakawa's practice outings of 2024-25); the forecasts then
    read the revised rows while the pack's settings stay the season-start fit, as in
    the walk-forward, and every entry records which parts were revised."""
    now = preseason_parts(root, season)
    return sorted(k for k in set(now) | set(pack_parts) if now.get(k) != pack_parts.get(k))


# ----------------------------------------------------------------------------- season pack
class ViewFor:
    """view_for of a model's fit: the archive at an example's cutoff (picklable by
    reference, so a pack never carries an archive)."""

    def __init__(self, archive):
        self.archive = archive

    def __call__(self, example):
        return self.archive.view(example.cutoff_time)


class _PackPickler(pickle.Pickler):
    def persistent_id(self, obj):
        from .fitcache import FitCache
        if isinstance(obj, Archive):
            return "archive"
        if isinstance(obj, ArchiveView):
            return ("view", obj.cutoff.isoformat())
        if isinstance(obj, ViewFor):
            return "view_for"
        if isinstance(obj, FitCache):
            return "fit_cache"
        return None


class _PackUnpickler(pickle.Unpickler):
    def __init__(self, handle, archive):
        super().__init__(handle)
        self.archive = archive

    def persistent_load(self, pid):
        if pid == "archive":
            return self.archive
        if pid == "view_for":
            return ViewFor(self.archive)
        if pid == "fit_cache":
            return None
        if isinstance(pid, tuple) and pid[0] == "view":
            return self.archive.view(pd.Timestamp(pid[1]))
        raise pickle.UnpicklingError(f"unknown reference {pid!r}")


def _nodes(model, label):
    """The models a capture at `label` can run: a router's route models for it, a
    mixture's components, or the model itself."""
    from .evaluation import ChampionRouter, ForecastMixture
    if isinstance(model, ChampionRouter):
        keys = [k for k in ROUTE_KEYS[label] if k in model.models]
        out = []
        for key in keys:
            out += [m for m in _nodes(model.models[key], label) if all(m is not o for o in out)]
        return out
    if isinstance(model, ForecastMixture):
        return [n for c in model.components for n in _nodes(c, label)]
    return [model]


def _warm(model, season, label, view):
    """Fit what the model fits once per season at `label`, as its first forecast of the
    season would (RaceModel.predict, PaceModel.predict)."""
    for node in _nodes(model, label):
        if hasattr(node, "settings") and hasattr(node, "_fit_season"):        # race models
            node.pace._ensure_hyper(view, season)
            key = (season, label)
            if key not in node.settings:
                node.prepare_season(*key)
                node._fit_season(*key)
        elif hasattr(node, "_ensure_hyper"):                                   # pace models
            node._ensure_hyper(view, season)


def history(archive, session_type, label, season, before=None):
    """The walk-forward's history for a forecast of `season` at `label`: every example
    from FIRST_HISTORY_SEASON whose target was available before `before` (default: the
    season's start)."""
    from .evaluation import prepare
    before = pd.Timestamp(f"{season}-01-01", tz="UTC") if before is None else before
    examples = prepare(archive, session_type, label, list(range(FIRST_HISTORY_SEASON, season + 1)),
                       allow_holdout=True)
    return sorted([e for e in examples if e.target_available_at < before], key=lambda e: e.target_available_at)


def _set_batch(batch):
    from . import baselines, race
    baselines.SEED_BATCH = batch
    race.DRAWS, race.FIT_DRAWS = shadow.RACE_DRAWS, shadow.RACE_FIT_DRAWS


def _pack_models(registry, session_type, label):
    """Routers already carry P4. Give standalone shadow models the same pace inputs."""
    from .evaluation import ChampionRouter, with_pace_fixes
    models = {}
    for _, name in shadow.models(session_type, label):
        model = registry[name]()
        if not isinstance(model, ChampionRouter):
            model = with_pace_fixes(model, {"P4"})
        models[name] = model
    return _share(models)


def _share(models):
    """{name: model} with every leaf model (a race or pace model) of the same class and
    name made one instance: the router's route models and a challenger often contain
    the same simulator, which is then fitted once and pickled once."""
    from .evaluation import ChampionRouter, ForecastMixture
    seen = {}

    def visit(node):
        if isinstance(node, ChampionRouter):
            node.models = {key: visit(m) for key, m in node.models.items()}
            return node
        if isinstance(node, ForecastMixture):
            node.components = [visit(c) for c in node.components]
            return node
        return seen.setdefault((type(node).__name__, node.name), node)

    return {name: visit(model) for name, model in models.items()}


class SeasonPack:
    def __init__(self, data_root, season):
        self.root = forecasts_root(data_root) / "packs" / str(season)
        self.season = season
        self.data_root = Path(data_root)

    @property
    def manifest_path(self):
        return self.root / "manifest.json"

    @property
    def coverage_path(self):
        return self.root / "coverage.json"

    def coverage_start(self):
        """When the season's shadow coverage began: the first pack build, written once and
        never moved by a later build (review 2026-12-02); None before any pack."""
        if not self.coverage_path.is_file():
            return None
        return pd.Timestamp(json.loads(self.coverage_path.read_text(encoding="utf-8"))["coverage_start_utc"])

    def mark_coverage(self, at):
        if not self.coverage_path.is_file():
            self.root.mkdir(parents=True, exist_ok=True)
            self.coverage_path.write_text(json.dumps({"season": self.season, "coverage_start_utc": at.isoformat()}),
                                          encoding="utf-8")
        return self.coverage_start()

    def manifest(self):
        return json.loads(self.manifest_path.read_text(encoding="utf-8")) if self.manifest_path.is_file() else None

    @staticmethod
    def file_name(session_type, label, batch):
        return f"{session_type}__{label}__b{batch}.pkl"

    def wanted(self):
        return {self.file_name(s, c, b) for s, c in shadow.packs() for b in shadow.SEED_BATCHES}

    def build(self, fit_cache=None, log=print, source=None, only=None):
        """Fit and save every route x seed batch of the plan (`only`: the files whose name
        contains it); resumes (a saved file is kept while the model code and the
        pre-season data are those of the manifest). `source`: fit on another archive with
        the same data before the season (a rehearsal's pack from the archive it reads;
        revised() then names any part that differs)."""
        from .evaluation import git_revision, model_registry
        source = Path(source) if source is not None else self.data_root
        archive = Archive(source)
        package, parts = package_fingerprint(models_only=True), preseason_parts(source, self.season)
        data = sha256_bytes(canonical(parts).encode())
        old = self.manifest()
        keep = old is not None and old["package_fingerprint"] == package and old["preseason_fingerprint"] == data
        manifest = {"season": self.season, "package_fingerprint": package, "preseason_fingerprint": data,
                    "preseason_parts": parts, "git_revision": git_revision(),
                    "built_utc": pd.Timestamp.now(tz="UTC").isoformat(), "built_from": str(source),
                    "draws": shadow.RACE_DRAWS, "fit_draws": shadow.RACE_FIT_DRAWS,
                    "files": dict(old["files"]) if keep else {}}
        self.root.mkdir(parents=True, exist_ok=True)
        self.mark_coverage(pd.Timestamp(manifest["built_utc"]))
        view = archive.view(pd.Timestamp(f"{self.season}-01-01", tz="UTC"))
        registry = model_registry()
        for session_type, label in shadow.packs():
            past = None
            for batch in shadow.SEED_BATCHES:
                file = self.file_name(session_type, label, batch)
                if (file in manifest["files"] and (self.root / file).is_file()) or (only and only not in file):
                    continue
                past = past if past is not None else history(archive, session_type, label, self.season)
                started = time.monotonic()
                _set_batch(batch)
                models = _pack_models(registry, session_type, label)
                for model in models.values():
                    if fit_cache is not None and hasattr(model, "fit_cache"):
                        model.fit_cache = fit_cache
                    model.fit(past, ViewFor(archive))
                    _warm(model, self.season, label, view)
                buffer = io.BytesIO()
                _PackPickler(buffer, protocol=pickle.HIGHEST_PROTOCOL).dump(models)
                (self.root / file).write_bytes(buffer.getvalue())
                manifest["files"][file] = {"session_type": session_type, "cutoff_label": label, "batch": batch,
                                           "models": sorted(models), "sha256": sha256_bytes(buffer.getvalue()),
                                           "history_events": len(past), "seconds": round(time.monotonic() - started)}
                self.manifest_path.write_text(json.dumps(manifest, indent=1), encoding="utf-8")
                log(f"pack {file}: {len(buffer.getvalue()) / 1e6:.1f} MB, {time.monotonic() - started:.0f} s")
        self.manifest_path.write_text(json.dumps(manifest, indent=1), encoding="utf-8")
        return manifest

    def revised(self):
        """Parts of the pre-season data revised since the pack was built (a warning)."""
        manifest = self.manifest()
        return [] if manifest is None else revised_parts(manifest["preseason_parts"], self.data_root, self.season)

    def problems(self):
        """Why the pack cannot serve ([] when it can): the model code must stay the pack's
        all season; a revision of earlier data is reported by revised()."""
        manifest = self.manifest()
        if manifest is None:
            return [f"no season pack for {self.season}: run `predictor weekend prepare-season {self.season}`"]
        out = []
        if manifest["package_fingerprint"] != package_fingerprint(models_only=True):
            out.append("the predictor's model code changed since the season pack was built")
        missing = sorted(self.wanted() - set(manifest["files"]))
        if missing:
            out.append(f"the season pack lacks {len(missing)} of {len(self.wanted())} files ({missing[0]} ...)")
        for file, info in sorted(manifest["files"].items()):
            plan = sorted({name for _, name in shadow.models(info["session_type"], info["cutoff_label"])})
            if sorted(info["models"]) != plan:
                out.append(f"season pack file {file} holds {sorted(info['models'])}, the plan {shadow.PLAN} {plan}")
        return out

    def load(self, session_type, label, batch, archive):
        """{model name: fitted model} of the route and seed batch."""
        file = self.file_name(session_type, shadow.pack_label(session_type, label), batch)
        data = (self.root / file).read_bytes()
        if sha256_bytes(data) != self.manifest()["files"][file]["sha256"]:
            raise ValueError(f"season pack file {file} does not match its manifest")
        return _PackUnpickler(io.BytesIO(data), archive).load()


# ----------------------------------------------------------------------------- fetching
class LiveFetch:
    """Brings the event's inputs into the archive with `f1data race download`, the one
    download command of the operator, the backend's job runner and the predictor: every
    source the archive keeps, for the previous and the current event (review 2026-11-30:
    whatever a model reads is in the archive, and a fetch costs the same at the last round
    as at the first). The download runs as one process, its steps one after another; a
    failed step is recorded and the others still run; a stage that runs past its timeout
    is stopped with every process it started.

    Stages (review 2026-11-30): "essential" is what the forecasts read, fetched before
    they are written (FastF1 sessions with telemetry, the FIA documents of
    MODEL_FIA_CATEGORIES, the reference); "supplementary" is the rest of every source,
    after them, so a slow provider never turns a ready forecast into a late one (Jolpica,
    Open-Meteo, FIA documents of every category, the reference again); "all" is one
    download of everything (a score's). results (a score's fetch): first the event's
    classified sessions are fetched again past the HTTP cache (a corrected classification;
    a session not yet complete is simply ingested). Open-Meteo stores a weekend once its
    reanalysis settles (seven days after), so a live weekend adds the earlier ones; a
    forecast-as-issued at the cutoff would need its own live fetch."""

    def __init__(self, data_root):
        self.data_root = Path(data_root)

    @staticmethod
    def argv(event_key, holdback, results=False, stage="all"):
        """The `f1data` arguments of a stage's download (without the data root and report)."""
        out = ["race", "download", event_key, "--holdback-minutes", str(holdback)]
        if stage == "essential":
            out += ["--sources", "fastf1", "fia", "--fia-categories", *MODEL_FIA_CATEGORIES]
        elif stage == "supplementary":
            out += ["--sources", "jolpica", "openmeteo", "fia"]
        elif stage != "all":
            raise ValueError(f"unknown fetch stage {stage!r}")
        return out + (["--refresh-results"] if results else [])

    def _step_name(self, event_key):
        """The download's step names as the ledger records them: a refresh by its session
        type ("fastf1 refresh Q"), so a score can tell which result was refreshed."""
        try:
            plan = live.schedule(self.data_root, int(event_key[:4]))
            kinds = dict(zip(plan.session_id, plan.session_type))
        except (OSError, ValueError, KeyError):
            kinds = {}

        def name(step):
            if step and step.startswith("fastf1 refresh "):
                session_id = step.split(" ", 2)[2]
                return f"fastf1 refresh {kinds.get(session_id, session_id)}"
            return step
        return name

    def run(self, event_key, now, holdback=CAPTURE_HOLDBACK_MINUTES, results=False, stage="all"):
        attempts = forecasts_root(self.data_root) / "attempts"
        attempts.mkdir(parents=True, exist_ok=True)
        report = attempts / f"download-{event_key}-{stage}.json"
        report.unlink(missing_ok=True)
        timeout = ESSENTIAL_TIMEOUT_S if stage == "essential" else FETCH_TIMEOUT_S
        if stage == "weather":
            return self.weather()
        argv = [sys.executable, "-m", "f1data", *self.argv(event_key, holdback, results, stage),
                "--data-root", str(self.data_root), "--report", str(report)]
        env = {**os.environ, "F1_DATA_ROOT": str(self.data_root)}
        started = time.monotonic()
        code, output, timed_out = run_process_tree(argv, timeout, env)
        try:
            record = json.loads(report.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            record = {}
        name = self._step_name(event_key)
        out = [{"step": name(s["step"]), "ok": bool(s["ok"]), "seconds": s["seconds"], "detail": s.get("detail", ""),
                "stage": stage} for s in record.get("steps", [])]
        if timed_out:
            out.append({"step": name(record.get("running")) or "race download", "ok": False,
                        "seconds": round(time.monotonic() - started),
                        "detail": f"stopped: the {stage} download ran past {timeout // 60} min; {output[-1000:]}",
                        "stage": stage})
        elif code != 0 and all(s["ok"] for s in out):        # refused before or outside any step
            out.append({"step": "race download", "ok": False, "seconds": round(time.monotonic() - started),
                        "detail": output[-1500:], "stage": stage})
        return out

    def weather(self):
        """The rain forecast on hand now, kept as fetched. Without it a forecast is still made,
        with dry conditions expected."""
        started = time.monotonic()
        argv = [sys.executable, "-m", "f1data", "openmeteo", "capture", "--horizon-days", str(WEATHER_DAYS),
                "--data-root", str(self.data_root)]
        env = {**os.environ, "F1_DATA_ROOT": str(self.data_root)}
        code, output, timed_out = run_process_tree(argv, WEATHER_TIMEOUT_S, env)
        return [{"step": "rain forecast", "ok": code == 0 and not timed_out and "FAILED" not in output,
                 "seconds": round(time.monotonic() - started), "detail": output[-1500:], "stage": "weather"}]


def run_process_tree(argv, timeout, env):
    """(exit status, output, timed out): `argv` run to its end or stopped after `timeout`
    seconds with every process it started (on Windows the venv's launcher starts the
    interpreter as a child, which killing the launcher alone would leave writing)."""
    kwargs = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}
    process = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env,
                               encoding="utf-8", errors="replace", **kwargs)
    try:
        output, _ = process.communicate(timeout=timeout)
        return process.returncode, output or "", False
    except subprocess.TimeoutExpired:
        if os.name == "nt":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], capture_output=True)
        else:
            import signal
            os.killpg(process.pid, signal.SIGKILL)
        output, _ = process.communicate()
        return process.returncode, output or "", True


class RehearsalFetch(LiveFetch):
    """A rehearsal's fetch: the source archive's sessions available at `now` are linked
    in (junctions), and the reference is rebuilt with f1data as on a live weekend."""

    def run(self, event_key, now, holdback=CAPTURE_HOLDBACK_MINUTES, results=False, stage="all"):
        if stage in ("supplementary", "weather"):     # the archive's sources are already complete
            return []
        mark = json.loads((self.data_root / REHEARSAL_MARK).read_text(encoding="utf-8"))
        source = Path(mark["source"])
        started = time.monotonic()
        try:
            linked = materialise(self.data_root, source, int(mark["season"]), now)
            out = [{"step": "rehearsal sessions", "ok": True, "seconds": round(time.monotonic() - started),
                    "detail": f"{linked} sessions of {mark['season']} available by {now.isoformat()}"}]
        except OSError as error:
            return [{"step": "rehearsal sessions", "ok": False, "seconds": 0, "detail": str(error)}]
        env = {**os.environ, "F1_DATA_ROOT": str(self.data_root)}
        started = time.monotonic()
        done = subprocess.run([sys.executable, "-m", "f1data", "reference", "build", "--data-root", str(self.data_root)],
                              capture_output=True, text=True, timeout=FETCH_TIMEOUT_S, env=env)
        out.append({"step": "reference build", "ok": done.returncode == 0, "seconds": round(time.monotonic() - started),
                    "detail": (done.stdout + done.stderr)[-1500:]})
        if done.returncode == 0:
            dropped = gate_documents(self.data_root, now)
            out.append({"step": "rehearsal documents", "ok": True, "seconds": 0,
                        "detail": f"FIA documents published after {now.isoformat()} left out: {dropped}"})
        return out


DOCUMENT_TABLES = ("entry_lists", "starting_grids", "grid_penalties")


def gate_documents(data_root, now):
    """A rehearsal's reference without the FIA documents published after `now`: a live
    archive has not downloaded them yet (the source's tables hold the whole season).
    Rewrites the tables and their manifest entries; returns {table: rows left out}."""
    from f1data.storage import atomic_json, write_table
    reference = Path(data_root) / "reference"
    manifest = json.loads((reference / "manifest.json").read_text(encoding="utf-8"))
    dropped = {}
    for name in DOCUMENT_TABLES:
        path = reference / f"{name}.parquet"
        if not path.is_file():
            continue
        frame = pd.read_parquet(path)
        keep = pd.to_datetime(frame.published_utc, utc=True, errors="coerce") <= now
        dropped[name] = int((~keep).sum())
        manifest["files"][name] = write_table(frame[keep], path, {})
    manifest["rehearsal_documents_as_of"] = now.isoformat()
    atomic_json(reference / "manifest.json", manifest)
    return dropped


def _junction(link, target):
    link, target = Path(link), Path(target)
    if link.exists() or link.is_symlink():
        return
    link.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


def init_rehearsal(data_root, source, season):
    """A rehearsal data root linking `source` (read only): earlier seasons' sessions,
    schedules, catalog, external sources and f1data snapshots; the season's sessions
    are linked in by each capture as they become available."""
    data_root, source = Path(data_root), Path(source).resolve()
    if data_root.exists() and any(data_root.iterdir()):
        raise FileExistsError(f"{data_root} is not empty")
    data_root.mkdir(parents=True, exist_ok=True)
    for folder in ("schedules", "catalog", "external", "snapshots", "labels"):
        if (source / folder).exists():
            _junction(data_root / folder, source / folder)
    for year in sorted(p for p in (source / "sessions").iterdir() if p.is_dir() and p.name.isdigit()):
        if int(year.name) < season:
            _junction(data_root / "sessions" / year.name, year)
    (data_root / "sessions" / str(season)).mkdir(parents=True, exist_ok=True)
    for name in ("missed-sessions.json", "inventory.json"):
        if (source / name).is_file():
            (data_root / name).write_bytes((source / name).read_bytes())
    (data_root / REHEARSAL_MARK).write_text(json.dumps({"source": str(source), "season": season,
                                                        "created_utc": pd.Timestamp.now(tz="UTC").isoformat()},
                                                       indent=1), encoding="utf-8")


def materialise(data_root, source, season, now):
    """Link the source's `season` sessions whose data was available by `now` (by the
    source archive's own availability, as the evaluation reads it), and unlink those
    linked earlier that were not (a rehearsal clock set back); returns how many
    sessions of the season are linked. REHEARSAL.json may hold sessions back
    ("withhold": {session ID: UTC time}), as a download that failed until then."""
    sessions = pd.read_parquet(Path(source) / "reference" / "sessions.parquet")
    from .archive import available_at
    sessions["available_at_utc"] = available_at(sessions)
    due = sessions[(sessions.season == season) & (sessions.available_at_utc <= now)]
    mark = Path(data_root) / REHEARSAL_MARK
    withhold = json.loads(mark.read_text(encoding="utf-8")).get("withhold", {}) if mark.is_file() else {}
    due = due[~due.session_id.isin({s for s, until in withhold.items() if now < pd.Timestamp(until)})]
    for entry in os.scandir(Path(data_root) / "sessions" / str(season)):
        if entry.name not in set(due.session_id) and _is_link(Path(entry.path)):
            _unlink(Path(entry.path))
    for session_id in due.session_id:
        target = Path(source) / "sessions" / str(season) / session_id
        if target.is_dir():
            _junction(Path(data_root) / "sessions" / str(season) / session_id, target)
    return sum(1 for _ in (Path(data_root) / "sessions" / str(season)).iterdir())


def remove_rehearsal(data_root):
    """Unlink a rehearsal's junctions (never following them) and delete its own files."""
    data_root = Path(data_root)
    if not is_rehearsal(data_root) or _is_link(data_root):
        raise PermissionError(f"{data_root} is not a rehearsal data root")
    _remove_tree(data_root)


def _remove_tree(folder):
    """Delete `folder`: a link (junction or symlink) inside is unlinked, never entered,
    so the source archive a rehearsal links is not touched."""
    for entry in os.scandir(folder):
        path = Path(entry.path)
        if _is_link(path):
            _unlink(path)
        elif entry.is_dir(follow_symlinks=False):
            _remove_tree(path)
        else:
            path.unlink()
    os.rmdir(folder)


def _unlink(link):
    """Remove a junction or symlink itself, never its target."""
    if os.name == "nt" and not Path(link).is_symlink():
        os.rmdir(link)                          # a junction: removes the link, not the folder it points to
    else:
        Path(link).unlink()


def _is_link(path):
    """A symlink or a Windows junction (a reparse point)."""
    try:
        if Path(path).is_symlink():
            return True
        return bool(getattr(os.lstat(path), "st_file_attributes", 0) & 0x400)   # FILE_ATTRIBUTE_REPARSE_POINT
    except OSError:
        return False


# ----------------------------------------------------------------------------- capture
def windows(archive, plan, event_key, now):
    """{(session type, cutoff): {cut, reason, closes, open}} for the plan's routes."""
    out, without = {}, set(live.declared_missing(archive.root))
    previous = plan[(plan["round"] == int(event_key[5:]) - 1) & (plan.session_type == "R")]
    for session_type, label in shadow.ROUTES:
        closes = live.closes(plan, event_key, session_type, label, without)
        if closes is None and label in shadow.EARLY:
            continue                                # not on this weekend
        cut, reason = live.cutoff(archive, plan, event_key, session_type, label, without)
        opened = cut is not None
        if label == "pre_weekend" and not previous.empty and previous.session_id.iloc[0] not in (
                set(archive.sessions.session_id) | without):
            opened, reason = False, f"waiting for the previous race {previous.session_id.iloc[0]} in the archive"
        out[(session_type, label)] = {"cut": cut, "reason": reason, "closes": closes, "open": opened}
    return out


def _session_refs(archive, season, time):
    """[{session_id, snapshot}] of the season's sessions a view at `time` reads: the
    f1data snapshot identity of each (content-addressed, data/snapshots)."""
    from f1data.sessions import CORE_FILES
    rows = []
    for session_id in archive.sessions[(archive.sessions.season == season)
                                       & (archive.sessions.available_at_utc <= time)].session_id:
        manifest = archive.root / "sessions" / str(season) / session_id / "manifest.json"
        files = json.loads(manifest.read_text(encoding="utf-8")).get("files", {}) if manifest.is_file() else {}
        identity = hashlib.sha256(json.dumps({n: files[n]["sha256"] for n in sorted(CORE_FILES) if n in files},
                                             sort_keys=True).encode()).hexdigest()
        rows.append({"session_id": session_id, "snapshot": identity,
                     "snapshot_stored": (archive.root / "snapshots" / session_id / identity[:20]).is_dir()})
    return rows


def _grid_inputs(view, example):
    from .race import grid_observed, known_penalties, starting_grids
    grids = starting_grids(view.archive.root)
    out = grids[(grids.event_key == example.event_key) & (grids.published_utc <= view.cutoff)]
    doc = None if out.empty else out.sort_values(["published_utc", "doc_number"]).iloc[-1]
    return {"published_grid": None if doc is None else {"doc_number": int(doc.doc_number),
                                                         "published_utc": doc.published_utc.isoformat()},
            "grid_session_classified": bool(grid_observed(view, example)),
            "grid_penalties": [{"driver_number": number, "places": p.places, "back_of_grid": p.back, "pit_lane": p.pit_lane}
                               for number, p in sorted(known_penalties(view, example.event_key).items())]}


def issuance(cut, missing, inputs):
    """The identity of an input state (16 hex digits of a SHA-256): the cutoff and its
    anchor, the inputs due by the cutoff and missing, and what the forecast read."""
    body = {"cutoff_time_utc": cut.time.isoformat(), "anchor_session": cut.anchor_session,
            "missing_inputs": list(missing), **{k: inputs[k] for k in ISSUANCE_INPUTS if k in inputs}}
    return sha256_bytes(canonical(body).encode())[:16]


def weather(plan, data_root, event_key, session_type, now):
    """The rain expected in the event's session by the forecast on hand at `now` (conditions.rain)."""
    row = plan[(plan.event_key == event_key) & (plan.session_type == session_type)]
    return conditions.rain(data_root, event_key, session_type, row.scheduled_start_utc.iloc[0], now)


def route_state(archive, plan, data_root, event_key, session_type, cut, reference, now):
    """(examples by condition, roster sources, missing inputs, shared inputs, issuance)
    of a route at `cut`; LookupError when no roster can be formed. Of the weather only the
    expected condition is part of the issuance: a new amount of rain that expects the same
    makes no new forecast, a change of it does, also back to what was expected before."""
    season = int(event_key[:4])
    missing = live.missing_inputs(archive, plan, cut.time, set(live.declared_missing(data_root)))
    examples, sources = {}, {}
    for condition in shadow.conditions(session_type):
        examples[condition], sources[condition] = live.example(archive, event_key, session_type, cut, condition)
    first = examples[shadow.conditions(session_type)[0]]
    view = archive.view(cut)
    expected = weather(plan, data_root, event_key, session_type, now)
    shared = {"roster_source": sources[shadow.conditions(session_type)[0]],
              "roster": [{"driver_number": str(n), "driver_id": d, "lineage_id": l}
                         for n, d, l in zip(first.driver_numbers, first.driver_ids, first.lineage_ids)],
              "band_rank": [int(b) for b in first.band_rank],
              "grid": _grid_inputs(view, first) if session_type == "R" else None,
              "sessions": _session_refs(archive, season, cut.time), "reference_tables": reference,
              "expected_condition": expected["expected"], "expected_since": expected["since"], "weather": expected}
    return examples, sources, missing, shared, issuance(cut, missing, shared)


def issued_time(entries):
    return max(pd.Timestamp(e["issued_at_utc"]) for e in entries)


def issuances(entries):
    """{issuance: its entries} in the order issued."""
    out = {}
    for e in sorted(entries, key=lambda e: e["issued_at_utc"]):
        out.setdefault(e.get("issuance") or "unversioned", []).append(e)   # entries before issuances existed
    return out


def official_plan(entries, session_type, label):
    """(issuance, plan) of the route's official forecast among `entries` (one event): the
    latest issuance on which every slot one plan prescribes is in the ledger and live
    (issued in time, nothing missing), so all on the same inputs, with the latest plan it
    completes; None when there is none (a missed weekend for the route). Each plan that
    entries of the issuance record is checked on its own (review 2026-12-02): a slot of a
    later plan appended on the same inputs never undoes an earlier plan's complete
    issuance; once the later plan's slots are all live, it is judged by that plan. An
    issuance ranks by the time a plan's required slots became complete (the latest of
    their first live entries), never by a later entry that completed nothing (review
    2026-12-02, second): a partial capture never makes an older issuance official again."""
    best = None
    for ident, group in issuances([e for e in entries if (e["session_type"], e["cutoff_label"])
                                   == (session_type, label)]).items():
        first_live = {}
        for e in group:
            if e["kind"] == "live":
                slot, at = (e["condition"], e["role"], e["model"], e["batch"]), pd.Timestamp(e["issued_at_utc"])
                first_live[slot] = min(first_live.get(slot, at), at)
        for plan in sorted({e.get("plan") or shadow.FIRST_PLAN for e in group}):
            required = {(s.condition, s.role, s.model, s.batch) for s in shadow.slots(session_type, label, plan)}
            if required <= set(first_live):
                completed = max(first_live[slot] for slot in required)
                if best is None or (completed, plan) >= (best[2], best[1]):
                    best = (ident, plan, completed)
    return None if best is None else best[:2]


def official_issuance(entries, session_type, label):
    """The issuance of official_plan, or None."""
    found = official_plan(entries, session_type, label)
    return None if found is None else found[0]


def capture(data_root, event_key, now=None, fetch=True, log=print):
    """Fetch what the forecasts read, forecast the current input state of every open
    route (each model x condition x seed batch) not yet in the ledger, then fetch the
    rest of every source (review 2026-11-30: a slow supplementary provider no longer
    delays an on-time forecast; its failure is reported for a retry). Returns the
    attempt record (also written to attempts/)."""
    data_root = Path(data_root)
    started = clock(data_root, now)
    season = int(event_key[:4])
    ledger = Ledger(forecasts_root(data_root))
    attempt = {"event_key": event_key, "command": "capture", "started_utc": started.isoformat(), "fetch": [],
               "routes": {}, "written": 0, "errors": []}
    fetcher = (RehearsalFetch(data_root) if is_rehearsal(data_root) else LiveFetch(data_root)) if fetch else None

    def fetch_stage(stage):
        steps = fetcher.run(event_key, started, stage=stage)
        attempt["fetch"] += steps
        for step in steps:
            log(f"fetch {step['step']}: {'ok' if step['ok'] else 'FAILED'} ({step['seconds']} s)")
    if fetcher:
        fetch_stage("weather")
        fetch_stage("essential")
    try:
        _capture(data_root, event_key, now, season, ledger, attempt, log)
        if fetcher:
            fetch_stage("supplementary")              # after the forecasts are in the ledger
    except Exception as error:                         # recorded, then raised: status shows it
        attempt["errors"].append(f"{type(error).__name__}: {error}")
        raise
    finally:
        attempt["finished_utc"] = clock(data_root, now).isoformat()
        ledger.log("attempts", season, attempt)
        _maybe_backup(data_root, log)
    return attempt


def _capture(data_root, event_key, now, season, ledger, attempt, log):
    from .evaluation import component_forecasts, served_settings
    archive = Archive(data_root)
    plan = live.schedule(data_root, season)
    pack = SeasonPack(data_root, season)
    problems = pack.problems()
    if problems:
        attempt["errors"] += problems
        for p in problems:
            log(f"NOT CAPTURED: {p}")
        return
    package = package_fingerprint()
    revised = pack.revised()
    if revised:
        log(f"note: data before the season revised since the pack: {', '.join(revised)}")
    entries = ledger.entries(season, event_key)
    have = {key_of(e) for e in entries}
    reference = {name: ledger.store_input(data_root / "reference" / f"{name}.parquet")
                 for name in REFERENCE_FILES if (data_root / "reference" / f"{name}.parquet").is_file()}
    commit = _git()
    for (session_type, label), window in windows(archive, plan, event_key, clock(data_root, now)).items():
        route = f"{session_type} {label}"
        official = official_issuance(entries, session_type, label)
        closed = clock(data_root, now) >= window["closes"]
        if closed and official:
            attempt["routes"][route] = f"complete (official issuance {official})"
            continue
        if window["cut"] is None or not window["open"]:
            attempt["routes"][route] = f"not open: {window['reason']}"
            log(f"{route}: not open ({window['reason']})")
            continue
        cut = window["cut"]
        try:
            examples, sources, missing, shared, ident = route_state(archive, plan, data_root, event_key,
                                                                    session_type, cut, reference,
                                                                    clock(data_root, now))
        except LookupError as error:                 # no roster, or one with a car number twice
            attempt["routes"][route] = f"not captured: {error}"
            attempt["errors"].append(f"{route}: {error}")
            log(f"{route}: NOT CAPTURED ({error})")
            continue
        todo = [s for s in shadow.slots(session_type, label)
                if (event_key, s.session_type, s.cutoff_label, s.condition, s.role, s.model, s.batch, ident) not in have]
        if not todo:
            attempt["routes"][route] = f"complete (issuance {ident})"
            continue
        past = history(archive, session_type, shadow.pack_label(session_type, label), season, before=cut.time)
        view = archive.view(cut)
        written = 0
        for batch in shadow.SEED_BATCHES:
            if not any(s.batch == batch for s in todo):
                continue
            _set_batch(batch)
            models = pack.load(session_type, label, batch, archive)
            for model in models.values():
                model.fit(past, ViewFor(archive))          # the in-season parts (retirements), as each race
            for role, name in shadow.models(session_type, label):
                model = models[name]
                wanted = [s for s in todo if s.batch == batch and s.model == name and s.role == role]
                races = None                   # one set of simulated races for both conditions
                for slot in wanted:
                    example = examples[slot.condition]
                    if session_type == "R":
                        races = races or model.predict(view, replace(example, condition=None))
                        forecast = races and conditions.version(races, slot.condition)
                    else:
                        forecast = model.predict(view, example)
                    if forecast is None:
                        raise RuntimeError(f"{name} gave no forecast for {event_key} {route}")
                    settings = forecast.metadata.get("served_settings") or {
                        "route": None, "served_by": name, "components": served_settings(forecast)}
                    issued = clock(data_root, now)
                    kind = "late" if issued >= window["closes"] else "incomplete" if missing else "live"
                    entry = {
                        "event_key": event_key, "session_type": session_type, "cutoff_label": label,
                        "condition": slot.condition, "role": role, "model": name, "batch": batch,
                        "issuance": ident, "kind": kind, "plan": shadow.PLAN,
                        "issued_at_utc": issued.isoformat(), "window_closes_utc": window["closes"].isoformat(),
                        "missing_inputs": missing, "cutoff_time_utc": cut.time.isoformat(),
                        # what the archive held: the data fetched by the issue time, at most the cutoff's
                        "information_cutoff_utc": min(issued, cut.time).isoformat(),
                        "anchor_session": cut.anchor_session,
                        "served_by": forecast.metadata.get("served_by", name), "settings": settings,
                        "provenance": {"git": commit, "package_fingerprint": package,
                                       "pack_model_code": pack.manifest()["package_fingerprint"],
                                       "season_pack": pack.manifest()["preseason_fingerprint"],
                                       "preseason_revised": revised,
                                       "draws": int(forecast.draws), "fit_draws": shadow.RACE_FIT_DRAWS,
                                       "seed": int(forecast.seed)},
                        "inputs": {**shared, "roster_source": sources[slot.condition],
                                   "roster": [{"driver_number": str(n), "driver_id": d, "lineage_id": l}
                                              for n, d, l in zip(example.driver_numbers, example.driver_ids,
                                                                 example.lineage_ids)],
                                   "band_rank": [int(b) for b in example.band_rank]},
                        # how much surer than its simulated races the forecast is (conditions.version)
                        **({"dry_strength": (forecast.metadata or {}).get("dry_strength", 0.0)}
                           if session_type == "R" else {}),
                        # each race simulator's tyre wear as given (decision 2026-12-01); [] none
                        **({"wear": (forecast.metadata or {}).get("wear", []),
                            "race_day": (forecast.metadata or {}).get("race_day")} if session_type == "R" else {}),
                        "forecast": {"driver_numbers": [str(n) for n in forecast.driver_numbers],
                                     "driver_ids": list(forecast.driver_ids),
                                     "position_probs": forecast.position_probs.tolist(),
                                     "outcome_probs": None if forecast.outcome_probs is None
                                     else forecast.outcome_probs.tolist(),
                                     "expected_points": None if forecast.expected_points is None
                                     else forecast.expected_points.tolist(),
                                     # a mixture's components (review 2026-12-03), so a combination of
                                     # components can be scored later; absent for a single model
                                     **({"components": parts} if (parts := (forecast.metadata or {}).get(
                                         "component_forecasts") or component_forecasts(forecast)) else {})}}
                    if ledger.append(entry) is not None:
                        written += 1
                        log(f"{route} {role} {name} {slot.condition} batch {batch}: {entry['kind']} "
                            f"(issuance {ident})")
        attempt["routes"][route] = f"{written} written (issuance {ident})"
        attempt["written"] += written


def _git():
    from .evaluation import git_revision
    return git_revision()


def _maybe_backup(data_root, log):
    target = os.environ.get(BACKUP_ENV)
    if not target or is_rehearsal(data_root):
        return
    try:
        copied = backup_files(forecasts_root(data_root), target)
        log(f"backup to {target}: {copied} files")
    except OSError as error:
        log(f"BACKUP FAILED ({target}): {error}")


# ----------------------------------------------------------------------------- scoring
def scoring_target(target, realised):
    """What a score reads, as stored (review 2026-11-30: the version is the aligned
    target itself, so a correction of the classification, of the retirement labels or
    of a driver's identity is a new version): each classified car's number, canonical
    driver ID, position, outcome and exclusion, and the realised condition."""
    columns = [c for c in ("driver_number", "driver_id", "position", "outcome", "excluded") if c in target]
    rows = target[columns].astype(object).where(target[columns].notna(), None)
    return {"session_id": str(target.session_id.iloc[0]), "realised_condition": realised,
            "rows": sorted(({k: (int(v) if isinstance(v, (np.integer,)) else bool(v) if isinstance(v, np.bool_)
                                 else float(v) if isinstance(v, np.floating) else v) for k, v in r.items()}
                            for r in rows.to_dict("records")), key=lambda r: str(r.get("driver_number")))}


def scored_example(entry, target):
    """The entry's forecast and an Example aligned with its roster: a listed driver
    without a classification is excluded (withdrew), a classified driver it did not
    list is not scored (as evaluation._roster_at_cutoff)."""
    from .baselines import Example
    from .forecast import Forecast
    by_driver = {r.driver_id: r for r in target.itertuples() if pd.notna(r.driver_id)}
    rows = [by_driver.get(d) for d in entry["forecast"]["driver_ids"]]
    positions = np.array([0 if r is None or pd.isna(r.position) else int(r.position) for r in rows])
    excluded = np.array([r is None or bool(r.excluded) or pd.isna(r.position) for r in rows])
    outcomes = [None if r is None or pd.isna(r.outcome) else r.outcome for r in rows]
    f = entry["forecast"]
    example = Example(event_key=entry["event_key"], season=int(entry["event_key"][:4]),
                      session_type=entry["session_type"], cutoff_label=entry["cutoff_label"],
                      cutoff_time=pd.Timestamp(entry["cutoff_time_utc"]), target_available_at=pd.NaT,
                      driver_numbers=f["driver_numbers"], driver_ids=f["driver_ids"], positions=positions,
                      outcomes=outcomes, excluded=excluded, band_rank=np.array(entry["inputs"]["band_rank"]),
                      condition=entry["condition"])
    forecast = Forecast(event_key=entry["event_key"], session_type=entry["session_type"],
                        cutoff_label=entry["cutoff_label"], cutoff_time=entry["cutoff_time_utc"],
                        driver_numbers=f["driver_numbers"], driver_ids=f["driver_ids"],
                        position_probs=np.array(f["position_probs"]),
                        outcome_probs=None if f["outcome_probs"] is None else np.array(f["outcome_probs"]),
                        expected_points=None if f["expected_points"] is None else np.array(f["expected_points"]),
                        model=entry["model"], draws=entry["provenance"]["draws"], seed=entry["provenance"]["seed"])
    return forecast, example


def retry_steps(attempt):
    """The fetch steps of an attempt that failed, as lines saying what to run again."""
    return [f"{s['step']}: {s['detail'][-300:].strip()}" for s in attempt.get("fetch", []) if not s["ok"]]


def learn(data_root, event_key, archive, attempt, log=print):
    """Measure the event's race, and any earlier race of the season not measured yet, for
    the race day values of later forecasts (race_learning). A failure is recorded and never
    stops the scores: the values then stay as the measured races leave them until
    `predictor weekend score` runs again."""
    from . import race_learning
    season = int(event_key[:4])
    try:
        races = {e.event_key: e for e in history(archive, "R", "last", season, before=pd.Timestamp.max.tz_localize("UTC"))}
        known = race_learning.measurements(data_root).set_index("event_key")
        wanted = [e for k, e in races.items() if e.season == season and k <= event_key
                  and (k == event_key or k not in known.index)]
        if not wanted:
            return []
        pack = SeasonPack(data_root, season)
        problems = pack.problems()
        if problems:
            raise RuntimeError("; ".join(problems))
        batch, done = shadow.SEED_BATCHES[0], []
        _set_batch(batch)
        for example in wanted:
            model = pack.load("R", "last", batch, archive)[shadow.SERVING["R"]]
            model.fit([e for e in races.values() if e.target_available_at < example.cutoff_time], ViewFor(archive))
            session = archive.sessions[(archive.sessions.event_key == example.event_key)
                                       & (archive.sessions.session_type == "R")].session_id.iloc[0]
            row = race_learning.measure(model.models["last"], archive.view(example.cutoff_time), example,
                                        archive._table(session, "laps"))
            if race_learning.store(data_root, row):
                done.append(row.event_key)
                log(f"measured {row.event_key}: {row.stops} stops, {row.cars} cars with a race pace")
        return done
    except Exception as error:                         # noqa: BLE001 - recorded; the scores stand
        attempt["errors"].append(f"race day values: {type(error).__name__}: {error}")
        log(f"RACE DAY VALUES NOT UPDATED ({error}); run `predictor weekend score {event_key}` again")
        return []


def score(data_root, event_key, now=None, fetch=True, log=print):
    """Score every ledger forecast of the event whose result is in the archive, then the
    season report. Each score names its result version (the stored aligned target);
    every run records the version it observes for each session (results/), so the
    current scores are those of the version observed last, even one seen before (a
    correction reverted). A failed fetch step (a result refresh above all) still scores
    what the archive holds, marks the observation and returns it under attempt["retry"]:
    the command exits non-zero and says what to run again."""
    from .evaluation import score as score_forecast
    from .laps import wet_session
    from .targets import session_target
    data_root = Path(data_root)
    season = int(event_key[:4])
    ledger = Ledger(forecasts_root(data_root))
    started = clock(data_root, now)
    attempt = {"event_key": event_key, "command": "score", "started_utc": started.isoformat(), "fetch": [],
               "scored": 0, "waiting": [], "errors": []}
    if fetch:
        fetcher = RehearsalFetch(data_root) if is_rehearsal(data_root) else LiveFetch(data_root)
        attempt["fetch"] = fetcher.run(event_key, started, holdback=RESULTS_HOLDBACK_MINUTES, results=True)
    attempt["retry"] = retry_steps(attempt)
    failed_steps = {s["step"] for s in attempt["fetch"] if not s["ok"]}
    archive = Archive(data_root)
    done = {(*[s.get(k) for k in SCORE_KEY], s["result_version"]) for s in ledger.read("scores", season)}
    entries = ledger.entries(season, event_key)
    for session_type in sorted({e["session_type"] for e in entries}):
        target = session_target(archive, event_key, session_type, allow_holdout=True)
        if target is None or target.empty:
            attempt["waiting"].append(f"{session_type}: no classification in the archive yet")
            continue
        session_id = target.session_id.iloc[0]
        try:
            laps = archive._table(session_id, "laps")
        except FileNotFoundError:
            attempt["waiting"].append(f"{session_id}: no lap table to determine the realised condition yet")
            continue
        realised = "wet" if wet_session(laps) else "dry"
        version = ledger.store_json(scoring_target(target, realised))    # kept: an earlier version stays auditable
        refresh_failed = f"fastf1 refresh {session_type}" in failed_steps
        ledger.log("results", season, {
            "event_key": event_key, "session_type": session_type, "result_session": session_id,
            "result_version": version, "realised_condition": realised,
            "observed_utc": clock(data_root, now).isoformat(), "refresh_failed": refresh_failed,
            "fetch_failed": sorted(failed_steps)})
        if refresh_failed:
            log(f"RESULT REFRESH FAILED for {session_type}: scored the archived classification "
                f"({version[:12]}); a provider correction may be missing")
        for entry in (e for e in entries if e["session_type"] == session_type):
            if entry["condition"] != realised and \
                    len(shadow.conditions(session_type, entry.get("plan") or shadow.FIRST_PLAN)) > 1:
                continue                       # the condition that did not happen is not scored
            key = tuple(entry.get(k) for k in SCORE_KEY) + (version,)
            if key in done:
                continue
            forecast, example = scored_example(entry, target)
            row = {k: entry.get(k) for k in (*SCORE_KEY, "kind")}
            row.update({"entry_sha256": entry["sha256"], "result_session": session_id, "result_version": version,
                        "realised_condition": realised, "scored_utc": clock(data_root, now).isoformat(),
                        **{k: (None if isinstance(v, float) and not np.isfinite(v) else v)
                           for k, v in score_forecast(forecast, example).items()}})
            ledger.log("scores", season, row)
            attempt["scored"] += 1
    attempt["learned"] = learn(data_root, event_key, archive, attempt, log)
    attempt["finished_utc"] = clock(data_root, now).isoformat()
    ledger.log("attempts", season, attempt)
    report(data_root, season, now)
    _maybe_backup(data_root, log)
    log(f"scored {attempt['scored']} forecasts" + (f"; waiting: {'; '.join(attempt['waiting'])}"
                                                    if attempt["waiting"] else ""))
    return attempt


def observed_results(data_root, season):
    """{(event, session type): the latest observation row} from results/."""
    out = {}
    for row in Ledger(forecasts_root(data_root)).read("results", season):
        out[(row["event_key"], row["session_type"])] = row
    return out


SCORE_KEY = ("event_key", "session_type", "cutoff_label", "condition", "role", "model", "batch", "issuance")


def season_scores(data_root, season):
    """The current scores, one row per ledger key: those against the result version
    observed last for the event's session (results/; a version seen before counts again,
    and its realised condition with it); without an observation, the last row written.
    The rows of other versions stay in scores/ with their stored targets."""
    rows = Ledger(forecasts_root(data_root)).read("scores", season)
    if not rows:
        return pd.DataFrame()
    frame = pd.DataFrame(rows).reindex(columns=list(dict.fromkeys([*pd.DataFrame(rows).columns, *SCORE_KEY])))
    frame["order"] = range(len(frame))                 # the file's order: the last row is the newest
    observed = observed_results(data_root, season)
    current = [observed.get((e, s), {}).get("result_version") for e, s in zip(frame.event_key, frame.session_type)]
    frame = frame[[c is None or v == c for v, c in zip(frame.result_version, current)]]
    return frame.sort_values("order").drop_duplicates(list(SCORE_KEY), keep="last").drop(columns="order")


METRICS = ("rps", "outcome_log_loss")      # RPS decides; outcome log loss is the guardrail


def _batch_means(rows):
    """One model's scores in an issuance: {metric: 3-batch mean or NaN}, the batches scored
    and the reasons it cannot count (review 2026-12-02): the batches must be exactly the
    plan's seed batches, each once, and a metric counts only when finite in every batch."""
    batches = [int(b) for b in rows.batch] if len(rows) else []
    wanted = sorted(shadow.SEED_BATCHES)
    reasons = []
    missing = [b for b in wanted if b not in batches]
    if missing:
        reasons.append(f"lacks batches {missing}")
    unexpected = sorted({b for b in batches if b not in wanted})
    if unexpected:
        reasons.append(f"unexpected batches {unexpected}")
    repeated = sorted({b for b in batches if batches.count(b) > 1})
    if repeated:
        reasons.append(f"batches scored more than once {repeated}")
    exact = sorted(batches) == wanted
    means, invalid = {}, {}
    for metric in METRICS:
        values = pd.to_numeric(rows[metric], errors="coerce") if metric in rows else pd.Series(np.nan, index=rows.index)
        bad = sorted(int(b) for b, v in zip(rows.batch, values) if not np.isfinite(v)) if len(rows) else []
        invalid[metric] = bad
        means[metric] = float(values.mean()) if exact and not bad else np.nan
    if invalid["rps"]:
        reasons.append(f"RPS not finite in batches {invalid['rps']}")
    return means, sorted(batches), reasons, invalid["outcome_log_loss"]


def _expected_routes(data_root, season, entries, frame, now):
    """{(event, session type, cutoff label): closes} of every route the season's weekends owe
    by `now`: from the schedule (a route whose window closed after coverage began)
    and from what the ledger and the scores hold, so a weekend whose capture or scoring
    failed is still listed."""
    out = {}
    path = Path(data_root) / "schedules" / f"{season}.parquet"
    since = SeasonPack(data_root, season).coverage_start()       # nothing is owed before coverage began
    if path.is_file() and since is not None:
        plan = live.schedule(data_root, season)
        for event in sorted(set(plan.event_key)):
            for session_type, label in shadow.ROUTES:
                closes = live.closes(plan, event, session_type, label, set(live.declared_missing(data_root)))
                if closes is not None and pd.notna(closes) and since < closes <= now:
                    out[(event, session_type, label)] = closes
    for e in entries:
        out.setdefault((e["event_key"], e["session_type"], e["cutoff_label"]), None)
    if not frame.empty:
        for key in frame[["event_key", "session_type", "cutoff_label"]].drop_duplicates().itertuples(index=False):
            out.setdefault(tuple(key), None)
    return out


def report(data_root, season, now=None):
    """reports/<season>.csv and .md: every route the season's weekends owe by now (the
    schedule, the ledger and the scores), one row per model of the plan its official
    issuance (official_plan) was captured under: its 3-batch mean RPS and outcome log loss
    and, for each challenger and diagnostic on its own, the paired difference from the
    serving router. A pair counts (paired_live) only when both models have exactly the
    plan's seed batches scored on that official issuance with finite RPS and outcome log
    loss; RPS alone is reported as such. Otherwise the row says why. A route is listed as
    'missed: no official capture', 'awaiting result' or 'captured, scores missing' when it
    has no scores to show (review 2026-12-02). Descriptive until the season-end decision."""
    now = clock(data_root, now)
    frame = season_scores(data_root, season)
    out = forecasts_root(data_root) / "reports"
    out.mkdir(parents=True, exist_ok=True)
    entries = Ledger(forecasts_root(data_root)).entries(season)
    observed = observed_results(data_root, season)
    expected = _expected_routes(data_root, season, entries, frame, now)
    if not expected:
        return None
    rows = []
    for (event, st, label) in sorted(expected):
        events = [e for e in entries if e["event_key"] == event]
        found = official_plan(events, st, label)
        g = frame[(frame.event_key == event) & (frame.session_type == st) & (frame.cutoff_label == label)] \
            if not frame.empty else frame
        base = {"event_key": event, "route": f"{st} {label}", "official_issuance": found and found[0],
                "issuances_scored": int(g.issuance.nunique()) if len(g) and "issuance" in g else 0}
        if found is None:
            closes = expected[(event, st, label)]
            state = "missed: no official capture" if closes is not None or not events else \
                "no official capture yet"
            rows.append({**base, "plan": None, "role": None, "model": None, "status": state})
            continue
        official, plan = found
        g = g[g.issuance == official] if len(g) else g
        if (event, st) not in observed and not len(g):
            rows.append({**base, "plan": plan, "role": None, "model": None, "status": "awaiting result"})
            continue
        if not len(g):
            rows.append({**base, "plan": plan, "role": None, "model": None, "status": "captured, scores missing"})
            continue
        serving = _batch_means(g[(g.role == "serving") & (g.model == shadow.SERVING[st])])
        for role, model in shadow.models(st, label, plan):
            means, batches, reasons, no_outcome = serving if role == "serving" else \
                _batch_means(g[(g.role == role) & (g.model == model)])
            row = {**base, "plan": plan, "role": role, "model": model, "batches_scored": batches,
                   "rps": means["rps"], "outcome_log_loss": means["outcome_log_loss"],
                   "serving_rps": serving[0]["rps"], "serving_outcome_log_loss": serving[0]["outcome_log_loss"]}
            if role == "serving":
                state = reasons + ([f"outcome log loss not finite in batches {no_outcome}"]
                                   if no_outcome and st == "R" else [])
                row["status"] = "complete" if not state else "incomplete: serving " + "; ".join(state)
                rows.append(row)
                continue
            gaps = [f"{model} {r}" for r in reasons] + [f"serving {r}" for r in serving[2]]
            outcome_gaps = ([f"{model} outcome log loss not finite in batches {no_outcome}"] if no_outcome else []) + \
                ([f"serving outcome log loss not finite in batches {serving[3]}"] if serving[3] else [])
            rps_ok = not gaps
            row["paired_live"] = rps_ok and not outcome_gaps
            row["minus_serving_rps"] = means["rps"] - serving[0]["rps"] if rps_ok else np.nan
            row["minus_serving_outcome_log_loss"] = means["outcome_log_loss"] - serving[0]["outcome_log_loss"] \
                if row["paired_live"] else np.nan
            row["status"] = ("paired" if row["paired_live"] else
                             "RPS only (not counted): " + "; ".join(outcome_gaps) if rps_ok else
                             "incomplete: " + "; ".join(gaps + outcome_gaps))
            rows.append(row)
    table = pd.DataFrame(rows).sort_values(["route", "event_key"], kind="stable")
    table.to_csv(out / f"{season}.csv", index=False)
    lines = [f"# Shadow report {season} (descriptive; the decision is taken once, after the last race)", ""]
    for route, g in table.groupby("route"):
        lines.append(f"## {route}")
        compared = g[g.role.isin(["challenger", "diagnostic"])]
        for (role, model), c in compared.groupby(["role", "model"], sort=False):
            paired = c[c.paired_live.eq(True)]
            lines.append(f"{role} {model}: paired live weekends {len(paired)}"
                         + (f"; mean difference from serving: RPS {paired.minus_serving_rps.mean():+.6f}, "
                            f"outcome log loss {paired.minus_serving_outcome_log_loss.mean():+.6f}"
                            if len(paired) else ""))
            for _, r in c[~c.paired_live.eq(True)].iterrows():
                lines.append(f"  {r.event_key}: {r.status}")
        for _, r in g[g.role.isna()].iterrows():
            lines.append(f"  {r.event_key}: {r.status}")
        lines.append("")
        lines.append(g.to_string(index=False))
        lines.append("")
    (out / f"{season}.md").write_text("\n".join(lines), encoding="utf-8")
    return table


# ----------------------------------------------------------------------------- status
def _failed_documents(data_root, plan, event_key):
    """Lines naming this event's FIA documents whose download failed (f1data's failed
    list; every capture tries them again)."""
    path = Path(data_root) / "external" / "fia" / "failed.json"
    if not path.is_file():
        return []
    first = plan[plan.event_key == event_key].scheduled_start_utc.min()
    since = first - pd.Timedelta(days=DOCUMENTS_FROM_DAYS)
    out = []
    for row in json.loads(path.read_text(encoding="utf-8")).get("entries", {}).values():
        published = pd.Timestamp(row.get("published_utc")) if row.get("published_utc") else None
        if published is not None and published >= since:
            out.append(f"FIA DOWNLOAD FAILED: {row.get('title')} (published {published.isoformat()}): "
                       f"{str(row.get('error'))[:160]}; every capture tries it again")
    return out


def status(data_root, event_key, now=None):
    """Lines describing the event's state: pack, the FIA documents, each route's window,
    issuances and official forecast, the last fetch's failures, scoring, backup."""
    data_root = Path(data_root)
    now = clock(data_root, now)
    season = int(event_key[:4])
    ledger = Ledger(forecasts_root(data_root))
    lines = [f"{event_key} at {now.isoformat()}" + ("  [REHEARSAL]" if is_rehearsal(data_root) else "")]
    pack = SeasonPack(data_root, season)
    problems = pack.problems()
    lines.append("season pack: " + ("ready" if not problems else "; ".join(problems)))
    revised = pack.revised() if not problems else []
    if revised:
        lines.append(f"  note: data before the season revised since the pack ({', '.join(revised)}); "
                     "forecasts read the revised rows and record it")
    archive = Archive(data_root)
    plan = live.schedule(data_root, season)
    entries = ledger.entries(season, event_key)
    lists = archive.entry_lists
    mine = None if lists is None else lists[(lists.event_key == event_key) & (lists.published_utc <= now)]
    lines.append("FIA entry list: " + (f"in the archive (published {mine.published_utc.max().isoformat()})"
                                       if mine is not None and len(mine) else
                                       "not in the archive yet (a capture now takes the roster from the latest "
                                       "session instead; better after the list is out)"))
    from .race import starting_grids
    grids = starting_grids(archive.root)
    grids = grids[(grids.event_key == event_key) & (grids.published_utc <= now)]
    finals = grids[grids.grid_kind == "final"] if "grid_kind" in grids else grids
    lines.append("FIA starting grid: " + (
        "none yet" if grids.empty else
        f"final published {finals.published_utc.max().isoformat()}" if len(finals) else
        f"provisional only (published {grids.published_utc.max().isoformat()}); the race after the grid waits "
        "for the final"))
    lines += _failed_documents(data_root, plan, event_key)
    for session_type, name in (("Q", "qualifying"), ("R", "race")):
        if ((plan.event_key == event_key) & (plan.session_type == session_type)).any():
            seen = weather(plan, data_root, event_key, session_type, now)
            lines.append(f"{name}: {'rain' if seen['expected'] == 'wet' else 'dry'} expected " + (
                "(no rain forecast in the archive)" if seen["rain_mm"] is None else
                f"({seen['rain_mm']} mm, forecast fetched {seen['fetched_at_utc']})"))
    attempts = [a for a in ledger.read("attempts", season) if a["event_key"] == event_key]
    reference = {name: sha256_file(data_root / "reference" / f"{name}.parquet")
                 for name in REFERENCE_FILES if (data_root / "reference" / f"{name}.parquet").is_file()}
    for (session_type, label), window in windows(archive, plan, event_key, now).items():
        slots = shadow.slots(session_type, label)
        groups = issuances([e for e in entries if (e["session_type"], e["cutoff_label"]) == (session_type, label)])
        official = official_issuance(entries, session_type, label)
        closed = now >= window["closes"]
        current, reason, missing = None, window["reason"], []
        if window["open"] and window["cut"] is not None and not closed:
            try:
                _, _, missing, _, current = route_state(archive, plan, data_root, event_key, session_type,
                                                        window["cut"], reference, now)
            except LookupError as error:
                reason = str(error)
        if closed:
            state = "captured" if official else "MISSED"
        elif current is None:
            state = f"not open yet ({reason})" if not window["open"] else f"CANNOT CAPTURE ({reason})"
        elif len(groups.get(current, [])) >= len(slots):
            state = "captured" if current == official else \
                f"captured with inputs missing ({', '.join(missing)}): capture again once they are in"
        else:
            state = "DUE NOW" + (" (new inputs since the official forecast)" if official else "")
        made = "; ".join(f"{ident} {len(group)}/{len(slots)} {'+'.join(sorted({e['kind'] for e in group}))}"
                         for ident, group in groups.items())
        detail = f"official {official or 'none'}" + (f"; issuances: {made}" if made else "")
        if state == "MISSED":
            why = [r for a in attempts for r in [a.get("routes", {}).get(f"{session_type} {label}")] if r]
            failed = [a["errors"][0] for a in attempts if a["command"] == "capture" and a.get("errors")]
            detail += f"; window closed {window['closes'].isoformat()}" + (
                f"; last attempt: {why[-1]}" if why else f"; capture failed: {failed[-1]}" if failed
                else "; never attempted")
        else:
            detail += f"; closes {window['closes'].isoformat()}"
        lines.append(f"  {session_type} {label:11} {state}: {detail}")
    if attempts:
        last = attempts[-1]
        failed = [f"{s['step']}: {s['detail'][-300:]}" for s in last.get("fetch", []) if not s["ok"]]
        lines.append(f"last {last['command']} {last['started_utc']}: "
                     + ("fetch ok" if not failed else "FETCH FAILED " + " | ".join(failed)))
        for error in last.get("errors", []):
            lines.append(f"  error: {error}")
    scores = season_scores(data_root, season)
    mine = scores[scores.event_key == event_key] if not scores.empty else scores
    for (event, session_type), row in sorted(observed_results(data_root, season).items()):
        if event == event_key:
            lines.append(f"result {session_type}: version {row['result_version'][:12]} ({row['realised_condition']}), "
                         f"observed {row['observed_utc']}" + (
                             "; REFRESH FAILED: run score again (a provider correction may be missing)"
                             if row.get("refresh_failed") else ""))
    every = [s for s in ledger.read("scores", season) if s["event_key"] == event_key]
    current = {(s["session_type"], s["result_version"][:12]) for s in mine.to_dict("records")} if len(mine) else set()
    older = sorted({(s["session_type"], s["result_version"][:12]) for s in every} - current)
    lines.append(f"scored: {len(mine)} forecasts" + (f" against result versions {sorted(current)}" if len(mine) else "")
                 + (f"; earlier versions kept: {older}" if older else ""))
    stamp = forecasts_root(data_root) / "backup.json"
    target = os.environ.get(BACKUP_ENV)
    if is_rehearsal(data_root):
        lines.append("backup: not taken in a rehearsal")
    elif not target:
        lines.append(f"backup: NOT CONFIGURED (set {BACKUP_ENV} to a folder outside this repository)")
    elif not stamp.is_file():
        lines.append(f"backup: never taken (target {target})")
    else:
        info = json.loads(stamp.read_text(encoding="utf-8"))
        lines.append(f"backup: last {info['at_utc']} to {info['target']}")
    problems = ledger.verify(season)
    lines.append("ledger: " + ("verified" if not problems else f"{len(problems)} PROBLEMS: {problems[0]}"))
    return lines
