"""Turns the downloaded surroundings into one small file per layout for the lap explorer: frontend/public/surroundings/<layout>.json.

Everything is put into the frame of our own measured outline (metres, before the map's rotation), so the lap, its corners and its times
stay where they are and the world is laid around them:

1. The outline is laid over the circuit's known course (rotation and shift only; the scale is checked, not used).
2. The middle of the real road and its width are read beside every point of the outline: from the racetrack-database where it has the
   circuit, else from the mapped road; where neither runs within reach (an older layout), the outline itself is kept.
3. Areas, buildings, barriers and trees near the track are kept, with rounded coordinates.
4. A line for the cars is laid through the road: the one that bends least inside its width. No feed says where on the road a car is, so
   every car drives on it.
5. Where no barrier is mapped beside the road, a rail is put where one has to stand: behind the run-off, or at the edge of a street.
"""

import base64
import csv
import json
import math

from contourpy import contour_generator
import numpy as np
from PIL import Image, ImageDraw
import requests
from scipy.linalg import solveh_banded
from scipy.ndimage import gaussian_filter, gaussian_filter1d, label, minimum_filter1d
from scipy.spatial import cKDTree

from .surroundings import CIRCUITS, LAND, ZOOM, outlines, tile

LAYOUTS = {
    "albert_park": ["2022", "pre-2022"], "bahrain": ["grand_prix", "outer"], "catalunya": ["no_chicane", "with_chicane", "with_chicane_2021"],
    "losail": ["2023", "original"], "marina_bay": ["2023", "pre-2023"], "yas_marina": ["2021", "pre-2021"],
}
# where the land is not green by itself, and where walls stand at the road's edge
DESERT, CITY = {"bahrain", "losail", "yas_marina", "jeddah"}, {"monaco", "baku", "marina_bay", "vegas"}
STREET = {"monaco", "baku", "marina_bay", "vegas", "jeddah", "miami", "villeneuve", "albert_park", "madring", "sochi"}
WIDTH = {"monaco": 10.0, "baku": 11.5, "marina_bay": 12.5, "vegas": 13.0, "jeddah": 12.5, "miami": 13.0, "madring": 12.5, "suzuka": 11.5, "imola": 11.5, "mugello": 13.0, "portimao": 14.0,
         "istanbul": 15.0, "losail": 12.0, "ricard": 12.5, "sochi": 14.0}
KINDS = ["grass", "wood", "gravel", "asphalt", "water", "sand", "scrub", "meadow", "paved"]
NEAR_M, LINES_M = 380, 90


def resample(p, n, closed=True):
    q = np.vstack([p, p[:1]]) if closed else p
    far = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
    s = np.linspace(0, far[-1], n, endpoint=not closed)
    return np.c_[np.interp(s, far, q[:, 0]), np.interp(s, far, q[:, 1])]


def lay_over(a, b, n=720):
    """Rotation (as a complex number of length 1) and shift that lay closed line a over closed line b, whatever their start and direction."""
    best = None
    A = resample(a, n) @ [1, 1j]
    for line in (b, b[::-1]):
        B = resample(line, n) @ [1, 1j]
        ca, cb = A.mean(), B.mean()
        match = np.fft.ifft(np.fft.fft(B - cb) * np.conj(np.fft.fft(A - ca)))
        k = int(np.abs(match).argmax())
        turn = match[k] / abs(match[k])
        miss = float(np.sqrt(np.mean(np.abs((A - ca) * turn + cb - np.roll(B, -k)) ** 2)))
        if best is None or miss < best[0]:
            best = (miss, turn, cb - ca * turn)
    return best


def dense(lines, step=2.0):
    """Points along lines with the direction of the line there."""
    pts, way = [], []
    for line in lines:
        line = np.asarray(line, float)
        if len(line) < 2:
            continue
        d = np.diff(line, axis=0)
        far = np.r_[0, np.cumsum(np.hypot(*d.T))]
        if far[-1] < 1:
            continue
        s = np.arange(0, far[-1], step)
        k = np.clip(np.searchsorted(far, s, "right") - 1, 0, len(d) - 1)
        u = d / np.maximum(np.hypot(*d.T), 1e-9)[:, None]
        pts.append(line[k] + u[k] * (s - far[k])[:, None])
        way.append(u[k])
    if not pts:
        return np.zeros((0, 2)), np.zeros((0, 2))
    return np.vstack(pts), np.vstack(way)


