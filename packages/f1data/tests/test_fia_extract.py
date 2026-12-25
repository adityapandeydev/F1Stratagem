import types

import pytest

from f1data import fia_extract as fx

PU_LINES = """Technical Delegate's Report
N° Car Driver ICE TC MGU-H MGU-K ES CE EX
01 RBR Honda RBPT Max Verstappen 4 4 4 4 2 2 5
63 Mercedes George Russell 2 2 2 2 1 1 2
27 Haas Ferrari Nico Hülkenberg 2 2 2 2 2 2 3""".splitlines()


def test_usage_rows_split_number_name_and_counts():
    columns = ["ICE", "TC", "MGU-H", "MGU-K", "ES", "CE", "EX"]
    rows = fx.usage_rows(PU_LINES, columns)
    assert rows[0] == {"driver_number": 1, "car_driver": "RBR Honda RBPT Max Verstappen", "ICE": 4, "TC": 4,
                       "MGU-H": 4, "MGU-K": 4, "ES": 2, "CE": 2, "EX": 5}
    assert [r["driver_number"] for r in rows] == [1, 63, 27]


def test_usage_check_rejects_partial_tables():
    rows = fx.usage_rows(PU_LINES, ["ICE", "TC", "MGU-H", "MGU-K", "ES", "CE", "EX"])
    with pytest.raises(fx.ExtractionProblem, match="3 driver rows"):
        fx.check_usage(rows, ["ICE"], "PU usage")


@pytest.mark.parametrize("name, team", [
    ("ORACLE RED BULL RACING", "red_bull"), ("Red Bull Racing", "red_bull"),
    ("VISA CASH APP RB FORMULA ONE TEAM", "rb"), ("*Mercedes-AMG PETRONAS F1 Team*", "mercedes"),
    ("Stake F1 Team KICK Sauber", "sauber"), ("MONEYGRAM HAAS F1 TEAM", "haas"),
    ("ASTON MARTIN ARAMCO COGNIZANT F1 TEAM", "aston_martin"), ("Primary reason", None),
])
def test_team_ids(name, team):
    assert fx.team_id(name) == team


def test_team_line_sits_above_headings_in_any_order():
    lines = ["Car Presentation – Japanese Grand Prix", "McLaren Formula 1 Team",
             "Primary reason Geometric differences compared to previous", "Updated Brief description", "1 Floor Body ..."]
    assert fx._team_name(lines) == "McLaren Formula 1 Team"
    assert fx._team_name(["the rear corner allows an increased expansion,"]) is None
    # a description line starting "Updated" on a continuation page is not a heading
    assert fx._team_name(["The bib geometry has been updated", "Performance -", "Updated bib and keel"]) is None
    assert fx._team_name(["Car Presentation – X", "WILLIAMS RACING", "No updates submitted for this event."]) \
        == "WILLIAMS RACING"


def test_column_assignment_keeps_item_numbers_separate():
    edges = dict(fx.DEFAULT_EDGES)
    assert fx._column_of(84, edges) is None          # item number
    assert fx._column_of(106, edges) == "component"  # text starting left of its heading
    assert fx._column_of(196, edges) == "primary_reason"
    assert fx._column_of(531, edges) == "description"


def test_pirelli_patterns():
    text = ("Compound C2 C1 C3 10 12 Slicks Intermediate Wet Front 26.0 psi 25.0 psi 22.0 psi "
            "Rear 22.5 psi 23.5 psi 20.5 psi Camber limit -1.5° -2.75°")
    assert fx.PRESSURE_ROW.findall(text) == [("Front", "26.0", "25.0", "22.0"), ("Rear", "22.5", "23.5", "20.5")]
    assert fx.CAMBER.search(text).groups() == ("-1.5", "-2.75")


