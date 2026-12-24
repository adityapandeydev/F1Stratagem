"""What a race weekend has shown so far about race pace.

`offset` moves each driver's forecast race pace (% of a lap) by two readings:

- **The sessions' evidence** (`weekend_shift`). Every practice gives each driver's push-lap and
  long-run pace, a sprint his race pace, each against the pace the model forecast for him. The
  three readings are combined with how sure the forecast was (a Kalman update per reading,
  teammates sharing part of their difference), so a sure forecast moves less.
- **The sprint's pace** (`sprint_shift`): on top, a share of what the sprint showed, more for a
  driver with many clean laps.

Wet sessions say nothing here. Both moves sum to zero over the field: only the drivers' order
against each other changes.
"""
import numpy as np
import pandas as pd
from scipy.linalg import eigvalsh, helmert

from . import laps

PRACTICE = ("FP1", "FP2", "FP3")
PUSH, LONG_RUN, SPRINT = 0, 1, 2     # the three readings
HALF_LAPS = (1, 5, 6)                # laps at which half of a reading's weight is given
READING_NOISE = (0.8, 0.55, 0.4)     # % of a lap: spread of a reading around the race pace
FULL_FIELD = 10                      # drivers with a reading from which it counts in full
PRIOR_WEIGHT = 0.25                  # added to a reading's weight: pulls a thin one towards none
READING_LIMIT = 2.0                  # % of a lap: the largest difference read as pace
TEAM_SPREAD, DRIVER_SPREAD = 0.1, 0.07   # % of a lap: what a weekend can move a team, a driver
SHARE_OF_FORECAST = 0.95             # that spread is at most this share of the forecast's own

# How far race pace moves to what the sprint showed, for a driver with many clean laps
SPRINT_TRUST = 0.2
SPRINT_LAPS = 6            # clean laps at which half of that trust is given
SPRINT_LIMIT = 1.5         # % of a lap: the largest difference read as pace
SPRINT_CARS = 5            # fewer drivers with a pace say nothing about the field


def _driver_of(view, session_id):
    """{car number: driver id} of a session."""
    return view.entrants(session_id).set_index("driver_number", verify_integrity=True).driver_id.to_dict()


def _rows(estimate, ids, index):
    """[(driver's index, pace, laps)] of the drivers forecast, from a pace table of `laps`."""
    return [(index[driver], row.pace, row.laps) for row in estimate.itertuples()
            if (driver := ids.get(str(row.driver_number))) in index]


def _practice_laps(data):
    """A practice's laps without each driver's best clean one: the pace model already reads it."""
    clean = data.PitInTime.isna() & data.PitOutTime.isna() & ~data.Deleted.fillna(False).astype(bool)
    best = data.LapTime.where(clean).groupby(data.DriverNumber.astype(str)).min()
    timed = _timed(data)
    return timed.loc[~timed.LapTime.eq(timed.DriverNumber.astype(str).map(best))].copy()


def _timed(data):
    return data[~data.FastF1Generated.fillna(False).astype(bool) & data.LapTime.gt(pd.Timedelta(0))].copy()


def readings(view, event, drivers, mean):
    """(readings, whether there is one, sources): drivers x (push, long run, sprint), how far each
    driver was from the race pace `mean` forecast for him, against the field; from the event's
    dry sessions in `view`."""
    index = {driver: i for i, driver in enumerate(drivers)}
    if len(index) != len(drivers):
        raise ValueError("duplicate driver")
    sums = np.zeros((len(index), 3))
    weights = np.zeros_like(sums)
    sources = []
    for session in view.sessions[view.sessions.event_key.eq(event)].sort_values("slot").itertuples():
        if session.session_type not in (*PRACTICE, "S"):
            continue
        if session.available_at_utc > view.cutoff or pd.isna(session.available_at_utc):
            raise ValueError("unreleased session")
        data = view.laps(session.session_id)
        if data is None or data.empty:
            continue
        kept = _timed(data)
        if kept.empty or laps.wet_session(kept):
            continue
        if session.session_type != "S":
            kept = _practice_laps(data)
            if kept.empty or laps.wet_session(kept):
                continue
        ids = _driver_of(view, session.session_id)
        estimates = [(SPRINT, laps.race_pace(kept, min_laps=4, partial=True))] if session.session_type == "S" \
            else [(PUSH, laps.push_pace(kept)), (LONG_RUN, laps.long_run_pace(kept))]
        for reading, estimate in estimates:
            rows = _rows(estimate, ids, index)
            if len(rows) < 2:
                continue
            i, pace, count = map(np.array, zip(*rows))
            if len(set(i)) != len(i) or not np.isfinite(pace).all() or not (count > 0).all():
                raise ValueError(session.session_id)
            difference = pace - mean[i]
            weight = count / (count + HALF_LAPS[reading]) * min(1, (len(i) - 1) / (FULL_FIELD - 1))
            sums[i, reading] += weight * np.clip(difference - np.median(difference), -READING_LIMIT, READING_LIMIT)
            weights[i, reading] += weight
            sources.append((session.session_id, reading, len(i)))
    return sums / (weights + PRIOR_WEIGHT), weights > 0, sources


