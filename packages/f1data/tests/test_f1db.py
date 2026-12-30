import csv
import io
import zipfile

import pandas as pd

from f1data import f1db

QUALI_COLUMNS = ["raceId", "year", "round", "driverNumber", "driverId", "constructorId", "time", "timeMillis",
                 "q1Millis", "q2Millis", "q3Millis"]


def table(rows, columns):
    out = io.StringIO()
    w = csv.DictWriter(out, fieldnames=columns)
    w.writeheader()
    for r in rows:
        w.writerow({c: r.get(c, "") for c in columns})
    return out.getvalue()


def archive(path, races, drivers, sessions):
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("f1db-races.csv", table(races, ["id", "year", "round"]))
        z.writestr("f1db-drivers.csv", table(drivers, ["id", "lastName", "dateOfBirth"]))
        for name, file in f1db.SESSIONS.items():
            z.writestr(file, table(sessions.get(name, []), QUALI_COLUMNS))
    return zipfile.ZipFile(path)


RESULTS_DRIVERS = pd.DataFrame([
    {"driverId": "frentzen", "familyName": "Frentzen", "dateOfBirth": "1967-05-18"},
    {"driverId": "frentzen", "familyName": "Frentzen", "dateOfBirth": "1967-05-18"},  # one row per season
    {"driverId": "villeneuve", "familyName": "Villeneuve", "dateOfBirth": "1971-04-09"},
    {"driverId": "bruni", "familyName": "Bruni", "dateOfBirth": "1981-05-30"},
])
FORMATS = [
    {"season_from": "1996", "season_to": "2002", "round_from": "", "round_to": "", "session": "qualifying",
     "segment": "Q", "fuel": "free", "basis": "assumed", "eligible": "yes"},
    {"season_from": "2003", "season_to": "2004", "round_from": "", "round_to": "", "session": "qualifying_2",
     "segment": "Q", "fuel": "race", "basis": "stated", "eligible": "no"},
]


