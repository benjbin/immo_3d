# Voitures modélisées dans Blender : carrosserie en surface de subdivision (cage construite à partir de la silhouette, de la vue en plan
# et de la ceinture de caisse), vitrages incrustés, passages de roue découpés, optiques / calandre / joints d'ouvrants projetés sur la
# carrosserie, roues détaillées, occlusion ambiante par sommet. Trois modèles « dans l'esprit de » (sans logo) : range, audi, renault.
#   Blender -b -P outils/voitures/voiture.py -- 3d/assets/models/voitures range [rendu.png]
# Écrit <nom>.glb : repère de la maquette (avant vers +Z, Y vers le haut, origine au sol au centre), matériaux nommés comme ceux de cars.js.
import bpy, bmesh, sys, os, math
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:]
OUT, NAME = argv[0], argv[1]
SHOT = argv[2] if len(argv) > 2 else None
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ------------------------------------------------------------------ matériaux (noms repris par cars.js)
PREV = {'paint': (0.36, 0.37, 0.35, 0.7, 0.28), 'glass': (0.02, 0.025, 0.03, 0.0, 0.05), 'trim': (0.015, 0.015, 0.017, 0.1, 0.18), 'plastic': (0.03, 0.03, 0.032, 0, 0.8),
        'chrome': (0.85, 0.86, 0.88, 1, 0.08), 'rubber': (0.02, 0.02, 0.021, 0, 0.9), 'disc': (0.3, 0.3, 0.31, 0.85, 0.4), 'lampF': (0.06, 0.07, 0.08, 1, 0.12),
        'drl': (1, 1, 1, 0, 0.3), 'tail': (0.25, 0.01, 0.015, 0.3, 0.12), 'tailLed': (1, 0.08, 0.08, 0, 0.3), 'gap': (0.004, 0.004, 0.005, 0, 0.7),
        'int_dark': (0.02, 0.02, 0.022, 0, 0.85), 'rim': (0.6, 0.62, 0.64, 1, 0.26), 'caliper': (0.2, 0.2, 0.21, 0.5, 0.45), 'plate': (0.9, 0.9, 0.88, 0, 0.4)}
MATN = list(PREV)
MI = {n: i for i, n in enumerate(MATN)}
MAT = {}
for n, (r, g, b, me_, ro) in PREV.items():
    m = bpy.data.materials.new(n); m.use_nodes = True
    bs = m.node_tree.nodes.get('Principled BSDF'); bs.inputs['Base Color'].default_value = (r, g, b, 1); bs.inputs['Metallic'].default_value = me_; bs.inputs['Roughness'].default_value = ro
    if n in ('drl', 'tailLed'): bs.inputs['Emission Color'].default_value = (r, g, b, 1); bs.inputs['Emission Strength'].default_value = 2.0
    MAT[n] = m

# ------------------------------------------------------------------ outils
def pchip(pts):
    x = np.array([p[0] for p in pts], float); y = np.array([p[1] for p in pts], float)
    o = np.argsort(x); x, y = x[o], y[o]
    h = np.diff(x); d = np.diff(y) / h
    m = np.zeros_like(y); m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(x) - 1):
        if d[i - 1] * d[i] > 0:
            w1 = 2 * h[i] + h[i - 1]; w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    def f(t):
        t = min(max(float(t), x[0]), x[-1]); i = int(min(max(np.searchsorted(x, t) - 1, 0), len(x) - 2)); s = (t - x[i]) / h[i]
        return float((2 * s ** 3 - 3 * s ** 2 + 1) * y[i] + (s ** 3 - 2 * s ** 2 + s) * h[i] * m[i] + (-2 * s ** 3 + 3 * s ** 2) * y[i + 1] + (s ** 3 - s ** 2) * h[i] * m[i + 1])
    return f
def lin(pts):
    x = [p[0] for p in pts]; y = [p[1] for p in pts]
    o = np.argsort(x); x = np.array(x)[o]; y = np.array(y)[o]
    return lambda t: float(np.interp(t, x, y))
def conv(u, v, w): return (v, -u, w)                       # repère voiture (u avant, v gauche, w haut) → Blender
def resample(pts, n):
    p = np.array(pts, float); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    t = np.linspace(0, d[-1], n); return np.stack([np.interp(t, d, p[:, k]) for k in range(p.shape[1])], 1)

# accumulateur du maillage final
V, F, FM, FUV = [], [], [], []
def add(verts, faces, mat, uvs=None):
    o = len(V); V.extend([tuple(p) for p in verts])
    for i, f in enumerate(faces):
        F.append(tuple(o + k for k in f)); FM.append(MI[mat] if isinstance(mat, str) else mat[i]); FUV.append(uvs[i] if uvs else None)
def add_bm(bm, mat, M=None):
    if M is not None: bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.verts.index_update()
    add([v.co[:] for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], mat); bm.free()
def box(c, s, mat, M=None, bevel=0.0):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=s, verts=bm.verts)
    if bevel: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect='EDGES', profile=0.5)
    T = Matrix.Translation(c); add_bm(bm, mat, T @ M if M is not None else T)
def cyl(c, r, h, axis, mat, seg=24, r2=None):
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    R = Matrix.Rotation(math.pi / 2, 4, 'Y') if axis == 'x' else Matrix.Rotation(math.pi / 2, 4, 'X') if axis == 'y' else Matrix.Identity(4)
    add_bm(bm, mat, Matrix.Translation(c) @ R)
def ball(c, s, mat, seg=20):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=1.0)
    add_bm(bm, mat, Matrix.Translation(c) @ Matrix.Diagonal((s[0], s[1], s[2], 1)))
def lathe_x(profile, cx, mat, seg, flip=1):
    # profil fermé (r, x) tourné autour de l'axe X local ; renvoie sommets/faces en repère local roue (x axial vers l'extérieur)
    P = np.array(profile, float); n = len(P); vs = []; fs = []
    for k in range(seg):
        a = 2 * math.pi * k / seg
        for r, x in P: vs.append((x * flip, r * math.cos(a), r * math.sin(a)))
    for k in range(seg):
        k2 = (k + 1) % seg
        for i in range(n):
            i2 = (i + 1) % n; fs.append((k * n + i, k * n + i2, k2 * n + i2, k2 * n + i))
    bm = bmesh.new(); bv = [bm.verts.new(p) for p in vs]
    for f in fs: bm.faces.new([bv[i] for i in f])
    add_bm(bm, mat, Matrix.Translation(cx))

