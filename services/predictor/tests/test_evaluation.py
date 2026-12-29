"""Past races forecast again: who takes part, and how models are compared."""
from pathlib import Path
from types import SimpleNamespace

import pandas as pd
import pytest

from predictor.evaluation import _roster_at_cutoff


CUT = pd.Timestamp("2027-05-01T09:00Z")


def _archive(listed=None, race=True):
    """Ten cars (d0 to d9, two per team) that ran the previous race when `race`, and an entry list of the
    drivers `listed`, published an hour before CUT."""
    seats = pd.DataFrame({"session_id": "2027-04-5", "driver_id": [f"d{i}" for i in range(10)],
                          "driver_number": [str(i + 1) for i in range(10)], "team_id": [f"t{i // 2}" for i in range(10)],
                          "lineage_id": [f"l{i // 2}" for i in range(10)], "team_name": [f"Team {i // 2}" for i in range(10)]})
    sessions = pd.DataFrame({"session_id": ["2027-04-5"], "event_key": ["2027-04"], "session_type": ["R"], "season": [2027],
                             "available_at_utc": [CUT - pd.Timedelta(days=7)]})
    lists = None if listed is None else pd.DataFrame({
        "event_key": "2027-05", "driver_id": listed, "raw_number": [str(int(d[1:]) + 1) for d in listed], "role": "race",
        "team": "Team 0 car", "doc_number": 3, "published_utc": CUT - pd.Timedelta(hours=1)})
    return SimpleNamespace(entrants=seats if race else seats[:0], sessions=sessions if race else sessions[:0],
                           entry_lists=lists, root=Path("no-such-root"))


def _result(*drivers):
    return pd.DataFrame({"session_id": "2027-05-5", "driver_number": [str(int(d[1:]) + 1) for d in drivers],
                         "driver_id": drivers, "team_id": "t", "lineage_id": "l",
                         "position": range(1, len(drivers) + 1), "outcome": None, "excluded": False})


@pytest.mark.parametrize("listed", [None, [f"d{i}" for i in range(10)]])
def test_past_races_are_forecast_with_the_roster_a_live_forecast_would_have_had(listed):
    """d9 withdrew: forecast, not scored. d15 came in later: not forecast. The numbers and seats are
    those of the live roster, the positions those of the result."""
    from predictor import live
    archive = _archive(listed)
    rows, source = _roster_at_cutoff(archive, "2027-05", CUT, _result("d15", *[f"d{i}" for i in range(9)]))
    entered, known = live.roster(archive, "2027-05", CUT)
    assert source == known == ("session 2027-04-5" if listed is None else "entry_list")
    for column in ("driver_number", "driver_id", "team_id", "lineage_id"):
        assert rows[column].tolist() == entered[column].tolist()
    assert rows.excluded.tolist() == [False] * 9 + [True] and rows.position.tolist() == [*range(2, 11), 0]


def test_entrants_known_only_from_the_result_are_marked_and_reported_apart():
    from predictor import evaluation
    result = _result(*[f"d{i}" for i in range(10)])
    rows, source = _roster_at_cutoff(_archive(race=False), "2027-01", CUT, result)
    assert source == evaluation.FROM_RESULT and rows.driver_id.tolist() == result.driver_id.tolist()
    scores = pd.DataFrame({"event_key": ["2027-01", "2027-02", "2027-03"], "season": 2027, "model": "m",
                           "roster": [source, "entry_list", "session 2027-02-5"], "rps": [0.1, 0.2, 0.4]})
    table = evaluation.by_roster(scores)
    assert table.loc[("m", "as_of"), ["events", "rps"]].tolist() == [2, pytest.approx(0.3)]
    assert table.loc[("m", "from_result"), ["events", "rps"]].tolist() == [1, pytest.approx(0.1)]


def test_a_withdrawn_driver_is_not_a_winner_in_baseline_fitting():
    import numpy as np
    from predictor.baselines import RankBaseline
    from types import SimpleNamespace
    example = SimpleNamespace(positions=np.array([0, 1, 2]), excluded=np.array([True, False, False]))
    model = RankBaseline("uniform")
    model.ranker = "championship"
    model.ranks = lambda view, e: np.array([3.0, 1.0, 2.0])
    model.retirements = SimpleNamespace(fit=lambda history: None)
    model.fit([example], lambda e: None)
    assert model.beta > 0                                     # ranks agree with the classified drivers


