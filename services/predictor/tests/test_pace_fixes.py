"""Pace fixes P1-P4 (docs/model-completion/PACE/spec.md): each changes only its own states, and with no fix the
program and settings are those of today's model."""
import numpy as np
import pandas as pd
import pytest

from predictor.pace import Hyper, PaceModel
from predictor.program import KINDS, Recorder, settings

TYPES = ("Q", "FP1", "R")


def at(day):
    return pd.Timestamp(day, tz="UTC")


def race_weekend(fixes=(), weekend=True, start="2021-07-01", end="2021-07-10"):
    rec = Recorder(TYPES, weekend=weekend, fixes=fixes)
    rec.advance(at(start))
    rec.start_event("2021-10")
    for session_type in ("FP1", "Q", "R"):
        rec.update(["c1", "c2"], ["d1", "d2"], [0.0, 0.4], session_type)
    rec.advance(at(end))
    return rec


def variance(state, key):
    i = state.keys.index(key)
    return state.cov[i, i]


def test_settings_carry_the_new_kinds_and_change_nothing_without_a_fix():
    hyper = Hyper()
    priors, drifts, winters, multiplied, *_ = settings(hyper, ["Q"])
    assert len(priors) == len(drifts) == len(winters) == len(multiplied) == len(KINDS) == 13
    for name in ("offset_winter", "race_offset_drift", "race_weekend_prior", "driver_offset_prior",
                 "driver_offset_drift"):
        assert getattr(hyper, name) == 0.0
    assert winters[KINDS.index("offset")] == 0.0 and winters[KINDS.index("race_offset")] == 0.0
    assert multiplied[KINDS.index("offset")] == 1.0 and multiplied[KINDS.index("car")] == 1.0
    assert multiplied[KINDS.index("driver")] == 0.0 and multiplied[KINDS.index("driver_offset")] == 0.0


def test_without_a_fix_a_race_row_reads_exactly_the_states_it_read_before():
    rec = race_weekend()
    kinds = {k for k, _ in rec.keys}
    assert kinds == {"car", "driver", "offset", "weekend"}
    assert ("offset", ("c1", "R")) in rec.keys


@pytest.mark.parametrize("crossing, factor", [(("2020-11-01", "2021-03-01"), 1.0),     # an ordinary season start
                                              (("2021-11-01", "2022-03-01"), 2.5)])    # 2022: new regulations
def test_p1_adds_the_winter_to_offsets_only_and_scales_it_at_new_regulations(crossing, factor):
    def state(offset_winter):
        rec = Recorder(TYPES)
        rec.advance(at(crossing[0]))
        rec.update(["c1", "c2"], ["d1", "d2"], [0.0, 0.4], "FP1")
        rec.advance(at(crossing[1]))
        return rec.replay(Hyper(offset_winter=offset_winter, regulation_multiplier=2.5, car_winter=0.3))
    with_winter, without = state(0.01), state(0.0)
    assert variance(with_winter, ("offset", ("c1", "FP1"))) - variance(without, ("offset", ("c1", "FP1"))) \
        == pytest.approx(0.01 * factor, rel=1e-9, abs=1e-12)
    assert variance(with_winter, ("car", "c1")) == variance(without, ("car", "c1"))
    assert variance(with_winter, ("driver", "d1")) == variance(without, ("driver", "d1"))


def test_p2_moves_only_the_cars_race_offset_to_its_own_kind_and_drift():
    rec = race_weekend(fixes={"P2"})
    assert ("race_offset", ("c1", "R")) in rec.keys and ("offset", ("c1", "R")) not in rec.keys
    assert ("offset", ("c1", "FP1")) in rec.keys
    slow = rec.replay(Hyper(weekend_prior=0.2, race_offset_drift=0.0))
    fast = rec.replay(Hyper(weekend_prior=0.2, race_offset_drift=0.05))
    assert variance(fast, ("race_offset", ("c1", "R"))) > variance(slow, ("race_offset", ("c1", "R")))
    assert variance(fast, ("offset", ("c1", "FP1"))) == variance(slow, ("offset", ("c1", "FP1")))


def test_p3_adds_a_race_only_weekend_effect_reset_at_each_event():
    rec = race_weekend(fixes={"P3"})
    assert ("race_weekend", "c1") in rec.keys
    rows = rec.columns(["c1"], ["d1"], "FP1") + rec.columns(["c1"], ["d1"], "Q")
    assert all(rec.tracks[0].kind[i] != "race_weekend" for row in rows for i in row)
    race_row = rec.columns(["c1"], ["d1"], "R")[0]
    assert any(rec.tracks[0].kind[i] == "race_weekend" for i in race_row)
    hyper = Hyper(weekend_prior=0.2, race_weekend_prior=0.15)
    seen = variance(rec.replay(hyper), ("race_weekend", "c1"))
    assert seen < 0.15 ** 2
    rec.start_event("2021-11")
    assert variance(rec.replay(hyper), ("race_weekend", "c1")) == pytest.approx(0.15 ** 2)


def test_p4_gives_each_driver_a_race_offset():
    rec = race_weekend(fixes={"P4"})
    assert ("driver_offset", ("d1", "R")) in rec.keys and ("driver_offset", ("d2", "R")) in rec.keys
    race_row = rec.columns(["c1"], ["d1"], "R")[0]
    assert rec.tracks[0].index[("driver_offset", ("d1", "R"))] in race_row
    assert all(rec.tracks[0].kind[i] != "driver_offset" for i in rec.columns(["c1"], ["d1"], "Q")[0])


def test_a_fix_prior_without_the_fix_is_refused():
    rec = race_weekend()
    with pytest.raises(ValueError):
        rec.replay(Hyper(weekend_prior=0.2, race_weekend_prior=0.1))
    with pytest.raises(ValueError):
        race_weekend(fixes={"P4"}).replay(Hyper(weekend_prior=0.2))


def test_fitted_scalars_name_the_fixes_only_when_on():
    base = Hyper.fitted(TYPES, winter=True, regulation=True, weekend=True)
    assert not {"offset_winter", "race_offset_drift", "race_weekend_prior", "driver_offset_prior"} & set(base)
    every = Hyper.fitted(TYPES, winter=True, regulation=True, weekend=True, fixes={"P1", "P2", "P3", "P4"})
    assert set(every) - set(base) == {"offset_winter", "race_offset_drift", "race_weekend_prior",
                                      "driver_offset_prior", "driver_offset_drift"}
    quali = Hyper.fitted(("Q",), winter=True, weekend=True, fixes={"P1", "P2", "P3", "P4"})
    assert not {"offset_winter", "race_offset_drift", "race_weekend_prior", "driver_offset_prior"} & set(quali)


def test_with_pace_fixes_renames_every_part_and_keeps_the_fits_apart():
    from predictor.evaluation import model_registry, with_pace_fixes
    plain = model_registry()["race_mix3ffnps51aps5of"]()
    fixed = with_pace_fixes(model_registry()["race_mix3ffnps51aps5of"](), {"P3"})
    assert fixed.name == plain.name + "-x3"
    for p, f in zip(plain.components, fixed.components):
        assert f.name == p.name + "-x3" and f.pace.name == p.pace.name + "-x3"
        assert f.pace.fixes == frozenset({"P3"}) and p.pace.fixes == frozenset()
        assert f.pace.options()["pace_fixes"] == ["P3"] and "pace_fixes" not in p.pace.options()
    q = with_pace_fixes(model_registry()["pace3wrqwtrps"](), {"P1", "P4"})
    assert isinstance(q, PaceModel) and q.name.endswith("-x14") and q.fixes == frozenset({"P1", "P4"})
