"""The race forecast once the grid is known (qualifying classified, or the FIA starting grid
published): a prepared mixture with the weekend's evidence and the season's race day values."""
from copy import copy
from dataclasses import asdict, replace
import time
import numpy as np
import pandas as pd
from scipy.linalg import helmert, eigvalsh
from predictor import laps
from predictor.evaluation import ForecastMixture
from predictor.race_day import outcomes_by_slot, race_day, slot_risk
from predictor.race_learning import race_day_for

# How far race pace moves to what the sprint showed (2026-12-24, 24 sprint weekends 2021-2025, 3 seed batches),
# on top of the sprint's part in `evidence`, for a driver with many clean laps. Race RPS after the sprint
# -0.0012 [-0.0021, -0.0003], after qualifying -0.0007 [-0.0011, -0.0002], after the grid -0.0007
# [-0.0012, -0.0002], better in each season. 0.45, which the past weekends alone would choose, made 2025 worse.
SPRINT_TRUST = 0.2
SPRINT_LAPS = 6            # clean laps at which half of that trust is given
SPRINT_LIMIT = 1.5         # % of a lap: the largest difference read as pace
SPRINT_CARS = 5            # fewer drivers with a pace say nothing about the field

def evidence(view, event, drivers, mean):
    index = {driver:i for i,driver in enumerate(drivers)}
    if len(index)!=len(drivers):
        raise ValueError("duplicate driver")
    sums = np.zeros((len(index),3))
    weights = np.zeros_like(sums)
    sources = []
    for session in view.sessions[view.sessions.event_key.eq(event)].sort_values('slot').itertuples():
        kind = session.session_type
        if kind not in ('FP1','FP2','FP3','S'):
            continue
        if session.available_at_utc > view.cutoff or pd.isna(session.available_at_utc):
            raise ValueError("unreleased session")
        sid = session.session_id
        data = view.laps(sid)
        if data is None or data.empty:
            continue
        # Reserve the native fastest practice row and every tie before
        # Weekend applies any additional quality or fuel-run filters.
        raw = data
        data = data[~data.FastF1Generated.fillna(False).astype(bool) & data.LapTime.gt(pd.Timedelta(0))].copy()
        if data.empty or laps.wet_session(data):
            continue
        if kind!='S':
            eligible=raw.PitInTime.isna() & raw.PitOutTime.isna() & ~raw.Deleted.fillna(False).astype(bool)
            t=raw.LapTime.where(eligible)
            best=t.groupby(raw.DriverNumber.astype(str)).min()
            data=data.loc[~data.LapTime.eq(data.DriverNumber.astype(str).map(best))].copy()
            if data.empty or laps.wet_session(data):
                continue
        ids = view.entrants(sid).set_index('driver_number',verify_integrity=True).driver_id.to_dict()
        channels = ([(2,laps.race_pace(data,min_laps=4,partial=True))] if kind=='S'
                    else [(0,laps.push_pace(data)),(1,laps.long_run_pace(data))])
        for col,estimate in channels:
            rows = [(index[u],r.pace,r.laps) for r in estimate.itertuples()
                    if (u:=ids.get(str(r.driver_number))) in index]
            if len(rows)<2:
                continue
            i,pace,count = map(np.array,zip(*rows))
            if len(set(i))!=len(i) or not np.isfinite(pace).all() or not (count>0).all():
                raise ValueError(sid)
            diff = pace-mean[i]
            w = count/(count+[1,5,6][col])*min(1,(len(i)-1)/9)
            sums[i,col] += w*np.clip(diff-np.median(diff),-2,2)
            weights[i,col] += w
            sources.append((sid,col,len(i)))
    return sums/(weights+.25),weights>0,sources

def posterior(cov,teams,x,mask):
    n = len(x)
    P = .1**2*np.equal.outer(teams,teams).astype(float)+.07**2*np.eye(n)
    P *= min(1.,.95*eigvalsh(cov,P)[0])
    m = np.zeros(n)
    for col,sigma in enumerate((.8,.55,.4)):
        use = mask[:,col]
        if use.sum()<2:
            continue
        A = helmert(int(use.sum()))@np.eye(n)[use]
        R = np.eye(len(A))*sigma**2
        err = A@x[:,col]-A@m
        R *= max(1.,float(err@np.linalg.solve(A@P@A.T+R,err))/(9*len(err)))
        gain = np.linalg.solve(A@P@A.T+R,A@P).T
        J = np.eye(n)-gain@A
        Q = J@P@J.T+gain@R@gain.T
        m += gain@err
        P = (Q+Q.T)/2
    return m