def test_block_bootstrap_is_wider_for_correlated_differences_and_margin_is_reported():
    import numpy as np
    import pandas as pd
    from predictor import evaluation
    rng = np.random.default_rng(0)
    events = [f"2021-{i:02d}" for i in range(1, 41)]
    trend = np.repeat(rng.normal(0, 0.002, 10), 4)                  # differences correlated in runs of 4
    rows = [{"event_key": e, "season": 2021, "model": m, "rps": 0.1 + (d if m == "b" else 0.0)}
            for e, d in zip(events, trend - 0.0005) for m in ("a", "b")]
    result = evaluation.compare(pd.DataFrame(rows), "a").iloc[0]
    assert result.block_90_high - result.block_90_low > result.interval_90_high - result.interval_90_low
    assert result.within_margin == (result.block_90_high < evaluation.DEGRADATION_MARGIN)


def test_a_repeated_position_is_repaired_without_misaligned_rows():
    """Rows out of position order with a repeated position: the repair re-ranks by the
    published position, then the best time, aligned row by row."""
    import pandas as pd
    from predictor.targets import classify
    results = pd.DataFrame({"DriverNumber": ["1", "2", "3", "4"], "Position": [3.0, 1.0, 2.0, 2.0],
                            "Status": "Finished", "ClassifiedPosition": ["3", "1", "2", "2"],
                            "Q1": pd.to_timedelta([92.0, 90.0, 91.2, 91.0], unit="s")})
    frame = classify(results, 2024, "Q").set_index("driver_number")
    assert frame.position.to_dict() == {"1": 4, "2": 1, "3": 3, "4": 2}


def test_the_champion_router_serves_each_cutoff_with_its_champion():
    import types
    from predictor.models import ChampionRouter

    class Stub:
        def __init__(self, name):
            self.name, self.fitted = name, 0

        def fit(self, history, view_for):
            self.fitted += 1

        def predict(self, view, example, **kwargs):
            return types.SimpleNamespace(model=self.name, metadata={})

    registry = {"a": lambda: Stub("a"), "b": lambda: Stub("b")}
    router = ChampionRouter({"pre_weekend": "a", "after_session": "b"}, "champion", registry=registry)
    router.fit([], None)
    assert all(m.fitted == 1 for m in router.models.values())
    for label, served in (("pre_weekend", "a"), ("after_FP1", "b"), ("last", "b")):
        forecast = router.predict(None, types.SimpleNamespace(cutoff_label=label))
        assert forecast.metadata["served_by"] == served and forecast.model == "champion"
    same = ChampionRouter({"pre_weekend": "a", "after_session": "a"}, "champion", registry=registry)
    assert same.models["pre_weekend"] is same.models["after_session"]
    registry["c"] = lambda: Stub("c")
    four = ChampionRouter({"pre_weekend": "a", "after_session": "b", "pre_weekend_wet": "c",
                           "after_session_wet": "c"}, "champion", registry=registry)
    assert four.models["pre_weekend_wet"] is four.models["after_session_wet"]
    for label, condition, served in (("pre_weekend", "wet", "c"), ("last", "wet", "c"), ("last", "dry", "b"),
                                     ("pre_weekend", None, "a")):
        example = types.SimpleNamespace(cutoff_label=label, condition=condition)
        assert four.predict(None, example).metadata["served_by"] == served
    assert router.route(types.SimpleNamespace(cutoff_label="last", condition="wet"), None) == "after_session"


def test_too_few_events_give_no_block_verdict():
    import numpy as np
    import pandas as pd
    from predictor import evaluation
    rows = [{"event_key": f"2021-{i:02d}", "season": 2021, "model": m, "rps": 0.1 + (d if m == "b" else 0.0)}
            for i, d in enumerate([-0.004, -0.001, 0.002, -0.003], start=1) for m in ("a", "b")]
    result = evaluation.compare(pd.DataFrame(rows), "a").iloc[0]
    assert np.isnan(result.block_90_low) and not result.better_beyond_noise and not result.within_margin


