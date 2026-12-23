"""Our own Formula 1 car for the lap explorer: real proportions of a current car, no team's shape and no logos.

    blender --background --python models/car.py            writes public/models/car.glb (near) and car-far.glb (far away, instanced)
    blender --background --python models/car.py -- look    also draws models/look-*.png

x forwards, y left, z up, in metres, the ground at z = 0, the middle between the axles at x = 0. The materials' names are read by
src/laps/world/car.ts, which paints them: paint, accent, carbon, tyre, band (the tyre's compound), rim, helmet, visor, light, metal, dark.
Wheels are objects of their own (wheel_fl ... wheel_rr), so they can turn and steer. Shade from the car on itself is baked into the points.
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "public/models"
FRONT, REAR, R = 1.76, -1.74, .36
bpy.ops.wm.read_factory_settings(use_empty=True)
COLOURS = dict(paint=(.75, .16, .05), accent=(.9, .9, .92), carbon=(.022, .023, .026), tyre=(.018, .018, .019), band=(.8, .03, .04), rim=(.05, .052, .058),
               helmet=(.85, .85, .88), visor=(.01, .01, .015), light=(.9, .02, .02), metal=(.42, .42, .44), dark=(.006, .006, .007), suit=(.05, .05, .06))
MAT = {}
for name, colour in COLOURS.items():
    m = MAT[name] = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*colour, 1)
    b.inputs["Roughness"].default_value = dict(paint=.28, accent=.3, carbon=.45, tyre=.85, band=.7, rim=.4, helmet=.2, visor=.08, metal=.35, dark=.9).get(name, .6)
    b.inputs["Metallic"].default_value = dict(rim=.6, metal=.9, visor=.5).get(name, 0)
PARTS = []


def add(name, verts, faces, mat, smooth=35, bevel=0.0, sub=0, mirror=False, solid=0.0):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    me.materials.append(MAT[mat])
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    if solid:
        s = o.modifiers.new("s", "SOLIDIFY"); s.thickness = solid; s.offset = 0
    if mirror:
        k = o.modifiers.new("m", "MIRROR"); k.use_axis = (False, True, False); k.use_clip = False; k.merge_threshold = .0005
    if bevel:
        k = o.modifiers.new("b", "BEVEL"); k.width = bevel; k.segments = 2; k.limit_method = "ANGLE"; k.angle_limit = math.radians(40)
    if sub:
        k = o.modifiers.new("u", "SUBSURF"); k.levels = k.render_levels = sub
    o["smooth"] = smooth
    PARTS.append(o)
    return o


def ring(x, w, lo, hi, up=2.6, down=2.6, y=0.0, waist=.5, n=28, lean=0.0):
    """A cross-section: half width w, from lo to hi, its widest place at `waist` of the height; up/down: how square it is."""
    mid, out = lo + (hi - lo) * waist, []
    for i in range(n):
        a = 2 * math.pi * i / n
        c, s = math.cos(a), math.sin(a)
        p = 2 / (up if s >= 0 else down)
        h = (hi - mid) if s >= 0 else (mid - lo)
        yy, zz = math.copysign(abs(c) ** p, c) * w, math.copysign(abs(s) ** p, s) * h
        out.append((x + lean * zz, y + yy, mid + zz))
    return out


def curve(stations, count):
    """Smooth stations: every number of a station follows a Catmull-Rom curve."""
    out, n = [], len(stations) - 1
    for i in range(count + 1):
        f = i / count * n; k = min(n - 1, int(f)); t = f - k
        a, b, c, d = stations[max(0, k - 1)], stations[k], stations[k + 1], stations[min(n, k + 2)]
        out.append([.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - u) * t * t + (3 * q - p - 3 * r + u) * t ** 3) for p, q, r, u in zip(a, b, c, d)])
    return out


def loft(name, rings, mat, caps=(True, True), **kw):
    n = len(rings[0]); v = [p for r in rings for p in r]; f = []
    for j in range(len(rings) - 1):
        for i in range(n):
            k = (i + 1) % n
            f.append((j * n + i, j * n + k, (j + 1) * n + k, (j + 1) * n + i))
    if caps[0]: f.append(tuple(range(n)))
    if caps[1]: f.append(tuple((len(rings) - 1) * n + i for i in range(n)))
    return add(name, v, f, mat, **kw)


def foil(chord, thick, camber, n=12):
    """An aerofoil upside down (it pushes down): points around it, nose at 0, tail at chord, backwards along -x."""
    top, low = [], []
    for i in range(n + 1):
        t = (1 - math.cos(math.pi * i / n)) / 2
        h = 5 * thick * (.2969 * math.sqrt(t) - .126 * t - .3516 * t * t + .2843 * t ** 3 - .1036 * t ** 4)
        c = -4 * camber * t * (1 - t)
        top.append((-t * chord, c * chord + h * chord)); low.append((-t * chord, c * chord - h * chord))
    return top + low[-2:0:-1]


def wing(name, spans, mat, thick=.1, camber=.08, n=10, **kw):
    """spans: (y, x of the nose, z of the nose, chord, angle in degrees)."""
    rings = []
    for y, x, z, chord, angle in spans:
        a = math.radians(angle); pts = foil(chord, thick, camber, n)
        rings.append([(x + px * math.cos(a) - pz * math.sin(a) * -1 * 0 + pz * math.sin(a), y, z - px * math.sin(a) + pz * math.cos(a)) for px, pz in pts])
    return loft(name, rings, mat, smooth=50, **kw)


def plate(name, outline, y, thick, mat, bevel=.004, axis="y"):
    """A flat plate from an outline in x and z (axis y) or in x and y (axis z, y is then the height)."""
    n = len(outline); a, b = y - thick / 2, y + thick / 2
    put = (lambda p, h: (p[0], h, p[1])) if axis == "y" else (lambda p, h: (p[0], p[1], h))
    v = [put(p, a) for p in outline] + [put(p, b) for p in outline]
    f = [tuple(range(n)), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return add(name, v, f, mat, bevel=bevel, smooth=30)


def rod(name, a, b, wide, high, mat="carbon", n=10, mirror=True):
    """A suspension arm: a flat drop-shaped bar from a to b, its long side forwards."""
    a, b = Vector(a), Vector(b); d = (b - a).normalized(); fwd = Vector((1, 0, 0)); fwd = (fwd - d * fwd.dot(d)).normalized(); up = d.cross(fwd)
    ringed = [[tuple(p + fwd * math.cos(t) * wide + up * math.sin(t) * high) for t in (2 * math.pi * i / n for i in range(n))] for p in (a, b)]
    return loft(name, ringed, mat, mirror=mirror, smooth=60)


def tube(name, points, radius, mat, flat=1.0, res=10, count=30, up=Vector((0, 0, 1))):
    pts = [Vector(p) for p in curve(points, count)]; rings = []
    for i, p in enumerate(pts):
        d = (pts[min(len(pts) - 1, i + 1)] - pts[max(0, i - 1)]).normalized(); side = d.cross(up); side = side.normalized() if side.length > .01 else Vector((0, 1, 0)); u = side.cross(d)
        rings.append([tuple(p + side * math.cos(t) * radius + u * math.sin(t) * radius * flat) for t in (2 * math.pi * k / res for k in range(res))])
    return loft(name, rings, mat, smooth=70)


# ---- the body: nose, tub, engine cover -------------------------------------------------------------------------------------------
#        x     w     lo    hi   up   down  waist
NOSE = [(2.74, .035, .185, .245, 2.0, 2.0, .5), (2.66, .085, .16, .29, 2.2, 2.2, .52), (2.42, .115, .165, .36, 2.5, 2.4, .52), (2.1, .142, .18, .45, 2.8, 2.6, .55), (1.75, .175, .19, .55, 3.0, 2.8, .58),
        (1.35, .215, .17, .635, 3.2, 3.0, .6), (.95, .262, .13, .675, 3.3, 3.2, .62), (.62, .315, .1, .69, 3.3, 3.4, .62), (.3, .35, .09, .69, 3.2, 3.4, .62), (-.1, .365, .09, .69, 3.0, 3.4, .62), (-.5, .35, .09, .7, 2.6, 3.4, .58), (-.75, .32, .09, .72, 2.3, 3.2, .5)]
tub = loft("tub", [ring(x, w, lo, hi, u, d, waist=k, n=36) for x, w, lo, hi, u, d, k in curve(NOSE, 56)], "paint")
# the cockpit's opening
hole = loft("hole", [ring(x, w, .3, 1.0, 3, 3, n=24) for x, w in curve([(.56, .1), (.5, .18), (.3, .235), (0, .25), (-.3, .235), (-.5, .19)], 16)], "dark")
cut = tub.modifiers.new("cut", "BOOLEAN"); cut.object = hole; cut.operation = "DIFFERENCE"; cut.solver = "EXACT"
hole.hide_render = True; PARTS.remove(hole)
rim = [(x, y, .675 + .02 * (x < 0)) for x, y in [(.55, 0), (.5, .17), (.3, .235), (0, .252), (-.3, .24), (-.5, .2)]]
tube("sill_l", [(x, y, z + .012) for x, y, z in rim], .022, "carbon", flat=1.3, count=24); tube("sill_r", [(x, -y, z + .012) for x, y, z in rim], .022, "carbon", flat=1.3, count=24)

COVER = [(-.36, .108, .74, 1.045, 2.3, 2.6, .55), (-.42, .135, .66, 1.062, 2.3, 2.6, .52), (-.62, .19, .4, 1.06, 2.0, 2.8, .4), (-.95, .235, .2, 1.0, 1.75, 3.0, .32), (-1.3, .225, .15, .89, 1.6, 3.0, .32), (-1.65, .18, .16, .74, 1.6, 2.8, .36),
         (-2.0, .12, .2, .57, 1.8, 2.4, .42), (-2.3, .07, .27, .45, 2.0, 2.0, .5)]
loft("cover", [ring(x, w, lo, hi, u, d, waist=k, n=36) for x, w, lo, hi, u, d, k in curve(COVER, 44)], "paint", caps=(False, True))
loft("intake", [ring(x, w, .8, hi, 2.4, 2.6, n=28) for x, w, hi in [(-.375, .092, 1.03), (-.46, .08, 1.02), (-.6, .05, .98)]], "dark", caps=(False, True))
tube("intake_lip", [(-.362, .108 * math.cos(t), .905 + .14 * math.sin(t)) for t in (2 * math.pi * i / 16 for i in range(17))], .012, "accent", count=48, up=Vector((1, 0, 0)))
fin = curve([(-.95, 1.0), (-1.25, .985), (-1.6, .96), (-1.95, .925), (-2.16, .9)], 14)
plate("fin", [(x, z) for x, z in fin] + [(-2.2, .72), (-2.12, .52), (-1.6, .7), (-1.2, .88), (-.95, .96)], 0, .012, "paint", bevel=.003)
loft("exhaust", [[(x, r * math.cos(t), .41 + r * math.sin(t)) for t in (2 * math.pi * i / 20 for i in range(20))] for x, r in [(-2.18, .07), (-2.42, .066), (-2.43, .058), (-2.3, .055)]], "metal", caps=(False, True))
loft("camera", [ring(x, w, 1.075, 1.135, 2.4, 2.4, n=16) for x, w in [(-.34, .02), (-.37, .15), (-.44, .16), (-.5, .12), (-.56, .02)]], "accent")
rod("camera_leg", (-.45, 0, 1.03), (-.45, 0, 1.09), .05, .014, mirror=False)

# ---- sidepods: a high inlet, a deep undercut, the top falling to the back -----------------------------------------------------------
#        x     y    w     lo    hi    up   down waist
POD = [(.34, .5, .185, .47, .655, 3.6, 3.4, .5), (.26, .515, .215, .43, .672, 3.6, 3.2, .52), (.05, .52, .25, .33, .675, 3.2, 2.7, .58), (-.3, .5, .27, .2, .66, 2.8, 2.6, .62), (-.7, .45, .27, .12, .61, 2.5, 2.8, .56), (-1.1, .38, .235, .1, .51, 2.3, 3.0, .45),
       (-1.5, .29, .175, .1, .39, 2.1, 3.0, .4), (-1.85, .2, .1, .12, .3, 2.0, 2.6, .45)]
loft("pod", [ring(x, w, lo, hi, u, d, y=y, waist=k, n=32) for x, y, w, lo, hi, u, d, k in curve(POD, 34)], "paint", caps=(False, True), mirror=True)
loft("pod_mouth", [ring(x, w, lo, hi, 3.6, 3.4, y=.505, n=32) for x, w, lo, hi in [(.335, .178, .478, .648), (.2, .16, .48, .63), (.0, .12, .5, .6)]], "dark", caps=(False, True), mirror=True)
for i in range(7):
    x = -.5 - i * .085
    z = .652 - i * .026
    add(f"slot{i}", [(x, .36, z), (x - .012, .56 - i * .012, z - .02), (x - .05, .55 - i * .012, z - .032), (x - .04, .36, z - .012)], [(0, 1, 2, 3)], "dark", mirror=True, solid=.012)

# ---- floor, its fences and the diffuser -----------------------------------------------------------------------------------------------
edge = curve([(1.12, .24), (.95, .42), (.62, .62), (.3, .745), (-.1, .79), (-.6, .8), (-1.0, .79), (-1.22, .7), (-1.34, .56)], 26)
floor = [(1.18, 0)] + [tuple(p) for p in edge] + [(-1.38, .52), (-1.7, .5), (-1.7, 0)]
plate("floor", floor + [(x, -y) for x, y in reversed(floor[1:-1])], .062, .022, "carbon", bevel=.006, axis="z")
plate("plank", [(1.0, .15), (-1.7, .15), (-1.7, -.15), (1.0, -.15)], .042, .02, "metal", bevel=.004, axis="z")
for i, y in enumerate((.3, .42, .54)):
    x0 = 1.05 - i * .16
    add(f"fence{i}", [(x0, y - .06, .07), (x0 - .1, y - .01, .3 - i * .03), (x0 - .55, y + .12, .24 - i * .03), (x0 - .7, y + .16, .07)], [(0, 1, 2, 3)], "carbon", mirror=True, solid=.01)
rail = curve([(.35, .79, .1), (.0, .845, .13), (-.5, .86, .125), (-.95, .85, .12), (-1.15, .8, .1)], 18)
add("edge_wing", [p for q in rail for p in ((q[0], q[1] - .06, q[2] - .02), (q[0], q[1], q[2]), (q[0], q[1] + .008, q[2] + .035))], [f for i in range(18) for f in ((3 * i, 3 * i + 1, 3 * i + 4, 3 * i + 3), (3 * i + 1, 3 * i + 2, 3 * i + 5, 3 * i + 4))], "carbon", mirror=True, solid=.008)
slope = [(-1.6, .055), (-1.85, .09), (-2.1, .17), (-2.36, .3)]
add("diffuser", [p for x, z in slope for p in ((x, -.5, z), (x, .5, z))], [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(3)], "carbon", solid=.014)
for y in (.5, .33, .16):
    add(f"strake{y}", [(-1.6, y, .04), (-2.36, y, .05 if y == .5 else .12), (-2.36, y, .3), (-2.1, y, .17), (-1.85, y, .09)], [(0, 1, 2, 3, 4)], "carbon", mirror=True, solid=.01)

# ---- front wing: four parts over the whole width, end plates, and the nose standing on it -----------------------------------------------
for i, (x, z, c, a, ti, mat) in enumerate([(2.86, .105, .27, 3, 5, "carbon"), (2.66, .125, .2, 13, 9, "carbon"), (2.52, .17, .175, 22, 13, "paint"), (2.40, .235, .15, 30, 17, "paint")]):
    spans = []
    for y in (-.93, -.8, -.6, -.4, -.24, -.12, 0, .12, .24, .4, .6, .8, .93):
        k = abs(y) / .93; back = .16 * k ** 2; lift_ = (.03 * (k - .35) ** 2 * 4 if k > .35 else 0) + (.028 * i * (1 - min(1, abs(k - .45) * 2)) * -.5)
        inner = 1 if i < 1 or k > .16 else .0
        if not inner: continue
        spans.append((y, x - back, z + lift_ - (.012 * i if k > .8 else 0), c * (1 - .18 * k), a - ti * .35 * k))
    if i == 0: wing(f"fw{i}", spans, mat, thick=.09, camber=.07)
    else:
        wing(f"fw{i}l", [s for s in spans if s[0] > 0], mat, thick=.08, camber=.09); wing(f"fw{i}r", [s for s in spans if s[0] < 0], mat, thick=.08, camber=.09)
ep = curve([(2.76, .07), (2.72, .17), (2.56, .27), (2.35, .335), (2.16, .34), (2.12, .2), (2.14, .07)], 20)
for s in (1, -1):
    o = plate(f"endplate{s}", ep, s * .95, .014, "paint", bevel=.004)
    for v in o.data.vertices: v.co.y += s * (.05 * max(0, (2.5 - v.co.x)) + .06 * max(0, .16 - v.co.z))
    plate(f"foot{s}", [(2.72, s * .94), (2.3, s * .94), (2.16, s * 1.0), (2.5, s * 1.0)] if s > 0 else [(2.72, -.94), (2.5, -1.0), (2.16, -1.0), (2.3, -.94)], .072, .012, "carbon", bevel=.003, axis="z")
rod("nose_leg", (2.52, .085, .135), (2.5, .075, .24), .11, .012)

# ---- rear wing -------------------------------------------------------------------------------------------------------------------------
wing("rw_main", [(y, -2.2, .8 + .045 * (abs(y) / .49) ** 2, .3, 12) for y in (-.49, -.38, -.2, 0, .2, .38, .49)], "carbon", thick=.1, camber=.12, n=12)
wing("rw_flap", [(y, -2.455, .868 + .03 * (abs(y) / .49) ** 2, .17, 38) for y in (-.49, -.3, 0, .3, .49)], "paint", thick=.09, camber=.09)
wing("beam", [(y, -2.24, .44 + .02 * abs(y), .19, 22) for y in (-.45, -.2, 0, .2, .45)], "carbon", thick=.1, camber=.1)
rp = curve([(-2.08, .985), (-2.35, 1.0), (-2.63, 1.0), (-2.66, .86), (-2.6, .66), (-2.5, .48), (-2.44, .3), (-2.24, .27), (-2.2, .46), (-2.12, .68), (-2.06, .85)], 34)
for s in (1, -1):
    o = plate(f"rear_plate{s}", rp, s * .505, .014, "paint", bevel=.004)
    for v in o.data.vertices: v.co.y -= s * .07 * max(0, (.74 - v.co.z) / .45) ** 1.5
rod("pylon", (-2.26, .075, .36), (-2.34, .075, .82), .075, .009)
loft("pod_drs", [ring(x, w, .9, .955, 2.2, 2.2, n=12) for x, w in [(-2.3, .01), (-2.36, .028), (-2.5, .028), (-2.56, .01)]], "carbon")
plate("lamp", [(-.05, .33), (.05, .33), (.05, .46), (-.05, .46)], 0, .02, "light", bevel=.004)
lamp = PARTS[-1]
for v in lamp.data.vertices: v.co = Vector((-2.41 + v.co.y, v.co.x, v.co.z))

# ---- halo, mirrors, driver ----------------------------------------------------------------------------------------------------------------
tube("halo", [(-.42, .3, .74), (-.3, .318, .84), (-.05, .325, .905), (.2, .29, .93), (.42, .18, .94), (.5, 0, .942), (.42, -.18, .94), (.2, -.29, .93), (-.05, -.325, .905), (-.3, -.318, .84), (-.42, -.3, .74)], .03, "carbon", flat=.8, res=12, count=52)
tube("halo_leg", [(.5, 0, .935), (.56, 0, .86), (.66, 0, .75), (.76, 0, .665)], .021, "carbon", flat=1.5, count=12, up=Vector((0, 1, 0)))
loft("mirror", [ring(x, w, .7, .775, 3, 3, y=.565, n=16) for x, w in [(.63, .02), (.61, .085), (.56, .1), (.53, .1)]], "paint", mirror=True)
loft("mirror_glass", [ring(x, .088, .71, .765, 3, 3, y=.565, n=16) for x in (.528, .526)], "visor", mirror=True)
rod("mirror_leg", (.6, .33, .63), (.58, .5, .72), .03, .007)
hs = []
for i in range(1, 16):
    t = math.pi * i / 16; hs.append([(-.02 + .148 * math.sin(t) * math.cos(a) * (1.05 if math.cos(a) > 0 else 1.0), .124 * math.sin(t) * math.sin(a), .79 + .137 * math.cos(t)) for a in (2 * math.pi * k / 28 for k in range(28))])
helmet = loft("helmet", hs, "helmet")
helmet.data.materials.append(MAT["visor"])
for p in helmet.data.polygons:
    c = p.center
    if c.x > .035 and .785 < c.z < .852 and abs(c.y) < .115: p.material_index = 1
loft("shoulders", [ring(x, w, .5, hi, 2.4, 2.4, n=20) for x, w, hi in [(-.3, .15, .64), (-.12, .225, .68), (.08, .21, .64), (.25, .15, .58)]], "suit")
loft("headrest", [ring(x, w, .62, hi, 3, 3, n=20) for x, w, hi in [(-.17, .2, .78), (-.3, .2, .83), (-.45, .14, .8)]], "carbon")
wheel_rim = [(.36 + .02 * math.sin(t), .13 * math.cos(t), .665 + .07 * math.sin(t)) for t in (2 * math.pi * i / 14 for i in range(15))]
tube("steering", wheel_rim, .014, "dark", count=28, up=Vector((1, 0, 0)))
for s in (1, -1):
    tube(f"arm{s}", [(-.05, s * .2, .62), (.14, s * .22, .6), (.3, s * .16, .64), (.355, s * .125, .68)], .042, "suit", count=12)

# ---- suspension ------------------------------------------------------------------------------------------------------------------------------
H = .72
for name, a, b, w in [("fu1", (1.98, .16, .47), (1.8, H, .53), .034), ("fu2", (1.38, .19, .52), (1.7, H, .53), .034), ("fl1", (2.02, .15, .24), (1.8, H, .2), .036), ("fl2", (1.35, .2, .22), (1.72, H, .2), .036), ("push_f", (1.62, .19, .55), (1.75, H, .24), .022), ("track_f", (2.06, .15, .36), (1.9, H, .38), .02),
                      ("ru1", (-1.42, .19, .5), (-1.7, H - .06, .53), .032), ("ru2", (-2.05, .11, .47), (-1.8, H - .06, .53), .032), ("rl1", (-1.35, .22, .22), (-1.7, H - .06, .2), .036), ("rl2", (-2.1, .1, .25), (-1.82, H - .06, .2), .036), ("shaft", (-1.74, .1, .36), (-1.74, H - .06, .36), .026), ("pull_r", (-1.6, .2, .24), (-1.74, H - .06, .5), .02)]:
    rod(name, a, b, w, w * .32 if name != "shaft" else w)


# ---- wheels ------------------------------------------------------------------------------------------------------------------------------------
def turned(profile, n, mat):
    """A profile (width, radius) turned round the wheel's axle (y)."""
    return [[(r * math.cos(2 * math.pi * i / n), y, r * math.sin(2 * math.pi * i / n)) for i in range(n)] for y, r in profile], mat