def test_rows_keep_both_values_settle_differences_and_mark_comparable(tmp_path):
    z = archive(tmp_path / "a.zip",
                races=[{"id": "1", "year": "1997", "round": "2"}, {"id": "2", "year": "2004", "round": "15"},
                       {"id": "3", "year": "2026", "round": "21"}],
                drivers=[{"id": "heinz-harald-frentzen", "lastName": "Frentzen", "dateOfBirth": "1967-05-18"},
                         {"id": "jacques-villeneuve", "lastName": "Villeneuve", "dateOfBirth": "1971-04-09"},
                         {"id": "gianmaria-bruni", "lastName": "Bruni", "dateOfBirth": "1981-05-30"}],
                sessions={"qualifying": [
                    {"raceId": "1", "driverNumber": "4", "driverId": "heinz-harald-frentzen", "constructorId": "williams", "timeMillis": "76924"},
                    {"raceId": "1", "driverNumber": "3", "driverId": "jacques-villeneuve", "constructorId": "williams", "timeMillis": "76004"},
                    {"raceId": "3", "driverNumber": "1", "driverId": "jacques-villeneuve", "constructorId": "x", "timeMillis": "1"},
                    {"raceId": "2", "driverNumber": "20", "driverId": "gianmaria-bruni", "constructorId": "minardi", "timeMillis": "84940"}],
                    "qualifying_2": [
                    {"raceId": "2", "driverNumber": "20", "driverId": "gianmaria-bruni", "constructorId": "minardi", "timeMillis": "84940"}]})
    jolpica = pd.DataFrame([
        {"season": "1997", "round": "2", "Driver_driverId": "frentzen", "Q1": "1:16.971", "Q2": None, "Q3": None},
        {"season": "1997", "round": "2", "Driver_driverId": "villeneuve", "Q1": "1:16.004", "Q2": None, "Q3": None},
        {"season": "2004", "round": "15", "Driver_driverId": "bruni", "Q1": "1:24.910", "Q2": None, "Q3": None},
        # a time F1DB does not hold, and a season outside the release
        {"season": "1997", "round": "2", "Driver_driverId": "panis", "Q1": "1:17.500", "Q2": None, "Q3": None},
        {"season": "2026", "round": "5", "Driver_driverId": "panis", "Q1": "1:17.500", "Q2": None, "Q3": None}])
    jolpica["number"], jolpica["Constructor_constructorId"] = "1", "team"
    resolutions = [
        {"season": "1997", "round": "2", "driver_id": "frentzen", "session": "qualifying", "segment": "Q",
         "f1db_ms": "76924", "jolpica_ms": "76971", "chosen_ms": "76924", "basis": "third source"},
        {"season": "2004", "round": "15", "driver_id": "bruni", "session": "qualifying_2", "segment": "Q",
         "f1db_ms": "84940", "jolpica_ms": "84910", "chosen_ms": "", "basis": "ambiguous"},
        # reviewed when the sources held other times: flagged, not applied
        {"season": "1997", "round": "2", "driver_id": "villeneuve", "session": "qualifying", "segment": "Q",
         "f1db_ms": "76000", "jolpica_ms": "76100", "chosen_ms": "76000", "basis": "third source"}]
    rows = f1db.qualifying_rows(z, RESULTS_DRIVERS, jolpica, FORMATS, resolutions,
                                closed={(2026, 21)}).set_index(["season", "driver_id", "session"])
    assert (2026, "villeneuve", "qualifying") not in rows.index, "sealed rounds never become rows"
    assert (2004, "bruni", "qualifying") not in rows.index, "the 2003-2004 main table repeats the grid session"
    fr = rows.loc[(1997, "frentzen", "qualifying")]
    assert (fr.f1db_ms, fr.results_source_ms, fr.time_ms, fr.check, fr.comparable) == (76924, 76971, 76924, "settled: third source", True)
    jv = rows.loc[(1997, "villeneuve", "qualifying")]
    assert (jv.check, pd.isna(jv.time_ms), jv.comparable) == ("review: the reviewed times changed", True, False)
    gb = rows.loc[(2004, "bruni", "qualifying_2")]
    assert gb.check == "settled: ambiguous" and pd.isna(gb.time_ms) and not gb.comparable
    assert gb.results_source_ms == 84910, "2003-2004: the results source's time is the grid session's"
    op = rows.loc[(1997, "panis", "qualifying")]
    assert (op.check, op.results_source_ms, pd.isna(op.time_ms), op.comparable) == ("results source only", 77500, True, False)
    assert (2026, "panis", "qualifying") not in rows.index, "only the seasons the release covers"


def test_only_allowed_releases_are_downloaded(tmp_path):
    import pytest

    def never(*args, **kwargs):
        raise AssertionError("nothing may be fetched")

    with pytest.raises(ValueError, match="not an allowed release"):
        f1db.download(tmp_path, "v2026.23.0", get=never)  # a release not compared and listed yet
    assert not (tmp_path / "external").exists()


def test_session_compared_with_the_results_source():
    assert f1db.compared_session(2004, 3) == "qualifying_2"
    assert f1db.compared_session(2005, 6) == "qualifying_1"
    assert f1db.compared_session(2005, 7) == "qualifying"
    assert f1db.compared_session(1999, 1) == "qualifying"


def test_the_config_covers_every_mapped_session_and_settles_every_listed_case():
    formats = list(csv.DictReader(open(f1db.CONFIG / "formats.csv", encoding="utf-8")))
    for season in range(1996, 2026):
        sessions = {("qualifying", "Q")} if season <= 2002 else set()
        for s in sessions:
            assert f1db.format_of(formats, season, 1, *s), (season, s)
    assert f1db.format_of(formats, 2005, 3, "qualifying_1", "Q")["eligible"] == "yes"
    assert f1db.format_of(formats, 2005, 9, "qualifying", "Q")["fuel"] == "race"
    assert f1db.format_of(formats, 2008, 1, "qualifying", "Q3")["eligible"] == "no"
    assert f1db.format_of(formats, 2012, 1, "qualifying", "Q3")["eligible"] == "yes"
    resolutions = list(csv.DictReader(open(f1db.CONFIG / "resolutions.csv", encoding="utf-8")))
    assert len(resolutions) == 42 and sum(1 for r in resolutions if not r["chosen_ms"]) == 1
    assert all(r["f1db_ms"] and r["jolpica_ms"] for r in resolutions), "every resolution records the pair it reviewed"


