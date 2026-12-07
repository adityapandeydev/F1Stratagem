import pytest

from predictor import envelope


def _first_pass(monkeypatch, team):
    monkeypatch.setattr(envelope, "geometry", lambda path: (None, None))
    calls = []

    def fit_session(laps_by_team, path, curv, slope, field=None, lat_prior=None):
        calls.append(field)
        return {"team": {p: team.get(p) for p in envelope.PARAMS}}
    monkeypatch.setattr(envelope, "fit_session", fit_session)
    return calls


def test_the_lateral_grip_is_never_defaulted(monkeypatch):
    """Owner 2026-12-07: lat_mu and aero are fitted in pass 1; with no team's apex fit the envelope is not built on
    chosen values, it stops with the reason (as the drag does)."""
    assert "lat_mu" not in envelope.FIRST_PASS_DEFAULTS and "aero" not in envelope.FIRST_PASS_DEFAULTS
    calls = _first_pass(monkeypatch, {"drag": 0.0007, "power": 1.0})
    with pytest.raises(ValueError, match="lateral grip"):
        envelope.fit_two_step({}, None)
    assert calls == [None], "stopped after pass 1, before any pass used the field"


def test_the_drag_check_comes_first(monkeypatch):
    _first_pass(monkeypatch, {"lat_mu": 1.6, "aero": 0.004})
    with pytest.raises(ValueError, match="field drag"):
        envelope.fit_two_step({}, None)
