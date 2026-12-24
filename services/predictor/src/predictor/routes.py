"""What is forecast every weekend, and when each forecast is due.

A route is a target session and a cutoff. The served model of the session (`MODELS`) forecasts
every route, for both conditions (dry and in rain) and with each of SEED_BATCHES, at RACE_DRAWS
simulated races.

Issue windows: a forecast is `live` only when it is written inside its route's window and its
inputs are complete (`live.inputs`); otherwise it is kept as `late` or `incomplete`. A route
never captured on time is a miss.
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
MODELS = {"Q": "champion", "R": "race_champion"}
PLAN = "2026-12-24"          # what a route's slots are, by date: recorded with every forecast
SEED_BATCHES = (3, 4, 5)
RACE_DRAWS, RACE_FIT_DRAWS = 20000, 4000     # qualifying forecasts draw pace.DRAWS


@dataclass(frozen=True)
class Slot:
    """One forecast to capture: the ledger key without the event."""
    session_type: str
    cutoff_label: str
    model: str
    condition: str
    batch: int


def pack_label(session_type, cutoff_label):
    """The cutoff whose season pack and history serve the route: the forecasts after the earlier
    sessions come from the models of the forecast after the latest one before qualifying."""
    return cutoff_label if cutoff_label not in EARLY else {"Q": "last", "R": "after_practice"}[session_type]


def packs():
    """The routes with a season pack of their own."""
    return tuple(dict.fromkeys((session_type, pack_label(session_type, label)) for session_type, label in ROUTES))


def slots(session_type, cutoff_label):
    return [Slot(session_type, cutoff_label, MODELS[session_type], condition, batch)
            for condition in CONDITIONS for batch in SEED_BATCHES]