def test_pit_stops_keep_their_source_compare_from_2011_and_mark_events_without_stops(tmp_path):
    columns = ["raceId", "year", "round", "driverNumber", "driverId", "constructorId", "stop", "lap", "time", "timeMillis"]
    with zipfile.ZipFile(tmp_path / "a.zip", "w") as z:
        z.writestr("f1db-races.csv", table([{"id": "1", "year": "2005", "round": "1"}, {"id": "2", "year": "2012", "round": "1"},
                                            {"id": "3", "year": "2012", "round": "2"}], ["id", "year", "round"]))
        z.writestr("f1db-drivers.csv", table([{"id": "jacques-villeneuve", "lastName": "Villeneuve", "dateOfBirth": "1971-04-09"}],
                                             ["id", "lastName", "dateOfBirth"]))
        z.writestr("f1db-races-pit-stops.csv", table([
            {"raceId": "1", "driverNumber": "3", "driverId": "jacques-villeneuve", "constructorId": "sauber", "stop": "1", "lap": "20", "timeMillis": "30000"},
            {"raceId": "2", "driverNumber": "3", "driverId": "jacques-villeneuve", "constructorId": "x", "stop": "1", "lap": "12", "timeMillis": "22000"},
            {"raceId": "2", "driverNumber": "3", "driverId": "jacques-villeneuve", "constructorId": "x", "stop": "2", "lap": "30", "timeMillis": "22000"}], columns))
    jolpica = pd.DataFrame([
        {"season": "2012", "round": "1", "driverId": "villeneuve", "stop": "1", "lap": "12", "duration": "22.000"},
        {"season": "2012", "round": "1", "driverId": "villeneuve", "stop": "2", "lap": "31", "duration": "22.000"},
        {"season": "2012", "round": "1", "driverId": "villeneuve", "stop": "3", "lap": "40", "duration": "1:02.500"},
        {"season": "2012", "round": "1", "driverId": "villeneuve", "stop": "4", "lap": "48", "duration": pd.NA}])
    stops, events = f1db.pit_stop_rows(zipfile.ZipFile(tmp_path / "a.zip"), RESULTS_DRIVERS, jolpica)
    checks = dict(zip(zip(stops.season, stops.stop), stops.check))
    assert checks[(2005, 1)].startswith("f1db only (no results-source record")
    assert (checks[(2012, 1)], checks[(2012, 2)], checks[(2012, 3)]) == ("agree", "lap differs", "results source only")
    assert stops[stops.stop == 3].results_source_pit_lane_ms.iloc[0] == 62500
    assert pd.isna(stops[stops.stop == 4].results_source_pit_lane_ms.iloc[0])
    coverage = dict(zip(events.event_key, events.coverage))
    assert coverage == {"2005-01": "f1db", "2012-01": "f1db and results source", "2012-02": "none"}


