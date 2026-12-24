"""The models that forecast: which one serves each moment of a weekend, and how each is built.

Two routers are served, `champion` (qualifying) and `race_champion`. Each asks the model of its
forecast moment (`ChampionRouter.route`):

    moment           qualifying                      race
    pre_weekend      race pace with its measured     lap simulator with strategy + lap simulator
                     uncertainty, corrected          of racing alone, corrected simulated grid
    after_practice   as after_session                the same with what the weekend has shown
    after_session    pace, corrected                 lap simulator with strategy + simple model
    last             as after_session                the two with the weekend's evidence, driver
                                                     battles, learned race day values
    after_grid       -                               the two on the published grid

A forecast for a wet qualifying is served by the "_wet" model of its moment: the same fits,
forecasting with the wet qualifying noise.
"""

import numpy as np

from .baselines import RANKERS, RankBaseline
from .conditions import version

CHAMPIONS = {"pre_weekend": "pace3wrqwtrps_form", "after_session": "pace3wrqwtrp_form",
             "pre_weekend_wet": "pace3wrqwtcrp_form", "after_session_wet": "pace3wrqwtcrp_form"}
RACE_CHAMPIONS = {"pre_weekend": "race_mix3fwp2apkwf", "after_practice": "race_mix3fwp2apkwfe",
                  "after_session": "race_mix3ffnps51aps5ko", "last": "race_mix_partition_v2",
                  "after_grid": "race_mix_partition_v2g"}
AFTER_PRACTICE = ("after_FP1", "after_FP2", "after_SQ", "after_practice")     # before qualifying, a session has run


class ChampionRouter:
    """Serves each forecast with the champion of its forecast moment: one model
    instance per champion, fitted and asked only for the examples it serves."""

    def __init__(self, champions, name, versions=False, registry=None):
        self.name = name
        self.versions = versions          # a race asked for dry gets its dry version (conditions.py)
        self.champions = dict(champions)
        registry = registry or model_registry()
        instances = {name: registry[name]() for name in dict.fromkeys(self.champions.values())}
        self.models = {key: instances[name] for key, name in self.champions.items()}   # one fit per model

    @property
    def fit_cache(self):
        return getattr(self.models["pre_weekend"], "fit_cache", None)

    @fit_cache.setter
    def fit_cache(self, cache):
        for model in self.models.values():
            if hasattr(model, "fit_cache"):
                model.fit_cache = cache

    def route(self, example, view):
        """The champion's key: 'pre_weekend'; 'after_practice' (after any session
        before qualifying) when the router has one; 'after_grid' (once the FIA starting grid is
        out) when the router has one; 'last' (the latest session cutoff before the target)
        when the router has one and the grid-setting session is classified in `view`;
        otherwise 'after_session'; '_wet' added for a wet example when the router has
        that key."""
        if example.cutoff_label == "pre_weekend":
            moment = "pre_weekend"
        elif (example.cutoff_label in AFTER_PRACTICE and "after_practice" in self.champions
              and not self._qualifying_run(view, example)):
            moment = "after_practice"
        elif example.cutoff_label == "after_grid" and "after_grid" in self.champions:
            moment = "after_grid"
        elif example.cutoff_label == "last" and "last" in self.champions and self._grid_observed(view, example):
            moment = "last"
        else:
            moment = "after_session"
        wet = f"{moment}_wet"
        return wet if getattr(example, "condition", None) == "wet" and wet in self.champions else moment

    def fit(self, history, view_for):
        for model in {id(m): m for m in self.models.values()}.values():
            model.fit(history, view_for)
        return self

    @staticmethod
    def _qualifying_run(view, example):
        """Whether the event's qualifying is in: on the sprint weekends of 2021-2023 FP2 came after it."""
        return "Q" in set(view.sessions[view.sessions.event_key == example.event_key].session_type)

    @staticmethod
    def _grid_observed(view, example):
        from .race import grid_observed
        return grid_observed(view, example)

    def predict(self, view, example, **kwargs):
        key = self.route(example, view)
        forecast = self.models[key].predict(view, example, **kwargs)
        if forecast is not None:
            # what was served, kept for settings.json before the components are dropped:
            # the route, its model, the cutoff and each component's weight and settings
            served = {"route": key, "served_by": self.champions[key], "cutoff": example.cutoff_label,
                      "components": served_settings(forecast)}
            parts = component_forecasts(forecast)
            # scored under the router's name only: components differ between routes, so
            # reporting them would leave no event common to all names
            metadata = {k: v for k, v in (forecast.metadata or {}).items() if k != "components"}
            forecast.metadata = {**metadata, "served_by": self.champions[key], "served_settings": served,
                                 **({"component_forecasts": parts} if parts else {})}
            forecast.model = self.name
            if self.versions:
                forecast = version(forecast, getattr(example, "condition", None))
        return forecast


def fitted_settings(forecast):
    """What a forecast's model was fitted to: the settings of a pace or race model, the
    retirement fit of a context model."""
    metadata = getattr(forecast, "metadata", None) or {}
    return metadata.get("hyper") or {k: v for k, v in metadata.items()
                                     if k in ("beta", "retire_rate", "mechanical_share")}


def served_settings(forecast):
    """[{component, weight, settings}]: each component of a mixture with its weight, or
    the model itself (weight 1)."""
    metadata = forecast.metadata or {}
    parts = metadata.get("components")
    if not parts:
        return [{"component": forecast.model, "weight": 1.0, "settings": fitted_settings(forecast),
                 **_battles_record(forecast)}]
    weights = metadata.get("weights") or [None] * len(parts)
    return [{"component": getattr(part, "model", str(part)), "weight": None if w is None else float(w),
             "settings": fitted_settings(part), **_battles_record(part)} for part, w in zip(parts, weights)]