# ------------------------------------------------------------------ modèles (cotes en m, u vers l'avant depuis le centre)
SPEC = {
    # grand SUV de luxe (proportions type Range Rover L460) : 5,05 × 1,98 × 1,87
    'range': dict(L=5.052, W=1.99, H=1.87, fo=0.86, wb=2.997, tire=(0.407, 0.285, 0.279), spokes=('twin', 7), tumble=0.3, crown=0.025, tuck=0.95,
        top=[(2.526, 0.78), (2.522, 1.0), (2.50, 1.15), (2.43, 1.222), (2.0, 1.252), (1.4, 1.278), (0.98, 1.298), (0.72, 1.50), (0.48, 1.68), (0.25, 1.80), (-0.1, 1.86), (-0.5, 1.87), (-1.5, 1.84),
             (-2.1, 1.79), (-2.26, 1.755), (-2.36, 1.60), (-2.45, 1.37), (-2.49, 1.28), (-2.52, 1.05), (-2.526, 0.85)],
        under=[(2.526, 0.42), (2.44, 0.33), (1.95, 0.28), (-1.9, 0.28), (-2.4, 0.37), (-2.526, 0.48)],
        belt=[(2.526, 0.78), (2.50, 1.10), (2.43, 1.17), (1.4, 1.225), (0.98, 1.25), (0.3, 1.268), (-2.0, 1.29), (-2.4, 1.29), (-2.526, 0.83)],
        plan=[(2.526, 0.84), (2.50, 0.925), (2.42, 0.972), (2.25, 0.99), (1.9, 0.995), (-1.9, 0.995), (-2.3, 0.975), (-2.45, 0.945), (-2.51, 0.885), (-2.526, 0.80)], crease=0.8,
        cab=[(1.0, 0), (0.8, 1), (-2.2, 1), (-2.45, 0.25), (-2.526, 0)],
        win=[(-2.05, 0.72, 8, 9, 'glass'), (-0.42, -0.33, 8, 9, 'trim'), (-1.36, -1.28, 8, 9, 'trim'), (-2.3, -2.05, 8, 10, 'trim'),
             (0.27, 0.96, 10, 12, 'glass'), (-2.47, -2.32, 9, 12, 'glass'), (-1.7, -0.1, 12, 12, 'glass')]),
    # berline (proportions type Audi A4 B9) : 4,76 × 1,85 × 1,43
    'audi': dict(L=4.762, W=1.846, H=1.431, fo=0.88, wb=2.82, tire=(0.327, 0.225, 0.216), spokes=('five', 5), tumble=0.5, crown=0.04, tuck=0.94,
        top=[(2.381, 0.62), (2.34, 0.70), (2.25, 0.755), (1.9, 0.845), (1.3, 0.925), (0.92, 0.965), (0.6, 1.13), (0.25, 1.31), (-0.05, 1.405), (-0.45, 1.431), (-0.9, 1.41), (-1.3, 1.33),
             (-1.65, 1.17), (-1.88, 1.045), (-2.15, 1.01), (-2.32, 0.975), (-2.365, 0.90), (-2.381, 0.80)],
        under=[(2.381, 0.30), (2.15, 0.20), (1.7, 0.16), (-1.7, 0.17), (-2.1, 0.24), (-2.381, 0.33)],
        belt=[(2.381, 0.60), (2.3, 0.70), (1.9, 0.80), (0.92, 0.915), (0.3, 0.94), (-1.2, 0.975), (-1.9, 0.99), (-2.3, 0.945), (-2.381, 0.78)],
        plan=[(2.381, 0.68), (2.34, 0.80), (2.22, 0.875), (1.95, 0.91), (1.5, 0.923), (-1.5, 0.923), (-2.0, 0.905), (-2.28, 0.87), (-2.36, 0.80), (-2.381, 0.70)], crease=0.5,
        cab=[(0.95, 0), (0.75, 1), (-1.6, 1), (-1.9, 0)],
        win=[(-1.55, 0.72, 8, 9, 'glass'), (-0.42, -0.33, 8, 9, 'trim'), (0.27, 0.93, 11, 12, 'glass'), (-1.86, -1.32, 11, 12, 'glass')]),
    # citadine 5 portes (proportions type Renault Clio V) : 4,05 × 1,80 × 1,44
    'renault': dict(L=4.05, W=1.79, H=1.44, fo=0.83, wb=2.583, tire=(0.3105, 0.195, 0.203), spokes=('five', 5), tumble=0.5, crown=0.04, tuck=0.94,
        top=[(2.025, 0.60), (1.99, 0.69), (1.9, 0.76), (1.55, 0.87), (1.1, 0.955), (0.78, 0.99), (0.45, 1.17), (0.12, 1.34), (-0.2, 1.425), (-0.6, 1.44), (-1.1, 1.40), (-1.5, 1.33),
             (-1.62, 1.27), (-1.80, 1.02), (-1.93, 0.93), (-2.0, 0.85), (-2.025, 0.75)],
        under=[(2.025, 0.29), (1.8, 0.19), (1.4, 0.15), (-1.4, 0.16), (-1.75, 0.22), (-2.025, 0.32)],
        belt=[(2.025, 0.58), (1.9, 0.72), (1.5, 0.83), (0.78, 0.94), (0.2, 0.955), (-0.9, 1.0), (-1.45, 1.07), (-1.8, 1.0), (-2.025, 0.74)],
        plan=[(2.025, 0.66), (1.98, 0.78), (1.86, 0.85), (1.6, 0.88), (1.2, 0.895), (-1.3, 0.895), (-1.7, 0.88), (-1.93, 0.84), (-2.0, 0.77), (-2.025, 0.68)], crease=0.45,
        cab=[(0.80, 0), (0.62, 1), (-1.6, 1), (-1.85, 0)],
        win=[(-1.42, 0.60, 8, 9, 'glass'), (-0.30, -0.22, 8, 9, 'trim'), (-1.42, -1.05, 8, 9, 'trim'), (0.14, 0.76, 11, 12, 'glass'), (-1.80, -1.60, 10, 12, 'glass')]),
}
S = SPEC[NAME]
L, W, HL = S['L'], S['W'], S['L'] / 2
fT, fU, fB, fP, fC = pchip(S['top']), pchip(S['under']), pchip(S['belt']), pchip(S['plan']), lin(S['cab'])
uF = HL - S['fo']; uR = uF - S['wb']; TR, TW, RR = S['tire']
def cabf(u): return min(1.0, max(0.0, fC(u))) if S['cab'][-1][0] <= u <= S['cab'][0][0] else 0.0
def section(u):
    zt, zu, hw = fT(u), fU(u), fP(u); zs = min(fB(u), zt - 0.035); gh = zt - zs; c = cabf(u); c = c * c * (3 - 2 * c)
    hb = hw * S['tuck']; Hh = zs - zu; vs = hw - 0.03; cr = S['crown']; tm = S['tumble']
    low = [(0, zu), (hb * 0.5, zu), (hb - 0.05, zu + 0.005), (hb, zu + 0.07), (hw * 0.99, zu + 0.36 * Hh), (hw, zu + 0.64 * Hh), (hw - 0.008, zs - 0.075), (vs, zs)]
    hood = [(vs * (1 - t), zs + (zt - zs) * (1 - (1 - t) ** 2.4)) for t in (0.10, 0.27, 0.47, 0.68, 0.86, 1.0)]
    hr = vs - 0.035 - tm * gh
    cab = [(vs - 0.035, zs + 0.035), (vs - 0.035 - tm * gh * 0.5, zs + 0.5 * gh), (hr + 0.012, zt - cr - 0.05), (hr - 0.07, zt - cr - 0.004), (hr * 0.5, zt - cr * 0.22), (0, zt)]
    return low + [(h[0] * (1 - c) + k[0] * c, h[1] * (1 - c) + k[1] * c) for h, k in zip(hood, cab)]