def test_too_few_events_say_no_verdict():
    import pandas as pd
    from predictor import evaluation
    rows = [{"event_key": f"2024-{i:02d}", "season": 2024, "model": m, "rps": 0.1 + (0.01 if m == "b" else 0.0)}
            for i in range(1, 6) for m in ("a", "b")]
    assert evaluation.compare(pd.DataFrame(rows), "a").iloc[0].verdict == "none"


def test_compare_batches_refuses_runs_unfit_to_average():
    from predictor.cli import check_batches
    run = {"session_type": "R", "cutoff": "last", "seasons": [2019], "warmup": [2018], "models": ["a"], "events": 21,
           "race_draws": 20000, "race_fit_draws": 4000, "git_revision": {"commit": "x"}}
    assert check_batches([{**run, "seed_batch": b} for b in (3, 4, 5)]) == ([], [])
    assert check_batches([{**run, "seed_batch": 3}, {**run, "seed_batch": 3}])[0]
    assert check_batches([{**run, "seed_batch": 3, "qualifying_draws": 10000},
                          {**run, "seed_batch": 4, "qualifying_draws": 20000}])[0]
    assert check_batches([{**run, "seed_batch": 3}, {**run, "seed_batch": 4, "cutoff": "after_grid"}])[0]
    assert check_batches([{**run, "seed_batch": 3}, {**run, "seed_batch": 4, "race_draws": 10000}])[0]
    errors, notes = check_batches([run, run])           # before the seed batch was recorded
    assert not errors and notes


def test_the_router_is_scored_under_its_own_name_only():
    """Components differ between routes; reporting them would leave no common event."""
    import types
    from predictor.models import ChampionRouter

    class Stub:
        name = "m"

        def fit(self, history, view_for):
            pass

        def predict(self, view, example, **kwargs):
            return types.SimpleNamespace(model="m", metadata={"components": ["half"], "seed": 1})
    router = ChampionRouter({"pre_weekend": "a", "after_session": "a"}, "champion", registry={"a": Stub})
    forecast = router.predict(None, types.SimpleNamespace(cutoff_label="pre_weekend"))
    assert "components" not in forecast.metadata and forecast.metadata["seed"] == 1


def test_a_run_learns_from_every_season_before_its_first(monkeypatch):
    from predictor import evaluation
    asked = []

    def prepare(archive, session_type, cutoff_label, seasons, allow_holdout=False):
        asked.append(tuple(seasons))
        raise StopIteration
    monkeypatch.setattr(evaluation, "prepare", prepare)
    monkeypatch.setattr(evaluation, "git_revision", lambda: None)
    for seasons, history in (([2019, 2020], (2018,)), ([2024], tuple(range(2018, 2024)))):
        asked.clear()
        try:
            evaluation.run("R", "last", seasons, ["uniform"], archive=object())
        except StopIteration:
            pass
        assert asked[0] == history


def test_a_held_out_season_in_the_history_needs_the_runs_permission(monkeypatch):
    import pytest
    from predictor import evaluation
    asked = []

    def prepare(archive, session_type, cutoff_label, seasons, allow_holdout=False):
        asked.append((tuple(seasons), allow_holdout))
        raise StopIteration
    monkeypatch.setattr(evaluation, "prepare", prepare)
    monkeypatch.setattr(evaluation, "git_revision", lambda: None)
    monkeypatch.setattr(evaluation, "HOLDOUT_SEASONS", frozenset({2025, 2026}))
    with pytest.raises(PermissionError, match="2025"):       # 2026 alone: 2025 is in its history
        evaluation.run("R", "last", [2026], ["uniform"], archive=object())
    assert not asked
    try:
        evaluation.run("R", "last", [2026], ["uniform"], archive=object(), allow_holdout=True)
    except StopIteration:
        pass
    assert asked == [(tuple(range(2018, 2026)), True)]


