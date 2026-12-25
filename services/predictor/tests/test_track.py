import pytest

from f1data import circuits

from predictor import track
from predictor.archive import Archive


def test_every_event_from_2018_to_2024_has_one_layout():
    """Integration test: needs the local data archive; skipped without it."""
    from f1data.paths import default_data_root
    root = default_data_root()
    if not all((root / "reference" / f"{name}.parquet").exists() for name in ("events", "sessions", "entrants")):
        pytest.skip("no local archive")
    archive = Archive(root)
    events = archive.events[(archive.events.season >= 2018) & (archive.events.season <= 2024) & ~archive.events.is_testing]
    table = circuits.layouts()
    missing = [e.event_key for e in events.itertuples() if track.layout_of(e.circuit_id, e.season, e.event_key, table) is None]
    assert missing == []
    assert track.layout_of("bahrain", 2020, "2020-15", table) == "bahrain/grand_prix"
    assert track.layout_of("bahrain", 2020, "2020-16", table) == "bahrain/outer"
    assert track.layout_of("catalunya", 2023, "2023-07", table) == "catalunya/no_chicane"


def test_layout_lookup_without_the_archive():
    """Portable: the layout table alone, no archive needed."""
    table = circuits.layouts()
    assert track.layout_of("bahrain", 2020, "2020-15", table) == "bahrain/grand_prix"
    assert track.layout_of("bahrain", 2020, "2020-16", table) == "bahrain/outer"
    assert track.layout_of("catalunya", 2021, "2021-04", table) == "catalunya/with_chicane_2021"
    assert track.layout_of("catalunya", 2023, "2023-07", table) == "catalunya/no_chicane"
    assert track.layout_of("nowhere", 2021, "2021-01", table) is None
    assert (table.layout_from <= table.layout_to).all() and table.turns.gt(0).all()
