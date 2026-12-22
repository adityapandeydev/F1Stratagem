from types import SimpleNamespace

import pandas as pd

from f1data.reference import resolve_entrants


def _page(extract_text):
    """A text-only PDF page: no superscripts or duplicate characters to remove."""
    page = SimpleNamespace(extract_text=extract_text)
    page.filter = lambda keep: page
    page.dedupe_chars = lambda *a, **k: page
    return page


def entrants(rows):
    frame = pd.DataFrame(rows, columns=["session_id", "event_key", "season", "DriverNumber", "Abbreviation",
                                        "DriverId", "TeamId", "TeamName", "FullName"])
    frame["classified_in_results"] = True
    return frame.astype({"DriverId": "string", "TeamId": "string"})


def test_ids_fill_from_the_same_event_then_the_same_season():
    frame = resolve_entrants(entrants([
        ("2024-01-5", "2024-01", 2024, "1", "VER", "max_verstappen", "red_bull", "Red Bull Racing", "Max Verstappen"),
        ("2024-01-1", "2024-01", 2024, "1", "VER", None, None, "Red Bull Racing", "Max Verstappen"),
        ("2024-T1-1", "2024-T1", 2024, "1", "VER", None, None, None, None),
    ]))
    by_session = frame.set_index("session_id")
    assert by_session.loc["2024-01-1", "driver_source"] == "same_event"
    assert by_session.loc["2024-T1-1", "driver_id"] == "max_verstappen"
    assert by_session.loc["2024-T1-1", "driver_source"] == "same_season"
    assert by_session.loc["2024-T1-1", "team_id"] == "red_bull"          # team of the season's first event


def test_ambiguous_candidates_stay_empty():
    frame = resolve_entrants(entrants([
        ("2024-05-5", "2024-05", 2024, "40", "LAW", "lawson", "rb", "RB", "Liam Lawson"),
        ("2024-05-4", "2024-05", 2024, "40", "LAW", "someone_else", "rb", "RB", "Liam Lawson"),
        ("2024-05-1", "2024-05", 2024, "40", "LAW", None, None, "RB", "Liam Lawson"),
    ]))
    assert pd.isna(frame.set_index("session_id").loc["2024-05-1", "driver_id"])


def test_practice_only_driver_keeps_empty_id_but_gets_the_team():
    frame = resolve_entrants(entrants([
        ("2024-03-5", "2024-03", 2024, "44", "HAM", "hamilton", "mercedes", "Mercedes", "Lewis Hamilton"),
        ("2024-03-1", "2024-03", 2024, "12", "ANT", None, None, "Mercedes", "Andrea Kimi Antonelli"),
    ]))
    rookie = frame.set_index("session_id").loc["2024-03-1"]
    assert pd.isna(rookie.driver_id) and rookie.team_id == "mercedes"


def test_lineage_maps_every_constructor_season_once(tmp_path):
    import json
    import pytest
    from f1data.reference import lineage_table
    config = tmp_path / "lineage.json"
    config.write_text(json.dumps({"lineages": {"faenza": {"members": [
        {"constructor_id": "toro_rosso", "from": 2018, "to": 2019}, {"constructor_id": "alphatauri", "from": 2020}]}}}))
    constructors = pd.DataFrame({"season": [2019, 2020, 2021], "constructor_id": ["toro_rosso", "alphatauri", "alphatauri"]})
    table = lineage_table(constructors, config)
    assert set(table[table.season == 2021].constructor_id) == {"alphatauri"}
    with pytest.raises(ValueError, match="without a lineage"):
        lineage_table(pd.concat([constructors, pd.DataFrame({"season": [2021], "constructor_id": ["cadillac"]})]),
                      config)