def _battles_record(forecast):
    """{"battles": ...}: a driver-battles simulator's record (driver ids, attack and defence,
    races and fit status, cutoff), else {}."""
    record = (getattr(forecast, "metadata", None) or {}).get("battles")
    return {"battles": record} if record is not None else {}


def component_forecasts(forecast):
    """[{component, weight, position_probs, outcome_probs}] of a mixture's components (the
    ledger keeps them, so a combination of components can be scored later without
    reconstructing forecasts); [] for a single model."""
    metadata = forecast.metadata or {}
    parts = metadata.get("components") or []
    if not all(getattr(part, "position_probs", None) is not None for part in parts):
        return []                         # not forecasts (a summary of components): nothing to keep
    weights = metadata.get("weights") or [None] * len(parts)
    return [{"component": part.model, "weight": None if w is None else float(w),
             "position_probs": np.asarray(part.position_probs).tolist(),
             "outcome_probs": None if part.outcome_probs is None else np.asarray(part.outcome_probs).tolist()}
            for part, w in zip(parts, weights)]


def record_settings(settings, forecast, example):
    """Add a forecast's settings to `settings` ({model: {season: ...}}, settings.json):
    a model's first settings of the season; a router's per route served that season
    ({route: {route, served_by, cutoff, components, event_key}}, the first race of each
    route), so a season that switches routes keeps both."""
    by_season = settings.setdefault(forecast.model, {})
    served = (forecast.metadata or {}).get("served_settings")
    if served is None:
        by_season.setdefault(str(example.season), fitted_settings(forecast))
    else:
        by_season.setdefault(str(example.season), {}).setdefault(
            served["route"], {**served, "event_key": example.event_key})


def _pace():
    """Race pace read from 20 clean laps on, every driver's weighing the same."""
    from .pace import PaceModel
    return PaceModel("pace:v3wrqwt-rp-x4")


def _measured_pace():
    """Race pace from 5 clean laps on, each weighed by its measured uncertainty."""
    from .pace import PaceModel
    return PaceModel("pace:v3wruqwt-rpm5s-x4", race_covariance=True, min_laps=5)


def _qualifying(name, fit_name, **options):
    from .qualifying_form import FormPaceModel
    return FormPaceModel(name, fit_name=fit_name, **options)


def _strategy_and_racing(name, suffix="", **options):
    """Before qualifying: the lap simulator with strategy, and of racing alone."""
    from .mixtures import RaceDayMixture
    from .race import SimulatedRace
    known = dict(published_grid=True, known_penalties=True, **options)
    return RaceDayMixture([SimulatedRace(_pace(), f"race:v3fwpk{suffix}-x4", strategy=True, lap_effect_wear=True, **known),
                           SimulatedRace(_pace(), f"race:v2apk{suffix}-x4", **known)], name, practice=bool(suffix))


def _simulator(suffix, **options):
    """The lap simulator with strategy and following, for a known grid."""
    from .race import SimulatedRace
    return SimulatedRace(_measured_pace(), f"race:v3ffnps5{suffix}-x4", strategy=True, following=True, stable_fit=False,
                         **options)


def _simple(suffix, **options):
    from .race import RaceModel
    return RaceModel(_measured_pace(), f"race:v1aps5{suffix}-x4", stable_fit=False, **options)


def _after_qualifying():
    from .mixtures import KnownGridMixture
    return KnownGridMixture([_simulator("oe", driver_battles=True), _simple("of", front_bonus=True)],
                           "race:partition-v2-x4", learns=True, slot_risk=True, known_grid=True)


def _after_the_grid():
    from .mixtures import KnownGridMixture
    return KnownGridMixture([_simulator("gofs", published_grid=True),
                            _simple("gofs", published_grid=True, front_bonus=True, split_grid=True)],
                           "race:partition-v2g-x4", cutoff="after_grid")


def _after_a_session():
    """Once a session has run, where no other race model serves (e.g. an unclassified grid)."""
    from .mixtures import ForecastMixture
    known = dict(published_grid=True, known_penalties=True)
    return ForecastMixture([_simulator("ko", **known), _simple("ko", **known)], "race:mix3ffnps51aps5ko-x4")


def model_registry():
    """{name: builder}: the baselines, the served routers and the model of each of their moments."""
    return {**{name: (lambda name=name: RankBaseline(name)) for name in RANKERS},
            "champion": lambda: ChampionRouter(CHAMPIONS, "champion"),
            "race_champion": lambda: ChampionRouter(RACE_CHAMPIONS, "race_champion", versions=True),
            "pace3wrqwtrps_form": lambda: _qualifying("pace:v3wruqwt-rps-form-x4", "pace:v3wruqwt-rps-x4",
                                                      race_covariance=True),
            "pace3wrqwtrp_form": lambda: _qualifying("pace:v3wrqwt-rp-form-x4", "pace:v3wrqwt-rp-x4"),
            # a wet qualifying: the same fits as after a session, forecasting with the wet noise
            "pace3wrqwtcrp_form": lambda: _qualifying("pace:v3wrqwt-rpc-form-x4", "pace:v3wrqwt-rp-x4",
                                                      wet_forecast=True),
            "race_mix3fwp2apkwf": lambda: _strategy_and_racing("race:mix3fwp2apkwf-x4"),
            # with the settings of the forecast before the weekend; "p": never one with its parts
            "race_mix3fwp2apkwfe": lambda: _strategy_and_racing("race:mix3fwp2apkwfe-x4", "p",
                                                                settings_cutoff="pre_weekend"),
            "race_mix3ffnps51aps5ko": _after_a_session,
            "race_mix_partition_v2": _after_qualifying,
            "race_mix_partition_v2g": _after_the_grid}
