"""The values measured once a year: their table, the refusal of a season without them, and how they are measured."""
import numpy as np
import pandas as pd
import pytest

from predictor import qualifying_form, race_day, season_values, stintnoise, weekend, yearly


def test_a_season_after_the_last_row_is_an_error_and_never_takes_the_last_values():
    last = int(season_values.table().index.max())
    for value in (race_day.race_day, race_day.slot_risk, stintnoise.stint_scale):
        assert value(last) is not None
        with pytest.raises(ValueError, match=f"yearly-values {last + 1}"):
            value(last + 1)


def test_every_stored_season_is_complete_from_the_first_with_race_day_values():
    for season in range(2021, int(season_values.table().index.max()) + 1):
        lacking = season_values.missing(season)
        assert [x for x in lacking if "after_SQ" not in x] == [] and (season < 2024 or not lacking)


def test_a_season_without_its_values_is_neither_fitted_nor_forecast(tmp_path):
    names = season_values.missing(2099)
    assert len(names) == len(season_values.WHAT) + 5 and any("passes after a stop" in n for n in names)
    pack = weekend.SeasonPack(tmp_path, 2099)
    with pytest.raises(LookupError, match="predictor yearly-values 2099"):
        pack.build()
    assert not pack.manifest_path.is_file()
    pack.root.mkdir(parents=True)
    pack.manifest_path.write_text('{"package_fingerprint": "%s", "files": {}}' % weekend.package_fingerprint(models_only=True))
    assert any("2099 lacks" in p for p in pack.problems())


def test_one_missing_value_is_named(tmp_path, monkeypatch):
    season = int(season_values.table().index.max())
    table = season_values.table().copy()
    table.loc[season, "exit_shift"] = np.nan
    monkeypatch.setattr(season_values, "table", lambda: table)
    assert season_values.missing(season) == [season_values.WHAT["exit_shift"]]


def test_stored_values_come_back_exactly_and_the_other_seasons_stay(tmp_path, monkeypatch):
    values, form = tmp_path / "values.csv", tmp_path / "form.csv"
    values.write_bytes(season_values.TABLE.read_bytes())
    form.write_bytes(qualifying_form.TABLE.read_bytes())
    monkeypatch.setattr(season_values, "TABLE", values)
    monkeypatch.setattr(qualifying_form, "TABLE", form)
    season_values.table.cache_clear()
    qualifying_form.weights.cache_clear()
    try:
        before, last = season_values.table().copy(), int(season_values.table().index.max())
        row = {name: 1 / 3 + i for i, name in enumerate(season_values.WHAT)}
        old = pd.read_csv(form, float_precision="round_trip")
        rows = old[old.season == old.season.max()].assign(season=last + 1, weight=1 / 7)
        for _ in range(2):                                     # measured again: in place of the first
            yearly.store(last + 1, row, rows)
        assert season_values.table().loc[last + 1].to_dict() == row and season_values.missing(last + 1) == []
        pd.testing.assert_frame_equal(season_values.table().loc[:last], before)
        pd.testing.assert_frame_equal(pd.read_csv(form, float_precision="round_trip").iloc[:len(old)], old)
        assert len(pd.read_csv(form)) == len(old) + len(rows)
    finally:
        monkeypatch.undo()
        season_values.table.cache_clear()
        qualifying_form.weights.cache_clear()


def test_the_shift_brings_the_simulated_passes_to_the_real_ones():
    """One cell, simulated chance 0.3; the shift that makes it 0.6 is found from enough real chases."""
    cells, count = np.zeros(1000, dtype=int), np.zeros(300)
    count[0] = 1000
    passed = np.r_[np.ones(600), np.zeros(400)]
    found = yearly.exit_shift([(np.zeros(1000, dtype=int), passed, cells, np.full(1000, 0.3), count)])
    assert found == pytest.approx(np.log(0.6 / 0.4) - np.log(0.3 / 0.7), abs=0.02)
    assert abs(yearly.exit_shift([(np.zeros(4, dtype=int), np.ones(4), cells, np.full(1000, 0.3), count)])) < 3      # few cases: held back