def test_qualifying_history_keeps_times_lineage_and_an_estimated_start(tmp_path):
    from f1data.reference import qualifying_history
    tables = tmp_path / "external" / "jolpica" / "tables"
    tables.mkdir(parents=True)
    pd.DataFrame({"season": ["2010", "2010", "2018"], "round": ["1", "1", "1"],
                  "circuit_id": ["bahrain", "bahrain", "albert_park"],
                  "Driver_driverId": ["vettel", "alonso", "hamilton"],
                  "Constructor_constructorId": ["red_bull", "ferrari", "mercedes"], "number": ["5", "8", "44"],
                  "position": ["1", "2", "1"], "Q1": ["1:55.029", "1:54.612", "1:22.824"],
                  "Q2": ["1:53.883", None, "1:22.051"], "Q3": ["1:54.101", None, "1:21.164"]}).to_parquet(
        tables / "qualifying.parquet")
    races = pd.DataFrame({"season": [2010, 2018], "round": [1, 1], "date": ["2010-03-14", "2018-03-25"],
                          "time": ["12:00:00Z", "05:10:00Z"], "Qualifying_date": [None, "2018-03-24"]})
    lineage = pd.DataFrame({"season": [2010, 2010], "constructor_id": ["red_bull", "ferrari"],
                            "lineage_id": ["milton_keynes", "maranello"]})
    history = qualifying_history(tmp_path, races, lineage).set_index("driver_id")
    assert list(history.index) == ["vettel", "alonso"]                 # 2018+ comes from the FastF1 archive
    assert history.loc["vettel", "q1_seconds"] == 115.029
    assert pd.isna(history.loc["alonso", "q2_seconds"])
    assert history.loc["vettel", "lineage_id"] == "milton_keynes"
    assert history.loc["vettel", "start_utc"] == pd.Timestamp("2010-03-13 12:00", tz="UTC")   # day before the race


def test_entry_list_names_resolve_in_either_order_and_glued():
    from f1data.reference import _name_tokens
    assert _name_tokens("Zhou Guanyu") == {"zhou", "guanyu"}
    assert _name_tokens("LewisHamilton") == {"lewis", "hamilton"}
    assert _name_tokens("Nico Hülkenberg") == {"nico", "hulkenberg"}


def test_entry_list_rows_and_roles_are_parsed():
    from types import SimpleNamespace
    from f1data.fia_extract import parse_entry_list
    text = "\n".join(["No. Driver Nat Team Constructor"]
                     + [f"{n} Driver{n} Name GBR Team {n} Constructor" for n in range(1, 21)]
                     + ["In addition to the list of cars and drivers eligible to take part in the event",
                        "455 Logan Sargeant USA Williams Racing Williams Mercedes"])
    rows = parse_entry_list(SimpleNamespace(pages=[_page(extract_text=lambda: text)]))
    assert sum(r["role"] == "race" for r in rows) == 20
    assert rows[-1]["role"] == "practice" and rows[-1]["driver_name"] == "Logan Sargeant"


def test_starting_grid_slots_are_read_in_order_from_the_two_column_layout():
    from types import SimpleNamespace
    import pytest
    from f1data.fia_extract import ExtractionProblem, parse_starting_grid
    cover = _page(extract_text=lambda: "From The Stewards Document 27\nTime 22:20")
    lines = ["Doc 27 Time 22:20", "1 1 Max VERSTAPPEN 1:29.708"]
    for slot in range(2, 21):
        lines.append(f"Team {slot} {slot + 20} Driver NAME{slot} 1:30.{slot:03d}")
    lines += ["* PENALTIES", "Car 16 - 3 place grid penalty - Causing a collision - Stewards' document no. 37"]
    grid = _page(extract_text=lambda: "\n".join(lines))
    rows = parse_starting_grid(SimpleNamespace(pages=[cover, grid]))
    assert [r["grid_position"] for r in rows] == list(range(1, 21))
    assert rows[0]["raw_number"] == "1" and rows[1]["raw_number"] == "22"
    with pytest.raises(ExtractionProblem):
        parse_starting_grid(SimpleNamespace(pages=[cover, _page(extract_text=lambda: "")]))


def test_pit_lane_starters_and_withdrawals_keep_their_status():
    """Singapore 2023's final grid: Zhou from the pit lane, Stroll withdrawn."""
    from types import SimpleNamespace
    from f1data.fia_extract import parse_starting_grid
    lines = ["Doc 40 Time 18:00"]
    for slot in range(1, 19):
        lines += [f"{slot} {slot + 40} Driver NAME{slot} 1:31.{slot:03d}", "Some Team"]
    lines += ["DRIVERS REQUIRED TO START FROM THE PIT LANE", "24 ZHOU Guanyu * 1:33.258", "Alfa Romeo F1 Team Stake",
              "NOTES", "Car 18 - Withdrawn", "* PENALTIES", "Car 24 - Required to start from the pit lane - x"]
    cover = _page(extract_text=lambda: "cover")
    rows = parse_starting_grid(SimpleNamespace(pages=[cover, _page(extract_text=lambda: "\n".join(lines))]))
    assert [r["status"] for r in rows] == ["grid"] * 18 + ["pit_lane", "withdrawn"]
    assert rows[18] == {"grid_position": 19, "raw_number": "24", "status": "pit_lane"}
    assert rows[19]["raw_number"] == "18" and rows[19]["grid_position"] is None


