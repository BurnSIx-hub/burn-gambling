"""blender -b -P props.py -- <out_dir> [имена через запятую] [samples] — предметы стола «Угадай, кто», свои, вид сверху.
1 единица = 100 точек экрана, рендер в 2 раза крупнее. Свет один, жёсткий, слева сверху: тени под предметами рисует CSS."""
import bpy, bmesh, sys, os, math, random
from mathutils import Vector, noise
argv = sys.argv[sys.argv.index("--") + 1:]
OUT = os.path.abspath(argv[0]); ONLY = argv[1].split(",") if len(argv) > 1 and argv[1] != "all" else None; SPP = int(argv[2]) if len(argv) > 2 else 96
def gpu_only():
    p = bpy.context.preferences.addons["cycles"].preferences
    p.compute_device_type = "HIP"; p.get_devices(); on = []
    for d in p.devices:
        d.use = (d.type == "HIP" and "9070" in d.name); on += [d.name] if d.use else []
    if not on: raise RuntimeError("no HIP RX 9070 XT - stop, no CPU fallback")
    sc = bpy.context.scene; sc.render.engine = "CYCLES"; sc.cycles.device = "GPU"
    sc.render.threads_mode = "FIXED"; sc.render.threads = 4
def reset():
    global sc, rnd
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; gpu_only(); rnd = random.Random(7)
    sc.cycles.samples = SPP; sc.cycles.use_denoising = True; sc.render.film_transparent = True
    sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"
    sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Medium High Contrast"
    w = bpy.data.worlds.new("W"); sc.world = w; w.use_nodes = True
    bg = w.node_tree.nodes["Background"]; bg.inputs[0].default_value = (.62, .7, .85, 1); bg.inputs[1].default_value = .55
    def sun(e, col, rot, ang):
        l = bpy.data.lights.new("s", "SUN"); l.energy = e; l.color = col; l.angle = math.radians(ang)
        o = bpy.data.objects.new("s", l); o.rotation_euler = rot; sc.collection.objects.link(o)
    sun(3.6, (1, .95, .86), (math.radians(-38), math.radians(-44), 0), 3)      # слева сверху
    sun(.5, (.6, .75, 1), (math.radians(40), math.radians(45), 0), 20)
def shoot(name, w, h, pad=0.0):
    cam = bpy.data.cameras.new("c"); cam.type = "ORTHO"; cam.ortho_scale = max(w, h) + pad * 2
    o = bpy.data.objects.new("c", cam); o.location = (0, 0, 20); sc.collection.objects.link(o); sc.camera = o
    sc.render.resolution_x = round((w + pad * 2) * 200); sc.render.resolution_y = round((h + pad * 2) * 200)
    sc.render.filepath = os.path.join(OUT, name + ".png"); bpy.ops.render.render(write_still=True); print("DONE", name, flush=True)

