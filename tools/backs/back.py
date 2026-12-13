"""blender -b -P back.py -- <out_dir> <theme> [samples]  — рубашка карты 720x1280, своя, без чужих картинок.
Темы: eclipse (золотое затмение рельефом), tide (луна над ночным морем)."""
import bpy, sys, os, math, random
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
OUT, THEME = argv[0], argv[1]
SPP = int(argv[2]) if len(argv) > 2 else 128
os.makedirs(OUT, exist_ok=True)
W, H = 0.9, 1.26         # карта в метрах (5:7, как за столом)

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
sc.render.resolution_x, sc.render.resolution_y = 720, 1008
sc.render.film_transparent = False
sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Medium High Contrast"
world = bpy.data.worlds.new("W"); sc.world = world; world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0, 0, 0, 1)

def mat(name, col, metal=0.0, rough=0.5, emit=None, estr=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1)
    b.inputs["Metallic"].default_value = metal; b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1); b.inputs["Emission Strength"].default_value = estr
    return m

GOLD = mat("gold", (0.83, 0.62, 0.28), 1.0, 0.28)
GOLD_D = mat("gold_dim", (0.55, 0.38, 0.16), 1.0, 0.4)
INK = mat("ink", (0.012, 0.011, 0.014), 0.0, 0.6)

def link(o, m=None):
    if m: o.data.materials.append(m)
    return o

def box(x, y, z, sx, sy, sz, m, rz=0.0):
    bpy.ops.mesh.primitive_cube_add(location=(x, y, z), rotation=(0, 0, rz))
    o = bpy.context.object; o.scale = (sx / 2, sy / 2, sz / 2)
    bv = o.modifiers.new("b", "BEVEL"); bv.width = min(sx, sy, sz) * 0.3; bv.segments = 2
    return link(o, m)

def ring(r, t, z, m, minor_seg=12):
    bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=t, location=(0, 0, z), major_segments=160, minor_segments=minor_seg)
    o = bpy.context.object; o.scale.z = 0.5
    bpy.ops.object.shade_smooth(); return link(o, m)

def frame(inset, t, z=0.004, m=None):
    """Рамка из четырёх брусков + уголки-ромбы"""
    m = m or GOLD; w, h = W - 2 * inset, H - 2 * inset
    box(0, h / 2, z, w + t, t, t * 0.6, m); box(0, -h / 2, z, w + t, t, t * 0.6, m)
    box(w / 2, 0, z, t, h + t, t * 0.6, m); box(-w / 2, 0, z, t, h + t, t * 0.6, m)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box(sx * w / 2, sy * h / 2, z + 0.002, t * 3, t * 3, t * 0.8, m, math.pi / 4)

def camera():
    bpy.ops.object.camera_add(location=(0, 0, 3)); c = bpy.context.object
    c.data.type = "ORTHO"; c.data.ortho_scale = H; sc.camera = c
    sc.render.pixel_aspect_x = 1

def area(loc, energy, size, col=(1, 0.95, 0.88), rot=(0, 0, 0)):
    bpy.ops.object.light_add(type="AREA", location=loc, rotation=rot)
    l = bpy.context.object; l.data.energy = energy; l.data.size = size; l.data.color = col
    return l

def aim(o, tgt=(0, 0, 0)):
    d = Vector(tgt) - o.location; o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

def card_base(m):
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0)); p = bpy.context.object
    p.scale = (W, H, 1); return link(p, m)

rnd = random.Random(7)
PASS = os.environ.get("PASS", "full"); STARS = []

def star(x, y, r, m=None):
    """плоская четырёхлучевая звезда с фаской"""
    import bmesh
    me = bpy.data.meshes.new("star"); bm = bmesh.new(); vs = []
    for k in range(8):
        a = k * math.pi / 4; rr = r if k % 2 == 0 else r * 0.22
        vs.append(bm.verts.new((math.cos(a + math.pi / 2) * rr, math.sin(a + math.pi / 2) * rr, 0)))
    f = bm.faces.new(vs); ex = bmesh.ops.extrude_face_region(bm, geom=[f])
    for v in [e for e in ex["geom"] if isinstance(e, bmesh.types.BMVert)]: v.co.z = r * 0.12
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new("star", me); sc.collection.objects.link(o); o.location = (x, y, 0.001)
    bv = o.modifiers.new("b", "BEVEL"); bv.width = r * 0.05; bv.segments = 2
    return link(o, m or GOLD)