def test_kind_of_skips_procedures_and_testing():
    base = {"category": "car_presentation", "event": "Saudi Arabian Grand Prix"}
    assert fx.kind_of({**base, "title": "Car Presentation Submissions"}) == "car_updates"
    assert fx.kind_of({**base, "title": "Car Presentation and Display Procedure"}) is None
    tyres = {"category": "tyres", "title": "Event Notes - Pirelli Preview"}
    assert fx.kind_of({**tyres, "event": "Bahrain Grand Prix"}) == "tyre_nominations"
    assert fx.kind_of({**tyres, "event": "Bahrain Tests Season"}) is None


class FakeTable:
    def __init__(self, cells):
        self.cells = cells


def word(text, x0, top, width=20):
    return {"text": text, "x0": x0, "x1": x0 + width, "top": top, "bottom": top + 8}


def test_cells_keep_overflowing_words_in_their_column_and_share_merged_cells():
    """Columns are bounded by cell borders, not headings: 'Revised' starts left of the
    geometry heading but inside the geometry cell. Items 2 and 3 share one merged
    description cell (as on Ferrari's 2024 Las Vegas sheet)."""
    cells = [
        (73, 176, 100, 234), (100, 176, 179, 234), (179, 176, 277, 234), (277, 176, 526, 234),
        (531, 176, 764, 205), (531, 205, 764, 234),                      # description stripes, item 1
        (73, 234, 100, 275), (100, 234, 179, 275), (179, 234, 277, 275), (277, 234, 526, 275),
        (73, 275, 100, 315), (100, 275, 179, 315), (179, 275, 277, 315), (277, 275, 526, 315),
        (526, 234, 769, 315),                                            # merged description, items 2-3
        (100, 176, 106, 234),                                            # thin spacer, ignored
    ]
    words = [word("1", 84, 200, 5), word("Front", 110, 200), word("Performance", 185, 195, 50),
             word("Revised", 282, 195, 30), word("wing", 290, 210), word("Own", 540, 185), word("text", 540, 215),
             word("2", 84, 250, 5), word("Floor", 110, 250), word("Flow", 185, 250), word("Fences", 290, 250),
             word("Shared", 540, 280),
             word("3", 84, 290, 5), word("Edge", 110, 290), word("Flow", 185, 290), word("Floor", 290, 290)]
    numbers = [w for w in words if w["text"] in ("1", "2", "3")]
    rows = dict(fx._rows_from_cells(FakeTable(cells), words, numbers))
    assert rows[1] == {"component": "Front", "primary_reason": "Performance", "geometric_difference": "Revised wing",
                       "description": "Own text"}
    assert rows[2]["description"] == rows[3]["description"] == "Shared"
    assert rows[3]["geometric_difference"] == "Floor"


def test_cells_without_four_columns_fall_back():
    cells = [(73, 176, 100, 234), (100, 176, 526, 234)]
    assert fx._rows_from_cells(FakeTable(cells), [word("1", 84, 200, 5)], [word("1", 84, 200, 5)]) is None


class FakePage:
    def __init__(self, rects):
        self.rects = rects


def rule(top, x0, x1):
    return {"top": top, "height": 0.7, "x0": x0, "x1": x1, "width": x1 - x0}


COLUMNS = [(73, 103), (103, 172), (172, 267), (267, 521), (521, 770)]


