"""M4 challengers (docs/model-completion/A23/m4/spec.md): the qualifying pre-weekend champion with
its team gaps calibrated (arm B), and the same plus frozen lap-simulator evidence (arm C).

The wrapped model keeps its fit identity (fit_name), so it reuses the champion's cached settings;
only the forecast mean changes. For each team, the quicker driver's predictive mean q_k (100 log
lap) moves to med + lambda * (q_k - med) (med: the median of q_k over the roster's teams), plus
w * Delta_k in arm C; both drivers move by the same amount (within-team differences kept), the
covariance is unchanged. Settings and Delta_k come from the frozen, hash-checked
m4_settings.json (walk-forward: lambda_S, w_S from earlier seasons only)."""
import hashlib
import json
from pathlib import Path

import numpy as np

SETTINGS = Path(__file__).resolve().parents[4] / "docs" / "model-completion" / "A23" / "m4" / "m4_settings.json"


def _settings():
    data = SETTINGS.read_bytes()
    expected = (SETTINGS.parent / "m4_settings.sha256").read_text().strip()
    if hashlib.sha256(data).hexdigest() != expected:
        raise RuntimeError("m4_settings.json changed since it was frozen")
    s = json.loads(data)
    s["lambda"] = {int(k): v for k, v in s["lambda"].items()}
    s["w"] = {int(k): v for k, v in s["w"].items()}
    return s


def shifts(mean, lineage_ids, lam, w=0.0, delta=None):
    """Per-driver shift of the predictive mean (see the module docstring)."""
    mean = np.asarray(mean, float)
    teams = {}
    for i, l in enumerate(lineage_ids):
        if l is not None:
            teams.setdefault(l, []).append(i)
    q = {k: float(mean[idx].min()) for k, idx in teams.items()}
    med = float(np.median(list(q.values())))
    out = np.zeros(len(mean))
    for k, idx in teams.items():
        out[idx] = (lam - 1.0) * (q[k] - med) + (w * float((delta or {}).get(k, 0.0)))
    return out


def calibrated(model, arm, w_override=None):
    """`model` (a PaceModel) with arm "B" or "C" applied to its forecast mean; renamed, fit
    identity kept. w_override: arm C with a fixed simulator weight (identity checks: 0 gives B)."""
    settings = _settings()
    model.fit_name = model.name
    model.name = f"{model.name}-cal{arm}" + ("" if w_override is None else f"w{w_override:g}")
    original = model.distribution

    def distribution(view, example):
        mean, cov = original(view, example)
        if example.season not in settings["lambda"] or getattr(example, "condition", "dry") == "wet":
            return mean, cov
        lam = settings["lambda"][example.season]
        w = 0.0 if arm == "B" else (settings["w"][example.season] if w_override is None else w_override)
        delta = settings["delta"].get(example.event_key) if arm == "C" else None
        return mean + shifts(mean, list(example.lineage_ids), lam, w, delta), cov

    model.distribution = distribution
    return model
