"""Open-Meteo weather for every Grand Prix weekend, 1950 onward.

Two datasets, both hourly in UTC at the circuit coordinates from the Jolpica
archive (run `scripts/jolpica.py` first):

  observed       Historical Weather API (reanalysis: ERA5 before 2017, ECMWF IFS
                 9 km after, Open-Meteo "best match"). What the weather was.
  forecast-runs  Previous Runs API. What forecasts said N days ahead
                 (`<var>_previous_day<N>`, N = 0..7). Archived from 2021 for some
                 variables (GFS temperature) and from January 2024 for most; the
                 rest come back as nulls, which the manifest counts per variable.
                 These are the values a forecast made before a cutoff could know.

    data/external/open-meteo/
      raw/<dataset>/<season>/<season>-<rr>.json   API response, unchanged
      manifest.json                               per race: file, SHA-256, params, fill counts
      failed.json                                 races the API refused; retried with --retry-failed
      rate-state.json                             weighted call log (limits across runs)
      tables/observed_hourly.parquet              one row per race-hour, wide
      tables/forecast_runs_hourly.parquet         one row per race-hour-variable-lead, long

  live           Forecast API, captured PROSPECTIVELY (`capture`): the forecast as it stood when fetched,
                 for every championship weekend whose window starts within the horizon. Each capture is
                 a new file (never overwritten) with the fetch time (UTC), the request, the response (valid
                 hours in UTC) and the run metadata Open-Meteo publishes for the main global models at that
                 moment (initialisation, availability and modification times): direct evidence of what a
                 forecast made before a cutoff contained and when it existed.
      raw/live/<season>/<season>-<rr>/<fetched YYYYmmddTHHMMSSZ>.json

  climate        Historical Weather API, DAILY at every circuit for whole years
                 (CLIMATE_YEARS, in 5-year pieces): the long-run weather of each
                 week of the year, for the calendar builder (snow and heat limits).
                 Circuits that raced most recently first. climate-dew is the
                 daily mean dew point of the same days (with the day's top
                 temperature it gives the heat index).
      raw/climate/<circuit>/<first>-<last>.json   API response, unchanged
      raw/climate-dew/<circuit>/<first>-<last>.json
      tables/climate_daily.parquet                one row per circuit-day (local dates)

Free tier (open-meteo.com/en/terms and docs/api-rate-limiting.md in their repository,
checked 2026-12-14): 600 calls/min, 5,000/h, 10,000/day. A request can count as
several calls: weight = max(1, vars/10 * max(1, days/14)). The day starts at 00:00
UTC. This client keeps just below the limits. Licence: CC BY 4.0 with attribution; the free
API is non-commercial only (commercial use needs a paid plan and the customer-
endpoint).
"""

from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import time

import pandas as pd
import requests

from . import sealed
from .storage import atomic_json, checksum, utcnow, write_table

USER_AGENT = "f1data/0.1.0"
SCHEMA_VERSION = 1
FIRST_SEASON = 1950
# A weekend is fetched once its last day is this far in the past, so reanalysis
# (published with a ~5-day delay) has settled and the file never needs refetching.
SETTLE_DAYS = 7
DAYS_BEFORE, DAYS_AFTER = 3, 1  # race day -3 (Thursday) .. +1 (UTC spill of evening races)

OBSERVED_VARIABLES = (
    "temperature_2m", "relative_humidity_2m", "dew_point_2m", "precipitation", "rain", "weather_code",
    "surface_pressure", "cloud_cover", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m",
    "soil_temperature_0_to_7cm",
)
FORECAST_VARIABLES = (
    "temperature_2m", "relative_humidity_2m", "precipitation", "rain", "cloud_cover",
    "wind_speed_10m", "wind_direction_10m", "weather_code",
)
FORECAST_LEADS = range(0, 8)

DATASETS = {
    "observed": {
        "url": "https://archive-api.open-meteo.com/v1/archive", "first": FIRST_SEASON,
        "hourly": OBSERVED_VARIABLES,
    },
    "forecast-runs": {
        "url": "https://previous-runs-api.open-meteo.com/v1/forecast", "first": 2021,
        "hourly": tuple(variable if lead == 0 else f"{variable}_previous_day{lead}"
                        for variable in FORECAST_VARIABLES for lead in FORECAST_LEADS),
    },
}