def test_rules_split_rows_and_handle_merged_and_missing_dividers():
    """Item 1 spans several text lines (strips are ignored: only thin rules count).
    Items 2-3: the description column has no divider between them but the number
    column does -> shared cell. Items 3-4: no divider in any column (as on Haas's
    2024 China sheet) -> split halfway between the item numbers."""
    rects = [rule(y, x0, x1) for y in (154, 185, 230, 360) for x0, x1 in COLUMNS]
    rects += [rule(274, x0, x1) for x0, x1 in COLUMNS[:4]]           # no divider in description column
    rects += [{"top": 190, "height": 14, "x0": 521, "x1": 770, "width": 249}]  # background strip
    words = [word("1", 84, 203, 5), word("Floor", 110, 203), word("Flow", 180, 203), word("Improved", 280, 203),
             word("Line1", 530, 189), word("Line2", 530, 204), word("Line3", 530, 218),
             word("2", 84, 248, 5), word("Edge", 110, 248), word("Load", 180, 248), word("Shared", 530, 240),
             word("3", 84, 292, 5), word("Cover", 110, 292), word("Drag", 180, 292), word("Slim", 280, 292),
             word("Own3", 530, 285),
             word("4", 84, 330, 5), word("Rear", 110, 330), word("Flow", 180, 330), word("Own4", 530, 335)]
    numbers = [w for w in words if w["text"] in "1234" and w["x0"] < 100]
    rows = dict(fx._rows_from_rules(FakePage(rects), words, numbers))
    assert rows[1]["description"] == "Line1 Line2 Line3"
    assert rows[2]["description"].startswith("Shared")       # merged cell spans items 2 and 3
    assert rows[3]["component"] == "Cover" and rows[4]["component"] == "Rear"
    assert rows[4]["description"] == "Own4"                  # missing divider: split between 3 and 4
    assert "Own4" not in rows[3]["description"]


def test_rules_need_five_columns():
    assert fx._rows_from_rules(FakePage([rule(154, 73, 770)]), [], [word("1", 84, 200, 5)]) is None


def test_rows_without_names_and_wrong_numbers_are_kept():
    # 2019: team and driver wrap above and below the numbers
    assert fx.usage_rows(["07 1 1 1 1 1 1"], ["ICE", "TC", "MGU-H", "MGU-K", "ES", "CE"])[0]["car_driver"] == ""
    # 2025 China prints Hadjar under Lawson's 30: distinct rows, not duplicates
    rows = [{"driver_number": 30, "car_driver": n, "ICE": 1} for n in ("Liam Lawson", "Isack Hadjar")]
    rows += [{"driver_number": i, "car_driver": str(i), "ICE": 1} for i in range(1, 19)]
    fx.check_usage(rows, ["ICE"], "PU usage")


def hw(text, x0, top):
    return {"text": text, "x0": x0, "x1": x0 + 6 * len(text), "top": top, "bottom": top + 8}


def test_pu_headings_stack_across_lines():
    """2026 sheets wrap headings: "MGU" over "-K", "PU-" over "CE"/"ANC", with the
    second line up to 11 pt below "Driver"."""
    words = [hw("Driver", 146, 388), hw("ICE", 310, 388), hw("TC", 341, 388), hw("EXH", 373, 388),
             hw("MGU", 417, 388), hw("ES", 455, 388), hw("PU-", 479, 388), hw("PU-", 509, 388),
             hw("-K", 420, 399), hw("CE", 482, 399), hw("ANC", 509, 399)]
    assert fx.pu_columns(words) == ["ICE", "TC", "EXH", "MGU-K", "ES", "PU-CE", "PU-ANC"]


def test_rows_with_missing_or_garbled_numbers_are_kept_and_short_rows_reported():
    columns = ["ICE", "TC", "EXH", "MGU-K", "ES", "PU-CE", "PU-ANC"]
    lines = ["McLaren Renault Carlos Sainz 6 5 5 5 5 4 4",                 # no number printed
             "i Aston Martin Aramco Honda Lance Stroll 6 7 3 5 8 7 9",      # number printed as "i"
             "31 Haas Ferrari Esteban Ocon 4 4 4 3 3 3",                    # one value missing
             "From The FIA Formula One Technical Delegate Document 17"]
    warnings = []
    rows = fx.usage_rows(lines, columns, warnings)
    assert [(r["driver_number"], r["car_driver"]) for r in rows] == [
        (None, "McLaren Renault Carlos Sainz"), (None, "Aston Martin Aramco Honda Lance Stroll")]
    assert len(warnings) == 1 and "Esteban Ocon" in warnings[0]