# ── материалы ────────────────────────────────────────────────
def mat(cols, metal=0.0, rough=.6, scale=3.0, stretch=(1, 1, 1), bump=.25, bscale=30.0, edge=None, spots=None, rvar=.2, coat=0.0, fold=0.0):
    """cols — от тёмного к светлому по шуму; edge — цвет стёртых рёбер; spots — (цвет, порог) пятна."""
    m = bpy.data.materials.new("m"); m.use_nodes = True; nt = m.node_tree; N, K = nt.nodes, nt.links; b = N["Principled BSDF"]
    b.inputs["Metallic"].default_value = metal; b.inputs["Coat Weight"].default_value = coat; b.inputs["Coat Roughness"].default_value = .22
    tc = N.new("ShaderNodeTexCoord"); mp = N.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = stretch
    mp.inputs["Location"].default_value = (rnd.random() * 9, rnd.random() * 9, 0); K.new(tc.outputs["Object"], mp.inputs[0])
    def nz(sc_, det=8, rgh=.6):
        n = N.new("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = sc_; n.inputs["Detail"].default_value = det; n.inputs["Roughness"].default_value = rgh; K.new(mp.outputs[0], n.inputs["Vector"]); return n
    def ramp(src, stops):
        r = N.new("ShaderNodeValToRGB"); e = r.color_ramp.elements
        while len(e) < len(stops): e.new(.5)
        for q, (p, c) in zip(e, stops): q.position = p; q.color = (*c, 1) if len(c) == 3 else c
        K.new(src, r.inputs[0]); return r
    def mix(f, a, c):
        x = N.new("ShaderNodeMix"); x.data_type = "RGBA"; K.new(f, x.inputs[0]); K.new(a, x.inputs[6]); x.inputs[7].default_value = (*c, 1); return x.outputs[2]
    n1 = nz(scale); L = len(cols); col = ramp(n1.outputs["Fac"], [(.3 + .4 * i / max(1, L - 1), c) for i, c in enumerate(cols)]).outputs[0]
    if spots:
        n2 = nz(scale * 2.3, 10, .7); col = mix(ramp(n2.outputs["Fac"], [(spots[1], (0, 0, 0)), (spots[1] + .06, (1, 1, 1))]).outputs[0], col, spots[0])
    if edge:
        g = N.new("ShaderNodeNewGeometry"); n3 = nz(9, 6, .7); a = N.new("ShaderNodeMath"); a.operation = "MULTIPLY_ADD"
        K.new(n3.outputs["Fac"], a.inputs[0]); a.inputs[1].default_value = .22; K.new(g.outputs["Pointiness"], a.inputs[2])
        col = mix(ramp(a.outputs[0], [(.63, (0, 0, 0)), (.68, (1, 1, 1))]).outputs[0], col, edge)
    K.new(col, b.inputs["Base Color"])
    n4 = nz(bscale, 9, .65); mr = N.new("ShaderNodeMapRange"); mr.inputs[3].default_value = max(.05, rough - rvar); mr.inputs[4].default_value = min(1, rough + rvar)
    K.new(n4.outputs["Fac"], mr.inputs[0]); K.new(mr.outputs[0], b.inputs["Roughness"])
    bm = N.new("ShaderNodeBump"); bm.inputs["Strength"].default_value = bump; bm.inputs["Distance"].default_value = .03; K.new(n4.outputs["Fac"], bm.inputs["Height"]); K.new(bm.outputs[0], b.inputs["Normal"])
    if fold:
        n5 = nz(.9, 2, .5); b2 = N.new("ShaderNodeBump"); b2.inputs["Strength"].default_value = 1; b2.inputs["Distance"].default_value = fold; K.new(n5.outputs["Fac"], b2.inputs["Height"]); K.new(b2.outputs[0], bm.inputs["Normal"])
    return m
bronze = lambda: mat([(.10, .06, .03), (.24, .15, .06), (.36, .24, .10)], 1, .48, 5, bump=.3, bscale=22, edge=(.62, .45, .2), spots=((.05, .06, .045), .62))
gold   = lambda: mat([(.26, .15, .045), (.50, .32, .10), (.62, .42, .15)], 1, .45, 4, bump=.35, bscale=18, edge=(.72, .50, .20), spots=((.10, .055, .025), .6))
wood   = lambda st=(1, 9, 1): mat([(.028, .013, .007), (.085, .038, .018), (.15, .072, .033)], 0, .62, 1.6, st, .55, 7, edge=(.24, .13, .065))
paper  = lambda: mat([(.36, .22, .095), (.50, .33, .155), (.60, .42, .215)], 0, .95, 1.7, bump=.35, bscale=14, spots=((.27, .15, .06), .62), rvar=.05, fold=.35)

# ── формы ────────────────────────────────────────────────────
def outline(w, h, r, step=.03, jit=0.0, jf=6.0, seed=0.0):
    """Точки скруглённого прямоугольника против часовой, с рваным краем."""
    pts = []; r = max(r, .001); hw, hh = w / 2, h / 2
    def seg(a, b):
        n = max(1, int((Vector(b) - Vector(a)).length / step))
        for i in range(n): pts.append(Vector(a).lerp(Vector(b), i / n))
    def arc(cx, cy, a0):
        n = max(4, int(r * 1.57 / step))
        for i in range(n): a = math.radians(a0 + 90 * i / n); pts.append(Vector((cx + r * math.cos(a), cy + r * math.sin(a))))
    arc(hw - r, hh - r, 0); seg((hw - r, hh), (-hw + r, hh)); arc(-hw + r, hh - r, 90); seg((-hw, hh - r), (-hw, -hh + r))
    arc(-hw + r, -hh + r, 180); seg((-hw + r, -hh), (hw - r, -hh)); arc(hw - r, -hh + r, 270); seg((hw, -hh + r), (hw, hh - r))
    if jit:
        out = []
        for p in pts:
            d = p.normalized(); k = noise.noise(Vector((p.x * jf + seed, p.y * jf, seed))) + .5 * noise.noise(Vector((p.x * jf * 3, p.y * jf * 3 + seed, 1)))
            out.append(p - d * jit * (k + .6))
        pts = out
    return pts
def mesh(verts, faces, m, smooth=True):
    me = bpy.data.meshes.new("o"); me.from_pydata(verts, [], faces); me.update(); o = bpy.data.objects.new("o", me); sc.collection.objects.link(o)
    me.materials.append(m)
    for p in me.polygons: p.use_smooth = smooth
    return o
def slab(w, h, r, z, t, m, bev=.02, jit=0.0, jf=6.0, dome=0.0, at=(0, 0), seed=0.0, rot=0.0, wave=0.0):
    """Плита: верх — сетка внутрь к середине, чтобы её можно было выгнуть и потрепать."""
    P = outline(w, h, r, .03, jit, jf, seed); n = len(P); V, F = [], []; rings = []
    lo = min(w, h) / 2; ins = [(0, 0), (0, t - bev), (bev * .3, t - bev * .3), (bev, t)] + [(bev + (lo * .96 - bev) * k / 10, t) for k in range(1, 11)]
    c, s = math.cos(rot), math.sin(rot)
    for d, zz in ins:
        fx, fy = max(0, (w / 2 - d) / (w / 2)), max(0, (h / 2 - d) / (h / 2)); ring = []
        for p in P:
            x, y = p.x * fx, p.y * fy; k = 1 - (1 - min(1, d / lo)) ** 2
            zv = z + zz + (dome * k if zz >= t - 1e-6 else 0) + (wave * noise.noise(Vector((x * 1.1 + seed, y * 1.1, seed))) if wave else 0)
            ring.append(len(V)); V.append((at[0] + x * c - y * s, at[1] + x * s + y * c, zv))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(n): j = (i + 1) % n; F.append((a[i], a[j], b[j], b[i]))
    F.append(tuple(rings[-1])); return mesh(V, F, m)
def moulding(w, h, r, prof, m, fn=None, step=.02):
    """Багет: профиль [(отступ внутрь, высота)] вдоль прямоугольника; fn(вдоль, поперёк 0..1, z, сторона) — резьба."""
    P = outline(w, h, r, step); n = len(P); V, F, rings = [], [], []; L = [0]
    for i in range(1, n): L.append(L[-1] + (P[i] - P[i - 1]).length)
    D = prof[-1][0]
    for d, z in prof:
        fx, fy = (w / 2 - d) / (w / 2), (h / 2 - d) / (h / 2); ring = []
        for i, p in enumerate(P):
            x, y = p.x * fx, p.y * fy; side = abs(p.x) / (w / 2) > abs(p.y) / (h / 2); along = p.y if side else p.x
            ring.append(len(V)); V.append((x, y, z + (fn(along, d / D, z, side) if fn else 0)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(n): j = (i + 1) % n; F.append((a[i], a[j], b[j], b[i]))
    return mesh(V, F, m)
def ball(x, y, z, r, m, sz=1.0, seg=24):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=(x, y, z), segments=seg, ring_count=seg // 2); o = bpy.context.object; o.scale.z = sz
    o.data.materials.append(m); bpy.ops.object.shade_smooth(); return o
def rod(a, b, r, m, seg=32):
    a, b = Vector(a), Vector(b); bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=(b - a).length, location=(a + b) / 2, vertices=seg)
    o = bpy.context.object; o.rotation_euler = (b - a).to_track_quat("Z", "Y").to_euler(); bv = o.modifiers.new("b", "BEVEL"); bv.width = r * .25; bv.segments = 3
    o.data.materials.append(m); bpy.ops.object.shade_smooth(); return o
def leaf(x, y, z, l, w, ang, m, curl=.05):
    """Резной лист: выгнутая пластина с прожилкой."""
    V, F, A, B = [], [], 14, 8; c, s = math.cos(ang), math.sin(ang)
    for i in range(A + 1):
        t = i / A; ww = w * math.sin(math.pi * min(1, t * .92 + .06)) ** .8 * (1 + .16 * math.sin(t * 24))
        for j in range(B + 1):
            u = j / B * 2 - 1; lx, ly = t * l, u * ww / 2; zz = curl * (1 - u * u) * math.sin(math.pi * t) ** .6 + curl * .9 * (abs(u) ** .5 - 1) * .5 + curl * .5 * t
            V.append((x + lx * c - ly * s, y + lx * s + ly * c, z + zz))
    for i in range(A):
        for j in range(B): a = i * (B + 1) + j; F.append((a, a + B + 1, a + B + 2, a + 1))
    return mesh(V, F, m)

# ── предметы ─────────────────────────────────────────────────
ENAMEL = { "yes": [(.012, .05, .022), (.03, .115, .045), (.055, .175, .075)], "near": [(.16, .075, .010), (.33, .165, .022), (.45, .24, .04)], "no": [(.055, .010, .010), (.13, .020, .017), (.20, .038, .030)] }
def tile(kind):
    reset(); w, h = 1.5, .8
    slab(w, h, .10, 0, .12, bronze(), .035, jit=.008)
    moulding(w - .03, h - .03, .09, [(0, .10), (.012, .15), (.035, .165), (.058, .15), (.07, .10)], bronze())
    slab(w - .15, h - .15, .05, .09, .035, mat(ENAMEL[kind], 0, .34, 2.6, bump=.16, bscale=9, edge=(.30, .22, .15), spots=(ENAMEL[kind][0], .60), rvar=.14, coat=.35), .02, jit=.010, jf=11, dome=.018)
    shoot(f"tile-{kind}", w, h, .02)
def bead(kind):
    reset(); r = .13
    bpy.ops.mesh.primitive_torus_add(major_radius=.125, minor_radius=.028, location=(0, 0, .03), major_segments=64); bpy.context.object.data.materials.append(bronze()); bpy.ops.object.shade_smooth()
    cc = [tuple(min(1, v * 1.7) for v in c) for c in ENAMEL[kind]]; ball(0, 0, .02, .115, mat(cc, 0, .25, 6, bump=.1, bscale=12, coat=.6, rvar=.1), .55)
    shoot(f"bead-{kind}", .32, .32)
def plaque():
    reset(); w, h = 2.4, .7; br = gold()
    slab(w, h, .05, 0, .07, br, .025, jit=.008)
    moulding(w - .12, h - .12, .05, [(0, .066), (.008, .052), (.018, .052), (.026, .066)], br)
    slab(w - .20, h - .20, .03, .05, .022, mat([(.07, .045, .022), (.13, .085, .04), (.19, .13, .06)], 1, .62, 3, (1, 5, 1), .25, 26, spots=((.03, .03, .022), .62)), .004)
    for sx in (-1, 1):
        for sy in (-1, 1): ball(sx * (w / 2 - .055), sy * (h / 2 - .055), .07, .026, bronze(), .6)
    shoot("plaque", w, h, .02)
def rim():
    """Борт стола: брус с латунными углами."""
    reset(); w, h = 6, 4.4
    P = [(0, .05), (.03, .14), (.10, .19), (.24, .20), (.33, .17), (.37, .11), (.40, .10), (.42, .02)]
    for side in (0, 1):
        m = wood((.35, 7, 1) if side == 0 else (7, .35, 1)); o = moulding(w, h, .05, P, m, lambda a, d, z, s: .010 * noise.noise(Vector((a * 1.3, d * 3, 3 + s))))
        bm = bmesh.new(); bm.from_mesh(o.data)
        dead = [f for f in bm.faces if (abs(f.calc_center_median().x) > w / 2 - h / 2 + abs(f.calc_center_median().y)) != bool(side)]
        bmesh.ops.delete(bm, geom=dead, context="FACES"); bm.to_mesh(o.data); bm.free()
    br = gold()
    moulding(w - .76, h - .76, .03, [(0, .10), (.01, .135), (.03, .14), (.045, .125), (.055, .06)], br)
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = sx * w / 2, sy * h / 2
            V = [(0, 0), (.78, 0), (.70, .12), (.60, .20), (.50, .22), (.47, .30), (.38, .38), (.30, .47), (.22, .50), (.20, .60), (.12, .70), (0, .78)]
            t = .225; vs = [(x - sx * a, y - sy * b, zz) for zz in (.02, t - .012) for a, b in V]; k = len(V)
            vs += [(x - sx * (a * .97 + .008), y - sy * (b * .97 + .008), t) for a, b in V]
            fs = [tuple(range(2 * k, 3 * k))] + [(i + l * k, (i + 1) % k + l * k, (i + 1) % k + (l + 1) * k, i + (l + 1) * k) for l in (0, 1) for i in range(k)]
            o = mesh(vs, fs, br, False)
            for a, b in ((.10, .10), (.62, .07), (.07, .62)): ball(x - sx * a, y - sy * b, t, .035, bronze(), .7)
            leaf(x - sx * .14, y - sy * .14, t - .004, .34, .15, math.atan2(-sy, -sx), br, .035)
            leaf(x - sx * .16, y - sy * .10, t - .004, .30, .09, math.atan2(-sy * .15, -sx), br, .025); leaf(x - sx * .10, y - sy * .16, t - .004, .30, .09, math.atan2(-sy, -sx * .15), br, .025)
    shoot("rim", w, h)
def frame():
    """Картинная рама: резной багет, стёртое золото; середина пустая."""
    reset(); S = 4.6; g = gold()
    def carve(a, d, z, s):
        if .18 < d < .66:
            u = (d - .18) / .48; return .055 * abs(math.sin(a * 9 + (u - .5) * 2.4)) ** .7 * math.sin(math.pi * u) + .012 * noise.noise(Vector((a * 5, d * 5, 2)))
        return .012 * noise.noise(Vector((a * 3, d * 4, 7)))
    moulding(S, S, .02, [(0, .02), (.01, .16), (.04, .22), (.08, .22), (.11, .17)] + [(.12 + .30 * i / 14, .17 + .07 * math.sin(math.pi * i / 14)) for i in range(15)] + [(.44, .13), (.47, .10), (.52, .10), (.54, .13), (.57, .13), (.60, .05), (.60, 0)], g, carve, .012)
    for side in range(4):
        n = 46
        for i in range(n + 1):
            p = -S / 2 + .495 + (S - .99) * i / n; x, y = [(p, S / 2 - .495), (p, -S / 2 + .495), (S / 2 - .495, p), (-S / 2 + .495, p)][side]; ball(x, y, .115, .027, g, .8, 12)
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = sx * (S / 2 - .30), sy * (S / 2 - .30); base = math.atan2(sy, sx)
            for k, (da, l, w) in enumerate([(math.pi, .40, .20), (math.pi - .7, .52, .20), (math.pi + .7, .52, .20), (0, .30, .18), (.9, .30, .15), (-.9, .30, .15)]): leaf(x, y, .24, l, w, base + da, g, .10)
            ball(x, y, .30, .085, g, .8)
    for ang, (x, y) in {0: (0, S / 2 - .27), 1: (0, -S / 2 + .27), 2: (S / 2 - .27, 0), 3: (-S / 2 + .27, 0)}.items():
        h = ang < 2
        for sg in (-1, 1):
            for q in (0, .45, -.45): leaf(x, y, .24, .46 - abs(q) * .2, .15, (0 if sg > 0 else math.pi) + (0 if h else math.pi / 2) + q, g, .08)
        ball(x, y, .28, .07, g, .8)
    shoot("frame", S, S, .04)
def bezel():
    reset(); S = 1.3; g = gold()
    moulding(S, S, .12, [(0, .02), (.012, .10), (.04, .14), (.07, .14), (.10, .10), (.12, .11), (.14, .10), (.155, .02)], g, lambda a, d, z, s: .012 * math.sin(a * 42) if .25 < d < .6 else 0, .008)
    for sx in (-1, 1):
        for sy in (-1, 1): ball(sx * (S / 2 - .075), sy * (S / 2 - .075), .12, .07, bronze(), .7)
    shoot("bezel", S, S, .02)
def medal():
    """Кольцо для портрета."""
    reset(); g = gold()
    for R, r, z in ((.60, .055, .05), (.52, .022, .07)):
        bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, location=(0, 0, z), major_segments=160, minor_segments=20); bpy.context.object.data.materials.append(g); bpy.ops.object.shade_smooth()
    for i in range(48): a = i * math.pi / 24; ball(.565 * math.cos(a), .565 * math.sin(a), .085, .018, g, 1, 12)
    for i in range(4):
        a = math.pi / 4 + i * math.pi / 2; ball(.60 * math.cos(a), .60 * math.sin(a), .07, .06, bronze(), .7)
    shoot("medal", 1.36, 1.36)
def note():
    """Лист пергамента: тянется, края рваные."""
    reset(); w, h = 4.0, 2.6; slab(w, h, .04, 0, .03, paper(), .015, jit=.055, jf=3.2); shoot("paper", w, h, .02)
def strip():
    reset(); w, h = 6.0, .62; slab(w, h, .03, 0, .03, paper(), .012, jit=.035, jf=4, seed=4); shoot("strip", w, h, .02)
def envelope():
    reset(); w, h = 2.5, .92; p = paper()
    slab(w, h, .03, 0, .03, p, .012, jit=.018, jf=3)
    def flap(pts, z): 
        k = len(pts); mesh([(x, y, z) for x, y in pts] + [(x, y, z - .03) for x, y in pts], [tuple(range(k))] + [(i, (i + 1) % k, (i + 1) % k + k, i + k) for i in range(k)], p, False)
    a, b = w / 2 - .015, h / 2 - .015
    flap([(-a, -b), (a, -b), (.16, .02), (-.16, .02)][::1], .055); flap([(a, b), (-a, b), (-.20, -.06), (0, -.13), (.20, -.06)], .085)
    shoot("envelope", w, h, .02)
def seal():
    reset(); n, R = 160, .40; wax = mat([(.10, .008, .010), (.19, .016, .016), (.27, .03, .025)], 0, .42, 5, bump=.18, bscale=9, rvar=.12, edge=(.42, .09, .07), coat=.2); V, F, rings = [], [], []
    prof = [(1, 0), (1.0, .05), (.97, .085), (.90, .10), (.83, .095), (.76, .06), (.72, .05), (.3, .052), (.02, .052)]
    for q, z in prof:
        ring = []
        for i in range(n):
            a = i * 2 * math.pi / n; k = 1 + (.09 * noise.noise(Vector((math.cos(a) * 1.7, math.sin(a) * 1.7, 3))) + .035 * noise.noise(Vector((math.cos(a) * 5, math.sin(a) * 5, 9)))) * max(0, (q - .7) / .3)
            ring.append(len(V)); V.append((R * q * k * math.cos(a), R * q * k * math.sin(a), z + .015 * noise.noise(Vector((q * 3 * math.cos(a), q * 3 * math.sin(a), 5)))))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(n): j = (i + 1) % n; F.append((a[i], a[j], b[j], b[i]))
    mesh(V, F + [tuple(rings[-1])], wax)
    for i in range(28): a = i * math.pi / 14; ball(R * .66 * math.cos(a), R * .66 * math.sin(a), .052, .014, wax, 1, 10)
    shoot("seal", .9, .9)
def scroll():
    """Свиток: валики сверху и снизу, середина тянется."""
    reset(); w, h = 6.4, 3.0; p = paper(); bpy.data.lights["s"].angle = math.radians(35); wd = wood((9, 1, 1)); br = gold()
    slab(w - .5, h - .3, .02, 0, .02, p, .01, jit=.03, jf=2.6)
    for sy in (-1, 1):
        y = sy * (h / 2 - .17); rod((-w / 2 + .24, y, .13), (w / 2 - .24, y, .13), .13, p)
        rod((-w / 2 + .20, y + sy * -.01, .15), (w / 2 - .20, y, .15), .085, p)
        for sx in (-1, 1):
            rod((sx * (w / 2 - .25), y, .13), (sx * (w / 2 - .10), y, .13), .075, wd); ball(sx * (w / 2 - .065), y, .13, .065, br); rod((sx * (w / 2 - .27), y, .13), (sx * (w / 2 - .225), y, .13), .145, br)
    shoot("scroll", w, h, .02)
def leather():
    reset(); w, h = 2.8, 1.1; m = mat([(.030, .014, .008), (.062, .028, .015), (.10, .05, .027)], 0, .68, 2.2, bump=.7, bscale=34, edge=(.20, .11, .06), rvar=.14)
    slab(w, h, .09, 0, .06, m, .03, jit=.012, jf=4, dome=.02); th = mat([(.36, .25, .12), (.52, .38, .2)], 0, .9)
    for x0, y0, x1, y1 in ((-w / 2 + .12, h / 2 - .075, w / 2 - .12, h / 2 - .075), (-w / 2 + .12, -h / 2 + .075, w / 2 - .12, -h / 2 + .075), (-w / 2 + .075, -h / 2 + .12, -w / 2 + .075, h / 2 - .12), (w / 2 - .075, -h / 2 + .12, w / 2 - .075, h / 2 - .12)):
        L = math.hypot(x1 - x0, y1 - y0); n = round(L / .085)
        for i in range(n): a, b = (i + .18) / n, (i + .78) / n; rod((x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, .068), (x0 + (x1 - x0) * b, y0 + (y1 - y0) * b, .068), .012, th, 8)
    shoot("leather", w, h, .02)
def button():
    reset(); w, h = 1.9, .46; slab(w, h, .07, 0, .10, wood((.5, 8, 1)), .035, jit=.006); moulding(w - .01, h - .01, .07, [(0, .06), (.01, .115), (.03, .125), (.05, .115), (.06, .06)], gold()); shoot("button", w, h, .02)
def quill():
    reset(); w, h = 1.7, 2.6; ink = mat([(.012, .012, .016), (.03, .03, .04)], 0, .3, coat=.4); gl = mat([(.02, .03, .032), (.05, .07, .07)], .2, .3, 3, coat=.6, edge=(.2, .25, .24)); f = mat([(.36, .33, .29), (.62, .58, .5), (.78, .74, .66)], 0, .85, 2, (30, 2, 1), .5, 8)
    cx, cy = -.32, -.78
    for R, r, z in ((.34, .10, .10), (.20, .06, .26)):
        bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, location=(cx, cy, z), major_segments=80); bpy.context.object.data.materials.append(gl); bpy.ops.object.shade_smooth()
    rod((cx, cy, 0), (cx, cy, .22), .33, gl); rod((cx, cy, .2), (cx, cy, .27), .18, ink)
    V, F, A, B = [], [], 90, 10; a0, a1 = Vector((cx + .02, cy + .04, .30)), Vector((.55, 1.12, .5))
    def spine(t): p = a0.lerp(a1, t); p.x += .20 * math.sin(math.pi * t) * -1; return p
    for side in (-1, 1):
        base = len(V)
        for i in range(A + 1):
            t = .16 + .84 * i / A; p = spine(t); q = (spine(min(1, t + .01)) - spine(t - .01)).normalized(); nrm = Vector((-q.y, q.x, 0)); ww = (.24 if side > 0 else .15) * math.sin(math.pi * min(1, (t - .14) / .88)) ** .55
            gap = 1 - .30 * max(0, noise.noise(Vector((t * 13, side * 3, 1)))) - .10 * rnd.random()
            for j in range(B + 1): u = j / B; v = p + nrm * side * ww * u * gap + q * .16 * u; V.append((v.x, v.y, v.z + .05 * math.sin(u * 2.4)))
        for i in range(A):
            for j in range(B): a = base + i * (B + 1) + j; F.append((a, a + B + 1, a + B + 2, a + 1))
    mesh(V, F, f); sh = mat([(.6, .5, .33), (.75, .66, .48)], 0, .5)
    for i in range(40): p, q = spine(i / 40), spine((i + 1) / 40); rod(p, q, .024 * (1 - .75 * i / 40), sh, 10)
    shoot("quill", w, h, .02)
