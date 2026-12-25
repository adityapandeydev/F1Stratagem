"""One list of sealed rounds; a copy of the archive opens them session by session."""
import json

from f1data import sealed


def test_a_copy_opens_a_sealed_round_one_session_at_a_time(tmp_path, monkeypatch):
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2026-21", "2026-22"}))
    assert sealed.is_sealed("2026-21") and sealed.is_sealed("2026-21-1") and not sealed.is_sealed("2026-20-5")
    assert sealed.is_sealed("2026-21-1", tmp_path) and sealed.rounds(tmp_path) == sealed.ROUNDS
    (tmp_path / sealed.OPENED).write_text(json.dumps({"2026-21-1": "2026-11-20T02:00Z"}))
    assert not sealed.is_sealed("2026-21-1", tmp_path) and sealed.is_sealed("2026-21-4", tmp_path)
    assert sealed.is_sealed("2026-21", tmp_path)                       # its race is still closed
    (tmp_path / sealed.OPENED).write_text(json.dumps({f"2026-21-{s}": "x" for s in range(1, 6)}))
    assert not sealed.is_sealed("2026-21", tmp_path) and sealed.rounds(tmp_path) == {"2026-22"}
    assert sealed.is_sealed("2026-21")                                 # only in that copy