# stations : points clés de la silhouette, limites des vitrages, extrémités resserrées
keys = set([p[0] for p in S['top']] + [w[0] for w in S['win']] + [w[1] for w in S['win']] + [HL - 0.012, -HL + 0.012, uF, uR])
keys = sorted(k for k in keys if -HL <= k <= HL)
st = [keys[0]]
for k in keys[1:]:
    if k - st[-1] < 0.022: continue
    n = int(math.ceil((k - st[-1]) / 0.17))
    for i in range(1, n + 1): st.append(st[-1] + (k - st[-1]) / (n - i + 1))
st = sorted(set(round(x, 4) for x in st)); NS = len(st); NJ = 14; NL = 2 * NJ - 2
cv = []
for u in st:
    sec = section(u)
    for j in range(NJ): cv.append(conv(u, sec[j][0], sec[j][1]))
    for j in range(NJ - 2, 0, -1): cv.append(conv(u, -sec[j][0], sec[j][1]))
cf, cm = [], []
def matfor(um, j):
    m = 'plastic' if j <= 1 else 'paint'
    for (a, b, j0, j1, mm) in S['win']:
        if a <= um <= b and j0 <= j <= j1: m = mm
    return MI[m]
for i in range(NS - 1):
    for k in range(NL):
        j = k if k < NJ - 1 else NL - 1 - k
        cf.append((i * NL + k, i * NL + (k + 1) % NL, (i + 1) * NL + (k + 1) % NL, (i + 1) * NL + k)); cm.append(matfor((st[i] + st[i + 1]) / 2, j))
for i in (0, NS - 1):          # faces avant / arrière
    b = i * NL
    for k in range(NJ - 1):
        a0, a1 = b + k, b + k + 1; m1, m0 = b + (NL - k - 1) % NL, b + (NL - k) % NL
        f = [a0, a1] + ([m1] if m1 != a1 else []) + ([m0] if m0 != a0 else [])
        if len(f) >= 3: cf.append(tuple(f)); cm.append(MI['paint'])
me = bpy.data.meshes.new('cage'); me.from_pydata(cv, [], cf); me.update()
CR = S['crease']
bmc = bmesh.new(); bmc.from_mesh(me); crl = bmc.edges.layers.float.get('crease_edge') or bmc.edges.layers.float.new('crease_edge')
for e in bmc.edges:
    a, b = e.verts[0].index, e.verts[1].index; ia, ka, ib, kb = a // NL, a % NL, b // NL, b % NL
    if ka == kb:                                                   # arête longitudinale de la rangée j
        j = ka if ka < NJ else NL - ka; um = (st[ia] + st[ib]) / 2; c = cabf(um)
        e[crl] = {3: 0.5, 7: CR if c < 0.5 else CR * 0.6, 8: CR * 0.5 if c > 0.5 else 0.0, 10: 0.35 * c}.get(j, 0.0)
    elif ia == ib and ia in (0, NS - 1): e[crl] = 0.8             # pourtour des faces avant / arrière
bmc.to_mesh(me); bmc.free(); print('[voiture] arêtes franches', 'crease_edge' in me.attributes, sum(1 for a_ in me.attributes['crease_edge'].data if a_.value > 0) if 'crease_edge' in me.attributes else 0)
for n in MATN: me.materials.append(MAT[n])
for i, p in enumerate(me.polygons): p.material_index = cm[i]
bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
body = bpy.data.objects.new('body', me); scene.collection.objects.link(body)
mod = body.modifiers.new('s', 'SUBSURF'); mod.levels = 2
dg = bpy.context.evaluated_depsgraph_get(); me2 = bpy.data.meshes.new_from_object(body.evaluated_get(dg)); body.modifiers.clear(); body.data = me2
# vitrages incrustés : joint noir en retrait
bm = bmesh.new(); bm.from_mesh(me2)
gl = [f for f in bm.faces if f.material_index == MI['glass']]
r = bmesh.ops.inset_region(bm, faces=gl, thickness=0.011, depth=-0.006, use_even_offset=True, use_boundary=True)
for f in r['faces']: f.material_index = MI['gap']
bm.to_mesh(me2); bm.free()
# passages de roue : tunnels découpés (leurs parois deviennent les pare-boue noirs)
RA = TR + 0.062
cb = bmesh.new()
for ua in (uF, uR):
    g = bmesh.ops.create_cone(cb, cap_ends=True, cap_tris=False, segments=56, radius1=RA, radius2=RA, depth=W + 0.5)
    bmesh.ops.transform(cb, matrix=Matrix.Translation(conv(ua, 0, TR)) @ Matrix.Rotation(math.pi / 2, 4, 'Y'), verts=g['verts'])
