"""Apply the same race evidence to both normalized result feeds. Raw extracts stay intact."""
import json

from .paths import CONFIG_DIR

REVIEWS = CONFIG_DIR / "race-reviews.json"


def reviews():
    return json.loads(REVIEWS.read_text(encoding="utf-8"))


def _apply(frame, sid, cars, columns):
    number, driver, position, laps, code, status = columns
    for car, rule in cars.items():
        mask = frame[number].astype(str) == car
        key = f"{sid}/{car}"
        if mask.sum() != 1:
            raise ValueError(f"Expected one result for {key}")
        i = frame.index[mask][0]
        row = frame.loc[i]
        if (str(row[driver]) != rule["driver"] or float(row[position]) != rule["position"]
                or float(row[laps]) != rule["laps"]):
            raise ValueError(f"Race identity or distance changed for {key}")
        actual = [str(row[code]), str(row[status])]
        if actual == rule["reviewed"]:
            continue
        if actual != rule["original"]:
            raise ValueError(f"Review changed race result for {key}: {actual}")
        frame.loc[i, [code, status]] = rule["reviewed"]


def session_results(frame, sid, cars):
    if set(frame.session_id) != {sid} or not frame.index.is_unique:
        raise ValueError(f"Wrong race results for {sid}")
    result = frame.copy()
    _apply(result, sid, cars, ("DriverNumber", "DriverId", "Position", "Laps", "ClassifiedPosition", "Status"))
    return result


def jolpica_results(frame):
    """Jolpica tables may cover a subset of seasons. Only touch races present in this build."""
    result = frame.copy()
    if not result.index.is_unique:
        raise ValueError("Duplicate Jolpica row index")
    for sid, cars in reviews().items():
        season, rnd, _ = map(int, sid.split("-"))
        mask = (result.season == season) & (result["round"] == rnd)
        if mask.any():
            race = result.loc[mask].copy()
            _apply(race, sid, cars, ("number", "Driver_driverId", "position", "laps", "positionText", "status"))
            result.loc[mask, ["positionText", "status"]] = race[["positionText", "status"]]
    return result