def test_early_rows_take_the_results_source_car_and_leave_out_indianapolis(tmp_path):
    with zipfile.ZipFile(tmp_path / "e.zip", "w") as z:
        z.writestr("f1db-races.csv", table([{"id": "1", "year": "1955", "round": "3", "grandPrixId": "indianapolis"},
                                            {"id": "2", "year": "1988", "round": "1", "grandPrixId": "brazil"},
                                            {"id": "3", "year": "1997", "round": "1", "grandPrixId": "australia"}],
                                           ["id", "year", "round", "grandPrixId"]))
        z.writestr("f1db-drivers.csv", table([{"id": "ayrton-senna", "lastName": "Senna", "dateOfBirth": "1960-03-21"},
                                              {"id": "a-n-other", "lastName": "Other", "dateOfBirth": "1950-01-01"}],
                                             ["id", "lastName", "dateOfBirth"]))
        z.writestr("f1db-races-qualifying-results.csv", table([
            {"raceId": "1", "driverId": "ayrton-senna", "constructorId": "kurtis-kraft", "timeMillis": "1"},
            {"raceId": "2", "driverId": "ayrton-senna", "constructorId": "mclaren", "timeMillis": "88096"},
            {"raceId": "2", "driverId": "a-n-other", "constructorId": "mclaren", "timeMillis": "89000"},
            {"raceId": "2", "driverId": "a-n-other", "constructorId": "coloni", "timeMillis": ""},
            {"raceId": "3", "driverId": "ayrton-senna", "constructorId": "mclaren", "timeMillis": "90000"}], QUALI_COLUMNS))
        z.writestr("f1db-seasons-entrants-drivers.csv", table([
            {"year": "1988", "entrantId": "honda-marlboro-mclaren", "constructorId": "mclaren", "driverId": "ayrton-senna", "rounds": "1;2", "testDriver": "false"}],
            ["year", "entrantId", "constructorId", "driverId", "rounds", "testDriver"]))
    drivers = pd.DataFrame([{"driverId": "senna", "familyName": "Senna", "dateOfBirth": "1960-03-21"}])
    results = pd.DataFrame([{"season": "1988", "round": "1", "Driver_driverId": "senna", "Constructor_constructorId": "mclaren_jolpica"}])
    rows = f1db.early_qualifying_rows(zipfile.ZipFile(tmp_path / "e.zip"), drivers, results)
    assert rows[["event_key", "driver_id", "constructor_id", "entrant_id", "time_ms"]].values.tolist() == [
        ["1988-01", "senna", "mclaren_jolpica", "honda-marlboro-mclaren", 88096],
        # a driver the results source does not know: no id, the car the F1DB constructor maps to; no entry listed
        ["1988-01", None, "mclaren_jolpica", None, 89000]]


def test_new_retirement_causes_are_added_and_corrected_ones_stay(tmp_path, monkeypatch):
    from f1data import sealed
    folder = tmp_path / "external" / "f1db" / "raw"
    for release in ("v2026.9.0", "v2027.1.0", "v2027.10.2"):
        (folder / release).mkdir(parents=True)
        (folder / release / "manifest.json").write_text("{}")
    assert f1db.current(tmp_path) == "v2027.10.2"
    columns = ["year", "round", "driverNumber", "driverId", "positionText", "laps", "reasonRetired"]
    row = lambda year, rnd, n, why: dict(zip(columns, (year, rnd, n, f"d{n}", "DNF", "5", why)))  # noqa: E731
    with zipfile.ZipFile(folder / "v2027.10.2" / f1db.ARCHIVE, "w") as z:
        z.writestr(f1db.RESULTS["race"], table([row(2026, 20, 1, "Engine"), row(2026, 21, 2, "Gearbox"), row(2027, 1, 3, "Spin"),
                                                row(2027, 1, 4, "")], columns))
        z.writestr(f1db.RESULTS["sprint"], table([row(2027, 1, 3, "Brakes")], columns))
    path = tmp_path / "retirements.csv"
    head = "season,round,session,driver_number,f1db_driver,position_text,laps,reason\n"
    path.write_text(head + "2026,20,race,1,d1,DNF,5,Oil leak\n")
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2026-21"}))
    assert f1db.add_retirements(tmp_path, "v2027.10.2", path) == ["2027-01 race", "2027-01 sprint"]
    assert path.read_text() == (head + "2026,20,race,1,d1,DNF,5,Oil leak\n2027,1,race,3,d3,DNF,5,Spin\n"
                                "2027,1,sprint,3,d3,DNF,5,Brakes\n")
    assert f1db.add_retirements(tmp_path, "v2027.10.2", path) == []