cme = bpy.data.meshes.new('cut'); cb.to_mesh(cme); cb.free()
for n in MATN: cme.materials.append(MAT[n])
for p in cme.polygons: p.material_index = MI['plastic']
cut = bpy.data.objects.new('cut', cme); scene.collection.objects.link(cut)
mod = body.modifiers.new('b', 'BOOLEAN'); mod.operation = 'DIFFERENCE'; mod.object = cut; mod.solver = 'EXACT'
dg = bpy.context.evaluated_depsgraph_get(); me3 = bpy.data.meshes.new_from_object(body.evaluated_get(dg)); body.modifiers.clear(); body.data = me3
bpy.data.objects.remove(cut)
bm = bmesh.new(); bm.from_mesh(me3); bm.verts.index_update()
add([v.co[:] for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], [f.material_index for f in bm.faces])
bvh = BVHTree.FromBMesh(bm)

# ------------------------------------------------------------------ décalques projetés sur la carrosserie
def project(pts, origin_fn, d, off):
    out = []
    for p in pts:
        o = Vector(origin_fn(p)); h = bvh.ray_cast(o, Vector(d))
        if h[0] is None: out.append(None); continue
        n = h[1] if h[1].dot(Vector(d)) < 0 else -h[1]; out.append(tuple(h[0] + n * off))
    return out
def patch(grid, origin_fn, d, off, mat, mirror=False):
    # grid : tableau (rangées, colonnes, 2) de points dans le plan de projection
    R, C = grid.shape[:2]
    for sgn in ((1, -1) if mirror else (1,)):
        pts = [(p[0] * sgn, p[1]) for p in grid.reshape(-1, 2)]
        P = project(pts, origin_fn, d, off); vs, idx, fs = [], {}, []
        for i, p in enumerate(P):
            if p is not None: idx[i] = len(vs); vs.append(p)
        dv = Vector(d)
        for a in range(R - 1):
            for b in range(C - 1):
                q = [a * C + b, a * C + b + 1, (a + 1) * C + b + 1, (a + 1) * C + b]
                if any(k not in idx for k in q): continue
                p0, p1, p2 = (Vector(vs[idx[k]]) for k in q[:3])
                if (p0 - p1).length > 0.14 or (p1 - p2).length > 0.14: continue
                nrm = (p1 - p0).cross(p2 - p0)
                fs.append(tuple(idx[k] for k in (q if nrm.dot(dv) < 0 else q[::-1])))
        add(vs, fs, mat)
def strip(top, bot, n, m):
    t, b = resample(top, n), resample(bot, n)
    return np.stack([t + (b - t) * (k / m) for k in range(m + 1)], 0)
def ribbon(line, wd, step=0.03):
    p = resample(line, max(2, int(np.linalg.norm(np.diff(np.array(line, float), axis=0), axis=1).sum() / step) + 1))
    tg = np.gradient(p, axis=0); tg /= np.linalg.norm(tg, axis=1, keepdims=True) + 1e-9; nr = np.stack([-tg[:, 1], tg[:, 0]], 1)
    return np.stack([p + nr * wd / 2, p - nr * wd / 2], 0)
FRONT = (lambda p: conv(HL + 1.0, p[0], p[1]), (0, 1, 0))
REAR = (lambda p: conv(-HL - 1.0, p[0], p[1]), (0, -1, 0))
def fit(grid, lim):                  # resserre un décalque qui déborderait sur l'angle arrondi
    g = np.array(grid, float); ax = np.abs(g[..., 0]); x1 = ax.max()
    if x1 <= lim: return g
    x0 = ax.min() if g[..., 0].min() > 0 else 0.0
    g[..., 0] = np.sign(g[..., 0]) * (x0 + (ax - x0) * (lim - x0) / (x1 - x0)); return g
def front(grid, mat, off=0.003, mirror=False): patch(fit(grid, fP(HL - 0.07) - 0.03), FRONT[0], FRONT[1], off, mat, mirror)
def rear(grid, mat, off=0.003, mirror=False): patch(fit(grid, fP(-HL + 0.07) - 0.03), REAR[0], REAR[1], off, mat, mirror)
def side(grid, mat, off=0.0025):       # grid en (u, w) ; les deux côtés
    patch(grid, lambda p: conv(p[0], W, p[1]), (-1, 0, 0), off, mat)
    patch(grid, lambda p: conv(p[0], -W, p[1]), (1, 0, 0), off, mat)
def topd(grid, mat, off=0.003):         # grid en (u, v), projeté du dessus
    patch(grid, lambda p: conv(p[0], p[1], 3.0), (0, 0, -1), off, mat)
def rect(v0, v1, w0, w1, n=10, m=3): return strip([(v0, w1), (v1, w1)], [(v0, w0), (v1, w0)], n, m)
def seam(line, wd=0.006): side(ribbon(line, wd), 'gap')
def plate(u_sign, w):
    hgt = project([(0, w)], FRONT[0] if u_sign > 0 else REAR[0], FRONT[1] if u_sign > 0 else REAR[1], 0)[0]
    y = hgt[1] - u_sign * 0.012; a, b = 0.26, 0.055
    q = [(-a, y, w - b), (a, y, w - b), (a, y, w + b), (-a, y, w + b)]
    if u_sign > 0: add(q, [(0, 1, 2, 3)], 'plate', [[(0, 0), (1, 0), (1, 1), (0, 1)]])
    else: add(q, [(3, 2, 1, 0)], 'plate', [[(1, 1), (0, 1), (0, 0), (1, 0)]])
    box((0, y + u_sign * 0.006, w), (2 * a + 0.014, 0.01, 2 * b + 0.014), 'plastic')
