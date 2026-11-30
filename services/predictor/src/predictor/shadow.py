"""What is forecast live every weekend from 2027, and when each forecast is due.

A route is a target session and a cutoff. On every route the serving router forecasts
(the champions of evaluation.CHAMPIONS / RACE_CHAMPIONS, which stay what is served);
on some routes one official challenger forecasts beside it, and on one a diagnostic
model that is never promoted (decided 2026-11-30: docs of the combination result and
its review). Every model forecasts each route with the seed batches of the promotion
protocol, at the protocol's draws, so a season-end comparison judges 3-batch means
exactly as the walk-forward gates did.

Issue windows (frozen before the first live forecast): a forecast is `live` only when
it is written inside its route's window and its inputs are complete (`live.inputs`);
otherwise it is kept as `late`. A route never captured on time is a miss.
  pre_weekend  opens once the previous championship event's race is in the archive
               (the season's first: once the season pack exists); closes at the first
               session's scheduled start.
  last         opens once the latest session scheduled before the target is in the
               archive (the anchor); closes at the target's scheduled start.
  after_grid   opens once an FIA starting grid of the race is published and in the
               archive; closes at the race's scheduled start.
"""

from dataclasses import dataclass

ROUTES = (("Q", "pre_weekend"), ("Q", "last"), ("R", "pre_weekend"), ("R", "last"), ("R", "after_grid"))
SERVING = {"Q": "champion", "R": "race_champion"}
CHALLENGERS = {("R", "after_grid"): "race_mix3ffnps51aps5gofs",   # top-three bonus + pooled split
               ("R", "last"): "race3ffnps5o"}                       # the simulator alone (retest sheet)
DIAGNOSTICS = {("R", "after_grid"): "race_mix3ffnps51aps5gof"}      # the bonus alone: never promoted
SEED_BATCHES = (3, 4, 5)
RACE_DRAWS, RACE_FIT_DRAWS = 20000, 4000     # qualifying forecasts draw pace.DRAWS
# qualifying is asked in both conditions before it runs; the realised one is scored, as
# the evaluation does (evaluation.prepare); races have no wet route
CONDITIONS = {"Q": ("dry", "wet"), "R": ("dry",)}


@dataclass(frozen=True)
class Slot:
    """One forecast to capture: the ledger key without the event."""
    session_type: str
    cutoff_label: str
    role: str            # "serving", "challenger" or "diagnostic"
    model: str
    condition: str
    batch: int


def models(session_type, cutoff_label):
    """[(role, model registry name)] forecasting the route."""
    out = [("serving", SERVING[session_type])]
    if (session_type, cutoff_label) in CHALLENGERS:
        out.append(("challenger", CHALLENGERS[(session_type, cutoff_label)]))
    if (session_type, cutoff_label) in DIAGNOSTICS:
        out.append(("diagnostic", DIAGNOSTICS[(session_type, cutoff_label)]))
    return out


def slots(session_type, cutoff_label):
    return [Slot(session_type, cutoff_label, role, model, condition, batch)
            for role, model in models(session_type, cutoff_label)
            for condition in CONDITIONS[session_type] for batch in SEED_BATCHES]


def all_models():
    """Every registry name the plan forecasts with."""
    return sorted({m for s, c in ROUTES for _, m in models(s, c)})
