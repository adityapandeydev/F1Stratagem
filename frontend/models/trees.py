"""The lap explorer's trees as pictures: every kind grown here, except the fir, a scan of Poly Haven (fir_sapling_medium, CC0).

    blender --background --python models/trees.py -- <folder of the fir's glTF> <folder for the pictures>
    python models/textures.py                       puts them into public/world/trees.webp

One picture per cell, 512 points square, the tree's foot at the middle of the lower edge, lit only by an even sky: the sun is added
where it is drawn.
"""
import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector

FIR, OUT = (Path(p) for p in sys.argv[sys.argv.index("--") + 1:][:2])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"; scene.cycles.samples = 40; scene.cycles.use_denoising = False
scene.render.threads_mode = "FIXED"; scene.render.threads = 8
scene.render.film_transparent = True; scene.render.resolution_x = scene.render.resolution_y = 512
scene.view_settings.view_transform = "Standard"
world = scene.world = bpy.data.worlds.new("w"); world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1); world.node_tree.nodes["Background"].inputs[1].default_value = .75
top = bpy.data.objects.new("top", bpy.data.lights.new("top", "SUN")); top.data.energy = 1.6; top.data.angle = 1.2; top.rotation_euler = (math.radians(28), math.radians(-12), 0); scene.collection.objects.link(top)
cam = scene.camera = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); scene.collection.objects.link(cam); cam.data.type = "ORTHO"


def leaf(name, colour, vary=.35):
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; b = t.nodes["Principled BSDF"]
    r = t.nodes.new("ShaderNodeNewGeometry"); h = t.nodes.new("ShaderNodeHueSaturation"); k = t.nodes.new("ShaderNodeMapRange")
    k.inputs[3].default_value = 1 - vary; k.inputs[4].default_value = 1 + vary; t.links.new(r.outputs["Random Per Island"], k.inputs[0]); t.links.new(k.outputs[0], h.inputs["Value"])
    h.inputs["Color"].default_value = (*colour, 1); t.links.new(h.outputs[0], b.inputs["Base Color"]); b.inputs["Roughness"].default_value = .7
    b.inputs["Transmission Weight"].default_value = 0; return m


def mesh(name, v, f, mat):
    me = bpy.data.meshes.new(name); me.from_pydata(v, [], f); me.materials.append(mat); o = bpy.data.objects.new(name, me); scene.collection.objects.link(o); return o


BARK = leaf("bark", (.10, .075, .055), .1)


def limb(v, f, a, b, ra, rb, n=7):
    d = (b - a).normalized(); s = d.orthogonal().normalized(); u = d.cross(s); k = len(v)
    for p, r in ((a, ra), (b, rb)): v += [p + (s * math.cos(t) + u * math.sin(t)) * r for t in (2 * math.pi * i / n for i in range(n))]
    f += [(k + i, k + (i + 1) % n, k + n + (i + 1) % n, k + n + i) for i in range(n)]


def broad(seed, high, wide, low, colour, leaves=60000, size=.2, clumps=70):
    """A broadleaf tree: a crown of clumps of leaves, each at the end of a branch. wide: the crown's width, low: where it starts."""
    R = random.Random(seed); v, f, ends = [], [], []; mid = (low + high) / 2; tall = (high - low) / 2
    fork = Vector((R.uniform(-.2, .2), R.uniform(-.2, .2), low + tall * .45)); limb(v, f, Vector((0, 0, 0)), fork, high * .024, high * .017, 9)
    for i in range(clumps):
        z = 1 - 2 * (i + .5) / clumps; a = i * 2.39996 + R.uniform(-.3, .3); r = math.sqrt(1 - z * z); k = R.uniform(.62, .95) * (1 - .12 * math.sin(3 * a + seed)); widest = 1 - .3 * max(0, z) + .1 * min(0, z)
        c = Vector((math.cos(a) * r * wide / 2 * k * widest, math.sin(a) * r * wide / 2 * k * widest, mid + z * tall * k)); s = wide * R.uniform(.085, .15); ends.append((c, s))
        j = fork.lerp(c, .45) + Vector((0, 0, -.1 * tall)); limb(v, f, fork, j, high * .008, high * .005); limb(v, f, j, c, high * .005, high * .002)
    mesh("wood", v, f, BARK); v, f = [], []; total = sum(s ** 2 for _, s in ends)
    for c, s in ends:
        for _ in range(int(leaves * s * s / total)):
            q = Vector((R.gauss(0, 1), R.gauss(0, 1), R.gauss(0, .85) + .15)); q = q.normalized() * s * R.random() ** .33 * R.uniform(.85, 1.25); m = Euler((R.uniform(-1, 1), R.uniform(-1, 1), R.uniform(0, 6.3))).to_matrix(); p = c + q; z = size * R.uniform(.6, 1.2); k = len(v)
            v += [p + m @ Vector(w) * z for w in ((-.5, 0, 0), (0, -.3, .06), (.6, 0, 0), (0, .3, .06))]; f.append((k, k + 1, k + 2, k + 3))
    mesh("leaves", v, f, leaf("leaf", colour))


