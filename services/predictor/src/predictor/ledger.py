"""The forecast ledger: every forecast the shadow plan issues, append-only.

Layout under <data root>/forecasts (the one part of the archive the prediction engine
writes; design/data-archive.md):

    ledger/<season>.jsonl     forecasts, one JSON object per line, hash-chained
    attempts/<season>.jsonl   what each capture tried, fetched, skipped or failed
    scores/<season>.jsonl     scores of ledger forecasts, each naming its result version
    results/<season>.jsonl    the result version each score run observed per session (the current one)
    inputs/<sha256>.parquet   reference tables a forecast read, stored by content
    inputs/<sha256>.json      result targets a score read (driver, position, outcome), by content
    packs/<season>/...        season packs (weekend.py)

An entry's key is (event, target session, cutoff, condition, role, model, seed batch,
issuance). The issuance is the identity of what the forecast read (weekend.issuance:
cutoff, roster, grid, session snapshots, reference tables): new information (an entry
list, a final grid, a session that was missing) makes a new issuance, and the same
inputs the same one. A key is written once: a capture that finds its key in the ledger
skips it, so a rerun after an interrupted batch fills the gap without touching what is
there. Each entry
holds the full position distribution and five-way outcome vector, the inputs it read
(by immutable reference: f1data session snapshots, reference tables by content), the
code and season pack it ran on, when it was issued and whether that was inside its
route's window ("live") or not ("late"), and the SHA-256 of itself and of the entry
before it. Results never enter the ledger; scores go to scores/.

A local chain shows that nothing was changed after the fact only to someone who saw a
later hash; publishing each hash when it is issued is part of the platform work.
"""

import hashlib
import json
import os
import shutil
import time
from pathlib import Path

KEY_FIELDS = ("event_key", "session_type", "cutoff_label", "condition", "role", "model", "batch", "issuance")
GENESIS = "0" * 64
LOCK_WAIT_SECONDS = 600


def canonical(obj):
    return json.dumps(_json_values(obj), sort_keys=True, separators=(",", ":"), allow_nan=False)


def _json_values(obj):
    """Treat missing numeric observations as JSON null, including those nested in arrays."""
    if isinstance(obj, dict):
        return {key: _json_values(value) for key, value in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_json_values(value) for value in obj]
    if isinstance(obj, float):
        return None if obj != obj else obj
    if obj is None or isinstance(obj, (bool, str, int)):
        return obj
    return _json_values(_default(obj))


def _default(value):
    import numpy as np
    import pandas as pd
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        return float(value)
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, pd.Timestamp):
        return value.isoformat()
    if value is pd.NaT or value is pd.NA:
        return None
    raise TypeError(f"not JSON serialisable: {type(value).__name__}")


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def key_of(entry):
    return tuple(entry.get(k) for k in KEY_FIELDS)


