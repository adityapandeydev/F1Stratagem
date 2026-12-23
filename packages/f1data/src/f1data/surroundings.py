"""What stands around every circuit: woods, gravel, grandstands, buildings, walls and the height of the land.

    data/external/surroundings/
      osm/<circuit>.json        OpenStreetMap objects around the circuit (Overpass API, response unchanged)
      land/<z>-<x>-<y>.png      height tiles of the land (Mapzen terrain tiles on AWS, "terrarium" format)
      widths/<name>.csv         centre lines with the measured width of the road (TUMFTM racetrack-database)
      manifest.json             per file: address, SHA-256, time

`download` fetches what is missing. `f1data surroundings build` (see surroundings_build.py) turns it into one small file per layout for
the lap explorer.

Licences: OpenStreetMap ODbL 1.0 ("© OpenStreetMap contributors" must be shown where the drawing is), terrain tiles: open data with
attribution (github.com/tilezen/joerd/blob/master/docs/attribution.md), racetrack-database LGPL-3.0.
"""

import json
import math
from pathlib import Path
import time

import requests

from .paths import repository_root
from .storage import atomic_json, checksum, utcnow

USER_AGENT = "f1data/0.1.0"
# public servers of OpenStreetMap data; when one is busy the next is asked, with longer and longer pauses
OVERPASS = ("https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter")
LAND = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
WIDTHS = "https://raw.githubusercontent.com/TUMFTM/racetrack-database/master/tracks/{name}.csv"
ZOOM = 14
AROUND_M = 450

# our circuit: its outline in bacinger/f1-circuits, and its file in the racetrack-database
CIRCUITS = {
    "albert_park": ("au-1953", "Melbourne"), "americas": ("us-2012", "Austin"), "bahrain": ("bh-2002", "Sakhir"),
    "baku": ("az-2016", None), "catalunya": ("es-1991", "Catalunya"), "hockenheimring": ("de-1932", "Hockenheim"),
    "hungaroring": ("hu-1986", "Budapest"), "imola": ("it-1953", None), "interlagos": ("br-1940", "SaoPaulo"),
    "istanbul": ("tr-2005", None), "jeddah": ("sa-2021", None), "losail": ("qa-2004", None), "madring": ("es-2026", None),
    "marina_bay": ("sg-2008", None), "miami": ("us-2022", None), "monaco": ("mc-1929", None), "monza": ("it-1922", "Monza"),
    "mugello": ("it-1914", None), "nurburgring": ("de-1927", "Nuerburgring"), "portimao": ("pt-2008", None),
    "red_bull_ring": ("at-1969", "Spielberg"), "ricard": ("fr-1969", None), "rodriguez": ("mx-1962", "MexicoCity"),
    "sepang": ("my-1999", "Sepang"), "shanghai": ("cn-2004", "Shanghai"), "silverstone": ("gb-1948", "Silverstone"),
    "sochi": ("ru-2014", "Sochi"), "spa": ("be-1925", "Spa"), "suzuka": ("jp-1962", "Suzuka"), "vegas": ("us-2023", None),
    "villeneuve": ("ca-1978", "Montreal"), "yas_marina": ("ae-2009", "YasMarina"), "zandvoort": ("nl-1948", "Zandvoort"),
}
QUERY = """[out:json][timeout:90][bbox:{box}];
(way["highway"="raceway"];way["barrier"];way["building"];relation["building"]["type"="multipolygon"];way["natural"];relation["natural"];
way["landuse"];relation["landuse"];way["leisure"];relation["leisure"];way["surface"]["area"];way["area:highway"];way["man_made"];way["water"];
way["golf"];way["amenity"="parking"];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|service)$"];node["natural"="tree"];);
out geom;"""


