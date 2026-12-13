"""blender -b -P back2.py -- <out_dir> <theme> [samples]
Темы: astro (астролябия), roots (корни), wave (красная волна), rose (витраж).
PASS=base — основа (без движущихся частей), PASS=<коллекция> — только эта коллекция на прозрачном фоне.
WIDE=1.25 — шире кадр (для слоёв, которые ездят вбок)."""
import bpy, sys, os, math, random, bmesh
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
OUT, THEME = argv[0], argv[1]
SPP = int(argv[2]) if len(argv) > 2 else 96
PASS = os.environ.get("PASS", "base"); WIDE = float(os.environ.get("WIDE", "1"))
os.makedirs(OUT, exist_ok=True)
W, H = 0.9, 1.26

def gpu_only():
    p = bpy.context.preferences.addons["cycles"].preferences
    p.compute_device_type = "HIP"; p.get_devices()
    on = []
    for d in p.devices:
        d.use = (d.type == "HIP" and "9070" in d.name); on += [d.name] if d.use else []
    if not on: raise RuntimeError("no HIP RX 9070 XT - stop, no CPU fallback")
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"; sc.cycles.device = "GPU"
    sc.render.threads_mode = "FIXED"; sc.render.threads = 4
    sc.render.use_persistent_data = True
    return on

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
print("GPU", gpu_only())
sc.cycles.samples = SPP; sc.cycles.use_denoising = True
sc.render.resolution_x, sc.render.resolution_y = int(720 * WIDE), 1008
sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Medium High Contrast"
world = bpy.data.worlds.new("W"); sc.world = world; world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0, 0, 0, 1)
rnd = random.Random(11)

def mat(name, col, metal=0.0, rough=0.5, emit=None, estr=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1)
    b.inputs["Metallic"].default_value = metal; b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1); b.inputs["Emission Strength"].default_value = estr
    return m

def bump(m, scale, strength, col_noise=None):
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    nz = nt.nodes.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = scale; nz.inputs["Detail"].default_value = 8
    bm = nt.nodes.new("ShaderNodeBump"); bm.inputs["Strength"].default_value = strength
    nt.links.new(nz.outputs["Fac"], bm.inputs["Height"]); nt.links.new(bm.outputs["Normal"], b.inputs["Normal"])
    if col_noise:
        cr = nt.nodes.new("ShaderNodeValToRGB"); e = cr.color_ramp.elements
        e[0].color = (*col_noise[0], 1); e[1].color = (*col_noise[1], 1)
        nt.links.new(nz.outputs["Fac"], cr.inputs["Fac"]); nt.links.new(cr.outputs["Color"], b.inputs["Base Color"])
    return m

GOLD = mat("gold", (0.83, 0.62, 0.28), 1.0, 0.28)
GOLD_D = mat("gold_dim", (0.55, 0.38, 0.16), 1.0, 0.4)

COLS = {}
def coll(name):
    if name not in COLS:
        c = bpy.data.collections.new(name); sc.collection.children.link(c); COLS[name] = c
    return COLS[name]

def put(o, cname="base", m=None):
    for c in o.users_collection: c.objects.unlink(o)
    coll(cname).objects.link(o)
    if m is not None:
        o.data.materials.clear(); o.data.materials.append(m)
    return o

def box(x, y, z, sx, sy, sz, m, rz=0.0, c="base"):
    bpy.ops.mesh.primitive_cube_add(location=(x, y, z), rotation=(0, 0, rz))
    o = bpy.context.object; o.scale = (sx / 2, sy / 2, sz / 2)
    bv = o.modifiers.new("b", "BEVEL"); bv.width = min(sx, sy, sz) * 0.3; bv.segments = 2
    return put(o, c, m)

def ring(r, t, z, m, c="base", loc=(0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=t, location=(loc[0], loc[1], z), major_segments=180, minor_segments=12)
    o = bpy.context.object; o.scale.z = 0.5; bpy.ops.object.shade_smooth(); return put(o, c, m)

def ball(x, y, z, r, m, c="base"):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=(x, y, z), segments=24, ring_count=12)
    o = bpy.context.object; bpy.ops.object.shade_smooth(); return put(o, c, m)

def plane(m, c="base", z=0.0, sx=W, sy=H):
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, z)); p = bpy.context.object
    p.scale = (sx, sy, 1); return put(p, c, m)