def lens():
    reset(); g = gold(); R = .62; cx, cy = -.38, .42
    for r0, r1, z in ((R, .065, .08), (R - .07, .025, .11)):
        bpy.ops.mesh.primitive_torus_add(major_radius=r0, minor_radius=r1, location=(cx, cy, z), major_segments=120); bpy.context.object.data.materials.append(g); bpy.ops.object.shade_smooth()
    d = Vector((.72, -.69, 0)).normalized(); p = lambda k: (cx + d.x * k, cy + d.y * k, .09)
    rod(p(R + .03), p(R + .22), .055, g); rod(p(R + .20), p(R + 1.0), .095, wood((3, 3, 1))); rod(p(R + .98), p(R + 1.05), .105, g); rod(p(R + .20), p(R + .26), .105, g)
    shoot("lens", 2.3, 2.3)
JOBS = {**{f"tile-{k}": (lambda k=k: tile(k)) for k in ENAMEL}, **{f"bead-{k}": (lambda k=k: bead(k)) for k in ENAMEL}, "plaque": plaque, "rim": rim, "frame": frame, "bezel": bezel, "medal": medal, "paper": note, "strip": strip, "envelope": envelope, "seal": seal, "scroll": scroll, "leather": leather, "button": button, "quill": quill, "lens": lens}
for k, f in JOBS.items():
    if ONLY and k not in ONLY: continue
    try: f()
    except Exception as e: import traceback; traceback.print_exc(); print("FAIL", k, e, flush=True)
