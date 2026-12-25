"""The rounds nobody may read yet.

`config/sealed-rounds.json` is the one list of the project: a round on it is not downloaded into the
archive, read by a model, computed or shown. Taking a round off the list opens it for everything.

A copy of the archive may open them earlier, one session at a time: `opened-sessions.json` in its
data root ({session ID: when it was opened}). There a session is open once it is listed, and a round
once its race is. The archive itself has no such file.

A folder that keeps the downloads of sealed rounds apart is marked by a file SEALED.md; only there may they be
downloaded.
"""
import json
from pathlib import Path

LIST = Path(__file__).parent / "config" / "sealed-rounds.json"
ROUNDS = frozenset(json.loads(LIST.read_text(encoding="utf-8"))["rounds"])
OPENED, MARK = "opened-sessions.json", "SEALED.md"
RACE_SLOT = 5


def opened(root):
    """The sessions the data root has opened."""
    path = Path(root) / OPENED
    return frozenset(json.loads(path.read_text(encoding="utf-8"))) if path.is_file() else frozenset()


def rounds(root=None):
    """The rounds still sealed; `root`: in this data root."""
    if root is None or not ROUNDS:
        return ROUNDS
    done = opened(root)
    return frozenset(r for r in ROUNDS if f"{r}-{RACE_SLOT}" not in done)


def refused(root):
    """The rounds that may not be downloaded into this data root."""
    return frozenset() if (Path(root) / MARK).is_file() else rounds(root)


def is_sealed(key, root=None):
    """Whether an event (2026-21) or a session (2026-21-4) is sealed."""
    event, _, slot = str(key).partition("-")[2].partition("-")
    event = f"{str(key)[:4]}-{event}"
    if event not in ROUNDS:
        return False
    return root is None or f"{event}-{slot or RACE_SLOT}" not in opened(root)