def handle(u, w, ln=0.19, mat='paint'):
    for sgn in (1, -1):
        h = bvh.ray_cast(Vector(conv(u, sgn * W, w)), Vector((-sgn, 0, 0)))
        if h[0] is not None: box((h[0][0] + sgn * 0.012, h[0][1], h[0][2]), (0.026, ln, 0.032), mat, bevel=0.008)
def mirror_(u, w, hw, mat='paint'):
    for sgn in (1, -1):
        box(conv(u, sgn * (hw + 0.115), w + 0.02), (0.21, 0.095, 0.135), mat, bevel=0.04)
        box(conv(u + 0.01, sgn * (hw + 0.03), w - 0.035), (0.12, 0.05, 0.03), 'trim', bevel=0.008)
        box(conv(u - 0.052, sgn * (hw + 0.115), w + 0.02), (0.17, 0.006, 0.115), 'chrome', bevel=0.002)

def wheel(u, sgn, spokes):
    c = Vector(conv(u, sgn * (W / 2 - TW / 2 - 0.012), TR)); h = TW / 2; kind, ns = spokes
    tp = [(RR - 0.004, -h + 0.03), (RR + 0.028, -h + 0.004), (TR - 0.05, -h - 0.006), (TR - 0.018, -h + 0.012), (TR - 0.004, -h + 0.04)]
    for xg in (-h * 0.42, 0.0, h * 0.42): tp += [(TR, xg - 0.02), (TR, xg - 0.011), (TR - 0.009, xg - 0.008), (TR - 0.009, xg + 0.008), (TR, xg + 0.011), (TR, xg + 0.02)]
    tp += [(TR - 0.004, h - 0.04), (TR - 0.018, h - 0.012), (TR - 0.05, h + 0.006), (RR + 0.028, h - 0.004), (RR - 0.004, h - 0.03)]
    lathe_x(tp, c, 'rubber', 64, sgn)
    rp = [(RR + 0.006, -h + 0.03), (RR - 0.03, -h + 0.05), (RR - 0.04, 0.0), (RR - 0.028, h - 0.07), (RR + 0.004, h - 0.036), (RR + 0.008, h - 0.022), (RR - 0.004, h - 0.02), (RR - 0.012, h - 0.034),
          (RR - 0.04, h - 0.075), (RR - 0.052, 0.0), (RR - 0.042, -h + 0.045), (RR - 0.006, -h + 0.024)]
    lathe_x(rp, c, 'rim', 48, sgn)
    xo = h - 0.05                                                                    # plan de la face de jante
    cyl(c + Vector((sgn * (xo - 0.012), 0, 0)), 0.078, 0.05, 'x', 'rim', 28); cyl(c + Vector((sgn * (xo + 0.016), 0, 0)), 0.034, 0.012, 'x', 'trim', 20)
    for k in range(5):
        a = 2 * math.pi * (k + 0.5) / 5; cyl(c + Vector((sgn * (xo + 0.014), 0.055 * math.cos(a), 0.055 * math.sin(a))), 0.009, 0.014, 'x', 'chrome', 8)
    def spoke(a, w0, w1, r0, r1, th, dish):
        ca, sa = math.cos(a), math.sin(a); pts = []
        for (r_, w_, x_) in ((r0, w0, xo + 0.004), (r1, w1, xo - dish)):
            for dw in (-w_ / 2, w_ / 2):
                for dx in (0, -th): pts.append((sgn * (x_ + dx), r_ * ca - dw * sa, r_ * sa + dw * ca))
        bm2 = bmesh.new(); bv = [bm2.verts.new(p) for p in pts]
        for f in ((0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5)): bm2.faces.new([bv[i] for i in f])
        add_bm(bm2, 'rim', Matrix.Translation(c))
    for k in range(ns):
        a = 2 * math.pi * k / ns + 0.3
        if kind == 'twin':
            for da in (-0.1, 0.1): spoke(a + da, 0.03, 0.02, 0.06, RR - 0.012, 0.035, 0.012)
        else: spoke(a, 0.062, 0.04, 0.05, RR - 0.02, 0.03, 0.01)
    cyl(c + Vector((sgn * 0.01, 0, 0)), RR - 0.085, 0.026, 'x', 'disc', 36)
    box(c + Vector((sgn * 0.012, -0.5 * (RR - 0.09), 0.72 * (RR - 0.09))), (0.07, 0.13, 0.075), 'caliper', Matrix.Rotation(0.6, 4, 'X'), bevel=0.012)
    cyl(c + Vector((-sgn * 0.03, 0, 0)), RR - 0.03, 0.02, 'x', 'plastic', 32)

def arch_lip(ua, sgn, mat):
    hwu = fP(ua); zmin = fU(ua) + 0.05; n = 40; vs = []; fs = []
    a0 = math.asin(max(-1, min(1, (zmin - TR) / (RA + 0.02)))); prof = [(RA - 0.012, -0.05), (RA + 0.016, -0.01), (RA + 0.02, 0.002), (RA + 0.008, 0.007), (RA - 0.012, 0.006)]
    for k in range(n + 1):
        a = a0 + (math.pi - 2 * a0) * k / n; un = ua + 0.0
        for r_, x_ in prof:
            uu = ua + r_ * math.cos(a); vs.append(conv(uu, sgn * (min(fP(uu), hwu) - 0.006 + x_), TR + r_ * math.sin(a)))
    m = len(prof)
    for k in range(n):
        for i in range(m - 1): fs.append((k * m + i, k * m + i + 1, (k + 1) * m + i + 1, (k + 1) * m + i))
    bm2 = bmesh.new(); bv = [bm2.verts.new(p_) for p_ in vs]
    for f in fs: bm2.faces.new([bv[i] for i in f])
    add_bm(bm2, mat)
for ua in (uF, uR):
    for sgn in (1, -1): wheel(ua, sgn, S['spokes']); arch_lip(ua, sgn, 'paint')
