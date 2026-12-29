"""Fitted settings saved per model and season, reused by every later run.

A season's settings are fitted on data before 1 January of that season, so they
are the same at every cutoff and in every run until the code or the data
changes. The key covers everything a fit reads:

- the model: its name and options;
- the start: the settings the fit starts from (the previous season's fit, so
  the chain of seasons is part of the key, and the season's measured stint scale);
- the code: the source of the modules a fit runs through, the native module
  binary, and the Python, NumPy, SciPy and pandas versions;
- the data: the rows of earlier seasons in every reference table the archive reads,
  and the SHA-256 of the normalized tables of every session before the season (from
  the manifests f1data writes; no session rows are read). A race added to a later
  season changes no key.

Fingerprints are taken when the cache is created, before the run reads code or
data, and taken again before a fit is written: if either changed during the fit,
the fit is used but not saved. A cached fit is the fit itself, written as JSON
(floats round-trip exactly), so a run that reads it forecasts exactly as one
that fits. Two processes fitting the same key wait for each other (a lock file)
instead of fitting twice. Writing the cache never fails a run.
"""

import hashlib
import json
import os
import platform
import re
import sys
import time
import warnings
from dataclasses import asdict
from pathlib import Path

import pandas as pd

CODE_MODULES = ("pace.py", "program.py", "rules.py", "archive.py", "laps.py")
REFERENCE_TABLES = ("events", "sessions", "entrants")
READ_FILES = ("normalized/",)     # session files a fit can read
LOCK_WAIT_SECONDS = 5.0
STALE_LOCK_SECONDS = 24 * 3600
WRITE_ATTEMPTS = 10
EMPTY_LOCK_GRACE_S = 60.0       # an owner is written right after the lock is created
REFUSALS_BEFORE_GIVING_UP = 3   # lock creation refused with no lock present


def _fit_name(model):
    """The name a model's fits are stored under: models that differ only in how they
    forecast (not in what they fit) share it, so one fit serves them all."""
    return getattr(model, "fit_name", None) or model.name


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def code_fingerprint():
    import numpy
    import pandas
    import predictor_native
    import scipy
    package = Path(__file__).resolve().parent
    parts = [(name, _sha((package / name).read_bytes())) for name in CODE_MODULES]
    native = Path(predictor_native.__file__).resolve().parent
    binaries = sorted(p for p in native.iterdir() if p.suffix in (".pyd", ".so", ".dll"))
    parts += [(p.name, _sha(p.read_bytes())) for p in binaries]
    parts += [("python", sys.version), ("machine", platform.machine()), ("numpy", numpy.__version__),
              ("scipy", scipy.__version__), ("pandas", pandas.__version__)]
    return _sha(json.dumps(parts).encode())


def season_of(frame):
    """Each row's season, None for a table without seasons."""
    if "season" in frame:
        return pd.to_numeric(frame.season, errors="coerce")
    for key in ("event_key", "session_id"):
        if key in frame:
            return pd.to_numeric(frame[key].astype(str).str[:4], errors="coerce")
    return None


def earlier_rows_hash(path, season):
    """SHA-256 of a reference table's rows of the seasons before `season`, whatever their
    order; None for a table without seasons."""
    frame = pd.read_parquet(path)
    seasons = season_of(frame)
    if seasons is None:
        return None
    frame = frame[seasons < season].astype(str)
    frame = frame.sort_values(list(frame.columns), kind="stable").reset_index(drop=True)
    return _sha(pd.util.hash_pandas_object(frame, index=False).to_numpy().tobytes())


def data_fingerprint(root, season):
    """The seasons before `season`: their rows of the reference tables, and the normalized
    tables of their sessions by the SHA-256 in the f1data manifests."""
    parts = [(name, earlier_rows_hash(root / "reference" / f"{name}.parquet", season)) for name in REFERENCE_TABLES]
    sessions = root / "sessions"
    if sessions.exists():
        for folder in sorted(p for p in sessions.iterdir() if p.is_dir() and p.name.isdigit() and int(p.name) < season):
            for manifest in sorted(folder.glob("*/manifest.json")):
                files = json.loads(manifest.read_text(encoding="utf-8")).get("files", {})
                parts.append((manifest.parent.name, sorted((name, entry.get("sha256")) for name, entry in files.items()
                                                           if name.startswith(READ_FILES))))
    return _sha(json.dumps(parts).encode())


def process_alive(pid):
    """Whether a process with this id is running (a lock's owner)."""
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        kernel = ctypes.windll.kernel32
        handle = kernel.OpenProcess(0x1000, False, pid)        # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            return bool(kernel.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == 259   # STILL_ACTIVE
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def lock_owner_gone(lock):
    """A lock whose owner (the pid written in it) is no longer running; a lock with no
    readable owner after EMPTY_LOCK_GRACE_S (its writer failed or died while writing)."""
    try:
        text = lock.read_text()
    except OSError:
        return False                  # not readable right now (another process has it open): not stale
    try:
        pid = int(text.split("-")[0])
    except ValueError:                # empty or garbled: its writer failed or died while writing
        try:
            return time.time() - lock.stat().st_mtime > EMPTY_LOCK_GRACE_S
        except OSError:
            return False
    return not process_alive(pid)