def test_circuit_facts_of_races_held_since_are_added(tmp_path, monkeypatch):
    from f1data import sealed
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2027-02"}))
    folder = tmp_path / "external" / "f1db" / "raw" / "v2027.3.0"
    folder.mkdir(parents=True)
    columns = ["year", "round", "date", "circuitId", "circuitLayoutId", "circuitType", "direction", "courseLength", "turns",
               "laps", "distance"]
    race = lambda rnd, day, turns: dict(zip(columns, (2027, rnd, day, "monza", "monza-7", "RACE", "ANTI_CLOCKWISE", "5.793",  # noqa: E731
                                                      turns, 53, "306.72")))
    with zipfile.ZipFile(folder / f1db.ARCHIVE, "w") as z:
        z.writestr("f1db-races.csv", table([race(1, "2027-03-07", 11), race(2, "2027-03-14", 11), race(3, "2027-03-21", 11),
                                            race(4, "2027-09-05", 11)], columns))
    path = tmp_path / "circuit-facts.csv"
    head = "event_key,date,f1db_circuit,f1db_layout,type,direction,length_km,turns,laps,distance_km\n"
    line = lambda r, day, turns: f"2027-0{r},{day},monza,monza-7,race,anti-clockwise,5.793,{turns},53,306.72\n"  # noqa: E731
    path.write_text(head + line(1, "2027-03-07", 10))
    # round 1 differs and stays, round 2 is sealed, round 4 is to come
    assert f1db.add_circuit_facts(tmp_path, "v2027.3.0", path, "2027-03-22") == (["2027-03"], ["2027-01"])
    assert path.read_text() == head + line(1, "2027-03-07", 10) + line(3, "2027-03-21", 11)
    (tmp_path / sealed.MARK).write_text("kept apart")
    assert f1db.add_circuit_facts(tmp_path, "v2027.3.0", path, "2027-03-22") == (["2027-02"], ["2027-01"])


def test_nothing_is_updated_while_rounds_are_sealed(tmp_path, monkeypatch):
    from f1data import sealed
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2027-03"}))
    assert f1db.update(tmp_path, get=None) == {"skipped": "rounds are sealed"}


def test_race_results_keep_every_car_and_leave_out_closed_rounds(tmp_path):
    columns = ["year", "round", "driverNumber", "driverId", "positionNumber", "positionText", "laps", "points", "reasonRetired"]
    row = lambda *v: dict(zip(columns, v))  # noqa: E731
    with zipfile.ZipFile(tmp_path / "x.zip", "w") as z:
        z.writestr("f1db-drivers.csv", table([{"id": "jv", "lastName": "Villeneuve", "dateOfBirth": "1971-04-09"},
                                              {"id": "prince", "lastName": "Bhanudej", "dateOfBirth": "1914-07-15"}],
                                             ["id", "lastName", "dateOfBirth"]))
        z.writestr(f1db.RESULTS["race"], table([row(1997, 2, 3, "jv", 1, "1", 72, 10, ""), row(1997, 2, 4, "prince", "", "DNF", "", "", "Engine"),
                                                row(2026, 21, 3, "jv", 1, "1", 50, 25, "")], columns))
        z.writestr(f1db.RESULTS["sprint"], table([], columns))
    with zipfile.ZipFile(tmp_path / "x.zip") as z:
        frame = f1db.race_result_rows(z, RESULTS_DRIVERS, closed={(2026, 21)})
    assert frame[["event_key", "session", "driver_id", "car_number", "position_text", "points"]].astype(object).where(frame.notna(), None).values.tolist() == [
        ["1997-02", "race", "villeneuve", "3", "1", 10.0], ["1997-02", "race", None, "4", "DNF", 0.0]]
    assert frame.position.isna().tolist() == [False, True] and frame.laps.isna().tolist() == [False, True]
