"""Writes f1data's config/history/circuit-facts.csv from an F1DB CSV release: every championship race's circuit facts.

    python tools/circuit_facts.py <path to f1db-csv.zip> [sealed event keys...]

One row per race (event key = season-round): F1DB circuit and layout ids, circuit type (street, race = permanent,
road), direction, lap length (km), turns, laps and distance (km). Sealed rounds are left out. Re-run after an F1DB
update to add new races; rows of earlier races only change if F1DB corrected them.
"""
import csv
import io
import sys
import zipfile
from pathlib import Path

SEALED = {"2026-21", "2026-22", "2026-23"}


def main() -> None:
    zip_path = Path(sys.argv[1])
    sealed = set(sys.argv[2:]) or SEALED
    with zipfile.ZipFile(zip_path) as z:
        races = list(csv.DictReader(io.TextIOWrapper(z.open("f1db-races.csv"), encoding="utf-8")))
    out = Path(__file__).resolve().parents[3] / "packages/f1data/src/f1data/config/history/circuit-facts.csv"
    rows = []
    for r in races:
        key = f"{int(r['year'])}-{int(r['round']):02d}"
        if key in sealed:
            continue
        rows.append({
            "event_key": key,
            "date": r["date"],
            "f1db_circuit": r["circuitId"],
            "f1db_layout": r["circuitLayoutId"],
            "type": r["circuitType"].lower(),
            "direction": r["direction"].lower().replace("_", "-"),
            "length_km": r["courseLength"],
            "turns": r["turns"],
            "laps": r["laps"],
            "distance_km": r["distance"],
        })
    rows.sort(key=lambda x: x["event_key"])
    with out.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"{len(rows)} races -> {out}")


if __name__ == "__main__":
    main()
