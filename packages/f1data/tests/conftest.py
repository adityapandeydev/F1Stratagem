import pytest

from f1data import sealed


@pytest.fixture(autouse=True)
def sealed_rounds(monkeypatch):
    """The tests' own sealed rounds: opening one of the project's changes nothing here."""
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2026-21", "2026-22", "2026-23"}))