def test_corrections_file_is_valid_and_keyed_by_file_and_page():
    fixes = fx.load_corrections()
    assert fixes, "config/fia-corrections.json should exist"
    for (file, page), entry in fixes.items():
        assert file.startswith("pdf/") and page >= 1
        assert entry["status"] in ("no_updates", "updates")
        for update in entry.get("updates", []):
            assert set(update) == {"item", "component", "primary_reason", "geometric_difference", "description"}


def test_join_reads_each_line_left_to_right():
    words = [word("Performance", 185, 204.0, 50), word("-", 245, 205.2, 3), word("Flow", 185, 218.0)]
    assert fx._join(words) == "Performance - Flow"


def test_missing_corrections_file_fails_loudly(tmp_path):
    with pytest.raises(FileNotFoundError):
        fx.load_corrections(tmp_path / "absent.json")


def _decision(body, car="77", document=42):
    return (f"From The Stewards\nDocument {document}\nDate 27 August 2022\nThe Stewards, having received a report,\n"
            f"No / Driver {car} - Valtteri Bottas\nSession Practice 2\nFact Power unit change\n"
            f"Decision {body}\nReason The decision follows.")


def test_a_grid_penalty_decision_is_parsed_with_what_it_replaces():
    from f1data.fia_extract import parse_grid_penalty
    row = parse_grid_penalty(_decision("Drop of 5 grid positions. Decision 26 is cancelled and replaced by this one."))
    assert row["places"] == 5 and row["replaces"] == 26 and row["fia_document"] == 42 and not row["cancellation"]


def test_a_decision_that_only_cancels_an_earlier_one_is_kept():
    """Review 2026-11-27: without grid wording the decision was dropped before its
    'cancelled' clause was read, leaving the cancelled penalty in force."""
    from f1data.fia_extract import parse_grid_penalty
    row = parse_grid_penalty(_decision("Decision 26 is cancelled. No further action."))
    assert row["cancellation"] and row["replaces"] == 26 and row["places"] is None
    assert not row["back_of_grid"] and not row["pit_lane"] and row["driver_number"] == "77"
    other = parse_grid_penalty(_decision("The penalty in Document No. 31 has been withdrawn."))
    assert other["cancellation"] and other["replaces"] == 31
    assert parse_grid_penalty(_decision("Document 31 has been withdrawn.").replace("No / Driver 77", "Team"))[
        "replaces"] == 31                                    # a cancellation needs no car
    assert parse_grid_penalty(_decision("This decision supersedes Document 18."))["replaces"] == 18
    assert parse_grid_penalty(_decision("Reprimand (driving standard).")) is None


def test_a_withdrawn_penalty_is_not_imposed_again():
    """Review 2026-11-27: grid wording in a sentence withdrawing the old penalty was read
    as a new one, and a cancellation that denies any penalty lost its supersession."""
    from f1data.fia_extract import parse_grid_penalty
    row = parse_grid_penalty(_decision("Decision 26 is cancelled. The five grid place penalty is withdrawn."))
    assert row["cancellation"] and row["replaces"] == 26 and row["places"] is None
    text = _decision("Decision 26 is cancelled. No grid penalty applies.").replace("No / Driver 77", "Team")
    row = parse_grid_penalty(text)
    assert row is not None and row["cancellation"] and row["replaces"] == 26 and row["driver_number"] is None
    # Belgium 2022: the cancellation imposes a replacement drop
    row = parse_grid_penalty(_decision("Decision 26 is cancelled and replaced by Drop of 5 Grid Positions."))
    assert not row["cancellation"] and row["replaces"] == 26 and row["places"] == 5
    assert parse_grid_penalty(_decision("Drop of 10 grid positions."))["places"] == 10
    # withdrawal and a new penalty in one sentence: the new drop is kept
    row = parse_grid_penalty(_decision("Decision 26 is cancelled, the five grid place penalty is withdrawn "
                                       "and a drop of two grid positions is imposed."))
    assert not row["cancellation"] and row["replaces"] == 26 and row["places"] == 2