# habitacle : tablette sombre sous la ceinture de caisse, sièges, planche de bord, volant
uc0 = S['cab'][0][0] - 0.25; uc1 = min(w_[0] for w_ in S['win'] if w_[4] == 'glass' and w_[2] == 8) + 0.05
zsm = min(fB(uc0), fB(uc1)) - 0.07; hin = min(fP(uc0), fP(uc1)) - 0.1
box(conv((uc0 + uc1) / 2, 0, zsm - 0.05), (2 * hin, uc0 - uc1, 0.1), 'int_dark')
box(conv(uc0 - 0.14, 0, zsm + 0.05), (2 * hin, 0.5, 0.16), 'int_dark', bevel=0.04)                                   # planche de bord
rows = [uc0 - 0.95] + ([uc0 - 1.85] if uc0 - 1.85 > uc1 + 0.2 else []) + ([uc0 - 2.7] if uc0 - 2.7 > uc1 + 0.2 else [])
for ir, us in enumerate(rows):
    for sv in ((-0.38, 0.38) if ir == 0 else (-0.45, 0.0, 0.45)):
        box(conv(us - 0.1, sv, zsm + 0.1), (0.44, 0.13, 0.36), 'int_dark', Matrix.Rotation(-0.2, 4, 'X'), bevel=0.04)
        if ir < len(rows) - 1 or NAME == 'range': box(conv(us - 0.15, sv, zsm + 0.33), (0.22, 0.08, 0.13), 'int_dark', bevel=0.03)
bmw = bmesh.new(); bmesh.ops.create_circle(bmw, segments=24, radius=0.18)
tor = bpy.data.meshes.new('t'); bmw.to_mesh(tor); bmw.free()
vsw, fsw = [], []
for k in range(24):
    a = 2 * math.pi * k / 24
    for q_ in range(6):
        b = 2 * math.pi * q_ / 6; r_ = 0.18 + 0.016 * math.cos(b); vsw.append((r_ * math.cos(a), 0.016 * math.sin(b), r_ * math.sin(a)))
for k in range(24):
    for q_ in range(6): fsw.append((k * 6 + q_, k * 6 + (q_ + 1) % 6, ((k + 1) % 24) * 6 + (q_ + 1) % 6, ((k + 1) % 24) * 6 + q_))
bm2 = bmesh.new(); bv = [bm2.verts.new(p_) for p_ in vsw]
for f in fsw: bm2.faces.new([bv[i] for i in f])
add_bm(bm2, 'int_dark', Matrix.Translation(conv(uc0 - 0.45, 0.38, zsm + 0.2)) @ Matrix.Rotation(0.4, 4, 'X'))

# ------------------------------------------------------------------ détails propres à chaque modèle
if NAME == 'range':
    front(rect(-0.585, 0.585, 0.905, 1.135, 30, 6), 'trim')                                                                  # calandre : cadre sombre, maille
    front(rect(-0.56, 0.56, 0.925, 1.115, 30, 6), 'plastic', 0.004)
    for w in np.linspace(0.945, 1.095, 7): front(rect(-0.55, 0.55, w - 0.006, w + 0.006, 28, 1), 'lampF', 0.005)
    for v in np.linspace(-0.5, 0.5, 21): front(rect(v - 0.004, v + 0.004, 0.93, 1.11, 1, 6), 'lampF', 0.005)
    front(rect(0.60, 0.945, 1.0, 1.15, 14, 5), 'lampF', mirror=True)                                                        # optiques fines
    front(rect(0.615, 0.93, 1.125, 1.14, 12, 1), 'drl', 0.0045, True); front(rect(0.908, 0.93, 1.012, 1.14, 1, 6), 'drl', 0.0045, True)
    for v in (0.65, 0.75): front(rect(v, v + 0.055, 1.03, 1.085, 3, 3), 'glass', 0.0045, True)
    front(rect(-0.80, 0.80, 0.46, 0.70, 34, 6), 'plastic')                                                                   # grande prise d'air basse, deux barres
    for w in (0.535, 0.62): front(rect(-0.76, 0.76, w - 0.016, w + 0.016, 30, 1), 'trim', 0.0045)
    plate(1, 0.81); plate(-1, 0.80)
    rear(rect(-0.82, 0.82, 0.96, 1.07, 30, 3), 'trim')                                                                     # bandeau de hayon
    rear(rect(0.80, 0.875, 0.60, 1.07, 3, 14), 'trim', mirror=True)                                                         # feux verticaux fumés
    rear(rect(0.82, 0.855, 0.64, 0.95, 2, 12), 'tail', 0.0045, True)
    rear(rect(-0.74, 0.74, 0.47, 0.585, 26, 3), 'plastic'); rear(rect(-0.5, 0.5, 0.515, 0.54, 14, 1), 'chrome', 0.0045)
    seam([(2.38, 1.165), (1.6, 1.205), (1.02, 1.228)]); seam([(1.02, 0.42), (1.02, 1.228)]); seam([(-0.375, 0.42), (-0.375, 1.26)])   # capot en coquille, portes
    seam([(-1.32, 1.27), (-1.3, 1.02), (-1.02, 0.92), (-0.93, 0.6), (-0.93, 0.42)]); seam([(1.02, 0.425), (-0.93, 0.425)])
    side(rect(0.915, 0.965, 0.74, 1.14, 2, 10), 'trim')                                                                      # lame verticale de porte avant
    for u in (0.35, -0.95): side(rect(u - 0.1, u + 0.1, 1.15, 1.175, 6, 1), 'gap', 0.003)                                      # poignées affleurantes
    side(strip([(uF - RA - 0.03, 0.40), (uR + RA + 0.03, 0.40)], [(uF - RA - 0.03, 0.33), (uR + RA + 0.03, 0.33)], 30, 1), 'trim')
    mirror_(0.86, 1.3, fP(0.86), 'paint')
    topd(rect(-0.08, 0.08, -2.02, -1.9, 3, 3)[:, :, ::-1], 'trim', 0.02)                                                      # antenne aileron