def test_grid_penalties_are_served_where_the_decision_says():
    from f1data.reference import served_in
    # Miami 2024, Bottas: sprint qualifying offence, served on the sprint grid
    assert served_in(2024, "Sprint Qualifying", "Drop of 3 grid positions for the next Sprint session in which "
                     "the driver participates per Article 37.4 b).") == "S"
    # Austin 2024, Zhou: sprint qualifying offence, but the decision names the Race
    assert served_in(2024, "Sprint Qualifying", "Drop of 5 grid positions for the next Race in which the driver "
                     "participates.") == "R"
    # Austria 2023, Leclerc: shootout offence, "next race" (served in the sprint)
    assert served_in(2023, "Sprint Shootout", "Drop of 3 grid positions for the next race in which the driver "
                     "participates.") == "S"
    assert served_in(2023, "Sprint Shootout", "Drop of 3 grid positions for the next Sprint/Race in which the "
                     "driver participates.") == "S/R"
    assert served_in(2023, "Sprint Shootout", "Required to start the Sprint and the Race from the pit lane.") == "S+R"
    # 2021 "Sprint Qualifying" was the sprint itself: its penalties went to the race
    assert served_in(2021, "Sprint Qualifying", "Drop of 3 grid positions.") == "R"
    assert served_in(2024, "Qualifying", "Drop of 3 grid positions for the next race in which the driver "
                     "participates.") == "R"


def test_a_replaced_grid_penalty_is_kept_with_the_time_it_was_replaced(tmp_path):
    from f1data.reference import grid_penalties
    # Belgium 2022, Bottas: decision 26 (ten places) is cancelled and replaced by
    # decision 42 (five places) the next morning; decision 18 (15 places) stands
    tables = tmp_path / "external" / "fia" / "tables"
    tables.mkdir(parents=True)
    pd.DataFrame({"season": [2022] * 3, "event": ["Belgian Grand Prix"] * 3, "driver_number": ["77"] * 3,
                  "session": ["Practice 1", "Practice 1", "Practice 2"],
                  "decision": ["Drop of 15 grid positions.", "Drop of 10 grid positions.", "Drop of 5 grid positions."],
                  "places": [15.0, 10.0, 5.0], "back_of_grid": [False] * 3, "pit_lane": [False] * 3,
                  "fia_document": [18, 26, 42], "replaces": [None, None, 26.0], "doc_number": [18, 26, 42],
                  "published_utc": ["2022-08-26T14:18:00+00:00", "2022-08-26T15:01:00+00:00",
                                    "2022-08-27T09:35:00+00:00"]}).to_parquet(tables / "grid_penalties.parquet")
    sessions = pd.DataFrame({"event_key": ["2022-14"], "session_type": ["R"],
                             "scheduled_start_utc": [pd.Timestamp("2022-08-28 13:00", tz="UTC")]})
    events = pd.DataFrame({"season": [2022], "event_name": ["Belgian Grand Prix"], "event_key": ["2022-14"]})
    table = grid_penalties(tmp_path, sessions, events).set_index("doc_number")
    assert list(table.index) == [18, 26, 42] and (table.event_key == "2022-14").all()
    assert table.superseded_utc[26] == pd.Timestamp("2022-08-27 09:35", tz="UTC")
    assert table.superseded_utc[[18, 42]].isna().all()