def settle(p, lines, turn, shift, reach=25.0):
    """Moves an outline that already lies roughly right onto the nearest lines (rotation and shift only)."""
    pts, _ = dense(lines)
    tree, z = cKDTree(pts), p @ [1, 1j]
    for r in [reach] * 6 + [12.0] * 10 + [8.0] * 14:
        now = z * turn + shift
        d, k = tree.query(np.c_[now.real, now.imag])
        ok = d < r
        if ok.sum() < len(p) * .3:
            break
        a, b = z[ok], pts[k[ok]] @ [1, 1j]
        w = 1 / (1 + (d[ok] / 3) ** 2)
        ca, cb = np.average(a, weights=w), np.average(b, weights=w)
        m = np.sum(w * (b - cb) * np.conj(a - ca))
        turn = m / abs(m)
        shift = cb - ca * turn
    now = z * turn + shift
    d, _ = tree.query(np.c_[now.real, now.imag])
    return turn, shift, d


def beside(p, lines, reach):
    """How far beside every point of closed line p (to its left) the nearest line running the same way is; nan where there is none."""
    pts, way = dense(lines, 1.0)
    tree = cKDTree(pts)
    t = np.roll(p, -2, 0) - np.roll(p, 2, 0)
    t /= np.hypot(*t.T)[:, None]
    left = np.c_[-t[:, 1], t[:, 0]]
    out, which = np.full(len(p), np.nan), np.full(len(p), -1)
    for i, near in enumerate(tree.query_ball_point(p, reach)):
        if not near:
            continue
        near = np.array(near)
        along = np.abs(way[near] @ t[i]) > .9
        ahead = np.abs((pts[near] - p[i]) @ t[i]) < 1.2
        near = near[along & ahead]
        if len(near):
            side = (pts[near] - p[i]) @ left[i]
            k = np.abs(side).argmin()
            out[i], which[i] = side[k], near[k]
    return out, which, left


def fill(v, default):
    ok = np.isfinite(v)
    if not ok.any():
        return np.full(len(v), default)
    n = len(v)
    x = np.arange(n)
    return np.interp(x, np.r_[x[ok] - n, x[ok], x[ok] + n], np.r_[v[ok], v[ok], v[ok]])


def rings(members, role):
    """Closed rings out of the ways of a multipolygon."""
    ways = [[(g["lon"], g["lat"]) for g in m["geometry"] if g] for m in members if m["type"] == "way" and m.get("role", "") == role and m.get("geometry")]
    out = []
    while ways:
        ring = ways.pop()
        grown = True
        while ring[0] != ring[-1] and grown:
            grown = False
            for i, w in enumerate(ways):
                if w[0] == ring[-1]:
                    ring += w[1:]
                elif w[-1] == ring[-1]:
                    ring += w[::-1][1:]
                else:
                    continue
                ways.pop(i)
                grown = True
                break
        if len(ring) > 3:
            out.append(ring)
    return out


def area_kind(t):
    s, n, u, le = t.get("surface"), t.get("natural"), t.get("landuse"), t.get("leisure")
    if n in ("water", "bay") or "water" in t or u in ("reservoir", "basin") or le == "swimming_pool":
        return "water"
    if n in ("wood",) or u in ("forest", "orchard"):
        return "wood"
    if n == "shingle" or s in ("gravel", "fine_gravel", "pebblestone") or t.get("man_made") == "gravel_trap":
        return "gravel"
    if n in ("sand", "beach", "dune") or s == "sand" or t.get("golf") == "bunker":
        return "sand"
    if t.get("highway") == "raceway" or s in ("asphalt", "concrete", "paved", "tarmac") or t.get("amenity") == "parking" or "area:highway" in t:
        return "asphalt"
    if n in ("scrub", "heath") or u in ("greenfield", "brownfield"):
        return "scrub"
    if u in ("meadow", "farmland", "farmyard", "vineyard") or n == "grassland":
        return "meadow"
    if u in ("grass", "village_green", "recreation_ground") or le in ("park", "garden", "golf_course", "pitch") or s == "grass" or t.get("golf") in ("fairway", "green", "rough", "tee"):
        return "grass"
    if u in ("commercial", "industrial", "retail", "construction", "railway") or s in ("paving_stones", "sett", "concrete:plates") or t.get("man_made") == "pier":
        return "paved"
    return None


def number(text, default=None):
    try:
        return float(str(text).replace("m", "").replace(",", ".").split(";")[0].strip())
    except (TypeError, ValueError):
        return default