if NAME == 'audi':
    hx = [(-0.44, 0.71), (0.44, 0.71)]; mdl = [(-0.52, 0.565), (0.52, 0.565)]; btm = [(-0.37, 0.345), (0.37, 0.345)]
    front(strip([(-0.46, 0.725), (0.46, 0.725)], [(-0.545, 0.565), (0.545, 0.565)], 26, 4), 'chrome', 0.002)                 # calandre hexagonale : cadre chromé
    front(strip([(-0.545, 0.565), (0.545, 0.565)], [(-0.39, 0.33), (0.39, 0.33)], 26, 5), 'chrome', 0.002)
    front(strip(hx, mdl, 26, 4), 'plastic', 0.0035); front(strip(mdl, btm, 26, 5), 'plastic', 0.0035)
    for w in (0.40, 0.455, 0.51, 0.565, 0.62, 0.67): front(rect(-0.36 - (0.565 - abs(w - 0.565)) * 0.2, 0.36 + (0.565 - abs(w - 0.565)) * 0.2, w - 0.005, w + 0.005, 22, 1), 'trim', 0.005)
    front(strip([(0.50, 0.70), (0.72, 0.735), (0.905, 0.745)], [(0.535, 0.625), (0.72, 0.64), (0.895, 0.675)], 16, 4), 'lampF', mirror=True)
    front(strip([(0.52, 0.697), (0.72, 0.728), (0.895, 0.738)], [(0.525, 0.682), (0.72, 0.713), (0.893, 0.723)], 14, 1), 'drl', 0.0045, True)
    front(strip([(0.60, 0.45), (0.86, 0.47)], [(0.60, 0.33), (0.84, 0.36)], 10, 3), 'plastic', mirror=True)                 # prises d'air latérales
    front(rect(0.62, 0.84, 0.385, 0.397, 8, 1), 'chrome', 0.0045, True)
    plate(1, 0.455); plate(-1, 0.74)
    rear(strip([(0.40, 0.955), (0.92, 0.965)], [(0.42, 0.875), (0.91, 0.895)], 18, 3), 'tail', mirror=True)
    rear(strip([(0.42, 0.945), (0.90, 0.955)], [(0.42, 0.93), (0.90, 0.94)], 16, 1), 'tailLed', 0.0045, True)
    rear(rect(-0.40, 0.40, 0.906, 0.922, 14, 1), 'chrome', 0.004)
    rear(rect(-0.62, 0.62, 0.33, 0.42, 24, 3), 'plastic')                                                                    # diffuseur
    rear(strip([(0.42, 0.395), (0.66, 0.395)], [(0.44, 0.345), (0.64, 0.345)], 6, 2), 'chrome', 0.0045, True)                # sorties d'échappement
    seam([(1.02, 0.30), (1.0, 0.72), (0.9, 0.86), (0.78, 0.92)]); seam([(-0.375, 0.30), (-0.375, 0.955)]); seam([(-1.52, 0.985), (-1.36, 0.86), (-1.1, 0.72), (-1.02, 0.5)])
    seam([(1.02, 0.305), (-1.0, 0.305)])
    handle(0.32, 0.87); handle(-0.98, 0.89)
    side(strip([(-1.55, 1.0), (0.72, 0.955)], [(-1.55, 0.988), (0.72, 0.943)], 40, 1), 'chrome', 0.004)                      # jonc chromé de ceinture
    mirror_(0.80, 0.985, fP(0.80))
    topd(rect(-0.05, 0.05, -1.25, -1.13, 3, 3)[:, :, ::-1], 'trim', 0.018)
if NAME == 'renault':
    front(strip([(-0.50, 0.735), (0.50, 0.735)], [(-0.48, 0.66), (0.48, 0.66)], 24, 3), 'trim')                             # calandre haute, entre les optiques
    for w in (0.68, 0.705): front(rect(-0.44, 0.44, w - 0.004, w + 0.004, 20, 1), 'chrome', 0.0045)
    front(strip([(0.50, 0.745), (0.70, 0.775), (0.875, 0.775)], [(0.50, 0.665), (0.70, 0.675), (0.865, 0.70)], 14, 4), 'lampF', mirror=True)
    front(strip([(0.52, 0.682), (0.70, 0.69), (0.85, 0.71)], [(0.52, 0.668), (0.70, 0.676), (0.85, 0.696)], 12, 1), 'drl', 0.0045, True)   # signature en C
    front(strip([(0.80, 0.69), (0.835, 0.69)], [(0.74, 0.50), (0.775, 0.50)], 2, 8), 'drl', 0.0045, True)
    front(strip([(0.62, 0.515), (0.775, 0.515)], [(0.62, 0.50), (0.775, 0.50)], 6, 1), 'drl', 0.0045, True)
    front(strip([(-0.58, 0.54), (0.58, 0.54)], [(-0.48, 0.30), (0.48, 0.30)], 26, 5), 'plastic')                           # grande calandre basse
    for w in (0.34, 0.39, 0.44, 0.49): front(rect(-0.47 - (w - 0.3) * 0.38, 0.47 + (w - 0.3) * 0.38, w - 0.005, w + 0.005, 22, 1), 'trim', 0.0045)
    plate(1, 0.60); plate(-1, 0.62)
    rear(strip([(0.42, 0.985), (0.70, 1.0), (0.875, 0.985)], [(0.45, 0.875), (0.70, 0.865), (0.865, 0.885)], 14, 4), 'tail', mirror=True)
    rear(strip([(0.46, 0.97), (0.70, 0.985), (0.855, 0.97)], [(0.46, 0.955), (0.70, 0.97), (0.855, 0.955)], 12, 1), 'tailLed', 0.0045, True)
    rear(strip([(0.47, 0.905), (0.70, 0.895), (0.85, 0.91)], [(0.47, 0.89), (0.70, 0.88), (0.85, 0.895)], 12, 1), 'tailLed', 0.0045, True)
    rear(rect(-0.58, 0.58, 0.33, 0.45, 22, 3), 'plastic')
    seam([(0.88, 0.28), (0.86, 0.72), (0.76, 0.87), (0.66, 0.93)]); seam([(-0.26, 0.28), (-0.26, 0.985)]); seam([(-1.3, 1.06), (-1.2, 0.9), (-1.05, 0.72), (-0.98, 0.48)])
    seam([(0.88, 0.285), (-0.96, 0.285)])
    handle(0.28, 0.885)
    side(strip([(uF - RA - 0.02, 0.36), (uR + RA + 0.02, 0.36)], [(uF - RA - 0.02, 0.30), (uR + RA + 0.02, 0.30)], 26, 1), 'plastic')
    mirror_(0.66, 1.0, fP(0.66), 'trim')
    topd(rect(-0.03, 0.03, -1.42, -1.25, 2, 4)[:, :, ::-1], 'trim', 0.03)
