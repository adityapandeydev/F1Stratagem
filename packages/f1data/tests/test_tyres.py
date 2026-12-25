import pandas as pd

from f1data import sealed, tyres


def write_events(root, rows):
    (root / "reference").mkdir(parents=True)
    pd.DataFrame(rows, columns=["event_key", "season", "round", "is_testing", "event_name", "race_date",
                                "race_time_utc"]).to_parquet(root / "reference" / "events.parquet")


def write_docs(root, rows):
    path = root / "external" / "fia" / "tables"
    path.mkdir(parents=True)
    pd.DataFrame(rows, columns=["season", "event", "doc_number", "title", "published_utc", "url", "hard", "medium",
                                "soft"]).to_parquet(path / "tyre_nominations.parquet")


EVENTS = [
    ("2025-19", 2025, 19, False, "United States Grand Prix", "2025-10-19", "19:00:00Z"),
    ("2025-20", 2025, 20, False, "Mexico City Grand Prix", "2025-10-26", "20:00:00Z"),
    ("2026-20", 2026, 20, False, "São Paulo Grand Prix", "2026-11-08", "17:00:00Z"),
    ("2026-21", 2026, 21, False, "Las Vegas Grand Prix", "2026-11-21", "04:00:00Z"),
]


def doc(season, event, n, published, compounds):
    return (season, event, n, "Event Notes - Pirelli Preview", published, "u", *compounds)


def test_documents_are_placed_by_name_or_date_and_the_last_one_before_the_race_counts(tmp_path):
    write_events(tmp_path, EVENTS)
    write_docs(tmp_path, [
        doc(2025, "United States Grand Prix", 1, "2025-10-15T10:00:00+00:00", ("C1", "C3", "C4")),
        doc(2025, "United States Grand Prix", 2, "2025-10-18T10:00:00+00:00", ("C1", "C3", "C4")),
        doc(2025, "United States Grand Prix", 3, "2025-10-20T10:00:00+00:00", ("C9", "C9", "C9")),  # after the race
        doc(2025, "Mexican Grand Prix", 1, "2025-10-22T10:00:00+00:00", ("C2", "C4", "C5")),  # FIA's own name
        doc(2026, "Las Vegas Grand Prix", 1, "2026-11-18T10:00:00+00:00", ("C3", "C4", "C5")),  # sealed
    ])
    n = tyres.nominations(tmp_path).set_index("event_key")
    assert list(n.index) == ["2025-19", "2025-20"]
    assert n.loc["2025-19", "source"].endswith("document 2: Event Notes - Pirelli Preview, published 2025-10-18")
    assert tuple(n.loc["2025-20", ["hard", "medium", "soft"]]) == ("C2", "C4", "C5")


def test_update_adds_only_new_events_and_check_compares(tmp_path):
    write_events(tmp_path, EVENTS)
    write_docs(tmp_path, [
        doc(2025, "United States Grand Prix", 1, "2025-10-15T10:00:00+00:00", ("C1", "C3", "C4")),
        doc(2025, "Mexico City Grand Prix", 1, "2025-10-22T10:00:00+00:00", ("C2", "C4", "C5")),
    ])
    table = tmp_path / "compounds.csv"
    pd.DataFrame([("2025-19", 2025, 19, "United States Grand Prix", "C1", "C2", "C4", "hand")],
                 columns=tyres.COLUMNS).to_csv(table, index=False)
    assert tyres.update(tmp_path, table) == ["2025-20"]
    assert tyres.update(tmp_path, table) == []
    rows = tyres.table(table)
    assert rows.set_index("event_key").loc["2025-19", "medium"] == "C2", "existing rows are never changed"
    agree, differ, missing = tyres.check(tmp_path, table)
    assert (agree, differ, missing) == (["2025-20"], ["2025-19"], [])


def test_every_nominated_compound_has_a_specification():
    rows = tyres.table()
    specs = tyres.specs()
    for r in rows.itertuples():
        for c in (r.hard, r.medium, r.soft):
            assert (r.season, c) in specs, (r.event_key, c)
    assert specs[(2022, "C1")] == specs[(2023, "C0")]
    assert specs[(2023, "C1")] != specs[(2022, "C1")]
    assert specs[(2025, "C1")] != specs[(2024, "C1")]
    assert specs[(2026, "C3")] != specs[(2025, "C3")]
    assert not set(rows.event_key) & sealed.ROUNDS

def test_sealed_name_variant_cannot_fall_back_to_an_open_race(tmp_path):
    write_events(tmp_path, EVENTS)
    write_docs(tmp_path, [
        doc(2026, "LAS-VEGAS GRAND PRIX", 1, "2026-11-06T10:00:00+00:00", ("C1", "C2", "C3")),
    ])
    assert tyres.nominations(tmp_path).empty


def test_a_sealed_round_under_another_name_is_left_unresolved_not_placed_on_an_open_race(tmp_path):
    """Review 2026-12-08: "Las Vegas GP" (an alias of the sealed Las Vegas Grand Prix) published before the open
    2026-20 race must not be placed on 2026-20 by date; in a season with sealed rounds an unmatched name stays
    unresolved and its compound values are never read. Other seasons keep the date fallback (Mexican / Mexico City)."""
    write_events(tmp_path, EVENTS)
    write_docs(tmp_path, [
        doc(2026, "São Paulo Grand Prix", 1, "2026-11-04T10:00:00+00:00", ("C2", "C3", "C4")),
        doc(2026, "Las Vegas GP", 2, "2026-11-06T10:00:00+00:00", ("C9", "C9", "C9")),
        doc(2025, "Mexican Grand Prix", 1, "2025-10-22T10:00:00+00:00", ("C2", "C4", "C5")),
    ])
    n = tyres.nominations(tmp_path)
    got = n.set_index("event_key")
    assert tuple(got.loc["2026-20", ["hard", "medium", "soft"]]) == ("C2", "C3", "C4")
    assert "C9" not in set(n.hard) | set(n.medium) | set(n.soft)
    assert n.attrs["unresolved"] == [(2026, "Las Vegas GP", 2)]
    assert tuple(got.loc["2025-20", ["hard", "medium", "soft"]]) == ("C2", "C4", "C5"), "date fallback outside"


def test_a_calendar_without_the_sealed_rounds_still_protects_their_season(tmp_path):
    """Review 2026-12-08 (second pass): the protected seasons come from SEALED itself, not from the sealed events being
    present in the local calendar. With the sealed round missing from events.parquet, "Las Vegas GP" published before
    the open 2026-20 race is still left unresolved instead of being placed on 2026-20 by date."""
    write_events(tmp_path, [e for e in EVENTS if e[0] not in sealed.ROUNDS])
    write_docs(tmp_path, [
        doc(2026, "São Paulo Grand Prix", 1, "2026-11-04T10:00:00+00:00", ("C2", "C3", "C4")),
        doc(2026, "Las Vegas GP", 2, "2026-11-06T10:00:00+00:00", ("C9", "C9", "C9")),
    ])
    n = tyres.nominations(tmp_path)
    assert tuple(n.set_index("event_key").loc["2026-20", ["hard", "medium", "soft"]]) == ("C2", "C3", "C4")
    assert "C9" not in set(n.hard) | set(n.medium) | set(n.soft)
    assert n.attrs["unresolved"] == [(2026, "Las Vegas GP", 2)]