LIVE_URL = "https://api.open-meteo.com/v1/forecast"
LIVE_HORIZON_DAYS = 16          # the forecast API's longest range
RUN_META_URL = "https://api.open-meteo.com/data/{model}/static/meta.json"
RUN_META_MODELS = ("ecmwf_ifs025", "ncep_gfs013")

CLIMATE_YEARS = (1996, 2025)
CLIMATE_PIECE_YEARS = 5
CLIMATE_SETS = {
    "climate": ("temperature_2m_max", "temperature_2m_min", "precipitation_sum", "snowfall_sum"),
    "climate-dew": ("dew_point_2m_mean",),
}


def call_weight(variables, days):
    return max(1.0, variables / 10 * max(1.0, days / 14))


class WeightedLimiter:
    """Budget in Open-Meteo's weighted calls, persisted so restarts keep the windows."""

    def __init__(self, path, per_hour=4900, per_day=9900, per_minute=580, min_interval=1.0, clock=time.time, sleep=time.sleep):
        self.path, self.per_hour, self.per_day, self.min_interval = path, per_hour, per_day, min_interval
        self.per_minute = per_minute
        self.clock, self.sleep = clock, sleep
        try:
            saved = json.loads(path.read_text(encoding="utf-8"))["calls"]
        except (OSError, ValueError, KeyError):
            saved = []
        self.calls = [(t, w) for t, w in saved if t > clock() - 86400]

    def _wait_for_day(self, weight, now):
        start = now - now % 86400 + 120     # their day starts at 00:00 UTC, up to a minute late
        used = sum(w for t, w in self.calls if t >= start - 120)
        return 0.0 if now >= start and used + weight <= self.per_day else start - now if now < start else start + 86400 - now

    def _wait_for(self, window, budget, weight, now):
        recent = [(t, w) for t, w in self.calls if t > now - window]
        used = sum(w for _, w in recent)
        if used + weight <= budget:
            return 0.0
        for t, w in recent:  # oldest first: wait until enough weight leaves the window
            used -= w
            if used + weight <= budget:
                return t + window - now + 1
        return window

    def acquire(self, weight):
        while True:
            now = self.clock()
            self.calls = [(t, w) for t, w in self.calls if t > now - 86400]
            wait = max(self._wait_for(60, self.per_minute, weight, now), self._wait_for(3600, self.per_hour, weight, now),
                       self._wait_for_day(weight, now))
            if wait <= 0:
                break
            if wait > 61:
                until = datetime.fromtimestamp(now + wait).strftime("%d %b %H:%M")
                print(f"OPEN-METEO free limit reached; goes on by itself at {until}", flush=True)
            self.sleep(wait)
        if self.calls and now - self.calls[-1][0] < self.min_interval:
            self.sleep(self.min_interval - (now - self.calls[-1][0]))
            now = self.clock()
        self.calls.append((now, weight))
        atomic_json(self.path, {"calls": self.calls})


class RequestRefused(Exception):
    """The API answered with a client error (4xx other than 429); retrying will not help."""


class Client:
    def __init__(self, limiter, session=None, attempts=5, sleep=time.sleep):
        self.limiter, self.attempts, self.sleep = limiter, attempts, sleep
        self.session = session or requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT

    def get(self, url, params, weight):
        for attempt in range(self.attempts):
            self.limiter.acquire(weight)
            try:
                response = self.session.get(url, params=params, timeout=120)
            except (requests.ConnectionError, requests.Timeout, requests.exceptions.ChunkedEncodingError):  # dropped mid-body too
                if attempt + 1 == self.attempts:
                    raise
                self.sleep(min(30 * 2 ** attempt, 600))
                continue
            if response.status_code == 429 or response.status_code >= 500:
                if attempt + 1 == self.attempts:
                    response.raise_for_status()
                retry_after = response.headers.get("Retry-After")
                delay = int(retry_after) if retry_after and retry_after.isdigit() else min(60 * 2 ** attempt, 1800)
                print(f"OPEN-METEO HTTP {response.status_code}; retrying in {delay}s", flush=True)
                self.sleep(delay)
                continue
            if response.status_code >= 400:
                try:
                    reason = response.json().get("reason", response.text[:300])
                except ValueError:
                    reason = response.text[:300]
                raise RequestRefused(f"HTTP {response.status_code}: {reason}")
            return response.json()
        raise RuntimeError("unreachable")