class Ledger:
    def __init__(self, root):
        self.root = Path(root)

    # paths -------------------------------------------------------------------
    def path(self, kind, season):
        return self.root / kind / f"{season}.jsonl"

    @property
    def inputs(self):
        return self.root / "inputs"

    # reading -----------------------------------------------------------------
    def read(self, kind, season):
        """The rows of a file. A last line without its newline is a write a crash cut
        short: never acknowledged, so not read (the next append removes it)."""
        path = self.path(kind, season)
        if not path.is_file():
            return []
        rows = []
        with open(path, encoding="utf-8", newline="") as handle:
            lines = handle.read().split("\n")
        for number, line in enumerate(lines[:-1], 1):     # the piece after the last newline is unfinished
            if not line.strip():
                continue
            try:
                rows.append(json.loads(line))
            except ValueError as error:
                raise ValueError(f"{path}:{number}: unreadable line ({error})") from None
        return rows

    def unfinished(self, kind, season):
        """Bytes after the file's last newline (a write cut short), or 0."""
        path = self.path(kind, season)
        if not path.is_file():
            return 0
        data = path.read_bytes()
        return len(data) - (data.rfind(b"\n") + 1)

    def entries(self, season, event_key=None):
        rows = self.read("ledger", season)
        return [r for r in rows if event_key is None or r["event_key"] == event_key]

    def keys(self, season):
        return {key_of(e) for e in self.entries(season)}

    # writing -----------------------------------------------------------------
    def _lock(self, season):
        lock = self.root / "ledger" / f"{season}.lock"
        lock.parent.mkdir(parents=True, exist_ok=True)
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while True:
            try:
                fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, str(os.getpid()).encode())
                os.close(fd)
                return lock
            except FileExistsError:
                from .fitcache import process_alive
                try:
                    owner = int(lock.read_text() or 0)
                except (OSError, ValueError):
                    owner = 0
                if owner and not process_alive(owner):       # its capture was killed: stale
                    lock.unlink(missing_ok=True)
                    continue
                if time.monotonic() > deadline:
                    raise TimeoutError(f"{lock} held by another capture (remove it if no capture is running)")
                time.sleep(1.0)

    def append(self, entry):
        """Write `entry` (without hashes) unless its key is already in the ledger; returns
        the written entry, or None when the key was there."""
        season = int(entry["event_key"][:4])
        lock = self._lock(season)
        try:
            existing = self.entries(season)
            if key_of(entry) in {key_of(e) for e in existing}:
                return None
            body = {**{k: v for k, v in entry.items() if k not in ("sha256", "prev_sha256")},
                    "prev_sha256": existing[-1]["sha256"] if existing else GENESIS}
            body = json.loads(canonical(body))            # exactly what is hashed
            body["sha256"] = sha256_bytes(canonical(body).encode())
            _append_line(self.path("ledger", season), canonical(body))
            return body
        finally:
            lock.unlink(missing_ok=True)

    def log(self, kind, season, row):
        """Append a row to attempts/ or scores/ (no chain; still append-only)."""
        _append_line(self.path(kind, season), canonical(row))

    def store_input(self, path):
        """Copy a file into inputs/ under its SHA-256 (once); returns the hash."""
        digest = sha256_file(path)
        target = self.inputs / f"{digest}{Path(path).suffix}"
        if not target.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary = target.with_suffix(target.suffix + ".tmp")
            shutil.copyfile(path, temporary)
            if sha256_file(temporary) != digest:
                temporary.unlink(missing_ok=True)
                raise ValueError(f"{path} changed while being stored")
            temporary.replace(target)
        return digest

    def store_json(self, obj):
        """Store `obj` as canonical JSON in inputs/ under its SHA-256 (once); returns the hash."""
        data = canonical(obj).encode()
        digest = sha256_bytes(data)
        target = self.inputs / f"{digest}.json"
        if not target.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary = target.with_suffix(".json.tmp")
            temporary.write_bytes(data)
            temporary.replace(target)
        return digest

    def stored_ok(self, digest, checked=None):
        """Whether inputs/ holds a file of `digest` whose content hashes to it."""
        if checked is not None and digest in checked:
            return checked[digest]
        found = list(self.inputs.glob(f"{digest}.*")) if self.inputs.is_dir() else []
        ok = any(p.suffix != ".tmp" and sha256_file(p) == digest for p in found)
        if checked is not None:
            checked[digest] = ok
        return ok

    # checking ----------------------------------------------------------------
    def verify(self, season, snapshots=None):
        """Problems found: a hash that does not match its entry, a broken chain, a key
        written twice, an input reference without its stored file or with a stored file
        whose content does not hash to the reference, or a score whose result target is
        not stored intact. With `snapshots` (the archive's snapshots folder), also
        whether the archive can reproduce the forecasts: every f1data session snapshot an
        entry read is there and matches its receipt and its files' checksums (deep; the
        routine check reads the ledger and inputs/ only)."""
        problems, previous, seen, checked = [], GENESIS, set(), {}
        if self.unfinished("ledger", season):
            problems.append(f"an unfinished last line ({self.unfinished('ledger', season)} bytes) from an interrupted "
                            "capture: not read; the next capture removes it")
        for number, entry in enumerate(self.entries(season), 1):
            body = {k: v for k, v in entry.items() if k != "sha256"}
            if sha256_bytes(canonical(body).encode()) != entry.get("sha256"):
                problems.append(f"entry {number}: hash does not match its content")
            if entry.get("prev_sha256") != previous:
                problems.append(f"entry {number}: chain broken (prev_sha256)")
            previous = entry.get("sha256")
            if key_of(entry) in seen:
                problems.append(f"entry {number}: key written twice {key_of(entry)}")
            seen.add(key_of(entry))
            for name, digest in (entry.get("inputs", {}).get("reference_tables") or {}).items():
                if not self.stored_ok(digest, checked):
                    problems.append(f"entry {number}: reference table {name} ({digest[:12]}) not stored intact")
        for kind in ("scores", "results"):
            for number, row in enumerate(self.read(kind, season), 1):
                version = row.get("result_version")
                if version and not self.stored_ok(version, checked):
                    problems.append(f"{kind} row {number}: result target {version[:12]} not stored intact")
        if snapshots is not None:
            problems += self._verify_snapshots(season, Path(snapshots))
        return problems

    def _verify_snapshots(self, season, snapshots):
        from f1data.snapshots import receipt_valid
        readers = {}
        for number, entry in enumerate(self.entries(season), 1):
            for ref in entry.get("inputs", {}).get("sessions") or []:
                readers.setdefault((ref["session_id"], ref["snapshot"]), []).append(number)
        problems = []
        for (session_id, identity), numbers in sorted(readers.items()):
            folder = snapshots / session_id / identity[:20]
            if not receipt_valid(folder, identity):
                problems.append(f"session {session_id}: snapshot {identity[:12]} missing or damaged ({folder}); "
                                f"read by {len(numbers)} entries (first {numbers[0]})")
        return problems


def _append_line(path, line):
    """Append one line; first cut off an unfinished last line left by a crash (it was
    never read, so nothing that counted is lost)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file():
        data = path.read_bytes()
        end = data.rfind(b"\n") + 1
        if end < len(data):
            with open(path, "r+b") as handle:
                handle.truncate(end)
    with open(path, "a", encoding="utf-8", newline="\n") as handle:
        handle.write(line + "\n")
        handle.flush()
        os.fsync(handle.fileno())


def backup(root, target):
    """Mirror the ledger, attempts, scores, stored inputs, reports and pack manifests to
    `target` (copy new or changed files; never delete there). Returns files copied."""
    root, target = Path(root), Path(target)
    copied = 0
    for folder in ("ledger", "attempts", "scores", "inputs", "reports", "packs", "learning"):
        for path in sorted((root / folder).rglob("*")) if (root / folder).is_dir() else []:
            if not path.is_file() or path.suffix in (".lock", ".tmp") or (folder == "packs" and path.suffix == ".pkl"):
                continue
            out = target / path.relative_to(root)
            if out.is_file() and out.stat().st_size == path.stat().st_size and sha256_file(out) == sha256_file(path):
                continue
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, out)
            copied += 1
    stamp = {"target": str(target), "at_utc": _now_iso(), "files_copied": copied}
    (root / "backup.json").write_text(json.dumps(stamp, indent=1), encoding="utf-8")
    return copied


def _now_iso():
    import pandas as pd
    return pd.Timestamp.now(tz="UTC").isoformat()