def test_a_decision_that_only_cancels_a_penalty_ends_it_and_is_not_a_penalty(tmp_path):
    """Review 2026-11-27: a cancellation without grid wording of its own."""
    from f1data.reference import grid_penalties
    tables = tmp_path / "external" / "fia" / "tables"
    tables.mkdir(parents=True)
    pd.DataFrame({"season": [2022] * 2, "event": ["Belgian Grand Prix"] * 2, "driver_number": ["77", None],
                  "session": ["Practice 1", "Practice 2"],
                  "decision": ["Drop of 10 grid positions.", "Decision 26 is cancelled."],
                  "places": [10.0, None], "back_of_grid": [False] * 2, "pit_lane": [False] * 2,
                  "fia_document": [26, 42], "replaces": [None, 26.0], "doc_number": [26, 42],
                  "cancellation": [False, True],
                  "published_utc": ["2022-08-26T15:01:00+00:00", "2022-08-27T09:35:00+00:00"]}).to_parquet(
        tables / "grid_penalties.parquet")
    sessions = pd.DataFrame({"event_key": ["2022-14"], "session_type": ["R"],
                             "scheduled_start_utc": [pd.Timestamp("2022-08-28 13:00", tz="UTC")]})
    events = pd.DataFrame({"season": [2022], "event_name": ["Belgian Grand Prix"], "event_key": ["2022-14"]})
    table = grid_penalties(tmp_path, sessions, events)
    assert list(table.doc_number) == [26]
    assert table.superseded_utc.iloc[0] == pd.Timestamp("2022-08-27 09:35", tz="UTC")


def test_a_grid_is_checked_against_the_events_cars_not_only_its_race_entrants(tmp_path):
    """Review 2026-11-27: Spain 2025's provisional grid listed car 18, which ran
    qualifying and withdrew before the race; a misread number is still rejected."""
    from f1data.reference import starting_grids
    tables = tmp_path / "external" / "fia" / "tables"
    tables.mkdir(parents=True)
    rows = [("prov.pdf", "provisional", s, n, "grid") for s, n in ((1, "81"), (2, "18"))] + \
           [("bad.pdf", "provisional", s, n, "grid") for s, n in ((1, "81"), (2, "66"))]
    pd.DataFrame({"file": [r[0] for r in rows], "grid_kind": [r[1] for r in rows], "grid_position": [r[2] for r in rows],
                  "raw_number": [r[3] for r in rows], "status": [r[4] for r in rows], "season": [2025] * 4,
                  "doc_number": [24, 24, 25, 25],
                  "published_utc": ["2025-05-31T16:00:00+00:00"] * 4}).to_parquet(tables / "starting_grids.parquet")
    sessions = pd.DataFrame({"event_key": ["2025-09"] * 2, "session_type": ["Q", "R"], "session_id": ["q", "r"],
                             "scheduled_start_utc": [pd.Timestamp("2025-05-31 14:00", tz="UTC"),
                                                     pd.Timestamp("2025-06-01 13:00", tz="UTC")]})
    sessions["last_lap_end_utc"] = [pd.Timestamp("2025-05-31 15:00", tz="UTC"), pd.NaT]
    entrants = pd.DataFrame({"session_id": ["q", "q", "r"], "event_key": ["2025-09"] * 3, "driver_number": ["81", "18", "81"]})
    kept, rejected = starting_grids(tmp_path, sessions, entrants)
    assert set(kept.file) == {"prov.pdf"} and [r["unknown_numbers"] for r in rejected] == [["66"]]
    # a car seen only in a session after the grid's publication is not known to it
    late = entrants.assign(session_id=["r", "q", "r"])
    kept, rejected = starting_grids(tmp_path, sessions, late)
    assert set(kept.file) == set() and sorted(r["file"] for r in rejected) == ["bad.pdf", "prov.pdf"]


def _schedule(root, season, round_number, starts):
    """A stored FastF1 schedule (data/schedules) of one event: {session name: UTC start}."""
    row = {"RoundNumber": round_number, "EventName": "Test Grand Prix"}
    for slot, (name, start) in enumerate(starts.items(), 1):
        row[f"Session{slot}"], row[f"Session{slot}DateUtc"] = name, pd.Timestamp(start)
    (root / "schedules").mkdir(parents=True, exist_ok=True)
    pd.DataFrame([row]).to_parquet(root / "schedules" / f"{season}.parquet")


