"""Race forecasts pooled from two models, with the weekend's evidence and the race day values."""
from copy import copy
from dataclasses import asdict, replace

import numpy as np

from .evidence import offset
from .race_day import outcomes_by_slot, race_day, slot_risk
from .race_learning import race_day_for


class ForecastMixture:
    """A weighted mixture of complete forecasts: as if each component's simulated
    finishing orders were pooled in proportion to its weight, so every position and
    outcome probability is the weighted mean of the components' (each entrant's
    whole distribution is mixed, not its expected position). Each component is
    fitted once and also reported on its own (`components` in the metadata)."""

    def __init__(self, components, name, weights=(0.5, 0.5)):
        self.name = name
        self.components = list(components)
        self.weights = np.asarray(weights, dtype=float) / float(np.sum(weights))

    @property
    def fit_cache(self):
        return getattr(self.components[0], "fit_cache", None)

    @fit_cache.setter
    def fit_cache(self, cache):
        for model in self.components:
            if hasattr(model, "fit_cache"):
                model.fit_cache = cache

    def fit(self, history, view_for):
        for model in self.components:
            model.fit(history, view_for)
        return self

    def predict(self, view, example, **kwargs):
        return self.pooled([model.predict(view, example, **kwargs) for model in self.components])

    def pooled(self, forecasts):
        """The mixture of the components' `forecasts`; None when one made none."""
        if any(f is None for f in forecasts):
            return None
        if any(f.driver_numbers != forecasts[0].driver_numbers for f in forecasts):
            raise ValueError("components forecast different entrants")

        def mix(field):
            return None if getattr(forecasts[0], field) is None else \
                sum(w * getattr(f, field) for w, f in zip(self.weights, forecasts))
        return replace(forecasts[0], position_probs=mix("position_probs"), outcome_probs=mix("outcome_probs"),
                       expected_points=mix("expected_points"), model=self.name,
                       metadata={"weights": self.weights.tolist(), "components": forecasts,
                                 "served_by": [f.model for f in forecasts],
                                 # the components' wear records (lap simulators), kept by a router
                                 "wear": [w for f in forecasts for w in (f.metadata or {}).get("wear", [])]})

    def fit_settings(self, view, example):
        """The components' settings for the forecast's season and cutoff, where a season pack did
        not bring them: fitted on the components themselves, before a copy gets the race day values."""
        key = (example.season, example.cutoff_label)
        for part in self.components:
            if key not in part.settings:
                part.pace._ensure_hyper(view, example.season)
                part._archive = view.archive
                part.prepare_season(*key)
                part._fit_season(*key)


class _WithEvidence:
    """A component's `run` on race pace moved by the weekend's evidence, read once for every
    component from the first one's pace; `found` keeps the move, its sources and the first
    component's starting slots."""

    def __init__(self, view, example):
        self.view, self.example, self.found = view, example, {}
        self.slots = None

    def __call__(self, part):
        run = part.run

        def moved(race, grid, setting, context, seed):
            if not self.found:
                shift, sources = offset(self.view, self.example, part.pace, race)
                self.found.update(shift=shift.tolist(), sources=sources)
                self.slots = np.asarray(grid, dtype=float).reshape(-1, len(self.example.driver_ids))[0]
            return run(race + np.array(self.found["shift"]), grid, setting, context, seed)
        return moved


class RaceDayMixture(ForecastMixture):
    """The race forecast before qualifying: its first component, the lap simulator with strategy,
    runs with the season's `RACE_DAY` values (the pace spread stays as drawn: its value was
    measured on the pace known after qualifying), and the simulated grids have the qualifying
    forecast's correction (`qualifying_form`). `practice`: made once a session has run, with the
    evidence of the weekend's sessions on race pace."""

    def __init__(self, components, name, practice=False):
        super().__init__(components, name)
        self.practice = practice

    def predict(self, view, example, **kwargs):
        label = example.cutoff_label
        if self.practice:           # after any session before qualifying: one set of fits, the same random numbers
            example = copy(example)
            example.cutoff_label = "after_practice"
        self.fit_settings(view, example)
        day = race_day(example.season)
        if day is not None:
            day = replace(day, pace_spread=1.0)
        parts = [copy(part) for part in self.components]
        parts[0].race_day = day
        evidence = _WithEvidence(view, example)
        for part in parts:
            part.grid_form = True
            if self.practice:
                part.run = evidence(part)
        result = self.pooled([part.predict(view, example, **kwargs) for part in parts])
        if result is None:
            return None
        metadata = {**result.metadata, "race_day": None if day is None else asdict(day)}
        if self.practice:
            metadata["weekend"] = evidence.found
        return replace(result, cutoff_label=label, metadata=metadata)


class KnownGridMixture(ForecastMixture):
    """The race forecast once the grid is known: the weekend's evidence on race pace, and the
    season's `RACE_DAY` values in the first component, the lap simulator.

    `cutoff`: the one it forecasts at, 'last' (after qualifying) or 'after_grid' (the published
    grid). `known_grid`: the cars start where the cutoff's published facts put them: the stewards'
    grid penalties applied in full to the qualifying order, or the FIA starting grid if it is out
    (the settings are fitted on the qualifying order). `learns`: the race day values are moved by
    the races since the season's start (`race_learning`). `slot_risk`: the outcome table has the
    retirement chances by starting slot (`SLOT_RISK`)."""

    def __init__(self, components, name, cutoff="last", known_grid=False, learns=False, slot_risk=False):
        super().__init__(components, name)
        self.cutoff, self.known_grid, self.learns, self.slot_risk = cutoff, known_grid, learns, slot_risk

    def predict(self, view, example):
        if example.session_type != "R" or example.cutoff_label != self.cutoff or view.cutoff != example.cutoff_time:
            raise ValueError(f"requires a race forecast at its own {self.cutoff!r} cutoff")
        self.fit_settings(view, example)
        day = race_day_for(example.event_key, example.cutoff_time, view.archive.root) if self.learns else race_day(example.season)
        parts = [copy(part) for part in self.components]
        parts[0].race_day = day
        evidence = _WithEvidence(view, example)
        for part in parts:
            if self.known_grid:
                part.known_penalties = part.published_grid = True
            part.run = evidence(part)
        result = self.pooled([part.predict(view, example) for part in parts])
        risk = slot_risk(example.season) if self.slot_risk else None
        if risk is not None:
            result = replace(result, outcome_probs=outcomes_by_slot(result.outcome_probs, evidence.slots, *risk))
            result.check()
        return replace(result, metadata={**result.metadata, "weekend": evidence.found,
                                         "race_day": None if day is None else asdict(day)})