def wheel(name, x, side, width):
    h, made, start = width / 2, [], len(PARTS)
    n = 56
    tyre = [(-h * .8, .235), (-h * .97, .262), (-h, .3), (-h * .965, .335), (-h * .84, .355), (-h * .55, R), (h * .55, R), (h * .84, .355), (h * .965, .335), (h, .3), (h * .97, .262), (h * .8, .235)]
    rings, mat = turned(tyre, n, "tyre"); loft(name + "_tyre", rings, mat, caps=(False, False), smooth=50)
    for s in (1, -1):
        rings, mat = turned([(s * h * 1.004, .291), (s * h * 1.004, .309)], n, "band"); loft(name + f"_band{s}", rings, mat, caps=(False, False))
    out = side
    rings, mat = turned([(out * h * .8, .237), (out * h * .9, .232), (out * h * .88, .222), (out * h * .62, .205), (out * h * .5, .15), (out * h * .56, .07), (out * h * .7, .05), (out * h * .78, .042), (out * h * .78, .002)], 40, "rim"); loft(name + "_rim", rings, mat, caps=(False, False), smooth=40)
    rings, mat = turned([(-out * h * .8, .237), (-out * h * .6, .22), (-out * h * .55, .002)], 40, "dark"); loft(name + "_in", rings, mat, caps=(False, False))
    for i in range(10):
        a = 2 * math.pi * i / 10; c, s_ = math.cos(a), math.sin(a); u = Vector((c, 0, s_)); v = Vector((-s_, 0, c)); q = lambda r, w, y: tuple(u * r + v * w + Vector((0, out * h * y, 0)))
        add(name + f"_spoke{i}", [q(.062, .016, .66), q(.062, -.016, .66), q(.212, -.013, .78), q(.212, .013, .78), q(.062, .016, .5), q(.062, -.016, .5), q(.212, -.013, .6), q(.212, .013, .6)], [(0, 1, 2, 3), (0, 4, 5, 1), (1, 5, 6, 2), (3, 2, 6, 7), (0, 3, 7, 4)], "rim", bevel=.004)
    rings, mat = turned([(out * h * .78, .026), (out * h * .94, .022), (out * h * .94, .001)], 6, "accent"); loft(name + "_nut", rings, mat, caps=(False, False))
    own = PARTS[start:]; del PARTS[start:]
    return name, own, (x, side * (.99 - h - .012 * (x < 0)), R)