def sprint_shift(view,x,expected):
    """How far each driver's race pace moves (% of a lap, summing to zero) towards the pace of the event's
    sprint, from `expected`, and the source; zeros without a dry sprint at the cutoff."""
    shift = np.zeros(len(x.driver_ids))
    sessions = view.sessions
    for sid in sessions[sessions.event_key.eq(x.event_key) & sessions.session_type.eq('S')].session_id:
        data = view.laps(sid)
        if data is None or data.empty or laps.wet_session(data):
            continue
        ids = view.entrants(sid).set_index('driver_number',verify_integrity=True).driver_id.to_dict()
        index = {driver:i for i,driver in enumerate(x.driver_ids)}
        rows = [(index[u],r.pace,r.laps) for r in laps.race_pace(data,min_laps=4,partial=True).itertuples()
                if (u:=ids.get(str(r.driver_number))) in index]
        if len(rows)<SPRINT_CARS:
            continue
        i,shown,count = (np.array(column) for column in zip(*rows))
        gap = shown-expected[i]
        gap = np.clip(gap-np.median(gap),-SPRINT_LIMIT,SPRINT_LIMIT)
        shift[i] = SPRINT_TRUST*count/(count+SPRINT_LAPS)*gap
        return shift-shift.mean(),[(sid,'sprint',len(i))]
    return shift,[]

def offset(view,x,pace,raw):
    """What the weekend has shown moves each driver's race pace by (% of a lap), and the sessions it came from:
    the sessions' evidence weighed by how sure the forecast was, then the sprint's pace."""
    shift,sources = weekend_shift(view,x,pace,raw)
    sprint,more = sprint_shift(view,x,raw.mean(0)+shift)
    return shift+sprint,sources+more

def weekend_shift(view,x,pace,raw):
    n = len(x.driver_ids)
    state,design = pace.state_at(view,x,('Q','R'))
    X = np.vstack([design['Q'],design['R']])
    mean = (X@state.mean)[n:]
    dof = pace.hyper.robust_dof if pace.robust else 0.
    if dof and dof<=2:
        raise ValueError("undefined pace variance")
    variance = pace.hyper.noise['R']**2*(dof/(dof-2) if dof else 1.)
    cov = (X@state.cov@X.T)[n:,n:]+np.eye(n)*(1e-9+variance)
    values,mask,sources = evidence(view,x.event_key,x.driver_ids,mean)
    if not sources:
        return np.zeros(n),sources
    scale = raw.std(0)/np.sqrt(cov.diagonal())
    w = posterior(cov*np.outer(scale,scale),[str(t) if pd.notna(t) else f"missing-team-{i}" for i,t in enumerate(x.team_ids)],values,mask)
    centre = np.eye(n)-1/n
    mu = raw.mean(0)
    shift = centre@(mu+w)-centre@mu
    if not np.isfinite(shift).all() or abs(shift.sum())>1e-9:
        raise ValueError("invalid weekend offset")
    return shift,sources

def fit_settings(mixture, view, x):
    """The components' settings for the forecast's season and cutoff, where a season pack did not
    bring them: fitted on the components themselves, before a copy gets the race day values."""
    slot = (x.season, x.cutoff_label)
    for part in mixture.components:
        if slot not in part.settings:
            part.pace._ensure_hyper(view, x.season)
            part._archive = view.archive
            part.prepare_season(*slot)
            part._fit_season(*slot)

def predict(mixture,view,x):
    if (x.session_type!='R' or x.cutoff_label!=mixture.cutoff or view.cutoff!=x.cutoff_time
            or len(mixture.components)!=2):
        raise ValueError(f"requires a race forecast at its own {mixture.cutoff!r} cutoff")
    fit_settings(mixture, view, x)
    # Local copies keep the default route unchanged. Only the final run is shifted.
    local = copy(mixture)
    local.components = [copy(p) for p in mixture.components]
    if mixture.race_day:
        local.components[0].race_day = (race_day_for(x.event_key, view.archive.root) if mixture.learns
                                        else race_day(x.season))   # the lap simulator; after its settings are fitted
    if mixture.known_grid:          # the start as it is known; the settings were fitted on the qualifying order
        for part in local.components:
            part.known_penalties = part.published_grid = True
    calls = []
    info = {}
    def wrap(part,i):
        run = part.run
        def apply(raw,grid,settings,context,seed):
            if len(raw)!=20000 or i!=len(calls):
                raise ValueError("unexpected forecast component")
            if i==0:
                start = time.monotonic()
                n = len(x.driver_ids)
                shift,sources = offset(view,x,part.pace,raw)
                info.update(slots=np.asarray(grid, dtype=float).reshape(-1, n)[0], shift=shift.tolist(),sources=sources,seconds=time.monotonic()-start)
            calls.append(i)
            return run(raw+np.array(info['shift']),grid,settings,context,seed)
        return apply
    for i,part in enumerate(local.components):
        if (x.season,x.cutoff_label) not in part.settings:
            raise ValueError("prepare E settings before forecasting")
        part.run = wrap(part,i)
    result = ForecastMixture.predict(local,view,x)
    if calls!=[0,1]:
        raise ValueError("missing component")
    seconds, slots = info.pop('seconds'), info.pop('slots')
    risk = slot_risk(x.season) if mixture.slot_risk else None
    if risk is not None:
        result = replace(result, outcome_probs=outcomes_by_slot(result.outcome_probs, slots, *risk))
    day = local.components[0].race_day if mixture.race_day else None
    return replace(result,model=mixture.name,metadata={**result.metadata,'weekend':info,'race_day':None if day is None else asdict(day)}),seconds