def test_an_extraction_of_some_seasons_keeps_the_other_seasons_rows(tmp_path, monkeypatch):
    """Review 2026-11-27: a season-filtered run wrote only its own rows over the table."""
    import contextlib
    import json
    import pandas as pd
    entry = {"category": "entry_list", "title": "Entry List", "event": "Australian Grand Prix", "season": 2026,
             "event_id": 1, "doc_number": 13, "published_utc": "2026-03-06T00:10:00+00:00", "url": "u", "sha256": "s"}
    (tmp_path / "manifest.json").write_text(json.dumps({"files": {"pdf/2026/a/doc-013.pdf": entry}}))
    (tmp_path / "tables").mkdir()
    pd.DataFrame({"season": [2019, 2026], "driver_name": ["Old Driver", "Stale Row"]}).to_parquet(
        tmp_path / "tables" / "entry_lists.parquet")
    monkeypatch.setattr(fx.pdfplumber, "open", lambda path: contextlib.nullcontext(object()))
    monkeypatch.setattr(fx, "parse_entry_list", lambda pdf: [{"raw_number": "81", "driver_name": "Oscar Piastri",
                                                               "nationality": "AUS", "team": "McLaren", "role": "race"}])
    fx.extract(tmp_path, seasons=[2026], kinds=["entry_lists"])
    table = pd.read_parquet(tmp_path / "tables" / "entry_lists.parquet")
    assert sorted(table.driver_name) == ["Old Driver", "Oscar Piastri"]      # 2019 kept, 2026 replaced


def _penalty_archive(tmp_path, monkeypatch, decisions):
    """A temporary FIA root: an older penalty table (2024 and a stale 2025 row, no
    cancellation column), an extraction report, and 2025 decision documents whose
    parsed rows are `decisions` (file -> row or None)."""
    import contextlib
    import json
    import pandas as pd
    files = {}
    for i, name in enumerate(decisions):
        files[name] = {"category": "infringement", "title": f"Infringement {i}", "event": "Japanese Grand Prix",
                       "season": 2025, "event_id": 3, "doc_number": 40 + i,
                       "published_utc": "2025-04-05T08:00:00+00:00", "url": "u", "sha256": "s"}
    (tmp_path / "manifest.json").write_text(json.dumps({"files": files}))
    (tmp_path / "tables").mkdir()
    old = pd.DataFrame({"season": [2024, 2025], "event": ["Japanese Grand Prix"] * 2, "driver_number": ["4", "99"],
                        "session": ["Practice 1"] * 2, "decision": ["Drop of 3 grid positions."] * 2,
                        "places": [3.0, 3.0], "back_of_grid": [False] * 2, "pit_lane": [False] * 2,
                        "next_event": [False] * 2, "fia_document": [10, 11], "replaces": [None, None],
                        "file": ["old-2024.pdf", "stale-2025.pdf"], "doc_number": [10, 11],
                        "published_utc": ["2024-04-05T08:00:00+00:00", "2025-04-05T07:00:00+00:00"]})
    old.to_parquet(tmp_path / "tables" / "grid_penalties.parquet")
    (tmp_path / "tables" / "extract-problems.json").write_text(json.dumps(
        {"documents_parsed": {"grid_penalties": 2}, "corrections_applied": 3, "problems": []}))
    monkeypatch.setattr(fx.pdfplumber, "open", lambda path: contextlib.nullcontext(
        types.SimpleNamespace(pages=[types.SimpleNamespace(extract_text=lambda: str(path))])))
    monkeypatch.setattr(fx, "parse_grid_penalty", lambda text: next(
        (row for name, row in decisions.items() if text.endswith(name)), None))