# lettrage (police de Blender), posé sur la carrosserie
def lettering(text, usign, w, width, hgt_):
    cu = bpy.data.curves.new('txt', 'FONT'); cu.body = text; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'; cu.extrude = 0.004; cu.space_character = 1.6
    ot = bpy.data.objects.new('txt', cu); scene.collection.objects.link(ot)
    mt = bpy.data.meshes.new_from_object(ot.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(ot)
    xs = [v.co.x for v in mt.vertices]; ys = [v.co.y for v in mt.vertices]; sx = width / (max(xs) - min(xs)); sy = hgt_ / (max(ys) - min(ys))
    h = project([(0, w)], FRONT[0] if usign > 0 else REAR[0], FRONT[1] if usign > 0 else REAR[1], 0)[0]
    if h is None: return
    M = Matrix.Translation((0, h[1] - usign * 0.004, w)) @ (Matrix.Rotation(math.pi, 4, 'Z') if usign < 0 else Matrix.Identity(4)) @ Matrix.Rotation(math.pi / 2, 4, 'X') @ Matrix.Diagonal((sx, sy, 1, 1))
    add([tuple(M @ v.co) for v in mt.vertices], [tuple(p_.vertices) for p_ in mt.polygons], 'chrome')
if NAME == 'range': lettering('RANGE ROVER', 1, 1.168, 0.56, 0.03); lettering('RANGE ROVER', -1, 1.015, 0.66, 0.042)
# essuie-glaces
for sgn, ln in ((1, 0.62), (-1, 0.52)):
    uw = S['cab'][0][0] - 0.03; zw = fT(uw) + 0.02
    box(conv(uw, sgn * 0.12 + 0.2, zw), (ln, 0.018, 0.012), 'trim', Matrix.Rotation(0.05 * sgn, 4, 'Z'))

# ------------------------------------------------------------------ maillage final, arêtes vives, occlusion ambiante par sommet
bm.free()
fm = bpy.data.meshes.new(NAME); fm.from_pydata(V, [], F); fm.update()
for n in MATN: fm.materials.append(MAT[n])
for i, p in enumerate(fm.polygons): p.material_index = FM[i]
uvl = fm.uv_layers.new(name='UVMap')
for p, uv in zip(fm.polygons, FUV):
    if uv:
        for k, li in enumerate(p.loop_indices): uvl.data[li].uv = uv[k]
fm.shade_smooth(); fm.set_sharp_from_angle(angle=math.radians(38))
ob = bpy.data.objects.new(NAME, fm); scene.collection.objects.link(ob)
fm.calc_loop_triangles() if hasattr(fm, 'calc_loop_triangles') else None
bmf = bmesh.new(); bmf.from_mesh(fm); bmf.normal_update(); tree = BVHTree.FromBMesh(bmf)
rng = np.random.default_rng(3); NR = 20
dirs = rng.normal(size=(NR, 3)); dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
col = fm.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
for v in bmf.verts:
    n = v.normal; p = v.co + n * 0.012; occ = 0.0; tot = 0.0
    for d in dirs:
        dv = Vector(d); c = dv.dot(n)
        if c < 0: dv = -dv; c = -c
        tot += c
        if dv.z < 0 and p.z / -dv.z < 0.9: occ += c; continue
        h = tree.ray_cast(p, dv, 0.9)
        if h[0] is not None: occ += c
    a = 1 - occ / max(tot, 1e-6); a = 0.3 + 0.7 * a ** 0.8
    col.data[v.index].color = (a, a, a, 1)
bmf.free()
fm.color_attributes.active_color = col
print('[voiture]', NAME, 'sommets', len(fm.vertices), 'faces', len(fm.polygons))

bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob
bpy.data.objects.remove(body)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, NAME + '.glb'), export_format='GLB', use_selection=True, export_yup=True, export_apply=True,
                          export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_active_vertex_color_when_no_material=True, export_materials='EXPORT', export_normals=True, export_texcoords=True)
print('[voiture] écrit', os.path.join(OUT, NAME + '.glb'), os.path.getsize(os.path.join(OUT, NAME + '.glb')) // 1024, 'ko')

# ------------------------------------------------------------------ rendus de contrôle
if SHOT:
    scene.render.engine = 'BLENDER_EEVEE'; scene.render.resolution_x = 1400; scene.render.resolution_y = 800
    w = bpy.data.worlds.new('w'); scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.8, 0.9, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.9
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sun.data.energy = 3.5; sun.rotation_euler = (0.9, 0.2, 0.7); scene.collection.objects.link(sun)
    gm = bpy.data.meshes.new('g'); gm.from_pydata([(-20, -20, 0), (20, -20, 0), (20, 20, 0), (-20, 20, 0)], [], [(0, 1, 2, 3)]); g = bpy.data.objects.new('g', gm); scene.collection.objects.link(g)
    gmat = bpy.data.materials.new('gr'); gmat.use_nodes = True; gmat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.35, 0.35, 0.36, 1); gm.materials.append(gmat)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); cam.data.lens = 50; scene.collection.objects.link(cam); scene.camera = cam
    for tag, pos in (('a', (3.6, -6.0, 1.15)), ('b', (-4.4, 5.4, 1.9)), ('c', (7.5, 0.0, 1.1))):
        cam.location = pos; d = Vector((0, 0, 0.75)) - Vector(pos); cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = SHOT.replace('.png', '-' + tag + '.png'); bpy.ops.render.render(write_still=True)
