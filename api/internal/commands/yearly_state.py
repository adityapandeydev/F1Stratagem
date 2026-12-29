"""Prints what the yearly steps before SEASON still need, as one line of JSON: yearly_state.py DATA_ROOT SEASON. Reads only.

The season pack names the model code and the data it was fitted on. While both are unchanged, everything made after the pack's
build began is up to date, and what is older is not. `running`: the long predictor commands that run on this computer now, whoever
started them."""
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import predictor
import psutil
from predictor import season_values, weekend

root, season = Path(sys.argv[1]), int(sys.argv[2])
package = Path(predictor.__file__).resolve().parent


def made(path):
    return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc) if path.is_file() else None


def changed_at(*paths):
    """When the code at `paths` last changed: its last commit, or a file's own time while it is not committed. The time of a committed
    file says nothing: git writes it anew on a checkout."""
    git = lambda *a: subprocess.run(["git", "-C", str(package), *a, "--", *map(str, paths)], capture_output=True, text=True, check=True).stdout  # noqa: E731
    top = Path(subprocess.run(["git", "-C", str(package), "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True).stdout.strip())
    times = [datetime.fromisoformat(t) for t in git("log", "-1", "--format=%cI").split()]
    times += [t for line in git("status", "--porcelain", "--untracked-files=all").splitlines() if (t := made(top / line[3:].strip('"')))]
    return max(times)


def step(state, why="", at=None):
    return {"state": state, "why": why, "at": at.isoformat() if at else None}


pack = weekend.SeasonPack(root, season)
manifest, missing = pack.manifest(), season_values.missing(season)
problems = pack.problems()
code = manifest is not None and manifest["package_fingerprint"] != weekend.package_fingerprint(models_only=True)
data = manifest is not None and bool(pack.revised())
changed = "code" if code else "data" if data else ""
ready = not problems and not data
built = datetime.fromisoformat(manifest["built_utc"]) if manifest else None
fitted = made(pack.manifest_path)

table = made(Path(season_values.TABLE))
models = [*(p for p in package.glob("*.py") if p.name not in weekend.OPERATIONS), package.parents[1] / "kernels"]
if missing:
    values = step("needed", "missing")
elif not changed or changed == "code" and table > changed_at(*models):   # measured again since the code changed: up to date
    values = step("done", at=table)
else:
    values = step("needed", changed)

if missing:
    fit = step("waits", "values")
elif ready:
    fit = step("done", at=fitted)
else:
    fit = step("needed", "missing" if manifest is None else changed or "unfinished")


def after_fit(path, *code):
    """`code`: the modules that make the file and are not in the pack's fingerprint."""
    at = made(path)
    if not ready:
        return step("waits", "fit")
    if at is None:
        return step("needed", "missing")
    if at < built:
        return step("needed", "older")
    return step("needed", "code") if at < changed_at(*(package / c for c in code)) else step("done", at=at)


LONG = {"prepare-season", "yearly-values", "race-settings", "calendar", "capture", "score"}
running = set()
for process in psutil.process_iter(["cmdline"]):
    words = process.info["cmdline"] or []
    if "predictor" in words or any(Path(w).stem == "predictor" for w in words[:2]):
        running |= LONG & set(words)

simulations = root / "simulations"
print(json.dumps({"season": season, "running": sorted(running), "steps": {
    "yearly-values": values, "season-fit": fit,
    "race-settings": after_fit(simulations / "race-settings" / f"{season - 1}.json", "replay_rules.py", "race_runner.py", "season.py"),
    "calendar-prepare": after_fit(simulations / "models" / f"{season}.pkl", "calendar_races.py")}}))