class RaceDayMixture(ForecastMixture):
    """The race forecast before the weekend: a mixture whose first component, the lap simulator
    with strategy, runs with the season's `RACE_DAY` values (the pace spread stays as drawn: its
    value was measured on the pace known after qualifying), and whose simulated grids have the
    qualifying forecast's correction (qualifying_form). `practice`: made after practice, with the
    settings of the forecast before the weekend and the evidence of the weekend's sessions on race
    pace (`offset`)."""
    practice = False

    @classmethod
    def over(cls, mixture, name, practice=False):
        out = cls(range(len(mixture.components)), mixture.weights, name,
                  registry=[lambda part=part: part for part in mixture.components])
        out.practice = practice
        if practice:
            for part in out.components:
                part.settings_cutoff = "pre_weekend"
                part.name += "p"            # never one with the parts of the forecast before the weekend
        return out

    def predict(self, view, example, **kwargs):
        label = example.cutoff_label
        if self.practice:           # after any session before qualifying: one set of fits, the same random numbers
            example = copy(example)
            example.cutoff_label = "after_practice"
        fit_settings(self, view, example)
        day = race_day(example.season)
        if day is not None:
            day = replace(day, pace_spread=1.0)
        local = copy(self)
        local.components = [copy(part) for part in self.components]
        local.components[0].race_day = day
        weekend = {}
        for part in local.components:
            part.grid_form = True
            if self.practice:
                part.run = self._shifted(part, view, example, weekend)
        result = ForecastMixture.predict(local, view, example, **kwargs)
        if result is None:
            return None
        result = replace(result, metadata={**result.metadata, "race_day": None if day is None else asdict(day)})
        return replace(result, cutoff_label=label, metadata={**result.metadata, "weekend": weekend}) if self.practice else result

    @staticmethod
    def _shifted(part, view, example, weekend):
        """The part's `run` on race pace moved by the weekend's evidence, read once for all parts."""
        run = part.run

        def shifted(race, grid, settings, context, seed):
            if not weekend:
                shift, sources = offset(view, example, part.pace, race)
                weekend.update(shift=shift.tolist(), sources=sources)
            return run(race + np.array(weekend["shift"]), grid, settings, context, seed)
        return shifted


class PartitionedLast(ForecastMixture):
    """Pack-compatible mixture. The component settings and pace fits belong to E.
    `race_day`: the lap simulator runs with the season's `RACE_DAY` values; `learns`: moved
    by the races since (`race_learning`). `slot_risk`: the outcome table has the retirement chances by starting slot (`SLOT_RISK`). `cutoff`: the
    one it forecasts at, 'last' (after qualifying) or 'after_grid' (the published grid).
    `known_grid`: the cars start where the cutoff's published facts put them: the stewards' grid
    penalties applied in full to the qualifying order, or the FIA starting grid if it is out."""
    race_day, learns, slot_risk, cutoff, known_grid = False, False, False, "last", False

    def __init__(self, components, weights, name, registry=None, race_day=False, learns=False,
                 slot_risk=False, cutoff="last", known_grid=False):
        super().__init__(components, weights, name, registry)
        self.race_day, self.learns, self.slot_risk, self.cutoff = race_day, learns, slot_risk, cutoff
        self.known_grid = known_grid

    @classmethod
    def over(cls, mixture, name, **options):
        """The recipe on the components and weights of an existing mixture."""
        return cls(range(len(mixture.components)), mixture.weights, name,
                   registry=[lambda part=part: part for part in mixture.components], **options)

    def predict(self, view, example, **kwargs):
        if kwargs:
            raise ValueError("partition v1 uses the certified draw count")
        return predict(self, view, example)[0]
