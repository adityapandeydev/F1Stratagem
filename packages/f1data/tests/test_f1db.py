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
        {"season": "2004", "round": "15", "Driver_driverId": "bruni", "Q1": "1:24.910", "Q2": None, "Q3": None}])
    resolutions = [
        {"season": "1997", "round": "2", "driver_id": "frentzen", "session": "qualifying", "segment": "Q",
         "chosen_ms": "76924", "basis": "third source"},
        {"season": "2004", "round": "15", "driver_id": "bruni", "session": "qualifying_2", "segment": "Q",
         "chosen_ms": "", "basis": "ambiguous"}]
    rows = f1db.qualifying_rows(z, RESULTS_DRIVERS, jolpica, FORMATS, resolutions).set_index(["season", "driver_id", "session"])
    assert (2026, "villeneuve", "qualifying") not in rows.index, "sealed rounds never become rows"
    assert (2004, "bruni", "qualifying") not in rows.index, "the 2003-2004 main table repeats the grid session"
    fr = rows.loc[(1997, "frentzen", "qualifying")]
    assert (fr.f1db_ms, fr.results_source_ms, fr.time_ms, fr.check, fr.comparable) == (76924, 76971, 76924, "settled: third source", True)
    jv = rows.loc[(1997, "villeneuve", "qualifying")]
    assert (jv.check, jv.time_ms, jv.comparable) == ("agree", 76004, True)
    gb = rows.loc[(2004, "bruni", "qualifying_2")]
    assert gb.check == "settled: ambiguous" and pd.isna(gb.time_ms) and not gb.comparable
    assert gb.results_source_ms == 84910, "2003-2004: the results source's time is the grid session's"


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