# ---------------------------------------------------------------- weekends

SESSION_COLUMNS = ("FirstPractice", "SecondPractice", "ThirdPractice", "SprintQualifying", "SprintShootout",
                   "Sprint", "Qualifying")


def weekends(jolpica_root):
    """One record per championship race with coordinates and the UTC date window."""
    path = jolpica_root / "tables" / "races.parquet"
    if not path.is_file():
        raise SystemExit(f"{path} not found; run scripts/jolpica.py first")
    races = pd.read_parquet(path)
    records = []
    for row in races.itertuples(index=False):
        row = row._asdict()
        race_day = date.fromisoformat(row["date"])
        days = [race_day - timedelta(days=DAYS_BEFORE)]
        days += [date.fromisoformat(row[f"{name}_date"]) for name in SESSION_COLUMNS
                 if row.get(f"{name}_date") is not None and not pd.isna(row.get(f"{name}_date"))]
        records.append({
            "season": int(row["season"]), "round": int(row["round"]), "race_name": row["raceName"],
            "circuit_id": row["Circuit_circuitId"],
            "latitude": float(row["Circuit_Location_lat"]), "longitude": float(row["Circuit_Location_long"]),
            "start_date": min(days).isoformat(), "end_date": (race_day + timedelta(days=DAYS_AFTER)).isoformat(),
        })
    return sorted(records, key=lambda r: (r["season"], r["round"]))


def race_key(weekend):
    return f"{weekend['season']}-{weekend['round']:02d}"


def raw_path(dataset, weekend):
    return Path("raw") / dataset / str(weekend["season"]) / f"{race_key(weekend)}.json"


def settled(weekend, today):
    return date.fromisoformat(weekend["end_date"]) + timedelta(days=SETTLE_DAYS) <= today


def fill_counts(payload):
    hourly = payload.get("hourly", {})
    return {name: sum(value is not None for value in values) for name, values in hourly.items() if name != "time"}


def download(root, client, datasets, seasons=None, today=None, retry_failed=False, jolpica_root=None):
    today = today or datetime.now(timezone.utc).date()
    manifest_path, failed_path = root / "manifest.json", root / "failed.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        manifest = {"schema_version": SCHEMA_VERSION, "licence": "CC BY 4.0 (Open-Meteo; non-commercial free API)",
                    "entries": {}}
    try:
        failed = json.loads(failed_path.read_text(encoding="utf-8"))["entries"]
    except (OSError, ValueError, KeyError):
        failed = {}
    counts = {"fetched": 0, "present": 0, "not_settled": 0, "failed": 0, "skipped_failed": 0, "sealed": 0}
    closed = sealed.refused(root.parents[1])
    for weekend in weekends(jolpica_root or root.parent / "jolpica"):
        if seasons and weekend["season"] not in seasons:
            continue
        if race_key(weekend) in closed:
            counts["sealed"] += 1
            continue
        for dataset in datasets:
            spec = DATASETS[dataset]
            if weekend["season"] < spec["first"]:
                continue
            key, relative = f"{dataset}/{race_key(weekend)}", raw_path(dataset, weekend)
            entry = manifest["entries"].get(key)
            if entry and (root / relative).is_file() and checksum(root / relative) == entry["sha256"]:
                counts["present"] += 1
                continue
            if not settled(weekend, today):
                counts["not_settled"] += 1
                continue
            if key in failed and not retry_failed:
                counts["skipped_failed"] += 1
                continue
            params = {"latitude": weekend["latitude"], "longitude": weekend["longitude"],
                      "start_date": weekend["start_date"], "end_date": weekend["end_date"],
                      "hourly": ",".join(spec["hourly"]), "timezone": "GMT"}
            days = (date.fromisoformat(weekend["end_date"]) - date.fromisoformat(weekend["start_date"])).days + 1
            try:
                payload = client.get(spec["url"], params, call_weight(len(spec["hourly"]), days))
            except RequestRefused as error:
                failed[key] = {**weekend, "dataset": dataset, "error": str(error), "attempted_at_utc": utcnow()}
                atomic_json(failed_path, {"note": "Requests the API refused; rerun with --retry-failed.",
                                          "entries": failed})
                counts["failed"] += 1
                print(f"FAILED {key}: {error}", flush=True)
                continue
            atomic_json(root / relative, payload)
            manifest["entries"][key] = {
                **weekend, "dataset": dataset, "file": relative.as_posix(), "sha256": checksum(root / relative),
                "fetched_at_utc": utcnow(), "url": spec["url"], "params": params, "fill": fill_counts(payload),
            }
            atomic_json(manifest_path, manifest)
            if failed.pop(key, None) is not None:
                atomic_json(failed_path, {"note": "Requests the API refused; rerun with --retry-failed.",
                                          "entries": failed})
            counts["fetched"] += 1
            print(f"OK {key} {weekend['race_name']}", flush=True)
    return counts