def test_documents_out_before_the_events_data_find_their_event_by_the_schedule(tmp_path):
    """Live, an entry list comes out before the event's first session is on disk and a
    starting grid before its race: both were left without an event until after the fact
    (the 2026-11-30 weekend rehearsal). The schedule places them; an event with
    sessions on disk is placed by those, as before."""
    from f1data.reference import entry_lists, scheduled_sessions, starting_grids
    _schedule(tmp_path, 2025, 9, {"Practice 1": "2025-05-30 11:30", "Qualifying": "2025-05-31 14:00",
                                  "Race": "2025-06-01 13:00"})
    scheduled = scheduled_sessions(tmp_path)
    assert list(scheduled.session_type) == ["FP1", "Q", "R"]
    assert scheduled.scheduled_start_utc.iloc[2] == pd.Timestamp("2025-06-01 13:00", tz="UTC")
    tables = tmp_path / "external" / "fia" / "tables"
    tables.mkdir(parents=True)
    pd.DataFrame({"season": [2025], "driver_name": ["Oscar Piastri"], "raw_number": ["81"], "role": ["race"],
                  "team": ["McLaren"], "published_utc": ["2025-05-29T14:00:00+00:00"], "doc_number": [3]}).to_parquet(
        tables / "entry_lists.parquet")
    drivers = pd.DataFrame({"driver_id": ["piastri"], "family_name": ["Piastri"], "given_name": ["Oscar"]})
    no_sessions = pd.DataFrame(columns=["event_key", "session_type", "session_id", "scheduled_start_utc"])
    no_entrants = pd.DataFrame(columns=["season", "driver_id", "session_id", "event_key", "driver_number"])
    assert entry_lists(tmp_path, None, drivers, no_entrants, no_sessions).event_key.isna().all()
    assert list(entry_lists(tmp_path, None, drivers, no_entrants, no_sessions, scheduled).event_key) == ["2025-09"]
    # the grid after qualifying, the race not on disk yet
    pd.DataFrame({"file": ["prov.pdf"], "grid_kind": ["provisional"], "grid_position": [1], "raw_number": ["81"],
                  "status": ["grid"], "season": [2025], "doc_number": [24],
                  "published_utc": ["2025-05-31T16:00:00+00:00"]}).to_parquet(tables / "starting_grids.parquet")
    sessions = pd.DataFrame({"event_key": ["2025-09"], "session_type": ["Q"], "session_id": ["q"],
                             "scheduled_start_utc": [pd.Timestamp("2025-05-31 14:00", tz="UTC")],
                             "last_lap_end_utc": [pd.Timestamp("2025-05-31 15:00", tz="UTC")]})
    cars = pd.DataFrame({"session_id": ["q"], "event_key": ["2025-09"], "driver_number": ["81"]})
    kept, rejected = starting_grids(tmp_path, sessions, cars)
    assert kept.empty and rejected[0]["event_key"] is None
    kept, rejected = starting_grids(tmp_path, sessions, cars, scheduled)
    assert list(kept.event_key) == ["2025-09"] and not rejected

def test_partial_weekend_keeps_remaining_schedule_slots():
    from f1data.reference import _with_scheduled

    slots = pd.DataFrame({"event_key": ["2027-01"] * 3, "session_type": ["FP1", "S", "R"],
                          "scheduled_start_utc": [1, 2, 3]})
    observed = slots.iloc[:1].assign(scheduled_start_utc=0)
    assert _with_scheduled(observed, slots).scheduled_start_utc.tolist() == [0, 2, 3]


def test_collision_decisions_find_their_event_and_a_missing_session_is_the_race(tmp_path):
    from f1data.reference import collision_decisions
    events = pd.DataFrame({"season": [2021, 2021], "event_name": ["Saudi Arabian Grand Prix", "Qatar Grand Prix"], "event_key": ["2021-21", "2021-20"]})
    assert collision_decisions(tmp_path, events).empty  # nothing extracted yet
    folder = tmp_path / "external" / "fia" / "tables"
    folder.mkdir(parents=True)
    pd.DataFrame({"season": [2021] * 3, "event": ["Saudi Arabia Grand Prix", "Qatar Grand Prix", "Qatar Grand Prix"],
                  "driver_number": ["33", "44", "16"], "others": ["44", None, "10"], "session": ["race", None, "practice"],
                  "collision": [True, True, True], "cleared": [False, True, False], "doc_number": [70, 30, 12],
                  "published_utc": ["2021-12-05T21:00:00Z", "2021-11-21T18:00:00Z", "2021-11-19T12:00:00Z"]}).to_parquet(folder / "collision_decisions.parquet")
    out = collision_decisions(tmp_path, events)
    assert out[["event_key", "session", "driver_number", "others", "cleared"]].values.tolist() == [
        ["2021-20", "R", "44", "", True], ["2021-21", "R", "33", "44", False]]