if THEME == "eclipse":
    # чёрный бумажный фон с лёгкой фактурой
    base = mat("paper", (0.0012, 0.001, 0.0016), 0.0, 0.95)
    nt = base.node_tree; b = nt.nodes["Principled BSDF"]
    nz = nt.nodes.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 180
    bm = nt.nodes.new("ShaderNodeBump"); bm.inputs["Strength"].default_value = 0.08
    nt.links.new(nz.outputs["Fac"], bm.inputs["Height"]); nt.links.new(bm.outputs["Normal"], b.inputs["Normal"])
    card_base(base)
    frame(0.035, 0.008); frame(0.06, 0.003, m=GOLD_D)
    # корона: красное свечение кольцом
    CORONA = mat("corona", (0, 0, 0), 0, 1, (1.0, 0.06, 0.02), 1.4)
    nt = CORONA.node_tree; cb = nt.nodes["Principled BSDF"]
    tc = nt.nodes.new("ShaderNodeTexCoord"); gr = nt.nodes.new("ShaderNodeTexGradient"); gr.gradient_type = "SPHERICAL"
    mp = nt.nodes.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = (3.2, 3.2, 3.2)
    cr = nt.nodes.new("ShaderNodeValToRGB"); e = cr.color_ramp.elements
    e[0].position = 0.0; e[0].color = (0, 0, 0, 1); e[1].position = 0.36; e[1].color = (1, 0.1, 0.03, 1); cr.color_ramp.interpolation = "EASE"
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"]); nt.links.new(mp.outputs["Vector"], gr.inputs["Vector"])
    nt.links.new(gr.outputs["Fac"], cr.inputs["Fac"]); nt.links.new(cr.outputs["Color"], cb.inputs["Emission Color"])
    bpy.ops.mesh.primitive_circle_add(vertices=128, radius=0.31, fill_type="NGON", location=(0, 0, 0.001))
    cor = link(bpy.context.object, CORONA)
    # затмение: чёрный диск, золотое кольцо, второе тонкое кольцо
    bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=0.205, depth=0.01, location=(0, 0, 0.006)); link(bpy.context.object, INK)
    ring(0.21, 0.007, 0.008, GOLD); ring(0.275, 0.0025, 0.004, GOLD); ring(0.31, 0.0018, 0.004, GOLD_D)
    # лучи: длинные вверх-вниз (симметрия на 180°), короткие по кругу
    for i in range(48):
        a = i * math.tau / 48; L = 0.06 if i % 2 else 0.1
        if i in (12, 36): L = 0.12
        elif i in (0, 24): L = 0.1
        r0 = 0.32; rc = r0 + L / 2
        box(math.cos(a) * rc, math.sin(a) * rc, 0.004, L, 0.0035 if L < 0.15 else 0.006, 0.004, GOLD, a)
    # звёзды-ромбы и точки
    for i in range(58):
        x, y = rnd.uniform(-0.38, 0.38), rnd.uniform(-0.55, 0.55)
        if math.hypot(x, y) < 0.36 or abs(x) < 0.012: continue
        s = rnd.choice([0.004, 0.004, 0.005, 0.016])
        for xx, yy in ((x, y), (-x, -y)):
            if s > 0.01:
                star(xx, yy, s * 1.6); STARS.append((xx, yy, s * 1.6))
            else:
                bpy.ops.mesh.primitive_uv_sphere_add(radius=s / 2, location=(xx, yy, 0.003), segments=12, ring_count=8); link(bpy.context.object, GOLD)
    # полумесяцы на концах длинной оси
    for sy in (-1, 1):
        ring(0.028, 0.003, 0.004, GOLD).location = (0, sy * 0.5, 0.004)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.008, location=(0, sy * 0.5, 0.006)); link(bpy.context.object, GOLD)
    camera()
    k = area((-1.2, 1.6, 0.9), 140, 0.8); aim(k)
    f = area((1.4, -0.8, 1.0), 40, 1.2, (0.85, 0.9, 1.0)); aim(f)

elif THEME == "frame":
    sc.render.film_transparent = True
    frame(0.035, 0.008); frame(0.06, 0.003, m=GOLD_D)
    camera()
    k = area((-1.2, 1.6, 0.9), 140, 0.8); aim(k)
    f = area((1.4, -0.8, 1.0), 40, 1.2, (0.85, 0.9, 1.0)); aim(f)