def test_a_season_extraction_merged_into_an_older_penalty_table_keeps_its_penalties(tmp_path, monkeypatch):
    """Review 2026-11-27: concatenating with a table without `cancellation` stored
    False as the string "False", which the reference read as true and dropped."""
    import pandas as pd
    from f1data.reference import grid_penalties
    row = {"driver_number": "55", "session": "Practice 2", "decision": "Drop of 10 grid positions.", "places": 10,
           "back_of_grid": False, "pit_lane": False, "next_event": False, "fia_document": 40, "replaces": None,
           "cancellation": False}
    _penalty_archive(tmp_path, monkeypatch, {"doc-040.pdf": row})
    fx.extract(tmp_path, seasons={2025})                   # seasons only, with an existing report: no TypeError
    table = pd.read_parquet(tmp_path / "tables" / "grid_penalties.parquet")
    assert str(table.cancellation.dtype) == "boolean" and not table.cancellation.any()
    assert sorted(table.driver_number) == ["4", "55"]      # 2024 kept, the stale 2025 row replaced
    root = tmp_path.parent / "data"
    (root / "external").mkdir(parents=True)
    (tmp_path).rename(root / "external" / "fia")
    sessions = pd.DataFrame({"event_key": ["2024-03", "2025-03"], "session_type": ["R", "R"],
                             "scheduled_start_utc": [pd.Timestamp("2024-04-07 05:00", tz="UTC"),
                                                     pd.Timestamp("2025-04-06 05:00", tz="UTC")]})
    events = pd.DataFrame({"season": [2024, 2025], "event_name": ["Japanese Grand Prix"] * 2,
                           "event_key": ["2024-03", "2025-03"]})
    served = grid_penalties(root, sessions, events)
    assert sorted(served.driver_number) == ["4", "55"]


def test_a_season_whose_rows_are_all_gone_loses_its_stale_rows(tmp_path, monkeypatch):
    import pandas as pd
    _penalty_archive(tmp_path, monkeypatch, {"doc-040.pdf": None})     # parsed: no grid penalty
    fx.extract(tmp_path, seasons={2025}, kinds=["grid_penalties"])
    table = pd.read_parquet(tmp_path / "tables" / "grid_penalties.parquet")
    assert list(table.driver_number) == ["4"]


def test_a_season_with_an_unreadable_document_keeps_its_earlier_rows(tmp_path, monkeypatch):
    """Review 2026-11-27: a parser error was recorded and the season's rows were then
    replaced by the empty result, erasing valid rows."""
    import pandas as pd
    _penalty_archive(tmp_path, monkeypatch, {"doc-040.pdf": None})

    def broken(text):
        raise fx.ExtractionProblem("unreadable")
    monkeypatch.setattr(fx, "parse_grid_penalty", broken)
    _, _, problems = fx.extract(tmp_path, seasons={2025}, kinds=["grid_penalties"])
    table = pd.read_parquet(tmp_path / "tables" / "grid_penalties.parquet")
    assert sorted(table.driver_number) == ["4", "99"] and [p["error"] for p in problems] == ["unreadable"]


def _grid_reading(rows=None, **extra):
    rows = rows or [{"grid_position": i + 1, "raw_number": str(n), "status": "grid"}
                    for i, n in enumerate([44, 33, 16, 5, 77, 10, 55, 4, 3, 27, 11, 18, 23, 26, 63, 88, 99, 7])] + \
        [{"grid_position": None, "raw_number": "8", "status": "pit_lane"}]
    return {"file": "pdf/2019/a/doc-1.pdf", "page": 2, "title": "Final Starting Grid", "approved": "yes",
            "rows": rows, **extra}


def _write_readings(tmp_path, *readings):
    import json
    path = tmp_path / "fia-corrections.json"
    path.write_text(json.dumps({"car_presentation": [], "starting_grids": list(readings)}))
    return path


def test_grid_readings_in_the_corrections_file_are_valid():
    readings = fx.load_grid_corrections()
    assert len(readings) == 44 and sum(len(r["rows"]) for r in readings.values()) == 880
    for file, reading in readings.items():
        assert file.startswith("pdf/") and reading["approved"]


def test_a_grid_reading_gives_pit_lane_starters_the_parsers_slots(tmp_path):
    rows = fx.load_grid_corrections(_write_readings(tmp_path, _grid_reading()))["pdf/2019/a/doc-1.pdf"]["rows"]
    assert rows[-1] == {"grid_position": 19, "raw_number": "8", "status": "pit_lane"}
    assert [r["grid_position"] for r in rows] == list(range(1, 20))