def palm(seed):
    R = random.Random(seed); v, f = [], []; p = Vector((0, 0, 0)); d = Vector((.05, .02, 1))
    for i in range(16): q = p + d.normalized() * .58; limb(v, f, p, q, .21 - i * .004, .19 - i * .004, 9); p = q; d += Vector((R.gauss(0, .012), R.gauss(0, .012), 0))
    mesh("wood", v, f, leaf("palmbark", (.2, .155, .11), .15)); v, f = [], []
    for i in range(46):
        a = i * 2.39996; rise = 1.15 - i / 46 * 1.75; o = Vector((math.cos(a), math.sin(a), 0)); L = R.uniform(2.9, 3.6); s = p.copy(); g = rise
        for k in range(22):
            w = (o * math.cos(g) + Vector((0, 0, math.sin(g)))).normalized(); e = s + w * L / 22; side = o.cross(Vector((0, 0, 1)))
            for m in (-1, 1):
                for h in (0, .5): t = s + (e - s) * h; tip = t + (side * m * .8 + w * .55 + Vector((0, 0, -.25))).normalized() * .72 * math.sin(math.pi * min(1, (k + 2) / 23)) ** .6; j = len(v); v += [t, t + w * .05, tip]; f.append((j, j + 1, j + 2))
            s = e; g -= .075 + .05 * k / 22
    mesh("leaves", v, f, leaf("palmleaf", (.075, .125, .035), .3))


def cypress(seed):
    R = random.Random(seed); v, f = [], []
    limb(v, f, Vector((0, 0, 0)), Vector((0, 0, 3)), .16, .1); mesh("wood", v, f, BARK); v, f = [], []
    for _ in range(30000):
        z = R.random(); r = .95 * math.sin(math.pi * min(1, z * .82 + .18)) ** .7 * (1 - z * .55) * R.uniform(.72, 1.06); a = R.uniform(0, 6.3); p = Vector((math.cos(a) * r, math.sin(a) * r, .35 + z * 10)); m = Euler((R.uniform(-.4, .4), R.uniform(-.4, .4), a)).to_matrix(); k = len(v)
        v += [p + m @ Vector(w) * .3 for w in ((0, -.16, 0), (.1, 0, .3), (0, .16, 0), (.12, 0, 1))]; f.append((k, k + 1, k + 3, k + 2))
    mesh("leaves", v, f, leaf("cyp", (.035, .065, .025), .3))


def fir(which):
    bpy.ops.import_scene.gltf(filepath=str(next(FIR.glob("*.gltf")))); meshes = sorted((o for o in scene.objects if o.type == "MESH"), key=lambda o: -o.dimensions.z)
    keep = meshes[which]
    for o in meshes:
        if o is not keep: bpy.data.objects.remove(o)
    bpy.context.view_layer.update(); lo = [min((keep.matrix_world @ Vector(c))[i] for c in keep.bound_box) for i in range(3)]; hi = [max((keep.matrix_world @ Vector(c))[i] for c in keep.bound_box) for i in range(3)]
    keep.parent = None; keep.matrix_world = Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])) @ keep.matrix_world


KINDS = [("oak", lambda: broad(3, 13, 12.5, 1.8, (.07, .135, .022))), ("lime", lambda: broad(11, 14, 9.5, 1.6, (.085, .15, .025))), ("ash", lambda: broad(23, 16, 8, 2.6, (.055, .11, .02), clumps=55)),
         ("fir", lambda: fir(0)), ("fir2", lambda: fir(1)), ("palm", lambda: palm(5)), ("cypress", lambda: cypress(7)), ("bush", lambda: broad(31, 3, 3.4, .1, (.06, .11, .024), 26000, .1, 40))]
OUT.mkdir(parents=True, exist_ok=True)
for name, make in KINDS:
    for o in list(scene.objects):
        if o not in (cam, top): bpy.data.objects.remove(o)
    make(); bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in scene.objects if o.type == "MESH" for c in o.bound_box]
    size = max(max(p.z for p in pts), 2 * max(max(abs(p.x) for p in pts), 0)) * 1.02
    cam.data.ortho_scale = size; cam.location = (0, -60, size / 2); cam.rotation_euler = (math.pi / 2, 0, 0)
    scene.render.filepath = str(OUT / f"{name}.png"); bpy.ops.render.render(write_still=True); print("TREE", name, round(size, 2), flush=True)
