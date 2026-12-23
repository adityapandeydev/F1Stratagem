"""What the weekend's own dry practice shows besides the pace the pace model reads from it, for the
qualifying forecast after practice (`qualifying_form`).

Gaps are in % of a lap against the field's mean of the session, positive = slower. A lap counts if
it was timed, not deleted, and neither an in nor an out lap."""
import numpy as np
import pandas as pd

from .laps import push_pace, wet_session

DRIVER_FACTS = ("ideal_last", "ideal_all", "best_last", "best_all", "push_all", "gain", "teammate_ideal", "softer",
                "tyre_age", "speed_trap", "push_laps", "sprint_qualifying")
CAR_FACTS = {"car_ideal_last": "ideal_last", "car_ideal_all": "ideal_all", "car_best_last": "best_last",
             "car_speed_trap": "speed_trap"}                # the mean of the car's drivers
PRACTICE_FACTS = (*DRIVER_FACTS, *CAR_FACTS)
PRACTICE = ("FP1", "FP2", "FP3")
SLOWEST = 7.0                   # % behind the session's best: slower times are not a pace
LARGEST_GAP = 4.0               # % behind the session's best a gap counts at most
FEWEST = 6                      # drivers a session needs to give gaps
LARGEST_PUSH = 3.0              # % from the mean the push pace counts at most
OLDEST = 12                     # laps of tyre age that count at most
PUSH = 1.03                     # of the driver's best lap: still a push lap
HARDNESS = {"SOFT": 0, "MEDIUM": 1, "HARD": 2}
SECTORS = ("Sector1Time", "Sector2Time", "Sector3Time")


def _gaps(seconds):
    pace = 100 * np.log(seconds.astype(float))
    pace = pace - pace.min()
    pace = pace[pace <= SLOWEST].clip(upper=LARGEST_GAP)
    return pace - pace.mean() if len(pace) >= FEWEST else pace.iloc[:0]


def session_facts(laps):
    """One dry session, each fact by driver number: `best` (lap), `ideal` (the sum of the best sectors),
    `push` (compounds made equal), `trap` (speed against the field, km/h), `push_laps`, and of the best
    lap `softer` (steps softer than the field's usual tyre) and `age`; None without a lap that counts."""
    laps = laps[laps.LapTime.notna() & laps.PitInTime.isna() & laps.PitOutTime.isna()
                & ~laps.Deleted.fillna(False).astype(bool) & ~laps.FastF1Generated.fillna(False).astype(bool)]
    seconds = laps.LapTime.dt.total_seconds()
    laps, seconds = laps[seconds > 0], seconds[seconds > 0]
    if laps.empty:
        return None
    number = laps.DriverNumber.astype(str)
    best = laps.loc[seconds.groupby(number).idxmin()]
    best.index = best.DriverNumber.astype(str)
    lap = best.LapTime.dt.total_seconds()
    sectors = [laps[sector].dt.total_seconds().groupby(number).min() for sector in SECTORS]
    hardness = best.Compound.astype(str).str.upper().map(HARDNESS).astype(float)
    trap = laps.SpeedST.astype(float).groupby(number).max().dropna()
    try:
        push = push_pace(laps)
        push = push.set_index(push.driver_number.astype(str)).pace.astype(float)
        push = (push - push.mean()).clip(-LARGEST_PUSH, LARGEST_PUSH)
    except ValueError:                                  # no lap it can use
        push = pd.Series(dtype=float)
    return {"best": _gaps(lap), "ideal": _gaps(sum(sectors).dropna()), "push": push,
            "trap": trap - trap.mean() if len(trap) >= FEWEST else trap.iloc[:0],
            "push_laps": (seconds <= PUSH * number.map(lap)).groupby(number).sum().astype(float),
            "softer": hardness.median() - hardness, "age": best.TyreLife.astype(float).clip(upper=OLDEST)}


def practice_facts(view, example):
    """Entrants x PRACTICE_FACTS from the event's dry sessions known at the cutoff: `_last` the latest
    practice, `_all` the mean over them, `gain` the ideal lap's gap in the latest less the first; NaN
    where a driver has none."""
    numbers = [str(number) for number in example.driver_numbers]
    known = view.sessions[view.sessions.event_key == example.event_key].sort_values("slot")
    practice, sprint = [], None
    for session in known[known.session_type.isin((*PRACTICE, "SQ"))].itertuples():
        laps = view.laps(session.session_id)
        read = None if laps is None or laps.empty or wet_session(laps) else session_facts(laps)
        if read is not None and session.session_type == "SQ":
            sprint = read["best"]
        elif read is not None:
            practice.append(read)
    out = pd.DataFrame(np.nan, index=numbers, columns=list(PRACTICE_FACTS))
    if practice:
        first, last = practice[0], practice[-1]
        for fact, name in (("ideal_all", "ideal"), ("best_all", "best"), ("push_all", "push"), ("speed_trap", "trap"),
                           ("push_laps", "push_laps")):
            out[fact] = pd.concat([read[name] for read in practice], axis=1).mean(axis=1).reindex(numbers)
        for fact, name in (("ideal_last", "ideal"), ("best_last", "best"), ("softer", "softer"), ("tyre_age", "age")):
            out[fact] = last[name].reindex(numbers)
        if len(practice) > 1:
            out["gain"] = out.ideal_last - first["ideal"].reindex(numbers)
    if sprint is not None:
        out["sprint_qualifying"] = sprint.reindex(numbers)
    car = np.array([str(lineage) for lineage in (list(example.lineage_ids) or numbers)])
    out["teammate_ideal"] = out.ideal_all - out.ideal_all.groupby(car).transform("mean")
    for fact, of in CAR_FACTS.items():
        out[fact] = out[of].groupby(car).transform("mean")
    return out.to_numpy(dtype=float)