def climate_circuits(jolpica_root):
    """Every circuit with coordinates, the most recently raced first (then by id)."""
    races = pd.read_parquet(jolpica_root / "tables" / "races.parquet")
    last = races.groupby("Circuit_circuitId").agg(season=("season", "max"), latitude=("Circuit_Location_lat", "first"),
                                                   longitude=("Circuit_Location_long", "first")).reset_index()
    last = last.sort_values(["season", "Circuit_circuitId"], ascending=[False, True])
    return [{"circuit_id": r.Circuit_circuitId, "latitude": float(r.latitude), "longitude": float(r.longitude), "last_season": int(r.season)}
            for r in last.itertuples(index=False)]


def download_climate(root, client, jolpica_root, circuits=None):
    """Daily weather at every circuit for CLIMATE_YEARS, one request per circuit, 5-year piece and set of CLIMATE_SETS;
    resumable. A set is finished for every circuit before the next one starts."""
    manifest_path = root / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        manifest = {"schema_version": SCHEMA_VERSION, "licence": "CC BY 4.0 (Open-Meteo; non-commercial free API)", "entries": {}}
    counts = {"fetched": 0, "present": 0, "failed": 0}
    first, last = CLIMATE_YEARS
    pieces = [(name, c, a, min(a + CLIMATE_PIECE_YEARS - 1, last)) for name in CLIMATE_SETS for c in climate_circuits(jolpica_root)
              if not circuits or c["circuit_id"] in circuits for a in range(first, last + 1, CLIMATE_PIECE_YEARS)]
    for done, (name, c, a, b) in enumerate(pieces, 1):
        variables = CLIMATE_SETS[name]
        key, relative = f"{name}/{c['circuit_id']}/{a}-{b}", Path("raw") / name / c["circuit_id"] / f"{a}-{b}.json"
        entry = manifest["entries"].get(key)
        if entry and (root / relative).is_file() and checksum(root / relative) == entry["sha256"]:
            counts["present"] += 1
            continue
        params = {"latitude": c["latitude"], "longitude": c["longitude"], "start_date": f"{a}-01-01", "end_date": f"{b}-12-31",
                  "daily": ",".join(variables), "timezone": "auto"}
        days = (date(b, 12, 31) - date(a, 1, 1)).days + 1
        try:
            payload = client.get(DATASETS["observed"]["url"], params, call_weight(len(variables), days))
        except RequestRefused as error:
            counts["failed"] += 1
            print(f"FAILED {key}: {error}", flush=True)
            continue
        atomic_json(root / relative, payload)
        daily = payload.get("daily", {})
        manifest["entries"][key] = {
            **c, "dataset": name, "file": relative.as_posix(), "sha256": checksum(root / relative), "fetched_at_utc": utcnow(),
            "url": DATASETS["observed"]["url"], "params": params,
            "fill": {k: sum(v is not None for v in vals) for k, vals in daily.items() if k != "time"},
        }
        atomic_json(manifest_path, manifest)
        counts["fetched"] += 1
        print(f"OK {key}  ({done} of {len(pieces)})", flush=True)
    return counts


# ---------------------------------------------------------------- tables

def run_meta(session, models=RUN_META_MODELS):
    """Run identity per model at this moment (Open-Meteo's published metadata; best effort, errors kept)."""
    out = {}
    for model in models:
        url = RUN_META_URL.format(model=model)
        try:
            response = session.get(url, timeout=30, headers={"User-Agent": USER_AGENT})
            response.raise_for_status()
            meta = response.json()
            out[model] = {"url": url, **{k: meta.get(k) for k in (
                "last_run_initialisation_time", "last_run_availability_time", "last_run_modification_time",
                "update_interval_seconds", "temporal_resolution_seconds")}}
        except (requests.RequestException, ValueError) as error:
            out[model] = {"url": url, "error": str(error)[:300]}
    return out