def posterior(cov, teams, values, known):
    """Mean of each driver's weekend effect given the `readings`; `cov`: the forecast's own
    covariance. Only differences between drivers are read; a reading that disagrees with the
    forecast more than their spreads allow is trusted less."""
    n = len(values)
    spread = TEAM_SPREAD ** 2 * np.equal.outer(teams, teams).astype(float) + DRIVER_SPREAD ** 2 * np.eye(n)
    spread *= min(1., SHARE_OF_FORECAST * eigvalsh(cov, spread)[0])
    mean = np.zeros(n)
    for reading, sigma in enumerate(READING_NOISE):
        use = known[:, reading]
        if use.sum() < 2:
            continue
        contrasts = helmert(int(use.sum())) @ np.eye(n)[use]
        noise = np.eye(len(contrasts)) * sigma ** 2
        error = contrasts @ values[:, reading] - contrasts @ mean
        noise *= max(1., float(error @ np.linalg.solve(contrasts @ spread @ contrasts.T + noise, error))
                     / (9 * len(error)))
        gain = np.linalg.solve(contrasts @ spread @ contrasts.T + noise, contrasts @ spread).T
        keep = np.eye(n) - gain @ contrasts
        updated = keep @ spread @ keep.T + gain @ noise @ gain.T
        mean += gain @ error
        spread = (updated + updated.T) / 2
    return mean


def weekend_shift(view, example, pace, race):
    """(move of each driver's race pace, sources) from the sessions' evidence; `pace`: the pace
    model, `race`: its race pace draws (draws x drivers)."""
    n = len(example.driver_ids)
    state, designs = pace.state_at(view, example, ("Q", "R"))
    design = np.vstack([designs["Q"], designs["R"]])
    mean = (design @ state.mean)[n:]
    dof = pace.hyper.robust_dof
    if dof and dof <= 2:
        raise ValueError("undefined pace variance")
    variance = pace.hyper.noise["R"] ** 2 * (dof / (dof - 2) if dof else 1.)
    cov = (design @ state.cov @ design.T)[n:, n:] + np.eye(n) * (1e-9 + variance)
    values, known, sources = readings(view, example.event_key, example.driver_ids, mean)
    if not sources:
        return np.zeros(n), sources
    scale = race.std(0) / np.sqrt(cov.diagonal())
    teams = [str(t) if pd.notna(t) else f"missing-team-{i}" for i, t in enumerate(example.team_ids)]
    effect = posterior(cov * np.outer(scale, scale), teams, values, known)
    centre = np.eye(n) - 1 / n
    middle = race.mean(0)
    shift = centre @ (middle + effect) - centre @ middle
    if not np.isfinite(shift).all() or abs(shift.sum()) > 1e-9:
        raise ValueError("invalid weekend offset")
    return shift, sources


def sprint_shift(view, example, expected):
    """(move of each driver's race pace towards the pace of the event's sprint, sources), from
    `expected`; zeros without a dry sprint at the cutoff."""
    shift = np.zeros(len(example.driver_ids))
    sessions = view.sessions
    for session_id in sessions[sessions.event_key.eq(example.event_key) & sessions.session_type.eq("S")].session_id:
        data = view.laps(session_id)
        if data is None or data.empty or laps.wet_session(data):
            continue
        index = {driver: i for i, driver in enumerate(example.driver_ids)}
        rows = _rows(laps.race_pace(data, min_laps=4, partial=True), _driver_of(view, session_id), index)
        if len(rows) < SPRINT_CARS:
            continue
        i, shown, count = (np.array(column) for column in zip(*rows))
        gap = shown - expected[i]
        gap = np.clip(gap - np.median(gap), -SPRINT_LIMIT, SPRINT_LIMIT)
        shift[i] = SPRINT_TRUST * count / (count + SPRINT_LAPS) * gap
        return shift - shift.mean(), [(session_id, "sprint", len(i))]
    return shift, []


def offset(view, example, pace, race):
    """(move of each driver's race pace (% of a lap), the sessions it came from)."""
    shift, sources = weekend_shift(view, example, pace, race)
    sprint, more = sprint_shift(view, example, race.mean(0) + shift)
    return shift + sprint, sources + more