WHEELS = [wheel("wheel_fl", FRONT, 1, .3), wheel("wheel_fr", FRONT, -1, .3), wheel("wheel_rl", REAR, 1, .385), wheel("wheel_rr", REAR, -1, .385)]


def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.convert(target="MESH")
    for o in objs:
        me = o.data
        for p in me.polygons: p.use_smooth = True
        me.set_sharp_from_angle(angle=math.radians(o.get("smooth", 35)))
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join(); o = bpy.context.view_layer.objects.active; o.name = name
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.triangulate(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
    return o


body = join(PARTS, "body")
bpy.data.objects.remove(hole)
wheels = []
for name, own, at in WHEELS:
    w = join(own, name); w.location = at; wheels.append(w)
everything = [body, *wheels]
print("TRIANGLES", {o.name: len(o.data.polygons) for o in everything})

# ---- the car's shade on itself, baked into its points ------------------------------------------------------------------------------------------
scene = bpy.context.scene; scene.render.engine = "CYCLES"; scene.cycles.samples = 48; scene.cycles.device = "CPU"; scene.render.threads_mode = "FIXED"; scene.render.threads = 8
world = bpy.data.worlds.new("w"); scene.world = world; world.light_settings.distance = 1.6
ground = add("ground", [(-6, -4, 0), (6, -4, 0), (6, 4, 0), (-6, 4, 0)], [(0, 1, 2, 3)], "dark"); PARTS.clear()
for o in everything:
    o.data.color_attributes.new("shade", "BYTE_COLOR", "POINT"); o.data.color_attributes.active_color = o.data.color_attributes["shade"]
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
    scene.render.bake.target = "VERTEX_COLORS"; bpy.ops.object.bake(type="AO")


def write(path, objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    OUT.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(OUT / path), use_selection=True, export_format="GLB", export_yup=False, export_apply=True, export_texcoords=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
                              export_materials="EXPORT", export_draco_mesh_compression_enable=False, export_animations=False)
    print("WROTE", path, (OUT / path).stat().st_size)


write("car.glb", everything)
if "look" in sys.argv:
    for name, m in MAT.items():
        t = m.node_tree; a = t.nodes.new("ShaderNodeVertexColor"); a.layer_name = "shade"; k = t.nodes.new("ShaderNodeMix"); k.data_type = "RGBA"; k.blend_type = "MULTIPLY"; k.inputs[0].default_value = .0
    ground.data.materials[0] = g = bpy.data.materials.new("g"); g.use_nodes = True; g.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.16, .165, .17, 1); g.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = .8
    ground.scale = (30, 30, 1)
    world.use_nodes = True; world.node_tree.nodes["Background"].inputs[0].default_value = (.55, .65, .85, 1); world.node_tree.nodes["Background"].inputs[1].default_value = .7
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 4; sun.data.angle = .02; sun.rotation_euler = (math.radians(50), 0, math.radians(35)); bpy.context.collection.objects.link(sun)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); bpy.context.collection.objects.link(cam); scene.camera = cam
    scene.render.resolution_x, scene.render.resolution_y = 1200, 640; scene.cycles.samples = 24; scene.view_settings.view_transform = "AgX"
    for name, eye, to, lens in [("front", (5.2, 3.6, 1.7), (.25, 0, .35), 50), ("back", (-5.4, 3.2, 1.9), (-.2, 0, .4), 50), ("side", (0, 8.4, 1.1), (0, 0, .5), 50), ("onboard", (-.62, 0, 1.33), (8, 0, .1), 20)]:
        cam.location = eye; cam.rotation_euler = (Vector(to) - Vector(eye)).to_track_quat("-Z", "Y").to_euler(); cam.data.lens = lens; cam.data.clip_start = .02
        scene.render.filepath = str(HERE / f"look-{name}.png"); bpy.ops.render.render(write_still=True)

# ---- the same car for far away: few triangles, in one piece --------------------------------------------------------------------------------------
bpy.ops.object.select_all(action="DESELECT")
for o in everything:
    o.select_set(True); bpy.context.view_layer.objects.active = o
bpy.ops.object.join(); far = bpy.context.view_layer.objects.active; far.name = "far"
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
d = far.modifiers.new("d", "DECIMATE"); d.ratio = 7000 / len(far.data.polygons); bpy.ops.object.modifier_apply(modifier="d")
write("car-far.glb", [far])