elif THEME == "tide":
    base = mat("sky", (0, 0, 0), 0, 1); nt = base.node_tree; b = nt.nodes["Principled BSDF"]
    # небо: вертикальный градиент тёмно-синего в эмиссию
    tc = nt.nodes.new("ShaderNodeTexCoord"); sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    cr = nt.nodes.new("ShaderNodeValToRGB"); el = cr.color_ramp
    el.elements[0].position = 0.3; el.elements[0].color = (0.006, 0.01, 0.022, 1)
    el.elements[1].position = 1.0; el.elements[1].color = (0.03, 0.05, 0.1, 1)
    nt.links.new(tc.outputs["Object"], sep.inputs[0])
    mp = nt.nodes.new("ShaderNodeMapRange"); mp.inputs["From Min"].default_value = -0.5; mp.inputs["From Max"].default_value = 0.5
    nt.links.new(sep.outputs["Y"], mp.inputs["Value"]); nt.links.new(mp.outputs["Result"], cr.inputs["Fac"])
    nt.links.new(cr.outputs["Color"], b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value = 1.0
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    sky = card_base(base); sky.location.z = -0.6; sky.scale = (W * 1.6, H * 1.6, 1)
    # море: плоскость с модификатором Ocean, вид сбоку-сверху
    bpy.ops.mesh.primitive_plane_add(size=2, location=(0, 0, 0))
    sea = bpy.context.object
    oc = sea.modifiers.new("ocean", "OCEAN"); oc.geometry_mode = "GENERATE"; oc.size = 1.0; oc.spatial_size = 40
    oc.resolution = 16; oc.wave_scale = 0.9; oc.choppiness = 1.0; oc.wind_velocity = 9; oc.time = float(os.environ.get("SEA_T", "3.0")); oc.repeat_x = 4; oc.repeat_y = 6
    WATER = mat("water", (0.01, 0.025, 0.04), 0.0, 0.12)
    WATER.node_tree.nodes["Principled BSDF"].inputs["Specular IOR Level"].default_value = 0.9
    link(sea, WATER); bpy.ops.object.shade_smooth()
    sea.location = (-80, -10, 0)
    # луна
    MOON = mat("moon", (0, 0, 0), 0, 1, (1.0, 0.86, 0.6), 1.3)
    nt = MOON.node_tree; mb = nt.nodes["Principled BSDF"]
    nz = nt.nodes.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 3.5; nz.inputs["Detail"].default_value = 6
    cr = nt.nodes.new("ShaderNodeValToRGB"); cr.color_ramp.elements[0].color = (0.55, 0.42, 0.26, 1); cr.color_ramp.elements[1].color = (1, 0.9, 0.66, 1)
    nt.links.new(nz.outputs["Fac"], cr.inputs["Fac"]); nt.links.new(cr.outputs["Color"], mb.inputs["Emission Color"])
    bpy.ops.mesh.primitive_uv_sphere_add(radius=7.5, location=(0, 120, 26), segments=64, ring_count=32); moon = link(bpy.context.object, MOON)
    bpy.ops.object.shade_smooth()
    bpy.ops.object.light_add(type="SUN", rotation=(math.radians(-80), 0, 0)); s = bpy.context.object
    s.data.energy = 3.0; s.data.color = (1, 0.86, 0.6); s.data.angle = math.radians(5)
    aim(s, (0, -120, -30)); s.rotation_euler = (Vector((0, 0, 0)) - Vector((0, 120, 30))).to_track_quat("-Z", "Y").to_euler()
    # мелкие звёзды
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.012, 0.02, 0.04, 1)
    STAR = mat("star", (0, 0, 0), 0, 1, (1, 0.92, 0.75), 30.0)
    for i in range(560):
        x, z = rnd.uniform(-110, 110), rnd.uniform(4, 300)
        bpy.ops.mesh.primitive_ico_sphere_add(radius=rnd.choice([0.03, 0.04, 0.05, 0.08, 0.14]), subdivisions=1, location=(x, 150, z)); link(bpy.context.object, STAR)
    # перспективная камера над водой
    bpy.ops.object.camera_add(location=(0, -6, 2.2)); c = bpy.context.object; sc.camera = c
    c.data.lens = 30; aim(c, (0, 60, 14))
    c.data.sensor_fit = "HORIZONTAL"

def flat(col, st):
    m = bpy.data.materials.new("flat"); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    e = nt.nodes.new("ShaderNodeEmission"); e.inputs[0].default_value = (*col, 1); e.inputs[1].default_value = st
    o = nt.nodes.new("ShaderNodeOutputMaterial"); nt.links.new(e.outputs[0], o.inputs[0]); return m
if PASS in ("corona", "gold"):
    BLACK, WHITE = flat((0, 0, 0), 0), flat((1, 1, 1), 1)
    keep = {"corona"} if PASS == "corona" else set()
    for o in sc.objects:
        if o.type != "MESH": continue
        for sl in o.material_slots:
            n = sl.material.name if sl.material else ""
            if n in keep: continue
            sl.material = WHITE if (PASS == "gold" and n.startswith("gold")) else BLACK
    sc.view_settings.view_transform = "Standard"; sc.view_settings.look = "None"; sc.cycles.samples = 32
import json
json.dump([[ (x / W + 0.5), (0.5 - y / H), r / W ] for x, y, r in STARS], open(os.path.join(OUT, f"stars-{THEME}.json"), "w"))
tag = "" if PASS == "full" else "-" + PASS
if "SEA_T" in os.environ: tag += "-t" + os.environ["SEA_T"]
sc.render.filepath = os.path.join(OUT, f"back-{THEME}{tag}.png")
sc.render.resolution_percentage = int(os.environ.get("PCT", "100"))
seq = os.environ.get("SEA_SEQ")          # "t0,dt,count" — серия кадров моря для петли
if seq and THEME == "tide":
    t0, dt, n = seq.split(","); t0, dt, n = float(t0), float(dt), int(n)
    oc = sea.modifiers["ocean"]
    for i in range(n):
        oc.time = t0 + i * dt
        sc.render.filepath = os.path.join(OUT, f"sea-{i:03}.png"); bpy.ops.render.render(write_still=True)
    print("DONE seq", n)
else:
    bpy.ops.render.render(write_still=True)
    print("DONE", sc.render.filepath)