def curve(pts, r0, r1, m, c="base", z=0.004):
    """труба по точкам, толщина от r0 к r1"""
    cu = bpy.data.curves.new("cu", "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = 1.0; cu.bevel_resolution = 3
    sp = cu.splines.new("POLY"); sp.points.add(len(pts) - 1)
    for i, (x, y) in enumerate(pts):
        sp.points[i].co = (x, y, z, 1); sp.points[i].radius = r0 + (r1 - r0) * i / max(1, len(pts) - 1)
    cu.use_fill_caps = True
    o = bpy.data.objects.new("cu", cu); sc.collection.objects.link(o); return put(o, c, m)

def poly_prism(pts, depth, m, c="base", z=0.0, bevel=0.003):
    me = bpy.data.meshes.new("p"); bm = bmesh.new()
    vs = [bm.verts.new((x, y, z)) for x, y in pts]; f = bm.faces.new(vs)
    ex = bmesh.ops.extrude_face_region(bm, geom=[f])
    for v in [e for e in ex["geom"] if isinstance(e, bmesh.types.BMVert)]: v.co.z = z + depth
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new("p", me); sc.collection.objects.link(o)
    if bevel:
        bv = o.modifiers.new("b", "BEVEL"); bv.width = bevel; bv.segments = 2; bv.limit_method = "ANGLE"
    return put(o, c, m)

def camera():
    bpy.ops.object.camera_add(location=(0, 0, 3)); c = bpy.context.object
    c.data.type = "ORTHO"; c.data.ortho_scale = H; sc.camera = c

def area(loc, energy, size, col=(1, 0.95, 0.88)):
    bpy.ops.object.light_add(type="AREA", location=loc)
    l = bpy.context.object; l.data.energy = energy; l.data.size = size; l.data.color = col
    l.rotation_euler = (Vector((0, 0, 0)) - l.location).to_track_quat("-Z", "Y").to_euler(); return l

def relief_lights(k=140, f=40):
    area((-1.2, 1.6, 0.9), k, 0.8); area((1.4, -0.8, 1.0), f, 1.2, (0.85, 0.9, 1.0))

def paper(col, scale=180, strength=0.08):
    return bump(mat("paper", col, 0.0, 0.9), scale, strength)

# ─────────────────────────────────────────────────────────
if THEME == "astro":
    plane(paper((0.0012, 0.001, 0.0016)))
    # неподвижный лимб: двойное кольцо и риски
    ring(0.37, 0.006, 0.004, GOLD); ring(0.345, 0.0025, 0.004, GOLD_D)
    for i in range(120):
        a = i * math.tau / 120; L = 0.03 if i % 10 == 0 else (0.018 if i % 5 == 0 else 0.01)
        r = 0.345 - L / 2 - 0.004
        box(math.cos(a) * r, math.sin(a) * r, 0.004, L, 0.0022 if i % 5 else 0.0035, 0.003, GOLD, a)
    # созвездия сверху и снизу (точки и тонкие линии, симметрично на 180°)
    for sgn in (1, -1):
        pts = [(rnd.uniform(-0.3, 0.3), sgn * rnd.uniform(0.43, 0.54)) for _ in range(6)]
        pts.sort()
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            L = math.hypot(x1 - x0, y1 - y0); box((x0 + x1) / 2, (y0 + y1) / 2, 0.002, L, 0.0012, 0.002, GOLD_D, math.atan2(y1 - y0, x1 - x0))
        for x, y in pts: ball(x, y, 0.003, 0.006, GOLD)
    # кольцо 1: эклиптика с тремя «планетами»
    ring(0.285, 0.0045, 0.006, GOLD, "ring1")
    for i in range(36):
        a = i * math.tau / 36; box(math.cos(a) * 0.272, math.sin(a) * 0.272, 0.006, 0.012, 0.002, 0.003, GOLD_D, a, "ring1")
    for a, r in ((0.4, 0.016), (2.5, 0.011), (4.3, 0.013)):
        ball(math.cos(a) * 0.285, math.sin(a) * 0.285, 0.012, r, GOLD, "ring1")
    # кольцо 2: решётка-«паук» с указателями
    ring(0.2, 0.004, 0.008, GOLD, "ring2")
    box(0, 0, 0.008, 0.4, 0.005, 0.004, GOLD, 0, "ring2")
    for a in (0.0, math.pi):
        tri = [(0.2 * math.cos(a), 0.2 * math.sin(a))]
        poly_prism([(math.cos(a) * 0.17, math.sin(a) * 0.17 + 0.012), (math.cos(a) * 0.235, math.sin(a) * 0.235), (math.cos(a) * 0.17, math.sin(a) * 0.17 - 0.012)], 0.006, GOLD, "ring2", 0.006)
    for a in (math.pi / 2, -math.pi / 2):
        star_r = 0.012
        ball(math.cos(a) * 0.2, math.sin(a) * 0.2, 0.012, star_r, GOLD, "ring2")
    # кольцо 3: малое, с одной бусиной
    ring(0.11, 0.0035, 0.01, GOLD, "ring3"); ball(0.11, 0, 0.014, 0.009, GOLD, "ring3")
    # центр: камень
    GEM = mat("gem", (0.5, 0.02, 0.03), 0.0, 0.05); GEM.node_tree.nodes["Principled BSDF"].inputs["Transmission Weight"].default_value = 0.6
    ball(0, 0, 0.012, 0.03, GEM); ring(0.034, 0.004, 0.01, GOLD)
    camera(); relief_lights()

elif THEME == "roots":
    VEL = bump(mat("velvet", (0.004, 0.018, 0.009), 0.0, 0.95), 260, 0.12)
    plane(VEL)
    # корни растут из центра наружу, ветвятся; зеркально слева-направо и сверху-вниз
    segs = []
    def grow(x, y, a, r, n, depth):
        pts = [(x, y)]
        for i in range(n):
            a += rnd.uniform(-0.22, 0.22); step = 0.016
            x += math.cos(a) * step; y += math.sin(a) * step
            if abs(x) > 0.38 or abs(y) > 0.555: break
            pts.append((x, y))
            if depth < 2 and i > 4 and rnd.random() < 0.08:
                grow(x, y, a + rnd.choice([-1, 1]) * rnd.uniform(0.5, 0.9), r * 0.6, int(n * 0.5), depth + 1)
        if len(pts) > 2: segs.append((pts, r, r * 0.25))
    for k in range(3):
        a = math.pi / 2 + (k - 1) * 0.55 + rnd.uniform(-0.05, 0.05)
        grow(0.0, 0.08, a, 0.009, 44, 0)
    seen = []
    for pts, r0, r1 in segs:
        for sx, sy in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
            if sx == -1 and all(abs(p[0]) < 1e-6 for p in pts): continue
            curve([(sx * x, sy * y) for x, y in pts], r0, r1, GOLD, "roots")
    # сердцевина: узел
    ring(0.075, 0.006, 0.004, GOLD, "roots"); ring(0.05, 0.003, 0.004, GOLD_D, "roots")
    ball(0, 0, 0.006, 0.018, GOLD, "roots")
    # листья-капли вдоль корней
    LEAF = GOLD_D
    for pts, r0, r1 in segs[::3]:
        if len(pts) < 6: continue
        x, y = pts[len(pts) // 2]
        for sx, sy in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
            bpy.ops.mesh.primitive_uv_sphere_add(radius=0.012, location=(sx * x + 0.01 * sx, sy * y, 0.004), segments=16, ring_count=8)
            o = bpy.context.object; o.scale = (1, 0.45, 0.25); o.rotation_euler.z = rnd.uniform(0, 3.14); bpy.ops.object.shade_smooth(); put(o, "roots", LEAF)
    camera(); relief_lights(120, 35)

elif THEME == "wave":
    # небо: тёмное, у горизонта красное зарево; солнце — большой красный диск
    SKY = mat("sky", (0, 0, 0), 0, 1); nt = SKY.node_tree; b = nt.nodes["Principled BSDF"]
    tc = nt.nodes.new("ShaderNodeTexCoord"); sp = nt.nodes.new("ShaderNodeSeparateXYZ"); nt.links.new(tc.outputs["Object"], sp.inputs[0])
    mr = nt.nodes.new("ShaderNodeMapRange"); mr.inputs["From Min"].default_value = -0.5; mr.inputs["From Max"].default_value = 0.5
    nt.links.new(sp.outputs["Y"], mr.inputs["Value"])
    cr = nt.nodes.new("ShaderNodeValToRGB"); e = cr.color_ramp.elements
    e[0].position = 0.3; e[0].color = (0.07, 0.006, 0.004, 1); e[1].position = 0.9; e[1].color = (0.003, 0.002, 0.002, 1)
    nt.links.new(mr.outputs["Result"], cr.inputs["Fac"]); nt.links.new(cr.outputs["Color"], b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value = 1.0
    plane(SKY, sx=W * 1.4)
    SUN = mat("sun", (0, 0, 0), 0, 1, (0.9, 0.04, 0.01), 0.55)
    bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=0.26, depth=0.004, location=(0, 0.14, 0.002)); put(bpy.context.object, "base", SUN)
    ring(0.29, 0.0025, 0.004, GOLD_D, loc=(0, 0.14)); ring(0.32, 0.0015, 0.004, GOLD_D, loc=(0, 0.14))
    # лучи-штрихи вокруг солнца
    for i in range(40):
        a = i * math.tau / 40; r = 0.36 + (0.02 if i % 2 else 0)
        box(math.cos(a) * r, 0.14 + math.sin(a) * r, 0.003, 0.05 if i % 2 else 0.08, 0.0018, 0.002, GOLD_D, a)
    # волны: 4 полосы, каждая — свой слой; гребни с завитками и пенной линией
    CREAM = mat("cream", (0.78, 0.7, 0.56), 0.0, 0.6)
    COLORS = [mat("w1", (0.32, 0.02, 0.015), 0, 0.55), mat("w2", (0.02, 0.012, 0.012), 0, 0.5),
              mat("w3", (0.45, 0.03, 0.02), 0, 0.5), mat("w4", (0.012, 0.008, 0.008), 0, 0.45)]
    X0, X1 = -W * 0.7, W * 0.7
    for k, (y0, A, P, ph) in enumerate(((-0.16, 0.085, 0.42, 0.3), (-0.29, 0.09, 0.5, 1.7), (-0.42, 0.095, 0.46, 3.1), (-0.55, 0.1, 0.55, 4.4))):
        cn = f"band{k + 1}"; z = 0.01 + k * 0.01
        top = []
        n = 220
        for i in range(n + 1):
            x = X0 + (X1 - X0) * i / n
            u = (x / P + ph / math.tau) % 1.0
            # гребень: пологий подъём, крутой обрыв
            yy = y0 + A * (math.sin(math.pi * u) ** 3 if u < 0.85 else math.sin(math.pi * 0.85) ** 3 * (1 - (u - 0.85) / 0.15) ** 2)
            top.append((x, yy))
        poly = top + [(X1, -H * 0.62), (X0, -H * 0.62)]
        poly_prism(poly[::-1] if False else poly, 0.006, COLORS[k], cn, z, 0.002)
        curve(top, 0.0045, 0.0045, CREAM, cn, z + 0.007)
        for j in (1, 2, 3, 4, 5):
            curve([(x, y - 0.018 * j) for x, y in top], 0.0018 - j * 0.0002, 0.0018 - j * 0.0002, CREAM if k % 2 else GOLD, cn, z + 0.0065)
        # завитки на гребнях
        for i in range(n + 1):
            x, y = top[i]; u = (x / P + ph / math.tau) % 1.0
            if abs(u - 0.62) < (X1 - X0) / n / P / 2:
                sp = [(x + 0.03 + 0.032 * (1 - t / 40) * math.cos(t * 0.33 + 1.2), y - 0.005 + 0.032 * (1 - t / 40) * math.sin(t * 0.33 + 1.2)) for t in range(40)]
                curve(sp, 0.0045, 0.0015, CREAM, cn, z + 0.008)
    camera(); relief_lights(110, 40)

elif THEME == "rose":
    WALL = bump(mat("wall", (0.02, 0.018, 0.017), 0.0, 0.95), 40, 0.25, ((0.012, 0.011, 0.01), (0.03, 0.027, 0.024)))
    plane(WALL)
    STONE = bump(mat("stone", (0.2, 0.18, 0.15), 0.0, 0.85), 90, 0.18, ((0.13, 0.12, 0.1), (0.26, 0.23, 0.19)))
    R = 0.34; cy = 0.0
    # стекло: 12 клиньев + внутренний круг, свечение изнутри
    pal = [(0.01, 0.04, 0.6), (0.6, 0.01, 0.01), (0.7, 0.35, 0.02), (0.02, 0.3, 0.08)]
    for i in range(12):
        a0, a1 = i * math.tau / 12, (i + 1) * math.tau / 12
        pts = [(0, cy)] + [(math.cos(a0 + (a1 - a0) * t / 16) * R, cy + math.sin(a0 + (a1 - a0) * t / 16) * R) for t in range(17)]
        col = pal[i % 4]; g = mat(f"glass{i}", (0, 0, 0), 0, 1, col, 0.9)
        nt = g.node_tree; bb = nt.nodes["Principled BSDF"]
        vn = nt.nodes.new("ShaderNodeTexVoronoi"); vn.inputs["Scale"].default_value = 60
        mx = nt.nodes.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.inputs["Factor"].default_value = 0.35
        mx.inputs[6].default_value = (*col, 1); mx.inputs[7].default_value = (col[0] * 0.4, col[1] * 0.4, col[2] * 0.4, 1)
        nt.links.new(vn.outputs["Distance"], mx.inputs["Factor"]); nt.links.new(mx.outputs[2], bb.inputs["Emission Color"])
        poly_prism(pts, 0.002, g, "glass", 0.0005, 0)
    # каменная обвязка: обод, спицы, лепестки-арки, центр
    for r, t in ((R + 0.02, 0.022), (R - 0.005, 0.01), (0.12, 0.012), (0.06, 0.008)):
        ring(r, t, 0.012, STONE, "stone", (0, cy))
    for i in range(12):
        a = i * math.tau / 12
        c, s = math.cos(a), math.sin(a)
        box(c * 0.245, cy + s * 0.245, 0.012, 0.25, 0.012, 0.02, STONE, a, "stone")
        am = a + math.pi / 12
        ring(0.072, 0.006, 0.013, STONE, "stone", (math.cos(am) * 0.27, cy + math.sin(am) * 0.27))
        ring(0.03, 0.005, 0.013, STONE, "stone", (math.cos(am) * 0.16, cy + math.sin(am) * 0.16))
    ball(0, cy, 0.016, 0.03, STONE, "stone")
    # сверху и снизу — круглые окошки-окулюсы
    for sy in (1, -1):
        y = sy * 0.47
        for k in range(8):
            a0, a1 = k * math.tau / 8, (k + 1) * math.tau / 8
            pts = [(0, y)] + [(math.cos(a0 + (a1 - a0) * t / 8) * 0.055, y + math.sin(a0 + (a1 - a0) * t / 8) * 0.055) for t in range(9)]
            g = mat(f"oc{sy}{k}", (0, 0, 0), 0, 1, pal[(k + (sy > 0)) % 4], 0.8); poly_prism(pts, 0.002, g, "glass", 0.0005, 0)
        ring(0.061, 0.01, 0.012, STONE, "stone", (0, y)); ring(0.022, 0.005, 0.013, STONE, "stone", (0, y))
        for k in range(4):
            a = k * math.pi / 4; box(0, y, 0.012, 0.11, 0.006, 0.016, STONE, a, "stone")
    camera(); relief_lights(70, 25)

# ── проходы ────────────────────────────────────────────
HIDE_IN_BASE = {"astro": {"ring1", "ring2", "ring3"}, "wave": {"band1", "band2", "band3", "band4"}}.get(THEME, set())
if PASS == "base":
    for n in HIDE_IN_BASE:
        for o in coll(n).objects: o.hide_render = True
else:
    sc.render.film_transparent = True
    occl = os.environ.get("OCCL", "")              # коллекции-заслоны: прозрачная «дыра» (holdout)
    HOLD = bpy.data.materials.new("hold"); HOLD.use_nodes = True; nt = HOLD.node_tree; nt.nodes.clear()
    h = nt.nodes.new("ShaderNodeHoldout"); o_ = nt.nodes.new("ShaderNodeOutputMaterial"); nt.links.new(h.outputs[0], o_.inputs[0])
    for name, c in COLS.items():
        for o in c.objects:
            if name == PASS: continue
            if name in occl.split(","):
                o.data.materials.clear(); o.data.materials.append(HOLD)
            else:
                o.hide_render = True

sc.render.filepath = os.path.join(OUT, f"{THEME}-{PASS}.png")
bpy.ops.render.render(write_still=True)
print("DONE", sc.render.filepath)