@pytest.mark.parametrize("change, message", [
    (lambda r: r.update(approved=""), "not approved"),
    (lambda r: r["rows"][3].update(grid_position=5), "expected 4"),
    (lambda r: r["rows"][3].update(raw_number="44"), "twice"),
    (lambda r: r["rows"].insert(0, r["rows"].pop()), "in order"),
    (lambda r: r["rows"].append({"grid_position": 20, "raw_number": "6", "status": "withdrawn"}), "expected None"),
])
def test_a_wrong_grid_reading_is_refused(tmp_path, change, message):
    reading = _grid_reading()
    change(reading)
    with pytest.raises(ValueError, match=message):
        fx.load_grid_corrections(_write_readings(tmp_path, reading))


def _grid_archive(tmp_path, monkeypatch, parsed, readings):
    """A temporary FIA root with one 2019 final grid whose parser returns `parsed`
    (None: no text layer) and the manual readings `readings`."""
    import contextlib
    import json
    entry = {"category": "starting_grid", "title": "Final Starting Grid", "event": "Austrian Grand Prix",
             "season": 2019, "event_id": 9, "doc_number": 1, "published_utc": "2019-06-30T11:00:00+00:00",
             "url": "u", "sha256": "s"}
    (tmp_path / "manifest.json").write_text(json.dumps({"files": {"pdf/2019/a/doc-1.pdf": entry}}))
    (tmp_path / "tables").mkdir()
    monkeypatch.setattr(fx.pdfplumber, "open", lambda path: contextlib.nullcontext(object()))

    def parse(pdf):
        if parsed is None:
            raise fx.ExtractionProblem("starting grid: only 0 slots read (no text layer?)")
        return parsed
    monkeypatch.setattr(fx, "parse_starting_grid", parse)
    monkeypatch.setattr(fx, "load_grid_corrections", lambda: readings)


def test_a_grid_without_a_text_layer_uses_its_approved_reading(tmp_path, monkeypatch):
    import json
    import pandas as pd
    readings = fx.load_grid_corrections(_write_readings(tmp_path, _grid_reading()))
    root = tmp_path / "fia"
    root.mkdir()
    _grid_archive(root, monkeypatch, None, readings)
    _, _, problems = fx.extract(root, seasons=[2019], kinds=["starting_grids"])
    table = pd.read_parquet(root / "tables" / "starting_grids.parquet")
    assert problems == [] and len(table) == 19 and set(table.method) == {"manual"}
    assert list(table.raw_number[:3]) == ["44", "33", "16"] and table.status.iloc[-1] == "pit_lane"
    report = json.loads((root / "tables" / "extract-problems.json").read_text())
    assert report["starting_grids_read_manually"] == 1


def test_a_parsed_grid_is_never_replaced_by_a_reading(tmp_path, monkeypatch):
    import pandas as pd
    readings = fx.load_grid_corrections(_write_readings(tmp_path, _grid_reading()))
    root = tmp_path / "fia"
    root.mkdir()
    parsed = [{"grid_position": i + 1, "raw_number": str(n), "status": "grid"} for i, n in enumerate(range(60, 72))]
    _grid_archive(root, monkeypatch, parsed, readings)
    _, _, problems = fx.extract(root, seasons=[2019], kinds=["starting_grids"])
    table = pd.read_parquet(root / "tables" / "starting_grids.parquet")
    assert list(table.raw_number) == [str(n) for n in range(60, 72)] and set(table.method) == {"parsed"}
    assert len(problems) == 1 and "text layer was parsed" in problems[0]["error"]