def test_a_chase_is_a_lap_started_close_behind_a_car_on_the_same_lap():
    laps = np.arange(1, 9)[:, None] * 90.0
    time = np.concatenate([laps, laps + 1.0, laps + 30.0], axis=1)[None]        # the second car 1 s behind the first
    time[0, 6:, 1] -= 2.0                                                       # and ahead from the seventh lap on
    good, none = np.ones(time.shape, dtype=bool), np.zeros(time.shape, dtype=bool)
    found, (_, lap, car, leader) = yearly._chases(time, none, none, good, np.full(time.shape, 9.0), np.ones(time.shape))
    behind = (car == 1) & (leader == 0)
    assert set(lap[behind]) == {3, 4, 5} and found.passed[behind].tolist() == [lap_ == 5 for lap_ in lap[behind]]
    assert not found.fresh.any() and not (car == 2).any() and found.gap[behind].tolist() == [1.0] * 3


def test_retirements_that_grow_towards_the_back_give_a_slope():
    rng = np.random.default_rng(1)
    slot = np.tile(np.arange(1, 21), 200).astype(float)
    chance = 1 / (1 + np.exp(-(np.log(0.15 / 0.85) + 0.8 * (slot - 10.5) / 10)))
    panel = pd.DataFrame({"grid": slot, "retired": (rng.random(len(slot)) < chance).astype(float), "stopped": 0.0, "risk": 0.15,
                          "base": 0.15})
    level, slope = yearly.slot_effect(panel)
    assert 0.5 < slope < 0.95 and abs(level) < 0.2
    assert abs(yearly.slot_effect(panel.assign(retired=(rng.random(len(slot)) < 0.15).astype(float)))[1]) < 0.15


def test_the_recorded_passes_decide_the_race():
    from predictor import race_sim
    rng = np.random.default_rng(3)
    model = race_sim.PassModel()
    model.coef = np.array([0.5, -1.0, 0.0, -0.5, 0.0, 0.0])
    pace, grid = rng.normal(0, 0.4, (40, 8)), np.arange(1, 9)[None]
    run = lambda trace: race_sim.simulate(pace, grid, model, 0.0, 12, 90.0, 0.3, np.random.default_rng(5), keyed=True, trace=trace)
    plain, record = run(False), run(True)
    decided = np.asarray(record["pass"])
    assert np.array_equal(plain, record["positions"]) and decided.shape == (40, 12, 8, 4)
    known = np.isfinite(decided[..., 0])
    assert known.any(axis=2).all() and (known.sum(axis=2) == 7).all()             # everybody but the leader of the lap
    assert ((decided[known][:, 2] >= 0) & (decided[known][:, 2] <= 1)).all() and (decided[known][:, 1] >= 0).all()


def test_what_the_simulator_was_given_is_taken_from_a_forecast_without_the_race_day_values():
    from predictor import race_sim
    from predictor.race import SimulatedRace
    simulator = object.__new__(SimulatedRace)
    simulator.passes = race_sim.PassModel()
    simulator.passes.coef = np.zeros(6)
    simulator.race_day = race_day.RaceDay(3.0, 1.0, 0.5)
    simulator._follow = simulator._window = None
    simulator._release, simulator.stable_fit = 0.0, True
    pace = np.random.default_rng(1).normal(0, 0.4, (30, 6))

    class Mixture:
        components = [simulator]

        def predict(self, view, example):
            context = {"circuit_term": 0.0, "laps": 9, "lap_seconds": 90.0}
            self.components[0].order(pace, np.arange(1, 7)[None], {"sigma": 0.0, "start_noise": 0.0}, context, 4)
    kernel = race_sim.predictor_race_native
    args = yearly.simulator_arguments(Mixture(), None, None)
    assert np.allclose(args[0], pace * 0.9) and args[1].shape == (1, 6) and args[4] == 9 and len(args[2]) == 6
    assert simulator.race_day.wear_scale == 3.0 and race_sim.predictor_race_native is kernel       # both as they were


def test_a_season_is_measured_only_once_its_last_season_was(monkeypatch):
    from types import SimpleNamespace
    from predictor import race_learning
    races = [SimpleNamespace(event_key=k, season=int(k[:4])) for k in ("2026-23", "2027-01", "2027-02")]
    monkeypatch.setattr(weekend, "history", lambda *a, **k: races)
    monkeypatch.setattr(race_learning, "measurements", lambda root: pd.DataFrame({"event_key": ["2026-23", "2027-01"]}))
    archive = SimpleNamespace(root=None)
    assert yearly.unready(archive, 2028) == ["2027-02 was not measured after its race: run `predictor weekend score 2027-02`"]
    assert yearly.unready(archive, 2029) == ["no race of 2028 is in the archive"]
