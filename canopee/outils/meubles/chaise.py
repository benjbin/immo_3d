# Chaise de table en bambou cintré, assise et dossier en corde de papier tressée (cotes relevées sur une chaise
# du commerce : 45 × 53 × 85 cm, assise à 46 cm, dossier 44 × 39 cm incliné de 15°).
#   Blender -b -P outils/meubles/chaise.py -- 3d/assets/models chaise_bambou [rendu.png]
# Écrit assets/models/<nom>/<nom>.gltf (+ .bin, textures/) au format du catalogue de 3d/models.js.
import bpy, bmesh, sys, os, math, json
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT, NAME = argv[0], argv[1]
SHOT = argv[2] if len(argv) > 2 else None
DIR = os.path.join(OUT, NAME); TEXD = os.path.join(DIR, 'textures'); os.makedirs(TEXD, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = np.random.default_rng(7)

# ------------------------------------------------------------------ textures
def save(name, arr, fmt='PNG', noncolor=False):
    h, w = arr.shape[:2]
    if arr.shape[2] == 3: arr = np.dstack([arr, np.ones((h, w))])
    img = bpy.data.images.new(name, w, h, alpha=True)
    if noncolor: img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(np.clip(arr[::-1], 0, 1).astype(np.float32).ravel())
    img.filepath_raw = os.path.join(TEXD, name + ('.png' if fmt == 'PNG' else '.jpg')); img.file_format = fmt
    if fmt == 'JPEG': bpy.context.scene.render.image_settings.quality = 90
    img.save(); return img
def normal_from(hgt, k):
    gx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) * k; gy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) * k
    n = np.dstack([-gx, gy, np.ones_like(hgt)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * 0.5 + 0.5
def smooth_noise(n, s):
    a = rng.random((n // s + 2, n // s + 2)); a = np.kron(a, np.ones((s, s)))[:n, :n]
    for _ in range(2): a = (a + np.roll(a, s // 2, 0) + np.roll(a, s // 2, 1) + np.roll(np.roll(a, s // 2, 0), s // 2, 1)) / 4
    return a
CORD = np.array([0.85, 0.755, 0.60])

def tex_weave():
    # tressage ajouré : brins doublés dans les deux sens, passant tour à tour dessus et dessous
    N, C = 512, 128
    y, x = np.mgrid[0:N, 0:N].astype(float)
    def strands(along, across, horiz):
        d1 = np.abs((across % C) - 27); d2 = np.abs((across % C) - 79); d3 = np.abs((across % C) - 53)
        d = np.minimum(np.minimum(d1, d2), d3); m = d < 13.5
        prof = np.sqrt(np.clip(1 - (d / 13.5) ** 2, 0, 1))
        ci = np.floor(along / C); cj = np.floor(across / C)
        over = np.where((ci + cj) % 2 == 0, 1.0, -1.0) * (1 if horiz else -1)
        und = over * np.cos(np.pi * ((along % C) - 53) / C)       # ondulation : haut sur le croisement, bas à côté
        hgt = 0.45 * prof + 0.5 + 0.28 * und
        tw = 0.5 + 0.5 * np.sin(along * 0.55 + (across % C) * 1.3)   # torsade de la corde
        return m, hgt, prof, tw
    mh, hh, ph, th = strands(x, y, True); mv, hv, pv, tv = strands(y, x, False)
    top_h = mh & (~mv | (hh >= hv))
    hgt = np.where(top_h, hh, np.where(mv, hv, 0)); prof = np.where(top_h, ph, pv); tw = np.where(top_h, th, tv)
    a = (mh | mv).astype(float)
    shade = (0.55 + 0.45 * prof) * (0.88 + 0.12 * tw) * (0.8 + 0.2 * np.clip(hgt, 0, 1)) * (0.94 + 0.12 * smooth_noise(N, 16))
    col = CORD[None, None, :] * shade[..., None]
    col = np.where(a[..., None] > 0, col, CORD * 0.6)
    return save(NAME + '_tressage', np.dstack([col, a])), save(NAME + '_tressage_n', normal_from(hgt * a, 2.2), 'PNG', True)

def tex_wrap():
    # corde enroulée serrée autour du cadre de l'assise et du dossier
    N = 256
    y, x = np.mgrid[0:N, 0:N].astype(float)
    d = np.abs((x % 32) - 16) / 16; prof = np.sqrt(np.clip(1 - d ** 2, 0, 1))
    tw = 0.5 + 0.5 * np.sin(y * 0.6 + x * 0.5)
    shade = (0.5 + 0.5 * prof) * (0.9 + 0.1 * tw) * (0.94 + 0.12 * smooth_noise(N, 16))
    return save(NAME + '_corde', CORD[None, None, :] * shade[..., None], 'JPEG'), save(NAME + '_corde_n', normal_from(prof, 3.0), 'PNG', True)

def tex_bamboo():
    # bambou lamellé clair : fines lamelles collées, fibres droites, quelques nœuds
    N = 1024
    y, x = np.mgrid[0:N, 0:N].astype(float)
    sw = 26; strip = np.floor(y / sw).astype(int)
    tone = rng.normal(0, 0.035, N // sw + 2)[strip]
    fib = np.repeat(rng.normal(0, 1, (N, N // 64 + 1)), 64, axis=1)[:, :N]; fib = (fib + np.roll(fib, 1, 0) + np.roll(fib, 32, 1)) / 3
    fine = rng.normal(0, 1, (N, 1)) * np.ones((1, N))
    joint = 1 - 0.18 * np.exp(-(((y % sw) - 0.5) / 1.2) ** 2)
    node = np.zeros((N, N))
    for _ in range(0):
        s = rng.integers(0, N // sw); cx = rng.integers(0, N); m = (strip == s)
        node += m * np.exp(-((x - cx) / 2.0) ** 2) * 0.10
    v = (1 + tone + 0.03 * fib + 0.025 * fine) * joint * (1 - node)
    col = np.array([0.80, 0.705, 0.555])[None, None, :] * v[..., None]
    col[..., 2] *= (1 - 0.05 * node)
    return save(NAME + '_bambou', col, 'JPEG')

# ------------------------------------------------------------------ matières
def material(name, img, nrm=None, rough=0.6, alpha=False):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = img; nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
    if alpha: nt.links.new(t.outputs['Alpha'], b.inputs['Alpha']); m.use_backface_culling = False
    b.inputs['Roughness'].default_value = rough
    if nrm:
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = nrm; nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = 1.0
        nt.links.new(tn.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    return m
wr, wrn = tex_wrap(); bb = tex_bamboo()
M_WOOD = material(NAME + '_bois', bb, None, 0.56)
M_CORD = material(NAME + '_corde', wr, wrn, 0.82)

# ------------------------------------------------------------------ géométrie
class Geo:
    def __init__(self): self.v, self.f, self.uv = [], [], []
    def quad(self, idx, uvs): self.f.append(idx); self.uv.append(uvs)
    def obj(self, name, mat, sharp=35):
        me = bpy.data.meshes.new(name); me.from_pydata(self.v, [], self.f)
        ul = me.uv_layers.new(name='UVMap'); k = 0
        for uvs in self.uv:
            for uv in uvs: ul.data[k].uv = uv; k += 1
        for p in me.polygons: p.use_smooth = True
        me.set_sharp_from_angle(angle=math.radians(sharp)); me.materials.append(mat)
        o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o

def fillet(pts, r, n=8):
    # arrondit les angles d'une ligne brisée (rayon r)
    out = [Vector(pts[0])]
    for i in range(1, len(pts) - 1):
        p0, p, p1 = Vector(pts[i - 1]), Vector(pts[i]), Vector(pts[i + 1])
        a, b = (p0 - p).normalized(), (p1 - p).normalized(); ang = a.angle(b)
        d = min(r / math.tan(ang / 2), (p0 - p).length * 0.49, (p1 - p).length * 0.49)
        s, e = p + a * d, p + b * d
        for k in range(n + 1):
            t = k / n; out.append((1 - t) ** 2 * s + 2 * t * (1 - t) * p + t * t * e)
    out.append(Vector(pts[-1])); return out

def sweep(g, path, axis, wa, wn, rad=0.003, tile=0.4, closed=False, section=None, ring_uv=None, swap=False):
    # balaye une section (rectangle arrondi wa × wn, ou cercle) le long d'un chemin ; axis : direction de la cote wa
    path = [Vector(p) for p in path]; n = len(path); ax = Vector(axis).normalized()
    if section is None:
        sec = []
        for cx, cy, a0 in [(wa / 2 - rad, wn / 2 - rad, 0), (-wa / 2 + rad, wn / 2 - rad, 90), (-wa / 2 + rad, -wn / 2 + rad, 180), (wa / 2 - rad, -wn / 2 + rad, 270)]:
            for k in range(4): a = math.radians(a0 + k * 30); sec.append((cx + rad * math.cos(a), cy + rad * math.sin(a)))
    else: sec = section
    per = [0]
    for i in range(len(sec)): a, b = sec[i], sec[(i + 1) % len(sec)]; per.append(per[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    L = [0]
    for i in range(1, n): L.append(L[-1] + (path[i] - path[i - 1]).length)
    if closed: Ltot = L[-1] + (path[0] - path[-1]).length
    base = len(g.v); m = len(sec); prevN = None
    for i in range(n):
        t = ((path[(i + 1) % n] if (closed or i < n - 1) else path[i]) - (path[i - 1] if (closed or i > 0) else path[i])).normalized()
        nv = ax.cross(t)
        if nv.length < 1e-4: nv = prevN or Vector((0, 0, 1))
        nv.normalize(); av = t.cross(nv).normalized() if section is not None else ax; prevN = nv
        for (sa, sn) in sec: g.v.append(tuple(path[i] + av * sa + nv * sn))
    segs = n if closed else n - 1
    for i in range(segs):
        i1 = (i + 1) % n; u0 = L[i] / tile; u1 = (Ltot if (closed and i1 == 0) else L[i1]) / tile
        for j in range(m):
            j1 = (j + 1) % m; v0, v1 = per[j] / tile, per[j + 1] / tile
            if ring_uv: v0, v1 = per[j] / per[-1] * ring_uv, per[j + 1] / per[-1] * ring_uv
            uvq = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
            if swap: uvq = tuple((q[1], q[0]) for q in uvq)
            g.quad((base + i * m + j, base + i1 * m + j, base + i1 * m + j1, base + i * m + j1), uvq)
    if not closed:
        for i, rev in ((0, True), (n - 1, False)):
            idx = [base + i * m + j for j in range(m)]; uv = [(s[0] / tile, s[1] / tile) for s in sec]
            if rev: idx.reverse(); uv.reverse()
            g.quad(tuple(idx), tuple(uv))

X = (1, 0, 0)
wood = Geo()
SEAT = 0.46; RAIL = SEAT - 0.022
def front_y(z): return -0.215 + 0.022 * z / 0.44           # axe du pied avant (léger écartement)
def rear_y(z): return 0.288 - 0.113 * z / 0.44 if z <= 0.44 else 0.175 + (z - 0.44) * math.tan(math.radians(15))
for sx in (-1, 1):
    x = sx * 0.196
    # pied avant
    sweep(wood, [(x, front_y(0), 0), (x, front_y(RAIL), RAIL)], X, 0.022, 0.042)
    # pied arrière, qui se prolonge en montant de dossier (cintré au niveau de l'assise)
    rear = fillet([(x, rear_y(0), 0), (x, rear_y(0.44), 0.44), (x, rear_y(0.77), 0.77)], 0.16, 10)
    sweep(wood, rear, X, 0.022, 0.036)
    # traverse latérale sous l'assise
    sweep(wood, [(x, front_y(RAIL - 0.02) + 0.018, RAIL - 0.02), (x, rear_y(RAIL - 0.02) - 0.018, RAIL - 0.02)], X, 0.02, 0.04)
    # entretoise cintrée : deux lamelles pliées, l'une remonte le long des pieds, l'autre descend
    zb = 0.285; t = 0.011
    fa = lambda z: front_y(z) + 0.021 + t / 2; ra = lambda z: rear_y(z) - 0.018 - t / 2
    up = fillet([(x, fa(RAIL - 0.04), RAIL - 0.04), (x, fa(zb + t / 2), zb + t / 2), (x, ra(zb + t / 2), zb + t / 2), (x, ra(RAIL - 0.04), RAIL - 0.04)], 0.075, 10)
    dn = fillet([(x, fa(0.12), 0.12), (x, fa(zb - t / 2), zb - t / 2), (x, ra(zb - t / 2), zb - t / 2), (x, ra(0.12), 0.12)], 0.075, 10)
    sweep(wood, up, X, 0.022, t, 0.002); sweep(wood, dn, X, 0.022, t, 0.002)
# traverses avant et arrière sous l'assise, traverse basse arrière
sweep(wood, [(-0.185, front_y(RAIL - 0.02), RAIL - 0.02), (0.185, front_y(RAIL - 0.02), RAIL - 0.02)], (0, 1, 0), 0.02, 0.04)
sweep(wood, [(-0.185, rear_y(RAIL - 0.02), RAIL - 0.02), (0.185, rear_y(RAIL - 0.02), RAIL - 0.02)], (0, 1, 0), 0.02, 0.04)
o_wood = wood.obj(NAME + '_bois', M_WOOD)

def outline(pts, r, n=7): return fillet([pts[-1]] + pts + [pts[0]], r, n)[n + 1:-1]   # contour fermé aux angles arrondis
def resample(path, step):
    path = [Vector(p) for p in path]; out = []
    for i in range(len(path)):
        a, b = path[i], path[(i + 1) % len(path)]; k = max(1, round((b - a).length / step))
        for j in range(k): out.append(a + (b - a) * (j / k))
    return out
def circ(r): return [(r * math.cos(math.radians(a)), r * math.sin(math.radians(a))) for a in range(0, 360, 36)]
cord = Geo()
CELL = 0.022                       # une maille : bande de trois cordes (12 mm) + jour de 10 mm
BAND = [(0.0062, 0), (0, 0.0021), (-0.0062, 0), (0, -0.0021)]

def panel(pts2d, place, sag, rim_r, a, b):
    # jonc enroulé de corde sur le contour + vraies bandes de corde tressées (dessus, dessous) tendues à l'intérieur
    ring = resample(pts2d, 0.012); rim = [place(p.x, p.y, 0) for p in ring]
    nrm = (place(0, 0, 1) - place(0, 0, 0)).normalized()
    sweep(cord, rim, nrm, 0, 0, closed=True, section=circ(rim_r), tile=0.024, ring_uv=1.0)
    def span(c, ax):
        hit = []
        for i in range(len(ring)):
            p, q = ring[i], ring[(i + 1) % len(ring)]; pa, qa = p[ax], q[ax]
            if (pa - c) * (qa - c) <= 0 and pa != qa: t = (c - pa) / (qa - pa); hit.append(p[1 - ax] + t * (q[1 - ax] - p[1 - ax]))
        return (min(hit), max(hit)) if len(hit) >= 2 else None
    def dip(u, v): f = min(1.0, math.hypot(u / a, v / b)); return -sag * (1 - f ** 2.2)
    A = 0.0024; h = CELL / 2
    for ax in (0, 1):
        across = (place(1, 0, 0) - place(0, 0, 0)) if ax == 0 else (place(0, 1, 0) - place(0, 0, 0))
        for k in range(-14, 15):
            c = k * CELL; sp = span(c, ax)
            if not sp or sp[1] - sp[0] < 0.05: continue
            ts = [sp[0]] + [j * h for j in range(math.ceil(sp[0] / h + 0.3), math.floor(sp[1] / h - 0.3) + 1)] + [sp[1]]
            sgn = (1 if k % 2 == 0 else -1) * (1 if ax == 0 else -1)
            path = []
            for t in ts:
                u, v = (c, t) if ax == 0 else (t, c)
                path.append(place(u, v, dip(u, v) + sgn * A * math.cos(math.pi * t / CELL) + 0.002))
            sweep(cord, path, across, 0, 0, section=BAND, tile=0.03, ring_uv=0.75, swap=True)

# assise : trapèze arrondi 45 cm devant, 40 cm derrière, 43 cm de profondeur, bord avant tombant, tranche épaisse
seat2d = outline([Vector((-0.218, -0.215, 0)), Vector((0.218, -0.215, 0)), Vector((0.19, 0.193, 0)), Vector((-0.19, 0.193, 0))], 0.075)
def seat_place(u, v, w):
    drop = 0.026 * max(0.0, (-v - 0.10) / 0.115) ** 2 + 0.006 * max(0.0, (v - 0.12) / 0.07) ** 2
    return Vector((u, v - 0.022, SEAT - 0.016 + w - drop))
panel(seat2d, seat_place, 0.024, 0.016, 0.2, 0.2)
# dossier : 44 × 31 cm, galbé, incliné comme les montants
back2d = outline([Vector((-0.209, -0.15, 0)), Vector((0.209, -0.15, 0)), Vector((0.209, 0.15, 0)), Vector((-0.209, 0.15, 0))], 0.075)
TILT = math.radians(15); ZC = 0.85 - 0.013 - 0.15 * math.cos(TILT) - 0.004
def back_place(u, v, w):
    z = ZC + v * math.cos(TILT); y = rear_y(ZC) + v * math.sin(TILT) - 0.036 + 0.85 * (0.19 ** 2 - u * u)
    return Vector((u, y, z)) + Vector((0, -math.cos(TILT), math.sin(TILT))) * w
panel(back2d, back_place, 0.005, 0.013, 0.2, 0.15)
o_cord = cord.obj(NAME + '_corde', M_CORD, 80)
# vis laiton au dos des montants et sur le flanc des pieds
brass = Geo()
for sx in (-1, 1):
    x = sx * 0.196
    for z in (0.60, 0.70):
        y = rear_y(z) + 0.018 * math.cos(TILT); sweep(brass, [(x, y, z - 0.0047), (x, y + 0.0015, z - 0.0043)], X, 0, 0, section=circ(0.0045))
    for (y, z) in ((front_y(RAIL - 0.02), RAIL - 0.02), (rear_y(RAIL - 0.02), RAIL - 0.02)):
        sweep(brass, [(x + sx * 0.011, y, z), (x + sx * 0.0125, y, z)], (0, 1, 0), 0, 0, section=circ(0.0045))
M_BRASS = bpy.data.materials.new(NAME + '_laiton'); M_BRASS.use_nodes = True
pb = M_BRASS.node_tree.nodes['Principled BSDF']; pb.inputs['Base Color'].default_value = (0.72, 0.55, 0.28, 1); pb.inputs['Metallic'].default_value = 1.0; pb.inputs['Roughness'].default_value = 0.35
o_brass = brass.obj(NAME + '_laiton', M_BRASS, 60)
PARTS = (o_wood, o_cord, o_brass)

lo = Vector((9, 9, 9)); hi = Vector((-9, -9, -9))
for o in PARTS:
    for v in o.data.vertices:
        for k in range(3): lo[k] = min(lo[k], v.co[k]); hi[k] = max(hi[k], v.co[k])
size = hi - lo
tris = sum(len(p.vertices) - 2 for o in PARTS for p in o.data.polygons)
print('TAILLE x=%.3f hauteur=%.3f profondeur=%.3f  triangles=%d' % (size.x, size.z, size.y, tris))

# ------------------------------------------------------------------ export
path = os.path.join(DIR, NAME + '.gltf')
bpy.ops.export_scene.gltf(filepath=path, export_format='GLTF_SEPARATE', export_texture_dir='textures', export_yup=True, export_apply=True,
                          export_materials='EXPORT', export_normals=True, export_texcoords=True, export_cameras=False, export_lights=False)
j = json.load(open(path))
for m in j['materials']:
    if m['name'].endswith('_tressage'): m['alphaMode'] = 'MASK'; m['alphaCutoff'] = 0.5; m['doubleSided'] = True
    else: m.pop('alphaMode', None); m['doubleSided'] = False
json.dump(j, open(path, 'w'), indent=1)
print('ECRIT', path, [i.get('uri') for i in j['images']])

# ------------------------------------------------------------------ rendu de contrôle
if SHOT:
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 96; sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = 1500, 750; sc.view_settings.view_transform = 'Standard'
    bpy.ops.mesh.primitive_plane_add(size=12); fl = bpy.context.object
    fm = bpy.data.materials.new('sol'); fm.use_nodes = True; fm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.78, 0.76, 0.73, 1); fl.data.materials.append(fm)
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.9, 0.92, 0.95, 1); w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    bpy.ops.object.light_add(type='SUN', rotation=(math.radians(50), 0, math.radians(35))); bpy.context.object.data.energy = 3.2; bpy.context.object.data.angle = math.radians(6)
    # deuxième exemplaire vu de dos
    for o in PARTS:
        d = o.copy(); sc.collection.objects.link(d); d.location = (0.95, 0.1, 0); d.rotation_euler = (0, 0, math.radians(150))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.lens = 70; cam.location = (-1.3, -3.0, 1.5); sc.view_settings.exposure = -0.9
    d = Vector((0.45, 0.0, 0.42)) - cam.location; cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = SHOT; bpy.ops.render.render(write_still=True)