def test_a_grid_without_a_text_layer_or_reading_is_reported(tmp_path, monkeypatch):
    import pandas as pd
    _grid_archive(tmp_path, monkeypatch, None, {})
    pd.DataFrame({"season": [2019], "raw_number": ["1"]}).to_parquet(tmp_path / "tables" / "starting_grids.parquet")
    _, _, problems = fx.extract(tmp_path, seasons=[2019], kinds=["starting_grids"])
    assert [p["error"] for p in problems] == ["starting grid: only 0 slots read (no text layer?)"]
    assert list(pd.read_parquet(tmp_path / "tables" / "starting_grids.parquet").raw_number) == ["1"]   # kept


def _contact(outcome, reason):
    return f"No / Driver 33 - Max Verstappen Session Race Fact Collision with car 44. Decision {outcome} Reason {reason}"


@pytest.mark.parametrize("outcome, reason, cleared", [
    # a penalty stands, whatever the reasons say about the other driver
    ("10 second time penalty.", "It was apparent that neither driver wanted to take the lead.", False),
    ("Reprimand (Driving).", "The driver of car 33 was predominantly to blame.", False),
    ("No further action.", "The Stewards reviewed the evidence.", True),
    ("No penalty is imposed.", "The Stewards find neither driver wholly to blame.", True),
])
def test_a_collision_is_cleared_only_when_nothing_is_imposed(outcome, reason, cleared):
    row = fx.parse_collision(_contact(outcome, reason), "Decision - Car 33 - Causing a collision")
    assert row == {"driver_number": "33", "others": "44", "session": "race", "collision": True, "cleared": cleared}


@pytest.mark.parametrize("title", ["Decision - Car 33 - Pit entry incident", "Decision - Car 33 - Incident on reconnaissance laps",
                                   "Decision - Car 33 - Track limits", "Summons - Car 33 - Collision"])
def test_decisions_about_something_else_are_no_collisions(title):
    assert fx.parse_collision(_contact("Reprimand.", "None."), title) is None


def test_a_grid_penalty_is_the_cars_or_the_drivers():
    from f1data.fia_extract import parse_penalty_reason
    def whose(fact, reason=""):
        return parse_penalty_reason(f"Session Qualifying\nFact {fact}\nOffence Breach of Article 1.\nDecision Drop of 5 grid "
                                    f"positions.\nReason {reason}")["whose"]
    assert whose("A 5th Internal Combustion Engine (ICE) has been used.") == "car"
    assert whose("The setup of the suspension has been changed\nwhile under parc ferm\u00e9.") == "car"
    assert whose("The front wing/nose assembly has been changed.") == "car"
    assert whose("The following parts have been replaced and changes to the setup have been made: Floor.") == "car"
    assert whose("The team did not cover Car 10 after the chequered flag and a 4th Energy Store has been used.") == "car"
    assert whose("Car 99 unnecessarily impeded car 18.") == "driver"
    assert whose("Car 27 overtook 2 cars in the tunnel section of the pit exit road.") == "driver"
    assert whose("Car 11 failed to leave the track with serious mechanical difficulties after damaging the rear wing.") == "driver"
    # the same fact, once the driver's doing and once the team's
    fact = "Entering fast lane in the pit lane before a re-start time was confirmed."
    assert whose(fact) == "driver"
    assert whose(fact, "He gave the instruction for the cars to be\nreleased, in error.") == "car"
    assert whose("Something nobody foresaw.") is None


def test_a_team_without_an_update_in_every_wording():
    from f1data.fia_extract import NO_UPDATES
    for line in ("No updates submitted for this event.", "No Updates", "No updates.", "No update for this event"):
        assert NO_UPDATES.search(line)
    for line in ("There are no updates to the wing profile here", "No update was needed as the floor", "Updated floor edge"):
        assert not NO_UPDATES.search(line)


def test_contact_with_another_car_is_the_drivers_doing():
    from f1data.fia_extract import parse_penalty_reason
    text = "Session Race\nFact Car 1 made contact with Car 2 in turn 14\nInfringementBreach of Appendix L\nDecision Drop of 5"
    assert parse_penalty_reason(text)["whose"] == "driver"