def test_a_reference_that_is_not_evaluated_is_refused_before_the_run(monkeypatch):
    import pytest
    from predictor import evaluation
    monkeypatch.setattr(evaluation, "prepare", lambda *a, **k: (_ for _ in ()).throw(AssertionError("ran")))
    monkeypatch.setattr(evaluation, "git_revision", lambda: None)
    with pytest.raises(ValueError, match="reference 'uniform'"):
        evaluation.run("Q", "last", [2024], ["champion"], archive=object())


def test_a_router_records_the_settings_of_every_route_and_component():
    import types
    from predictor.models import ChampionRouter, record_settings

    def forecast(name, hyper):
        return types.SimpleNamespace(model=name, metadata={"hyper": hyper})

    class Mix:
        def fit(self, history, view_for):
            pass

        def predict(self, view, example, **kwargs):
            parts = [forecast("one", {"sigma": 0.4}), forecast("two", {"sigma": 0.6})]
            return types.SimpleNamespace(model="mix", metadata={"weights": [0.5, 0.5], "components": parts,
                                                                "served_by": ["one", "two"]})

    class Single:
        def fit(self, history, view_for):
            pass

        def predict(self, view, example, **kwargs):
            return forecast("solo", {"kappa": 0.1})

    router = ChampionRouter({"pre_weekend": "single", "after_session": "mix"}, "champion",
                            registry={"single": Single, "mix": Mix})
    settings, rows = {}, []
    for event, label in (("2024-01", "pre_weekend"), ("2024-02", "after_FP1"), ("2024-03", "after_FP1")):
        example = types.SimpleNamespace(cutoff_label=label, season=2024, event_key=event)
        served = router.predict(None, example)
        assert "components" not in served.metadata          # still scored once, under its own name
        record_settings(settings, served, example)
        rows.append(served.model)
    assert rows == ["champion"] * 3
    season = settings["champion"]["2024"]
    assert set(season) == {"pre_weekend", "after_session"}
    assert season["pre_weekend"]["components"] == [{"component": "solo", "weight": 1.0, "settings": {"kappa": 0.1}}]
    mix = season["after_session"]
    assert mix["served_by"] == "mix" and mix["cutoff"] == "after_FP1" and mix["event_key"] == "2024-02"
    assert mix["components"] == [{"component": "one", "weight": 0.5, "settings": {"sigma": 0.4}},
                                 {"component": "two", "weight": 0.5, "settings": {"sigma": 0.6}}]
    # a model that is not a router keeps its first settings of the season, as before
    plain = {}
    for sigma in (0.4, 0.9):
        record_settings(plain, forecast("m", {"sigma": sigma}), types.SimpleNamespace(season=2024, event_key="e"))
    assert plain == {"m": {"2024": {"sigma": 0.4}}}


def test_the_championship_order_is_that_of_the_standings_and_reads_a_session_once():
    import numpy as np
    from predictor.archive import ArchiveView
    from predictor.baselines import championship_points
    reads = []
    sessions = pd.DataFrame({"session_id": ["2027-01-5", "2027-02-4", "2027-02-5"], "season": 2027, "session_type": ["R", "S", "R"],
                             "available_at_utc": [CUT - pd.Timedelta(days=d) for d in (20, 8, 7)]})
    results = {s: pd.DataFrame({"DriverNumber": ["1", "2", "3"], "Points": p}) for s, p in (
        ("2027-01-5", [25.0, 19.0, np.nan]), ("2027-02-4", [7.0, 8.0, 6.0]), ("2027-02-5", [0.0, 25.0, 18.0]))}
    entrants = pd.DataFrame([(s, n, d) for s in results for n, d in (("1", "a"), ("2", "b"), ("3", None))],
                            columns=["session_id", "driver_number", "driver_id"])
    archive = SimpleNamespace(sessions=sessions, entrants=entrants,
                              _table=lambda session, table: reads.append(session) or results[session])
    for days in (30, 10, 0):
        view = ArchiveView(archive, CUT - pd.Timedelta(days=days))
        pd.testing.assert_series_equal(championship_points(view, 2027), view.standings(2027))
    assert championship_points(view, 2027).to_dict() == {"b": 52.0, "a": 32.0}
    before = len(reads)
    championship_points(view, 2027)
    assert len(reads) == before
