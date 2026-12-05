"""OpenF1 raw session pages (historical, 2023+, no sign-in), one session at a time.

    data/external/openf1/raw/<session_key>/<endpoint>.json    the API's JSON, unchanged
    data/external/openf1/raw/<session_key>/manifest.json      session, pages, SHA-256, fetched at

Requests name one session only (found by year, country and session name), so nothing about other sessions is
fetched: safe for a season whose later rounds must stay unseen. OpenF1 records the official live-timing feed live;
it can hold laps that FastF1's stored copy lacks (2026-19 Mexico laps 56-71). Used by `f1data lapfill`.

    f1data openf1 download --year 2026 --country Mexico --session Race
"""

import json
import time

import requests

from .storage import atomic_json, checksum, utcnow

BASE_URL = "https://api.openf1.org/v1"
USER_AGENT = "f1data/0.1.0"
ENDPOINTS = ("laps", "stints", "pit", "race_control")


def _get(session, path, params, attempts=4, sleep=time.sleep):
    for attempt in range(attempts):
        response = session.get(f"{BASE_URL}/{path}", params=params, timeout=60)
        if response.status_code == 429 or response.status_code >= 500:
            sleep(2 ** attempt)
            continue
        response.raise_for_status()
        return response.json()
    response.raise_for_status()
    raise RuntimeError(f"OpenF1 {path}: no answer after {attempts} attempts")


def find_session(http, year, country, session_name):
    found = _get(http, "sessions", {"year": year, "country_name": country, "session_name": session_name})
    if len(found) != 1:
        raise ValueError(f"OpenF1: {len(found)} sessions for {year} {country} {session_name}")
    return found[0]


def download(root, year, country, session_name, http=None, sleep=time.sleep):
    http = http or requests.Session()
    http.headers.setdefault("User-Agent", USER_AGENT)
    info = find_session(http, year, country, session_name)
    key = info["session_key"]
    directory = root / "raw" / str(key)
    directory.mkdir(parents=True, exist_ok=True)
    pages = {}
    for endpoint in ENDPOINTS:
        sleep(1.0)                                         # well inside OpenF1's free limits
        data = _get(http, endpoint, {"session_key": key})
        path = directory / f"{endpoint}.json"
        atomic_json(path, data)
        pages[endpoint] = {"rows": len(data), "sha256": checksum(path)}
    manifest = {"session": info, "fetched_at_utc": utcnow(), "source": BASE_URL, "pages": pages}
    atomic_json(directory / "manifest.json", manifest)
    return manifest


def load(root, session_key):
    directory = root / "raw" / str(session_key)
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    for endpoint, info in manifest["pages"].items():
        if checksum(directory / f"{endpoint}.json") != info["sha256"]:
            raise ValueError(f"OpenF1 {session_key} {endpoint}: checksum mismatch")
    return {e: json.loads((directory / f"{e}.json").read_text(encoding="utf-8")) for e in manifest["pages"]}, manifest


def register(commands, common):
    parser = commands.add_parser("openf1", parents=[common], help="OpenF1 raw pages for one session (2023+)",
                                 description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["download"])
    parser.add_argument("--year", type=int, required=True)
    parser.add_argument("--country", required=True)
    parser.add_argument("--session", default="Race")
    parser.set_defaults(handler=run, parser=parser)


def run(args):
    manifest = download(args.data_root / "external" / "openf1", args.year, args.country, args.session)
    print(json.dumps({"session_key": manifest["session"]["session_key"], "pages": manifest["pages"]}, indent=2))
    return 0