def outlines(root):
    """Every circuit's outline as (longitude, latitude), by our own id."""
    found = json.loads((root / "external/bacinger/f1-circuits.geojson").read_text("utf-8"))["features"]
    by_id = {f["properties"]["id"]: f["geometry"]["coordinates"] for f in found}
    return {ours: by_id[theirs] for ours, (theirs, _) in CIRCUITS.items()}


def box(line, metres=AROUND_M):
    lon, lat = [p[0] for p in line], [p[1] for p in line]
    up = metres / 111_320
    side = up / math.cos(math.radians(sum(lat) / len(lat)))
    return min(lat) - up, min(lon) - side, max(lat) + up, max(lon) + side


def tile(lat, lon, zoom=ZOOM):
    n = 2 ** zoom
    s = math.asinh(math.tan(math.radians(lat)))
    return (lon + 180) / 360 * n, (1 - s / math.pi) / 2 * n


def download(args):
    folder = args.data_root / "external/surroundings"
    for part in ("osm", "land", "widths"):
        (folder / part).mkdir(parents=True, exist_ok=True)
    manifest_path = folder / "manifest.json"
    manifest = json.loads(manifest_path.read_text("utf-8")) if manifest_path.exists() else {}
    web = requests.Session()
    web.headers["User-Agent"] = USER_AGENT
    failed = []

    def fetch(name, address, data=None, pause=0.0, tries=9):
        path = folder / name
        if path.exists():
            return
        for attempt in range(tries):
            place = address[attempt % len(address)] if data else address
            try:
                reply = web.post(place, data=data, timeout=120) if data else web.get(place, timeout=60)
            except requests.RequestException as error:
                last = type(error).__name__
                time.sleep(pause)
                continue
            last = reply.status_code
            if reply.status_code == 200 and not (data and (reply.content[:1] != b"{" or b'"remark"' in reply.content[-400:])):
                path.write_bytes(reply.content)
                manifest[name] = {"address": place, "sha256": checksum(path), "bytes": len(reply.content), "fetched": utcnow()}
                atomic_json(manifest_path, manifest)
                print(name, len(reply.content), flush=True)
                time.sleep(pause)
                return
            time.sleep(min(90, 5 * 1.6 ** attempt))
        failed.append((name, last))

    lines = {c: line for c, line in outlines(args.data_root).items() if not args.circuit or c in args.circuit}
    for circuit, line in lines.items():
        name = CIRCUITS[circuit][1]
        if name:
            fetch(f"widths/{name}.csv", WIDTHS.format(name=name))
        south, west, north, east = box(line, 1500)
        (x0, y1), (x1, y0) = tile(south, west), tile(north, east)
        for x in range(int(x0), int(x1) + 1):
            for y in range(int(y0), int(y1) + 1):
                fetch(f"land/{ZOOM}-{x}-{y}.png", LAND.format(z=ZOOM, x=x, y=y))
    for circuit, line in lines.items():
        fetch(f"osm/{circuit}.json", OVERPASS, {"data": QUERY.format(box=",".join(f"{v:.5f}" for v in box(line)))}, pause=3)
    print("failed:", failed or "nothing", flush=True)
    return 1 if failed else 0


def register(commands, common):
    parser = commands.add_parser("surroundings", help="what stands around every circuit")
    actions = parser.add_subparsers(dest="action", required=True)
    get = actions.add_parser("download", parents=[common], help="fetch what is missing")
    get.add_argument("--circuit", nargs="*", help="only these circuits")
    get.set_defaults(handler=download)
    make = actions.add_parser("build", parents=[common], help="write one file per layout for the lap explorer")
    make.add_argument("--circuit", nargs="*", help="only these circuits")
    make.add_argument("--api", default="http://127.0.0.1:8080", help="the running API, for our measured outlines")
    make.add_argument("--out", type=Path, default=(repository_root() or Path(".")) / "frontend/public/surroundings")
    make.set_defaults(handler=build)


def build(args):
    from .surroundings_build import build as run  # pillow and scipy are needed only here
    return run(args)