def hyper_dict(hyper):
    return None if hyper is None else asdict(hyper)


class FitCache:
    def __init__(self, folder):
        self.folder = Path(folder)
        self._code = code_fingerprint()
        self._data = {}

    def prime(self, root, seasons):
        """Take the data fingerprints of `seasons` now, before the run reads the data."""
        for season in seasons:
            if self._place(root, season) not in self._data:
                self._data[self._place(root, season)] = data_fingerprint(root, season)

    @staticmethod
    def _place(root, season):
        return Path(root).resolve(), season

    def key(self, model, season, start, root):
        self.prime(root, [season])
        content = {"model": _fit_name(model), "options": model.options(), "season": season,
                   "start": hyper_dict(start),
                   "code": self._code, "data": self._data[self._place(root, season)]}
        return _sha(json.dumps(content, sort_keys=True).encode())

    def unchanged(self, root, season):
        return code_fingerprint() == self._code and data_fingerprint(root, season) == self._data[self._place(root, season)]

    def path(self, model, season, key):
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", _fit_name(model))   # a valid folder name on every system
        return self.folder / safe / f"{season}-{key[:24]}.json"

    def load(self, path):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def get_or_fit(self, path, fit, still_valid=lambda: True):
        """(entry, cached): the saved entry at `path`, else `fit()` (a JSON-able dict),
        saved there if `still_valid()`. Another process fitting the same entry is waited
        for, not duplicated."""
        entry = self.load(path)
        if entry is not None:
            return entry, True
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            warnings.warn(f"fit cache unavailable ({error}); fitting without it")
            return fit(), False
        lock = path.with_suffix(".lock")
        owner = f"{os.getpid()}-{time.time()}"
        announced = False
        refusals = 0
        while True:
            try:
                handle = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            except FileExistsError:
                pass                                      # held by another process: wait below
            except OSError as error:
                # Windows refuses to create a lock that is being deleted (just released:
                # its entry is probably written); anything that persists means the cache
                # cannot be used here (no permission, read-only, disk full)
                entry = self.load(path)
                if entry is not None:
                    return entry, True
                if not os.path.exists(lock):
                    refusals += 1
                    if refusals < REFUSALS_BEFORE_GIVING_UP:
                        time.sleep(0.2)
                        continue
                    warnings.warn(f"fit cache unavailable ({error}); fitting without it")
                    return fit(), False
            else:
                written = False
                try:
                    data = owner.encode()
                    written = os.write(handle, data) == len(data)      # a short write is a failed one
                    if not written:
                        warnings.warn("fit cache unavailable (short write); fitting without it")
                except OSError as error:
                    warnings.warn(f"fit cache unavailable ({error}); fitting without it")
                finally:
                    try:
                        os.close(handle)
                    except OSError:
                        written = False
                if written:
                    break
                try:
                    lock.unlink()                 # never leave a lock without an owner
                except OSError:
                    pass
                return fit(), False
            entry = self.load(path)
            if entry is not None:
                return entry, True
            try:
                if lock_owner_gone(lock) or time.time() - lock.stat().st_mtime > STALE_LOCK_SECONDS:
                    lock.unlink()             # left by a process that was killed mid-fit
                    continue
            except FileNotFoundError:
                continue                                  # released just now: try again
            except OSError as error:
                warnings.warn(f"fit cache unavailable ({error}); fitting without it")
                return fit(), False
            if not announced:
                print(f"waiting for another process fitting {path.name} ({lock})", flush=True)
                announced = True
            time.sleep(LOCK_WAIT_SECONDS)
        try:
            entry = self.load(path)          # written while we waited for the lock
            if entry is not None:
                return entry, True
            entry = fit()
            if still_valid():
                self._write(path, entry)
            else:
                warnings.warn(f"code or data changed during the fit; {path.name} not saved")
            return entry, False
        finally:
            try:
                if lock.read_text() == owner:
                    lock.unlink()
            except OSError:
                pass

    def _write(self, path, entry):
        temporary = path.with_name(f"{path.name}.{os.getpid()}.tmp")
        try:
            temporary.write_text(json.dumps(entry, indent=1), encoding="utf-8")
            for attempt in range(WRITE_ATTEMPTS):
                try:
                    os.replace(temporary, path)
                    return
                except PermissionError:      # antivirus or a reader holds the file (Windows)
                    time.sleep(0.5 * (attempt + 1))
            warnings.warn(f"could not save {path.name}; the fit is used but not cached")
        except OSError as error:
            warnings.warn(f"could not save {path.name}: {error}")
        finally:
            try:
                temporary.unlink()
            except OSError:
                pass