def capture(root, client, jolpica_root, now=None, horizon_days=LIVE_HORIZON_DAYS, meta_session=None):
    """Fetch the current forecast for every weekend whose window overlaps [today, today + horizon] and has not
    ended. Append-only: each capture is its own file; nothing earlier is touched."""
    now = now or datetime.now(timezone.utc)
    today = now.date()
    manifest_path = root / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        manifest = {"schema_version": SCHEMA_VERSION, "licence": "CC BY 4.0 (Open-Meteo; non-commercial free API)",
                    "entries": {}}
    counts = {"captured": 0, "outside_horizon": 0, "sealed": 0, "failed": 0}
    stamp, closed = now.strftime("%Y%m%dT%H%M%SZ"), sealed.refused(root.parents[1])
    for weekend in weekends(jolpica_root):
        key = race_key(weekend)
        if key in closed:
            counts["sealed"] += 1
            continue
        start, end = date.fromisoformat(weekend["start_date"]), date.fromisoformat(weekend["end_date"])
        last = min(end, today + timedelta(days=horizon_days - 1))
        if end < today or start > last:
            counts["outside_horizon"] += 1
            continue
        first = max(start, today)
        params = {"latitude": weekend["latitude"], "longitude": weekend["longitude"],
                  "start_date": first.isoformat(), "end_date": last.isoformat(),
                  "hourly": ",".join(FORECAST_VARIABLES), "timezone": "GMT"}
        days = (last - first).days + 1
        try:
            payload = client.get(LIVE_URL, params, call_weight(len(FORECAST_VARIABLES), days))
        except RequestRefused as error:
            counts["failed"] += 1
            print(f"FAILED live/{key}: {error}", flush=True)
            continue
        fetched = utcnow()
        meta = run_meta(meta_session or requests.Session())
        relative = Path("raw") / "live" / str(weekend["season"]) / key / f"{stamp}.json"
        if (root / relative).exists():
            raise SystemExit(f"{relative} exists: captures are never overwritten")
        record = {"fetched_at_utc": fetched, "url": LIVE_URL, "params": params, "run_meta": meta,
                  "valid_hours_utc": [payload.get("hourly", {}).get("time", [None])[0],
                                      payload.get("hourly", {}).get("time", [None])[-1]],
                  "payload": payload}
        atomic_json(root / relative, record)
        manifest["entries"][f"live/{key}/{stamp}"] = {
            **weekend, "dataset": "live", "file": relative.as_posix(), "sha256": checksum(root / relative),
            "fetched_at_utc": fetched, "url": LIVE_URL, "params": params, "fill": fill_counts(payload)}
        atomic_json(manifest_path, manifest)
        counts["captured"] += 1
        print(f"OK live/{key} {weekend['race_name']} {first}..{last}", flush=True)
    return counts


def build_tables(root):
    """Rebuild Parquet tables from raw responses (no network)."""
    try:
        entries = json.loads((root / "manifest.json").read_text(encoding="utf-8"))["entries"]
    except OSError:
        return {}
    observed, forecasts, climate, dew = [], [], [], []
    for key, entry in sorted(entries.items()):
        if entry["dataset"] == "live":
            continue                       # prospective captures stay raw (one file per fetch)
        payload = json.loads((root / entry["file"]).read_text(encoding="utf-8"))
        if entry["dataset"] == "climate-dew":
            daily = pd.DataFrame(payload["daily"]).rename(columns={"time": "date"})
            dew.append(daily.assign(circuit_id=entry["circuit_id"]))
            continue
        if entry["dataset"] == "climate":
            daily = pd.DataFrame(payload["daily"]).rename(columns={"time": "date"})
            climate.append(daily.assign(circuit_id=entry["circuit_id"], grid_latitude=payload["latitude"],
                                        grid_longitude=payload["longitude"], grid_elevation=payload.get("elevation"),
                                        timezone=payload.get("timezone")))
            continue
        hourly = pd.DataFrame(payload["hourly"])
        hourly["time"] = pd.to_datetime(hourly["time"], utc=True)
        base = {"season": entry["season"], "round": entry["round"], "circuit_id": entry["circuit_id"],
                "grid_latitude": payload["latitude"], "grid_longitude": payload["longitude"],
                "grid_elevation": payload.get("elevation")}
        hourly = hourly.assign(**base)
        if entry["dataset"] == "observed":
            observed.append(hourly)
            continue
        long = hourly.melt(id_vars=["time", *base], var_name="column", value_name="value")
        split = long["column"].str.extract(r"^(?P<variable>.+?)(?:_previous_day(?P<lead_days>\d))?$")
        long["variable"] = split["variable"]
        long["lead_days"] = split["lead_days"].fillna(0).astype("int8")
        forecasts.append(long.drop(columns="column").dropna(subset=["value"]))
    written = {}
    for name, frames in (("observed_hourly", observed), ("forecast_runs_hourly", forecasts), ("climate_daily", climate)):
        if frames:
            frame = pd.concat(frames, ignore_index=True)
            if name == "climate_daily" and dew:     # null for a circuit-day whose dew point is not downloaded yet
                frame = frame.merge(pd.concat(dew, ignore_index=True), on=["circuit_id", "date"], how="left", validate="one_to_one")
            written[name] = write_table(frame, root / "tables" / f"{name}.parquet", {})
    atomic_json(root / "tables" / "manifest.json", {
        "built_at_utc": utcnow(), "files": written,
        "note": "Rebuilt from raw/ responses. Times are UTC; lead_days 0 is the latest run, N is the run N*24 h earlier. "
                "climate_daily: local dates at the circuit.",
    })
    return written