def land(folder, lat, lon):
    n = 2 ** ZOOM
    s = np.arcsinh(np.tan(np.radians(lat)))
    x, y = (lon + 180) / 360 * n * 256 - .5, (1 - s / math.pi) / 2 * n * 256 - .5
    x0, x1, y0, y1 = int(x.min() // 256), int((x.max() + 1) // 256), int(y.min() // 256), int((y.max() + 1) // 256)
    sheet = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256))
    for i in range(x0, x1 + 1):
        for j in range(y0, y1 + 1):
            path = folder / f"land/{ZOOM}-{i}-{j}.png"
            if not path.exists():
                path.write_bytes(requests.get(LAND.format(z=ZOOM, x=i, y=j), timeout=60).content)
            a = np.asarray(Image.open(path).convert("RGB"), float)
            sheet[(j - y0) * 256:(j - y0 + 1) * 256, (i - x0) * 256:(i - x0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    x, y = x - x0 * 256, y - y0 * 256
    i, j = x.astype(int), y.astype(int)
    f, g = x - i, y - j
    return (sheet[j, i] * (1 - f) + sheet[j, i + 1] * f) * (1 - g) + (sheet[j + 1, i] * (1 - f) + sheet[j + 1, i + 1] * f) * g


def whole_coast(osm, ways):
    """The coast lines, carried on along the outline of the water they belong to where the map marks only a part as coast."""
    out = [w for t, w in ways if t.get("natural") == "coastline" and len(w) > 1]
    more = [[(g["lon"], g["lat"]) for g in m["geometry"] if g] for e in osm if out and e["type"] == "relation" and e.get("tags", {}).get("natural") == "water"
            for m in e["members"] if m["type"] == "way" and m.get("role") == "outer" and m.get("geometry")]
    more = [w for w in more if len(w) > 1 and w not in out]
    grown = True
    while grown:
        starts, ends = {w[0] for w in out}, {w[-1] for w in out}
        joins = [w for w in more if (w[-1] in starts and w[-1] not in ends) or (w[0] in ends and w[0] not in starts)]
        out, more, grown = out + joins, [w for w in more if w not in joins], bool(joins)
    return out


def sea(coasts, lo, hi, cell=4.0):
    """The sea as closed rings, and a test for points in it. The map gives the coast as lines with the water on their right."""
    # where the map we fetched ends, about a kilometre from the track, the coast goes on straight outwards
    starts, ends = {tuple(np.round(w[0], 1)) for w in coasts}, {tuple(np.round(w[-1], 1)) for w in coasts}
    away = lambda q: q + (q - (lo + hi) / 2) / max(np.linalg.norm(q - (lo + hi) / 2), 1) * np.linalg.norm(hi - lo)
    coasts = [np.vstack([*([away(w[0])[None]] if tuple(np.round(w[0], 1)) not in ends else []), w, *([away(w[-1])[None]] if tuple(np.round(w[-1], 1)) not in starts else [])]) for w in coasts]
    size = (np.ceil((hi - lo) / cell)).astype(int)
    im = Image.new("L", tuple(int(v) for v in size), 0)
    pen = ImageDraw.Draw(im)
    votes = []
    for line in coasts:
        pen.line([tuple(q) for q in (line - lo) / cell], fill=1, width=2)
        pts, way = dense([line], 12.0)
        for sign in (1, -1):
            votes.append(np.c_[(pts + np.c_[way[:, 1], -way[:, 0]] * sign * 3 * cell - lo) / cell, np.full(len(pts), sign)])
    shore = np.asarray(im) > 0
    parts, n = label(~shore)
    v = np.vstack(votes)
    x, y = v[:, 0].astype(int), v[:, 1].astype(int)
    ok = (x >= 0) & (y >= 0) & (x < size[0]) & (y < size[1])
    count = np.bincount(parts[y[ok], x[ok]], weights=v[ok, 2], minlength=n + 1)
    wet = (count > 0) & (np.arange(n + 1) > 0)
    mask = np.pad(gaussian_filter((wet[parts]).astype(float), .8), 1)
    out = []
    for ring in contour_generator(z=mask).lines(.42):
        if len(ring) > 8:
            out.append(thin((ring - 1) * cell + lo, 1.0))

    def wet_at(q):
        i = ((q - lo) / cell).astype(int)
        inside_ = (i >= 0).all(1) & (i < size).all(1)
        i = np.clip(i, 0, size - 1)
        return wet[parts[i[:, 1], i[:, 0]]] & inside_

    return out, wet_at


def clipped(ring, lo, hi):
    """A closed ring cut at the edges of a box."""
    for axis in (0, 1):
        for edge, sign in ((lo[axis], 1), (hi[axis], -1)):
            if len(ring) < 4 or ((ring[:, axis] - edge) * sign >= 0).all():
                continue
            a, b = ring[:-1], ring[1:]
            da, db = (a[:, axis] - edge) * sign, (b[:, axis] - edge) * sign
            out = []
            for p, q, u, v in zip(a, b, da, db):
                if u >= 0:
                    out.append(p)
                if (u >= 0) != (v >= 0):
                    out.append(p + (q - p) * (u / (u - v)))
            ring = np.array(out + out[:1]) if len(out) > 2 else np.empty((0, 2))
    return ring


def thin(line, tol):
    """Douglas-Peucker."""
    line = np.asarray(line, float)
    if len(line) < 3:
        return line
    keep, stack = np.zeros(len(line), bool), [(0, len(line) - 1)]
    keep[[0, -1]] = True
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        d = line[b] - line[a]
        w = line[a + 1:b] - line[a]
        size = math.hypot(*d)
        e = np.abs(d[0] * w[:, 1] - d[1] * w[:, 0]) / size if size > 1e-6 else np.hypot(*w.T)
        k = int(e.argmax())
        if e[k] > tol:
            keep[a + 1 + k] = True
            stack += [(a, a + 1 + k), (a + 1 + k, b)]
    return line[keep]


def normals(p):
    t = np.roll(p, -1, 0) - np.roll(p, 1, 0)
    t /= np.hypot(*t.T)[:, None]
    return np.c_[-t[:, 1], t[:, 0]]


def radius(p):
    """How tightly a closed line bends at every point, as the radius in metres."""
    d = np.roll(p, -1, 0) - p
    far, way = np.hypot(*d.T), np.arctan2(d[:, 1], d[:, 0])
    turn = np.abs((way - np.roll(way, 1) + np.pi) % (2 * np.pi) - np.pi)
    return (far + np.roll(far, 1)) / 2 / np.maximum(turn, 1e-6)


def rounded(middle, width):
    """The middle of the road without bends that no road has: its inner edge keeps a radius of 3 m. A bend that is too tight gets the
    arc of that radius which touches the road before and after it; the rest stays where it was measured."""
    n, left = len(middle), normals(middle)
    steps = np.arange(n * 8) / 8
    fine = np.c_[np.interp(steps, np.arange(n + 1), np.r_[middle[:, 0], middle[0, 0]]), np.interp(steps, np.arange(n + 1), np.r_[middle[:, 1], middle[0, 1]])]
    out = fine.copy()
    tight = np.flatnonzero(radius(middle) < width / 2 + 3)
    for group in np.split(tight, np.flatnonzero(np.diff(tight) > 12) + 1) if len(tight) else []:
        at = int(group[radius(middle)[group].argmin()])
        near = np.arange((at - 30) * 8, (at + 30) * 8) % len(fine)
        a, b = middle[(at - 3) % n], middle[(at + 3) % n]
        side = np.sign(np.dot((a + b) / 2 - middle[at], left[at]))
        x, y = np.meshgrid(np.arange(0, 25, .25), np.arange(-12, 12.1, .25))
        way = np.array([left[at][1], -left[at][0]])
        spots = middle[at] + x.ravel()[:, None] * side * left[at] + y.ravel()[:, None] * way
        far, _ = cKDTree(fine[near]).query(spots)
        # the largest disc, up to that radius, that lies in the bend without crossing the middle of the road, as near its apex as it can
        for r in np.arange(float(width[at]) / 2 + 3, 3, -.5):
            held = np.flatnonzero((far >= r - .1) & (np.abs(y.ravel()) < x.ravel() * .8))  # inside the bend
            if len(held):
                centre = spots[held[np.hypot(*(spots[held] - middle[at]).T).argmin()]]
                if np.hypot(*(centre - middle[at])) < r + 4:
                    break
        else:
            continue
        ring = np.arange((at - 14) * 8, (at + 14) * 8) % len(fine)
        touch = np.flatnonzero(np.hypot(*(fine[ring] - centre).T) < r + .2)
        arc = ring[touch[0]:touch[-1] + 1]
        v = fine[arc] - centre
        way = np.unwrap(np.arctan2(v[:, 1], v[:, 0]))
        way = np.linspace(way[0], way[-1], len(arc))
        out[arc] = centre + r * np.c_[np.cos(way), np.sin(way)]
    out = out[::8]
    return np.c_[gaussian_filter1d(out[:, 0], .6, mode="wrap"), gaussian_filter1d(out[:, 1], .6, mode="wrap")] if len(tight) else middle


def calm_line(middle, room):
    """Offsets to the left of the middle, within +-room, of the closed line that bends least."""
    lap = 80  # the ends overlap, so the line closes without a mark
    ix = np.arange(-lap, len(middle) + lap) % len(middle)
    p, m, r = middle[ix], normals(middle)[ix], room[ix]
    n = len(p)
    k, x = np.arange(n - 2), np.zeros(n)
    step = np.full(n - 1, 5.0)
    # bending counts by the metre driven, and how far apart the points come to lie depends on the line: so it is solved in rounds
    for _ in range(12):
        now = np.hypot(*np.diff(p + m * x[:, None], axis=0).T)
        step = np.sqrt(step * np.maximum(now, .6))
        h0, h1 = step[:-1] / 5, step[1:] / 5
        w = np.sqrt((h0 + h1) / 2)
        parts = (2 * w / (h0 * (h0 + h1)), -2 * w / (h0 * h1), 2 * w / (h1 * (h0 + h1)))
        bent = sum(c[:, None] * p[k + j] for j, c in enumerate(parts))
        d = [c[:, None] * m[k + j] for j, c in enumerate(parts)]
        band, g = np.zeros((3, n)), np.zeros(n)
        for i in range(3):
            np.add.at(g, k + i, (d[i] * bent).sum(1))
            for j in range(i, 3):
                np.add.at(band[2 - (j - i)], k + j, (d[i] * d[j]).sum(1))
        # alternating directions: the free optimum, then back inside the road
        rho = .02
        band[2] += rho + 1e-6
        z, u = np.clip(x, -r, r), np.zeros(n)
        for _ in range(250):
            x = solveh_banded(band, rho * (z - u) - g, check_finite=False)
            z = np.clip(x + u, -r, r)
            u += x - z
        x = z
    return gaussian_filter1d(z[lap:-lap], 1.2, mode="wrap")


def reach_of(middle, most=30.0):
    """How far to each side (left, right) every point of the road is still the nearest one: beyond it another part of the track begins.
    Inside a bend that is at most its centre, where the ground from all round it meets."""
    tree, left, out = cKDTree(middle), normals(middle), []
    for sign in (1, -1):
        far = np.full(len(middle), most)
        for e in np.arange(3, most + .1, 1.0)[::-1]:
            d, _ = tree.query(middle + left * sign * e)
            far = np.where(d < e - .35 - .01 * e, e - 1, far)
        inside = np.sum((np.roll(middle, 1, 0) + np.roll(middle, -1, 0) - 2 * middle) * left * sign, axis=1) > 0
        far = np.where(inside, np.minimum(far, radius(middle) - .1), far)
        out.append(np.maximum(far, 3))
    return out


def kinds_near(middle, areas, roads):
    """The kind of ground on a 1 m grid round the track, -1 where nothing is mapped."""
    lo = middle.min(0) - 70
    w, h = (np.ptp(middle, 0) + 140).astype(int)
    im = Image.new("L", (int(w), int(h)), 255)
    pen = ImageDraw.Draw(im)
    for _, kind, parts in areas:
        if kind in (0, 1, 2, 3, 4, 5, 8):
            pen.polygon([tuple(q) for q in parts[0] - lo], fill=kind)
    for wide, r in roads:
        pen.line([tuple(q) for q in r - lo], fill=9, width=max(1, int(wide)))
    a = np.asarray(im)
    return lambda q: a[np.clip((q[:, 1] - lo[1]).astype(int), 0, h - 1), np.clip((q[:, 0] - lo[0]).astype(int), 0, w - 1)]


def edges(middle, width, reach, lines, kind_at, street):
    """Distance (m) of the rail to put on each side (left, right), 0 where a mapped one stands or none fits."""
    left, out = normals(middle), []
    have = dense([r for k, r in lines if k != 4], 2.0)[0] if any(k != 4 for k, _ in lines) else np.zeros((1, 2)) + 1e9
    tree = cKDTree(have)
    # a bend's outside, and the metres after it, get the room a car needs that leaves the road there
    t = np.roll(middle, -1, 0) - middle
    way = np.unwrap(np.arctan2(t[:, 1], t[:, 0]))
    bend = gaussian_filter1d(np.roll(way, -3) - np.roll(way, 3), 2, mode="nearest") / 30
    bend = np.where(np.abs(bend) < .1, bend, 0)
    for sign, far in zip((1, -1), reach):
        half = width / 2
        if street:
            want = half + 1.6
        else:
            out_here = np.clip(-sign * bend / .012, 0, 1)
            room = np.max([np.roll(out_here, j) * (1 - max(0, j) / 26) for j in range(-6, 24, 2)], 0)
            want = half + 9.0 + 20 * room
            for e in np.arange(4, 46, 1.5):
                k = kind_at(middle + left * sign * (half + e)[:, None])
                want = np.where(np.isin(k, (2, 3, 5)), np.maximum(want, half + e + 3.5), want)
        full = want.copy()
        want = np.minimum(want, far - 1.2)
        want = gaussian_filter1d(minimum_filter1d(want, 7, mode="wrap"), 3, mode="wrap")
        there = np.zeros(len(middle), bool)
        for e in np.arange(1, 60, 3.0):
            d, _ = tree.query(middle + left * sign * (half + e)[:, None])
            there |= (d < 3) & (half + e < far + 4)
        ok = ~there & (want > half + (1.0 if street else 4.0)) & (want > full * .35)
        # single gaps and single pieces look like mistakes
        run = gaussian_filter1d(ok.astype(float), 2.5, mode="wrap") > .5
        out.append(np.where(run & (want > half + 1.0), want, 0))
    return out


def build_one(root, api, circuit, layout, line, sister=None):
    """One layout's file. `sister`: where another layout of the circuit lies; all of them are measured in one frame."""
    folder = root / "external/surroundings"
    m = requests.get(f"{api}/api/v1/circuits/{circuit}/map", params={"layout": f"{circuit}/{layout}"}, timeout=30).json()
    p = np.array([q[:2] for q in m["points"]], float) / 10
    p = np.c_[gaussian_filter1d(p[:, 0], 1, mode="wrap"), gaussian_filter1d(p[:, 1], 1, mode="wrap")]
    line = np.array(line)
    lon0, lat0 = line.mean(0)
    k = np.array([111_320 * math.cos(math.radians(lat0)), 110_574 if abs(lat0) < 1 else 111_132.9 - 559.8 * math.cos(2 * math.radians(lat0))])
    east = lambda pts: (np.asarray(pts, float) - [lon0, lat0]) * k
    osm = json.loads((folder / f"osm/{circuit}.json").read_text("utf-8"))["elements"]
    ways = [(e.get("tags", {}), [(g["lon"], g["lat"]) for g in e["geometry"] if g]) for e in osm if e["type"] == "way" and e.get("geometry")]
    course = east(line)
    miss, turn, shift = lay_over(p, course)
    if sister and miss > 60:  # the outline on the map is another layout's
        turn, shift = sister
    race = [east(w) for t, w in ways if t.get("highway") == "raceway" and t.get("area") != "yes" and t.get("service") != "pit_lane"]
    streets = [east(w) for t, w in ways if t.get("highway") in ("motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified")] if circuit in STREET else []
    turn, shift, off = settle(p, [np.vstack([course, course[:1]]), *race], turn, shift)
    here = lambda pts: ((np.asarray(pts, float) @ [1, 1j]) - shift) * np.conj(turn)
    flat = lambda pts: np.c_[here(pts).real, here(pts).imag]
    # the road itself: every 5 m of the outline
    n = int(round(np.hypot(*(np.roll(p, -1, 0) - p).T).sum() / 5))
    fine = resample(p, n)
    side, width, source = np.full(n, np.nan), np.full(n, np.nan), "outline"
    name = CIRCUITS[circuit][1]
    if name:
        rows = np.array([[float(v) for v in r] for r in csv.reader(open(folder / f"widths/{name}.csv", encoding="utf-8")) if r and not r[0].startswith("#")])
        _, t2, s2 = lay_over(rows[:, :2], fine)
        t2, s2, d2 = settle(rows[:, :2], [np.vstack([fine, fine[:1]])], t2, s2)
        z = rows[:, :2] @ [1, 1j] * t2 + s2
        real = np.c_[z.real, z.imag]
        o, which, left = beside(fine, [np.vstack([real, real[:1]])], 9.0)
        _, near = cKDTree(real).query(fine + left * np.nan_to_num(o)[:, None])
        ok = np.isfinite(o)
        side[ok], width[ok] = o[ok] + (rows[near, 3] - rows[near, 2])[ok] / 2 * np.sign((np.roll(real, -1, 0) - real)[near][ok][:, 0] * (np.roll(fine, -1, 0) - fine)[ok][:, 0] + (np.roll(real, -1, 0) - real)[near][ok][:, 1] * (np.roll(fine, -1, 0) - fine)[ok][:, 1]), (rows[near, 2] + rows[near, 3])[ok]
        source = "racetrack-database"
    mapped, _, left = beside(fine, [flat(w) for w in race + streets], 9.0)
    if np.isnan(side).mean() > .5:
        source = "OpenStreetMap" if np.isfinite(mapped).mean() > .4 else "outline"
    gap = np.isnan(side)
    side[gap] = mapped[gap]
    known = float(np.isfinite(side).mean())
    usual = WIDTH.get(circuit, 12.5)
    # a mapped line beside the road for a few metres only (a pit lane, a crossing) is no middle of it
    whole = fill(side, 0.0)
    calm = np.median(np.array([np.roll(whole, j) for j in range(-12, 13)]), 0)
    side[np.abs(side - calm) > 3.5] = np.nan
    side = gaussian_filter1d(fill(side, 0.0), 5, mode="wrap")
    width = np.clip(gaussian_filter1d(fill(width, usual), 3, mode="wrap"), 8.5, 18)
    middle = fine + left * side[:, None]
    middle = np.c_[gaussian_filter1d(middle[:, 0], 1.6, mode="wrap"), gaussian_filter1d(middle[:, 1], 1.6, mode="wrap")]
    middle = rounded(middle, width)
    track = cKDTree(middle)

    def close(pts, reach):
        return track.query(pts)[0].min() < reach

    areas, frame = [], (middle.min(0) - 1400, middle.max(0) + 1400)
    for e in osm:
        t = e.get("tags", {})
        kind = area_kind(t)
        if not kind or "building" in t or "barrier" in t:
            continue
        if e["type"] == "way":
            g = [(q["lon"], q["lat"]) for q in e.get("geometry", []) if q]
            if len(g) < 4 or g[0] != g[-1] or (t.get("highway") and t.get("area") != "yes" and "area:highway" not in t):
                continue
            parts = [g]
        elif e["type"] == "relation":
            parts = rings(e["members"], "outer") + rings(e["members"], "inner")
        else:
            continue
        parts = [thin(clipped(flat(east(r)), *frame), .5) for r in parts]
        parts = [r for r in parts if len(r) > 3]
        if not parts or not any(close(resample(r, max(8, min(400, int(np.ptp(r, 0).sum() / 8)))), NEAR_M) or inside(middle[::40], r).any() for r in parts):
            continue
        size = sum(abs(np.sum(r[:-1, 0] * r[1:, 1] - r[1:, 0] * r[:-1, 1])) / 2 for r in parts[:1])
        areas.append((size, KINDS.index(kind), parts))
    areas.sort(key=lambda a: -a[0])
    roads = [(number(t.get("width"), {"motorway": 14, "trunk": 12, "primary": 10, "secondary": 9, "tertiary": 7.5, "service": 4.5, "raceway": 11 if t.get("service") != "pit_lane" else 9}.get(t["highway"], 6)), flat(east(w)))
             for t, w in ways if t.get("highway") and t.get("area") != "yes" and "tunnel" not in t]
    roads = [(w, thin(r, .4)) for w, r in roads if len(r) > 1 and close(r, 260)]
    houses = []
    for e in osm:
        t = e.get("tags", {})
        if "building" not in t or t.get("building") == "no" or t.get("location") == "underground":
            continue
        shapes = [[(q["lon"], q["lat"]) for q in e.get("geometry", []) if q]] if e["type"] == "way" else rings(e["members"], "outer")
        stand = t.get("building") in ("grandstand", "stadium", "bleachers") or t.get("leisure") == "bleachers" or "tribune" in t.get("name", "").lower() or "grandstand" in t.get("name", "").lower()
        high = number(t.get("height")) or (number(t.get("building:levels"), 0) * 3.3 or None) or (11 if stand else 5)
        for g in shapes:
            r = thin(flat(east(g)), .6) if len(g) > 3 else []
            if len(r) < 4 or not close(r, NEAR_M):
                continue
            d, i = track.query(r)
            if (d < width[i] / 2 + .3).any() or inside(middle, r).any():
                continue  # a bridge or a building over the road
            houses.append((1 if stand else 0, round(min(high, 220), 1), r[:-1]))
    lines, tight = [], radius(middle) < 15
    for t, w in ways:
        b = t.get("barrier")
        if b not in ("fence", "wall", "guard_rail", "retaining_wall", "jersey_barrier", "tyres", "tire", "hedge", "city_wall", "cable_barrier") or len(w) < 2:
            continue
        kind = {"guard_rail": 0, "cable_barrier": 0, "wall": 1, "jersey_barrier": 1, "retaining_wall": 1, "city_wall": 1, "fence": 2, "tyres": 3, "tire": 3, "hedge": 4}[b]
        pts, _ = dense([flat(east(w))], 4.0)
        d, i = track.query(pts)
        ok = (d > width[i] / 2 + np.where(tight[i], 2.4, .8)) & (d < LINES_M)  # inside a hairpin it stops short of the kerb
        run = []
        for q, good in zip(pts, ok):
            if good:
                run.append(q)
            if (not good or q is pts[-1]) and len(run) > 2:
                lines.append((kind, thin(run, .25)))
            if not good:
                run = []
    trees = [flat(east([(e["lon"], e["lat"])]))[0] for e in osm if e["type"] == "node" and e.get("tags", {}).get("natural") == "tree"]
    for t, w in ways:
        if t.get("natural") == "tree_row" and len(w) > 1:
            trees += list(dense([flat(east(w))], 9.0)[0])
    if trees:
        trees = np.array(trees)
        d, i = track.query(trees)
        trees = trees[(d < NEAR_M) & (d > width[i] / 2 + 3)]
    room = np.maximum(width / 2 - 1.35, .5)
    drive = calm_line(middle, room)
    reach = reach_of(middle)
    guard = edges(middle, width, reach, lines, kinds_near(middle, areas, roads), circuit in STREET)
    # the land's height, every 24 m, 1.3 km around
    lo, hi = middle.min(0) - 1300, middle.max(0) + 1300
    step = 24
    nx, ny = (np.ceil((hi - lo) / step)).astype(int) + 1
    gx, gy = np.meshgrid(lo[0] + np.arange(nx) * step, lo[1] + np.arange(ny) * step)
    z = (gx + 1j * gy) * turn + shift
    lon, lat = z.real / k[0] + lon0, z.imag / k[1] + lat0
    h = land(folder, lat.ravel(), lon.ravel()).reshape(ny, nx)
    h = gaussian_filter(h, 1.2)  # the tiles carry single trees and roofs
    coasts = [flat(east(w)) for w in whole_coast(osm, ways)]
    level = None  # the height of the sea
    if coasts:
        rings_, wet_at = sea(coasts, lo, hi)
        wet = wet_at(np.c_[gx.ravel(), gy.ravel()]).reshape(ny, nx)
        if wet.any():
            shore = float(np.quantile(h[wet], .9)) if circuit == "baku" else 0.0
            level = shore - 1.0
            h = np.where(wet, level, np.maximum(h, shore + .6))
            areas.insert(0, (1e12, KINDS.index("water"), rings_))
    base = float(np.median(h))
    ints = lambda pts, f=10: [int(round(v * f)) for v in np.asarray(pts).ravel()]
    out = dict(circuit=circuit, layout=layout, lat=round(lat0, 4), lon=round(lon0, 4),
               # the direction of north in this frame (radians from x towards y)
               north=round(float(np.angle(1j * np.conj(turn))), 5), ground="sand" if circuit in DESERT else "paved" if circuit in CITY else "grass", street=circuit in STREET,
               road=dict(source=source, # in millimetres: coarser steps can be seen as a car that trembles
                         middle=ints(middle, 1000), width=ints(width), line=ints(drive, 1000), reach=[ints(r) for r in reach], rail=[ints(r) for r in guard]),
               areas=[[a[1], [ints(r) for r in a[2]]] for a in areas], roads=[[int(w * 10), ints(r)] for w, r in roads],
               buildings=[[s, int(hh * 10), ints(r)] for s, hh, r in houses], barriers=[[b, ints(r)] for b, r in lines], trees=ints(trees) if len(trees) else [],
               land=dict(x=round(float(lo[0]), 1), y=round(float(lo[1]), 1), step=step, nx=int(nx), ny=int(ny), sea=None if level is None else round(level - base, 1), dm=base64.b64encode(np.clip((h - base) * 10, -32000, 32000).astype("<i2").tobytes()).decode()))
    told = dict(layout=f"{circuit}/{layout}", first=round(miss, 1), off=[round(float(v), 1) for v in np.quantile(off, [.5, .9])], source=source, known=round(known, 2), width=[round(float(v), 1) for v in np.quantile(width, [0, .5, 1])], tightest=round(float(radius(middle + normals(middle) * drive[:, None]).min()), 1),
                side=[round(float(v), 1) for v in np.quantile(np.abs(side), [.5, .95])], sea=round(float(wet.mean()), 2) if coasts else 0, areas=len(areas), buildings=len(houses), stands=sum(s for s, *_ in houses), barriers=len(lines), rail=round(float(np.mean([r > 0 for r in guard])), 2), trees=len(trees), relief=round(float(np.ptp(h)), 0))
    return out, told, (turn, shift)


def inside(pts, ring):
    x, y = pts[:, 0], pts[:, 1]
    hit = np.zeros(len(pts), bool)
    a, b = ring, np.roll(ring, -1, 0)
    for (x0, y0), (x1, y1) in zip(a, b):
        cross = (y0 > y) != (y1 > y)
        if cross.any():
            hit ^= cross & (x < (x1 - x0) * (y - y0) / ((y1 - y0) or 1e-9) + x0)
    return hit


def build(args):
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    lines = outlines(args.data_root)
    for circuit in args.circuit or CIRCUITS:
        if not (args.data_root / f"external/surroundings/osm/{circuit}.json").exists():
            print(circuit, "not downloaded", flush=True)
            continue
        sister = None
        for layout in LAYOUTS.get(circuit, ["grand_prix"]):
            data, told, lies = build_one(args.data_root, args.api, circuit, layout, lines[circuit], sister)
            sister = sister or lies
            path = out / f"{circuit}-{layout}.json"
            path.write_text(json.dumps(data, separators=(",", ":")), "utf-8")
            print(json.dumps({**told, "kb": path.stat().st_size // 1024}), flush=True)
    return 0
