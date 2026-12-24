"""What is forecast live every weekend from 2027, and when each forecast is due.

A route is a target session and a cutoff. On every route the serving router forecasts
(the champions of evaluation.CHAMPIONS / RACE_CHAMPIONS, which stay what is served);
on some routes official challengers forecast beside it, and on one a diagnostic model
that is never promoted (decided 2026-11-30: docs of the combination result and its
review; a second challenger on 'last' 2026-12-02: the dry qualifying evolution mixture,
docs/quali-evidence; a third 2026-12-03: driver battles in
the simulator half, docs/model-completion/A4 Part 4b). Every model forecasts each route with the seed batches of the
promotion protocol, at the protocol's draws, so a season-end comparison judges 3-batch
means exactly as the walk-forward gates did; each challenger is compared with the
serving router on its own.

The plan is versioned (PLANS): every ledger entry records the plan it was captured
under, and a route's official issuance and its report are judged by that plan, never by
a later one.

Issue windows (frozen before the first live forecast): a forecast is `live` only when
it is written inside its route's window and its inputs are complete (`live.inputs`);
otherwise it is kept as `late`. A route never captured on time is a miss.
  pre_weekend  opens once the previous championship event's race is in the archive
               (the season's first: once the season pack exists); closes at the first
               session's scheduled start.
  last         opens once the latest session scheduled before the target is in the
               archive (the anchor); closes at the target's scheduled start.
  after_FP1, after_FP2, after_SQ  (each session before the latest one before qualifying) opens once the
               session is in the archive; closes 30 minutes into the next session.
  after_practice  (race) opens and closes with qualifying's 'last': the latest session before
               qualifying is in; closes at qualifying's scheduled start.
  after_grid   opens once an FIA starting grid of the race is published and in the
               archive; closes at the race's scheduled start.
"""

from dataclasses import dataclass

from .conditions import CONDITIONS

EARLY = ("after_FP1", "after_FP2", "after_SQ")       # on the weekends that have them (live.closes)
ROUTES = (("Q", "pre_weekend"), *(("Q", label) for label in EARLY), ("Q", "last"),
          ("R", "pre_weekend"), *(("R", label) for label in EARLY), ("R", "after_practice"), ("R", "last"),
          ("R", "after_grid"))
SERVING = {"Q": "champion", "R": "race_champion"}
_AFTER_GRID = {"challengers": ("race_mix3ffnps51aps5gofs",),      # top-three bonus + pooled split
               "diagnostics": ("race_mix3ffnps51aps5gof",)}       # the bonus alone: never promoted
PLANS = {
    "2026-11-30": {("R", "after_grid"): _AFTER_GRID,
                   ("R", "last"): {"challengers": ("race3ffnps5o",)}},     # the simulator alone (retest sheet)
    # + the serving router with the dry qualifying evolution mixture at 'last' (it falls back
    # to the serving 'after_session' champion when the grid is not observed, as serving does)
    "2026-12-02": {("R", "after_grid"): _AFTER_GRID,
                   ("R", "last"): {"challengers": ("race3ffnps5o", "race_champion_vof")}},
    # + the serving router with each driver's attack and defence in its simulator half at
    # 'last' (it falls back like serving, so it equals serving where the grid is not observed)
    "2026-12-03": {("R", "after_grid"): _AFTER_GRID,
                   ("R", "last"): {"challengers": ("race3ffnps5o", "race_champion_vof", "race_champion_e")}},
}
# Same slot IDs and counts. Every current slot uses the driver race offset.
PLAN = "2026-12-14"
PLANS[PLAN] = dict(PLANS["2026-12-03"])
# Retain the prior serving rule as a paired diagnostic under a new ledger plan.
PLANS["2026-12-18"] = {**PLANS[PLAN], ("R", "last"): {
    **PLANS[PLAN]["R", "last"], "diagnostics": ("race_champion_a",)}}
# The serving race forecast changed at 'last' and after the grid; the rule it replaced is the diagnostic.
PLANS["2026-12-22"] = {**PLANS["2026-12-18"],
    ("R", "last"): {**PLANS["2026-12-18"]["R", "last"], "diagnostics": ("race_champion_b",)},
    ("R", "after_grid"): {**_AFTER_GRID, "diagnostics": (*_AFTER_GRID["diagnostics"], "race_champion_b")}}
# The serving forecasts of qualifying, and of the race before the weekend, changed: the same, there.
PLANS["2026-12-23"] = {**PLANS["2026-12-22"], ("R", "pre_weekend"): {"diagnostics": ("race_champion_b",)},
                       ("Q", "pre_weekend"): {"diagnostics": ("champion_b",)},
                       ("Q", "last"): {"diagnostics": ("champion_b",)}}
PLANS["2026-12-24"] = dict(PLANS["2026-12-23"])      # the same models; the race in both conditions
PLAN = "2026-12-24"
FIRST_PLAN = "2026-11-30"     # entries written before the plan was recorded
SEED_BATCHES = (3, 4, 5)
RACE_DRAWS, RACE_FIT_DRAWS = 20000, 4000     # qualifying forecasts draw pace.DRAWS


def conditions(session_type, plan=PLAN):
    """The conditions a session is forecast for before it runs; the realised one is scored, as
    the evaluation does (evaluation.prepare). Races in both since the plan of 2026-12-24
    (conditions.py: one set of simulated races, two versions)."""
    return CONDITIONS if session_type == "Q" or plan >= "2026-12-24" else CONDITIONS[:1]


@dataclass(frozen=True)
class Slot:
    """One forecast to capture: the ledger key without the event."""
    session_type: str
    cutoff_label: str
    role: str            # "serving", "challenger" or "diagnostic"
    model: str
    condition: str
    batch: int


def entry_plan(entries):
    """The plan a group of ledger entries was captured under: the latest recorded (a
    capture that completed an issuance under a later plan judges it by that plan)."""
    return max((e.get("plan") or FIRST_PLAN for e in entries), default=PLAN)


def models(session_type, cutoff_label, plan=PLAN):
    """[(role, model registry name)] forecasting the route under `plan`."""
    route = PLANS[plan].get((session_type, cutoff_label), {})
    return ([("serving", SERVING[session_type])] + [("challenger", m) for m in route.get("challengers", ())]
            + [("diagnostic", m) for m in route.get("diagnostics", ())])


def pack_label(session_type, cutoff_label):
    """The cutoff whose season pack and history serve the route: the forecasts after the earlier
    sessions come from the models of the forecast after the latest one before qualifying."""
    return cutoff_label if cutoff_label not in EARLY else {"Q": "last", "R": "after_practice"}[session_type]


def packs():
    """The routes with a season pack of their own."""
    return tuple(dict.fromkeys((session_type, pack_label(session_type, label)) for session_type, label in ROUTES))


def slots(session_type, cutoff_label, plan=PLAN):
    return [Slot(session_type, cutoff_label, role, model, condition, batch)
            for role, model in models(session_type, cutoff_label, plan)
            for condition in conditions(session_type, plan) for batch in SEED_BATCHES]


def all_models(plan=PLAN):
    """Every registry name the plan forecasts with."""
    return sorted({m for s, c in ROUTES for _, m in models(s, c, plan)})