def register(commands, common):
    parser = commands.add_parser("openmeteo", parents=[common], help="Open-Meteo observed weather and archived forecasts",
                                 description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["download", "climate", "capture", "tables", "report", "verify"])
    parser.add_argument("--horizon-days", type=int, default=LIVE_HORIZON_DAYS,
                        help="capture: weekends whose window starts within this many days (max 16)")
    parser.add_argument("--circuits", nargs="+", help="climate: only these circuit ids (default: all, most recently raced first)")
    parser.add_argument("--datasets", nargs="+", choices=sorted(DATASETS), default=sorted(DATASETS))
    parser.add_argument("--seasons", type=int, nargs="+", help="seasons to fetch (default: all)")
    parser.add_argument("--retry-failed", action="store_true", help="re-attempt requests the API refused earlier")
    parser.add_argument("--per-hour", type=int, default=4900, help="weighted calls per hour (free tier allows 5000)")
    parser.add_argument("--per-day", type=int, default=9900, help="weighted calls per UTC day (free tier allows 10000)")
    parser.set_defaults(handler=run, parser=parser)


def run(args):
    root = args.data_root / "external" / "open-meteo"
    if args.command in ("report", "verify"):
        from . import audit
        return audit.run_source("openmeteo", args.data_root, args.command)
    if not 1 <= args.per_hour <= 5000:
        args.parser.error("--per-hour must be between 1 and 5000 (the free tier's limit)")
    if not 1 <= args.per_day <= 10000:
        args.parser.error("--per-day must be between 1 and 10000 (free tier allows 10000/day)")
    if args.command == "climate":
        client = Client(WeightedLimiter(root / "rate-state.json", per_hour=args.per_hour, per_day=args.per_day))
        counts = download_climate(root, client, args.data_root / "external" / "jolpica", circuits=set(args.circuits or []))
        print(json.dumps(counts), flush=True)
    if args.command == "capture":
        if not 1 <= args.horizon_days <= LIVE_HORIZON_DAYS:
            args.parser.error(f"--horizon-days must be between 1 and {LIVE_HORIZON_DAYS}")
        client = Client(WeightedLimiter(root / "rate-state.json", per_hour=args.per_hour, per_day=args.per_day))
        counts = capture(root, client, args.data_root / "external" / "jolpica", horizon_days=args.horizon_days)
        print(json.dumps(counts), flush=True)
        return 0
    if args.command == "download":
        client = Client(WeightedLimiter(root / "rate-state.json", per_hour=args.per_hour, per_day=args.per_day))
        counts = download(root, client, args.datasets, seasons=set(args.seasons or []),
                          retry_failed=args.retry_failed, jolpica_root=args.data_root / "external" / "jolpica")
        print(json.dumps(counts), flush=True)
    written = build_tables(root)
    print(json.dumps({name: info["rows"] for name, info in written.items()}, indent=2), flush=True)
    print(f"Tables: {root / 'tables'}", flush=True)
    return 0
