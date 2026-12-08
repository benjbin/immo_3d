# Dressing complet, sculpté d'une pièce : caisson en chêne (montants, fond, tablettes, plinthe, tiroirs à poignées),
# tringles, vêtements sur cintres simulés en tissu (patrons épinglés puis lâchés sous la gravité), linge plié en piles
# qui s'épousent, boîtes de rangement. Le fil du chêne scanné suit la longueur de chaque planche ; les ombres propres
# (dessous de tablettes, fond, plis) sont cuites dans la couleur. Sortie : glTF au format de 3d/models.js.
#   Blender -b -P outils/meubles/dressing.py -- <dossier 3d/assets/models> [nom=canopee_dressing] [rendu.png]
#   DR_BAKE=0 : pas de textures ni d'export (mise au point des formes avec le rendu de contrôle)
# Repère Blender : x le long du meuble, y profondeur (fond en y = 0, façade vers −y), z hauteur (sol en 0).
import bpy, sys, os, math, json, time
import numpy as np
from mathutils import Vector

A = sys.argv[sys.argv.index('--') + 1:]
OUT = A[0]; NAME = A[1] if len(A) > 1 else 'canopee_dressing'; SHOT = A[2] if len(A) > 2 else None
BAKE = os.environ.get('DR_BAKE', '1') != '0'; RES = int(os.environ.get('DR_RES', 4096))
STEP = float(os.environ.get('DR_STEP', 0.024)); FR = int(os.environ.get('DR_FRAMES', 110))
GRAV = float(os.environ.get('DR_GRAV', 0.5)); PRES = float(os.environ.get('DR_PRES', 0.15)); KEEP = float(os.environ.get('DR_KEEP', 1.0))
L, H, D, T, BK = 2.4, 2.49, 0.56, 0.019, 0.008          # longueur, hauteur, profondeur, épaisseur des panneaux, fond
NB = 3; BW = L / NB; ZR = H - 0.40; YR = -0.292; ROD = 0.05; TOPS = H - 0.32
TW, TF = 0.6, 0.3                                        # pas des textures de détail (chêne, lin), en mètres
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
rng = np.random.default_rng(7)
T0 = time.time()
def log(*a): print('[dressing %5.1fs]' % (time.time() - T0), *a, flush=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------------------------------------------------------------- matières
def mat_attr(name, rough, metal=0.0, wood=False):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    at = nt.nodes.new('ShaderNodeAttribute'); at.attribute_name = 'Col'; src = at.outputs['Color']
    if wood:
        uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'detail'; tx = nt.nodes.new('ShaderNodeTexImage')
        tx.image = bpy.data.images.load(os.path.join(ROOT, '3d', 'assets', 'textures', 'oak_diff.jpg')); nt.links.new(uv.outputs[0], tx.inputs[0])
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1
        nt.links.new(tx.outputs[0], mx.inputs[6]); nt.links.new(at.outputs['Color'], mx.inputs[7]); src = mx.outputs[2]
    nt.links.new(src, b.inputs['Base Color']); return m
def mat_plain(name, col, rough, stripes=False):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Roughness'].default_value = rough
    if stripes:
        tc = nt.nodes.new('ShaderNodeTexCoord'); w = nt.nodes.new('ShaderNodeTexWave'); w.wave_type = 'BANDS'; w.bands_direction = 'X'; w.inputs['Scale'].default_value = 190
        r = nt.nodes.new('ShaderNodeMapRange'); r.inputs[1].default_value = 0.35; r.inputs[2].default_value = 0.65
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.inputs[6].default_value = (*col, 1); mx.inputs[7].default_value = (0.9, 0.9, 0.88, 1)
        nt.links.new(tc.outputs['UV'], w.inputs['Vector']); nt.links.new(w.outputs[0], r.inputs[0]); nt.links.new(r.outputs[0], mx.inputs[0]); nt.links.new(mx.outputs[2], b.inputs['Base Color'])
    return m
M_BOIS = mat_attr('bois', 0.55, 0.0, True); M_METAL = mat_attr('metal', 0.3, 1.0); M_TISSU = mat_attr('tissu', 0.95)

# ---------------------------------------------------------------- accumulateurs de géométrie (un maillage par matière)
class Acc:
    def __init__(s): s.v = []; s.f = []; s.uv = []; s.dt = []; s.col = []
    def add(s, verts, faces, uvs, dets, col):
        o = len(s.v); s.v += [tuple(p) for p in verts]
        for f, u, d in zip(faces, uvs, dets): s.f.append(tuple(o + i for i in f)); s.uv.append(u); s.dt.append(d); s.col.append(col)
    def build(s, name, mat):
        me = bpy.data.meshes.new(name); me.from_pydata(s.v, [], s.f); me.update()
        me.uv_layers.new(name='UVMap'); me.uv_layers.new(name='detail'); me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        # couches relues par leur nom après création (en créer une autre invalide les références), remplies d'un bloc
        me.uv_layers['UVMap'].data.foreach_set('uv', np.array([c for u in s.uv for c in u], dtype=np.float32).ravel())
        me.uv_layers['detail'].data.foreach_set('uv', np.array([c for u in s.dt for c in u], dtype=np.float32).ravel())
        me.color_attributes['Col'].data.foreach_set('color', np.array([(*c, 1) for f, c in zip(s.f, s.col) for _ in f], dtype=np.float32).ravel())
        for p in me.polygons: p.use_smooth = True
        ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob); ob.data.materials.append(mat); return ob
BOIS, METAL, TISSU = Acc(), Acc(), Acc()
OAK = np.array((1.0, 0.965, 0.92))
def tint(c, j=0.04): return tuple(np.clip(np.array(c) * (1 + (rng.random() - 0.5) * 2 * j), 0, 1))

def board(x0, x1, y0, y1, z0, z1, grain=None, col=None, skip='', acc=BOIS, seg=0.12, tile=TW):
    """Panneau : six faces en grilles (lumière par sommet), fil du bois le long de l'axe `grain` (plus grande cote par défaut)."""
    lo, hi = np.array((x0, y0, z0), float), np.array((x1, y1, z1), float); size = hi - lo
    if grain is None: grain = int(np.argmax(size))
    col = tint(OAK) if col is None else col; off = rng.random(2) * 5
    for ax in range(3):
        for sd in (0, 1):
            if ('xyz'[ax] + '-+'[sd]) in skip: continue
            a, b = [i for i in range(3) if i != ax]
            na, nb = max(1, int(math.ceil(size[a] / seg))), max(1, int(math.ceil(size[b] / seg)))
            ga, gb = np.linspace(lo[a], hi[a], na + 1), np.linspace(lo[b], hi[b], nb + 1)
            verts, uvs = [], []
            for i in range(na + 1):
                for j in range(nb + 1):
                    p = [0, 0, 0]; p[ax] = hi[ax] if sd else lo[ax]; p[a] = ga[i]; p[b] = gb[j]; verts.append(p)
            faces, fu, fd = [], [], []
            def duv(p):   # (travers, fil) : le fil du scan court le long de v
                g = p[grain]; c = p[a] if a != grain else (p[b] if b != grain else p[a])
                if ax == grain: g, c = p[b], p[a]          # bois de bout : sans importance
                return (c / tile + off[0], g / tile + off[1])
            for i in range(na):
                for j in range(nb):
                    q = [i * (nb + 1) + j, (i + 1) * (nb + 1) + j, (i + 1) * (nb + 1) + j + 1, i * (nb + 1) + j + 1]
                    # orientation : normale vers l'extérieur
                    n = np.cross(np.array(verts[q[1]]) - verts[q[0]], np.array(verts[q[3]]) - verts[q[0]])
                    if (n[ax] > 0) != bool(sd): q = q[::-1]
                    faces.append(q); fu.append([(verts[k][a], verts[k][b]) for k in q]); fd.append([duv(verts[k]) for k in q])
            acc.add(verts, faces, fu, fd, col)

def axis(a, r, m):   # deux pas par quart de rond (0°, 22,5°, 45° de chaque côté de l'arête)
    if a - r < 1e-6: return np.array([-a, -a + 0.586 * r, 0.0, a - 0.586 * r, a])
    return np.concatenate([[-a, -a + 0.586 * r], np.linspace(-a + r, a - r, max(2, m)), [a - 0.586 * r, a]])
def rbox(c, half, r, col, acc=TISSU, m=(4, 4, 2), deform=None, rz=0.0, tile=TF):
    """Boîte à arêtes arrondies, sommets partagés (ombrage lisse), dépliée face par face ; `deform(P0, P)` la sculpte."""
    ax = [axis(half[i], min(r, half[i]), m[i]) for i in range(3)]; n = [len(a) for a in ax]; idx, P0 = {}, []
    def vid(i, j, k):
        if (i, j, k) not in idx: idx[(i, j, k)] = len(P0); P0.append((ax[0][i], ax[1][j], ax[2][k]))
        return idx[(i, j, k)]
    faces, fax = [], []
    for a_ in range(3):
        b_, c_ = [i for i in range(3) if i != a_]
        for sd in (0, 1):
            for i in range(n[b_] - 1):
                for j in range(n[c_] - 1):
                    q = []
                    for di, dj in ((0, 0), (1, 0), (1, 1), (0, 1)):
                        t = [0, 0, 0]; t[a_] = n[a_] - 1 if sd else 0; t[b_] = i + di; t[c_] = j + dj; q.append(vid(*t))
                    faces.append(q); fax.append((a_, sd, b_, c_))
    P0 = np.array(P0); hv = np.array(half); rr = np.minimum(r, hv); Q = np.clip(P0, -(hv - rr), hv - rr); dq = P0 - Q
    nrm = np.linalg.norm(dq / rr, axis=1); P = Q + dq / np.maximum(nrm, 1e-9)[:, None]
    if deform is not None: P = deform(P0, P)
    cs, sn = math.cos(rz), math.sin(rz); W = np.stack([P[:, 0] * cs - P[:, 1] * sn, P[:, 0] * sn + P[:, 1] * cs, P[:, 2]], 1) + np.array(c)
    ctr = W.mean(0); off = rng.random(2) * 3; fo, fu, fd = [], [], []
    for q, (a_, sd, b_, c_) in zip(faces, fax):
        nn = np.cross(W[q[1]] - W[q[0]], W[q[3]] - W[q[0]])
        if np.dot(nn, W[q].mean(0) - ctr) < 0: q = q[::-1]
        u = [(P0[k][b_] + (sd * 2 + a_) * 0.0, P0[k][c_]) for k in q]; fo.append(q); fu.append(u); fd.append([(a / tile + off[0], b / tile + off[1]) for a, b in u])
    # îlots séparés par face du cube : on dédouble les sommets par face pour le dépliage seulement (uv par coin), la maille reste soudée
    acc.add(W, fo, fu, fd, col)

def tube_acc(acc, pts, r, col, sides=10, tile=TW):
    P = np.array(pts, float); n = len(P); Tn = np.gradient(P, axis=0); Tn /= np.linalg.norm(Tn, axis=1)[:, None]
    N1 = np.cross(Tn, np.array([0, 0, 1.0])); bad = np.linalg.norm(N1, axis=1) < 1e-6; N1[bad] = np.cross(Tn[bad], np.array([0, 1.0, 0])); N1 /= np.linalg.norm(N1, axis=1)[:, None]; N2 = np.cross(Tn, N1)
    arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]); w = 2 * math.pi * r / sides
    vs = [P[a] + r * (math.cos(2 * math.pi * b / sides) * N1[a] + math.sin(2 * math.pi * b / sides) * N2[a]) for a in range(n) for b in range(sides)]
    fs, uvs = [], []
    for a in range(n - 1):
        for b in range(sides):
            b2 = (b + 1) % sides; fs.append((a * sides + b, a * sides + b2, (a + 1) * sides + b2, (a + 1) * sides + b))
            uvs.append(((b * w, arc[a]), ((b + 1) * w, arc[a]), ((b + 1) * w, arc[a + 1]), (b * w, arc[a + 1])))
    fs.append(tuple(range(sides))); fs.append(tuple((n - 1) * sides + b for b in range(sides))[::-1]); uvs += [tuple((0.001 * b, 0.0) for b in range(sides))] * 2
    acc.add(vs, fs, uvs, [[(a / tile, b / tile) for a, b in u] for u in uvs], col)

# ---------------------------------------------------------------- caisson
XS = [-L / 2 + i * BW for i in range(NB + 1)]
board(-L / 2, L / 2, -BK, 0, 0, H, grain=2, skip='y+', col=tint(OAK * 0.97))                               # fond
for i, x in enumerate(XS):                                                                                  # montants
    board(x - T / 2 if 0 < i < NB else (x if i == 0 else x - T), x + T / 2 if 0 < i < NB else (x + T if i == 0 else x), -D, -BK, 0, H, grain=2)
BAY = []
for i in range(NB):
    x0 = XS[i] + (T if i == 0 else T / 2); x1 = XS[i + 1] - (T if i == NB - 1 else T / 2); BAY.append((x0, x1))
    board(x0, x1, -D, -BK, H - T, H, grain=0)                                                               # dessus
    board(x0, x1, -D, -BK, TOPS - T, TOPS, grain=0)                                                         # tablette haute
    board(x0, x1, -D, -BK, 0.07, 0.07 + T, grain=0)                                                         # fond de caisson
    board(x0, x1, -D + 0.04, -D + 0.04 + T, 0, 0.07, grain=0, col=tint(OAK * 0.9))                          # plinthe en retrait
FLOOR = 0.07 + T
SHELF = [0.43, 0.79, 1.15, 1.51, 1.87]
for s in SHELF: board(BAY[1][0], BAY[1][1], -D + 0.004, -BK, s - T, s, grain=0)
# travée 0 : deux tiroirs sous un plateau, poignées barres noires
x0, x1 = BAY[0]; DT = 0.555
board(x0, x1, -D, -BK, DT, DT + T, grain=0)
hd = (DT - FLOOR - 3 * 0.003) / 2
for k in range(2):
    z0 = FLOOR + 0.003 + k * (hd + 0.003)
    board(x0 + 0.002, x1 - 0.002, -D + 0.002, -D + 0.002 + T, z0, z0 + hd, grain=0, col=tint(OAK * 1.0, 0.02))
    board(x0 + 0.002, x1 - 0.002, -D + 0.03, -D + 0.034, z0 - 0.003, z0 + hd + 0.003, grain=0, col=(0.03, 0.028, 0.026), seg=0.5)   # ombre des joints
    xc, zc, yb = (x0 + x1) / 2, z0 + hd * 0.72, -D - 0.024
    tube_acc(BOIS, [(xc - 0.11, yb, zc), (xc + 0.11, yb, zc)], 0.0055, (0.035, 0.035, 0.035), 10)
    for dx in (-0.08, 0.08): tube_acc(BOIS, [(xc + dx, -D + 0.002, zc), (xc + dx, yb, zc)], 0.004, (0.035, 0.035, 0.035), 8)
# tringles chromées et leurs supports
STEELC = (0.62, 0.62, 0.64)
for b in (0, 2):
    x0, x1 = BAY[b]
    tube_acc(METAL, [(x0, YR, ZR), ((x0 + x1) / 2, YR, ZR), (x1, YR, ZR)], 0.0125, STEELC, 14)
    for xe, sg in ((x0, 1), (x1, -1)): tube_acc(METAL, [(xe, YR, ZR), (xe + sg * 0.007, YR, ZR)], 0.024, STEELC, 18)

# ---------------------------------------------------------------- linge plié : piles dont chaque pièce épouse la précédente
PALETTE = [(0.86, 0.84, 0.79), (0.78, 0.72, 0.62), (0.55, 0.57, 0.58), (0.10, 0.13, 0.20), (0.28, 0.33, 0.25), (0.62, 0.33, 0.22), (0.90, 0.89, 0.87),
           (0.34, 0.42, 0.53), (0.70, 0.60, 0.48), (0.19, 0.19, 0.20), (0.74, 0.77, 0.74), (0.50, 0.41, 0.33)]
def waves(amp):
    k = [(rng.random(2) - 0.5) * 2 * math.pi / w for w in (0.09, 0.14, 0.22, 0.31)]; ph = rng.random(4) * 6.28; am = amp * (0.5 + rng.random(4)) / 2.2
    return lambda x, y: sum(a * np.sin(q[0] * x + q[1] * y + p) for q, p, a in zip(k, ph, am))
def stack(xc, yf, z0, count, w, dep, th, colors, folds=1):
    """Pile de `count` pièces ; `yf` = bord avant (pli côté façade). Dessous de chaque pièce = dessus de la précédente."""
    prev = (lambda x, y: 0 * x); zb = z0
    for i in range(count):
        c = th * (0.85 + rng.random() * 0.3) / 2; a = w * (0.94 + rng.random() * 0.1) / 2; b = dep * (0.94 + rng.random() * 0.1) / 2
        dx, dy, rz = (rng.random() - 0.5) * 0.016, rng.random() * 0.014, (rng.random() - 0.5) * 0.07
        top = waves(0.0045 + c * 0.12); cx, cy = xc + dx, yf + b + dy; lower = prev; nf = folds if c > 0.012 else 1
        def deform(P0, P, a=a, b=b, c=c, cx=cx, cy=cy, lower=lower, top=top, nf=nf):
            P = P.copy(); hx, hy = P[:, 0] - np.clip(P[:, 0], -(a - c), a - c), P[:, 1] - np.clip(P[:, 1], -(b - c), b - c)
            hn = np.sqrt(hx * hx + hy * hy); side = np.clip(hn / c, 0, 1)                       # 1 sur le pourtour, 0 sur les plats
            front = np.clip((P[:, 1] + b) / (0.25 * b) - 0.6, 0, 1)                             # pas de sillon sur le pli avant
            g = sum(np.exp(-((P[:, 2] - zc) / (0.2 * c / nf)) ** 2) for zc in ([0.0] if nf == 1 else [-c / 3, c / 3]))
            pull = 0.42 * c * g * side * front
            P[:, 0] -= pull * hx / np.maximum(hn, 1e-9); P[:, 1] -= pull * hy / np.maximum(hn, 1e-9)
            P[:, 1] -= 0.10 * c * (1 - front) * side * (1 - (P[:, 2] / c) ** 2)                  # pli avant plus plein
            wx, wy = P[:, 0] + cx, P[:, 1] + cy; t = (P[:, 2] + c) / (2 * c)
            P[:, 2] = lower(wx, wy) * (1 - t) + (2 * c + top(wx, wy)) * t - c
            return P
        col = tint(colors[int(rng.integers(len(colors)))], 0.05)
        rbox((cx, cy, zb + c), (a, b, c), c, col, m=(3, 4, 1), deform=deform, rz=rz)
        zb += 2 * c; prev = (lambda x, y, top=top, lower=lower: top(x, y) * 0.8)
    return zb
def crate(xc, yf, z0, w, dep, h, col, lid=True, label=True):
    """Boîte de rangement en toile, couvercle emboîté, porte-étiquette en métal."""
    b = dep / 2; rbox((xc, yf + b, z0 + h / 2), (w / 2, b, h / 2), 0.007, col, m=(2, 2, 2))
    if lid: rbox((xc, yf + b, z0 + h - 0.02), (w / 2 + 0.004, b + 0.004, 0.022), 0.006, tuple(np.array(col) * 0.93), m=(2, 2, 2))
    if label:
        zc = z0 + h * 0.42
        for (dx0, dx1, dz0, dz1) in ((-0.035, 0.035, 0.018, 0.022), (-0.035, 0.035, -0.022, -0.018), (-0.035, -0.031, -0.022, 0.022), (0.031, 0.035, -0.022, 0.022)):
            board(xc + dx0, xc + dx1, yf - 0.0025, yf + 0.001, zc + dz0, zc + dz1, acc=METAL, col=(0.72, 0.6, 0.38), seg=0.5)
        board(xc - 0.031, xc + 0.031, yf - 0.0012, yf + 0.001, zc - 0.018, zc + 0.018, acc=TISSU, col=(0.93, 0.92, 0.88), seg=0.5, tile=TF)
    return z0 + h
YF = -D + 0.035
LIN = [(0.80, 0.76, 0.68), (0.72, 0.68, 0.61), (0.36, 0.36, 0.36), (0.63, 0.60, 0.54)]
# travée centrale : piles de pulls, tee-shirts, jeans, serviettes
x0, x1 = BAY[1]; wb = x1 - x0
PLAN = [  # par tablette, de bas en haut : (nombre de piles, épaisseur, plis, hauteur max)
    (2, 0.05, 2, 0.24), (3, 0.045, 2, 0.26), (3, 0.026, 1, 0.2), (2, 0.05, 2, 0.24), (3, 0.03, 1, 0.22), (3, 0.045, 2, 0.24)]
for (np_, th, nf, hmax), zs in zip(PLAN, [FLOOR] + SHELF):
    wd = min(0.30, (wb - 0.05) / np_ - 0.02)
    for k in range(np_):
        if rng.random() < 0.12: continue
        xc = x0 + 0.025 + (k + 0.5) * (wb - 0.05) / np_; cnt = max(1, int((hmax * (0.45 + rng.random() * 0.55)) / th))
        pal = [PALETTE[int(i)] for i in rng.choice(len(PALETTE), 4, replace=False)]
        stack(xc, YF + rng.random() * 0.03, zs, cnt, wd, 0.33 + rng.random() * 0.05, th, pal, nf)
# au-dessus des tiroirs : boîtes empilées et pile de jeans
x0, x1 = BAY[0]; z = crate(x0 + 0.20, YF, DT + T, 0.33, 0.40, 0.21, LIN[0]); crate(x0 + 0.205, YF + 0.01, z, 0.33, 0.40, 0.21, LIN[2])
stack(x1 - 0.19, YF + 0.02, DT + T, 5, 0.27, 0.36, 0.04, [(0.16, 0.22, 0.33), (0.24, 0.31, 0.43), (0.10, 0.12, 0.17), (0.42, 0.50, 0.60)], 2)
# sous les manteaux : boîtes
x0, x1 = BAY[2]; crate(x0 + 0.21, YF, FLOOR, 0.36, 0.42, 0.27, LIN[1])
z = FLOOR
for k in range(3): z = crate(x1 - 0.17 + (rng.random() - 0.5) * 0.012, YF + rng.random() * 0.012, z, 0.24, 0.34, 0.125, [(0.88, 0.87, 0.84), (0.14, 0.14, 0.15), (0.70, 0.62, 0.50)][k], label=False)
# tablette haute : boîtes, couettes pliées
x0, x1 = BAY[0]; crate(x0 + 0.2, YF, TOPS, 0.34, 0.42, 0.24, LIN[3]); crate(x1 - 0.2, YF + 0.008, TOPS, 0.34, 0.42, 0.24, LIN[0])
x0, x1 = BAY[1]; stack((x0 + x1) / 2, YF, TOPS, 2, 0.62, 0.44, 0.115, [(0.90, 0.89, 0.86), (0.80, 0.78, 0.73)], 2)
x0, x1 = BAY[2]; crate(x0 + 0.2, YF, TOPS, 0.34, 0.42, 0.24, LIN[2]); stack(x1 - 0.2, YF + 0.01, TOPS, 3, 0.32, 0.42, 0.07, [(0.76, 0.70, 0.60), (0.56, 0.58, 0.56), (0.88, 0.86, 0.82)], 2)

# ---------------------------------------------------------------- vêtements sur cintres (simulation de tissu)
KINDS = {  # demi-largeur d'épaules, longueur, manche, demi-épaisseur sur le cintre, évasement, raideur, plis, pression
    'chemise': dict(sw=0.205, ln=0.74, sl=0.60, th=0.012, fl=0.012, bend=0.5, pl=0.006, lam=0.11, pr=1.0),
    'maille':  dict(sw=0.210, ln=0.66, sl=0.58, th=0.016, fl=0.0, bend=0.9, pl=0.005, lam=0.13, pr=1.0),
    'veste':   dict(sw=0.220, ln=0.72, sl=0.61, th=0.024, fl=0.008, bend=3.0, pl=0.003, lam=0.16, pr=1.6),
    'robe':    dict(sw=0.170, ln=1.08, sl=0.0, th=0.009, fl=0.07, bend=0.3, pl=0.015, lam=0.085, pr=0.25),
    'manteau': dict(sw=0.222, ln=1.02, sl=0.62, th=0.026, fl=0.03, bend=3.5, pl=0.006, lam=0.17, pr=1.6),
}
ROWS = {0: [('chemise', (0.90, 0.89, 0.86), None), ('chemise', (0.60, 0.69, 0.80), 'rayures'), ('veste', (0.045, 0.055, 0.085), None), ('maille', (0.62, 0.55, 0.44), None),
            ('chemise', (0.86, 0.84, 0.79), None), ('veste', (0.115, 0.105, 0.095), None), ('maille', (0.28, 0.34, 0.26), None), ('chemise', (0.36, 0.45, 0.58), None),
            ('veste', (0.36, 0.22, 0.13), None), ('chemise', (0.88, 0.86, 0.84), None)],
        2: [('manteau', (0.05, 0.05, 0.055), None), ('robe', (0.80, 0.77, 0.70), None), ('manteau', (0.55, 0.45, 0.33), None), ('robe', (0.30, 0.37, 0.28), None),
            ('robe', (0.88, 0.87, 0.84), 'rayures'), ('manteau', (0.07, 0.085, 0.13), None), ('robe', (0.42, 0.20, 0.14), None), ('chemise', (0.84, 0.82, 0.78), None)]}
SLW, SQZ, SLOPE = 0.13, 0.42, 0.27
def top(y): return -SLOPE * abs(y) - (0.028 * max(0.0, 1 - (abs(y) / 0.065) ** 2))
def coords(ob):
    co = np.zeros(len(ob.data.vertices) * 3, dtype=np.float32); ob.data.vertices.foreach_get('co', co); return co.reshape(-1, 3).astype(np.float64)
def set_coords(ob, co): ob.data.vertices.foreach_set('co', co.astype(np.float32).ravel()); ob.data.update()
PAIRS = {}
def garment(name, k):
    sw, ln, sl, th, fl = k['sw'], k['ln'], k['sl'], k['th'], k['fl']
    ys = np.arange(-0.52, 0.5201, STEP); zs = np.arange(0.0, -ln - 0.03, -STEP); ny, nz = len(ys), len(zs); arm = top(sw)
    def inside(y, z):
        ay = abs(y)
        if ay <= sw: return z <= top(y) and z >= -ln
        return False
    cell = np.array([[inside((ys[i] + ys[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2) for j in range(nz - 1)] for i in range(ny - 1)])
    used = np.zeros((ny, nz), bool); edge = np.zeros((ny, nz), bool)
    for i in range(ny):
        for j in range(nz):
            around = [cell[a, b] if 0 <= a < ny - 1 and 0 <= b < nz - 1 else False for a, b in ((i - 1, j - 1), (i, j - 1), (i - 1, j), (i, j))]
            used[i, j] = any(around); edge[i, j] = any(around) and not all(around)
    co, idx, pin = [], {}, []; ph = rng.random(3) * 6.28
    for side in (-1, 1):
        for i in range(ny):
            for j in range(nz):
                if not used[i, j]: continue
                key = (i, j, 0 if edge[i, j] else side)
                if key in idx: continue
                y, z = ys[i], zs[j]; shoulder = z >= top(y) - 2.6 * STEP
                if j == 0 or not used[i, j - 1]: z = top(y)
                dn = min(1.0, -z / ln)
                if abs(y) <= sw + 1e-6: y *= 1 + fl / sw * dn
                # plis verticaux déjà amorcés (les deux faces ensemble), de plus en plus amples vers l'ourlet
                wr = k['pl'] * dn ** 1.3 * math.sin(2 * math.pi * y / k['lam'] + ph[0]) + 0.5 * k['pl'] * dn * math.sin(2 * math.pi * y / (k['lam'] * 0.47) + ph[1])
                x = (0.0 if edge[i, j] else side * (th if shoulder else 0.006)) + (0 if shoulder else wr)
                idx[key] = len(co); co.append((x, y, z))
                if shoulder: pin.append(idx[key])
    faces, fside = [], []
    for side in (-1, 1):
        for i in range(ny - 1):
            for j in range(nz - 1):
                if not cell[i, j]: continue
                q = [idx[(a, b, 0 if edge[a, b] else side)] for a, b in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                faces.append(tuple(q[::-1]) if side > 0 else tuple(q)); fside.append(side)      # normales vers l'extérieur
    me = bpy.data.meshes.new(name); me.from_pydata(co, [], faces); me.update()
    for p in me.polygons: p.use_smooth = True
    me.uv_layers.new(name='UVMap'); me.uv_layers.new(name='detail'); du, dv = rng.random() * 3, rng.random() * 3
    cu = np.array([(co[v][1] + (1.2 if sd > 0 else 0), co[v][2]) for f_, sd in zip(faces, fside) for v in f_], dtype=np.float32)
    me.uv_layers['UVMap'].data.foreach_set('uv', cu.ravel()); me.uv_layers['detail'].data.foreach_set('uv', (cu / TF + np.array([du, dv], dtype=np.float32)).ravel())
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    PAIRS[name] = np.array([(idx[(i, j, 1)], idx[(i, j, -1)]) for (i, j, sd) in idx if sd == 1 and (i, j, -1) in idx])
    vg = ob.vertex_groups.new(name='pin'); vg.add([int(i) for i in pin], 1.0, 'REPLACE')
    m = ob.modifiers.new('tissu', 'CLOTH'); s = m.settings
    s.quality = 10; s.mass = 0.3; s.vertex_group_mass = 'pin'; s.pin_stiffness = 1.0
    s.tension_stiffness = 18; s.compression_stiffness = 18; s.shear_stiffness = 7; s.bending_stiffness = k['bend']
    s.tension_damping = 5; s.compression_damping = 5; s.shear_damping = 5; s.bending_damping = 0.5; s.air_damping = 2.5
    s.use_pressure = True; s.uniform_pressure_force = PRES * k['pr']; s.shrink_min = -0.02; s.effector_weights.gravity = GRAV
    m.collision_settings.use_collision = False; m.collision_settings.use_self_collision = False
    m.point_cache.frame_start = 1; m.point_cache.frame_end = FR
    return ob

def sleeve(k, sgn, mat, name):
    """Manche : tube de tissu aplati qui tombe de la pointe d'épaule, plis en long, légèrement balancé, poignet resserré."""
    sw, th, ln = k['sw'], k['th'], k['sl']; NS, SD = 18, 12; ph = rng.random(4) * 6.28; zt = -SLOPE * sw + 0.004
    thick = th > 0.02; a0 = 0.064 if thick else 0.056; b0 = th + (0.016 if thick else 0.011); circ = 2 * math.pi * math.sqrt((a0 * a0 + b0 * b0) / 2)
    vs, fs, uv = [], [], []
    for i in range(NS + 1):
        t = i / NS; z = zt - t * ln; grow = min(1.0, 0.35 + t * 9); cuff = 1 - 0.22 * t - (0.12 if t > 0.93 else 0)
        a, b = a0 * grow * cuff, b0 * min(1.0, 0.7 + t * 6) * (1 - 0.3 * t)
        yc = sgn * (sw - 0.034 + 0.012 * math.sin(2.1 * t + ph[0]) * t); xc = 0.014 * math.sin(2.6 * t + ph[1]) * t + 0.01 * t * math.sin(ph[2])
        for j in range(SD):
            an = 2 * math.pi * j / SD; fold = 1 + (0.10 * math.sin(3 * an + ph[3] + 3.5 * t) + 0.06 * math.sin(5 * an + ph[0] - 6 * t)) * min(1.0, t * 4)
            vs.append((xc + b * math.cos(an) * fold, yc + a * math.sin(an) * fold, z))
    for i in range(NS):
        for j in range(SD):
            j2 = (j + 1) % SD; fs.append(((i + 1) * SD + j, (i + 1) * SD + j2, i * SD + j2, i * SD + j))
            uv.append([(j * circ / SD + 2.6, zt - (i + 1) * ln / NS), ((j + 1) * circ / SD + 2.6, zt - (i + 1) * ln / NS), ((j + 1) * circ / SD + 2.6, zt - i * ln / NS), (j * circ / SD + 2.6, zt - i * ln / NS)])
    fs.append(tuple(range(SD))); fs.append(tuple(NS * SD + j for j in range(SD))[::-1]); uv += [[(2.5 + 0.001 * j, 0.0) for j in range(SD)]] * 2
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); me.update()
    for p_ in me.polygons: p_.use_smooth = True
    me.uv_layers.new(name='UVMap'); me.uv_layers.new(name='detail'); cu = np.array([c for u in uv for c in u], dtype=np.float32); off = (rng.random(2) * 3).astype(np.float32)
    me.uv_layers['UVMap'].data.foreach_set('uv', cu.ravel()); me.uv_layers['detail'].data.foreach_set('uv', (cu / TF + off).ravel())
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob); ob.data.materials.append(mat); return ob

gar, extra = [], []
for b, row in ROWS.items():
    x0, x1 = BAY[b]; n = len(row); xs = np.linspace(x0 + 0.045, x1 - 0.045, n) + (rng.random(n) - 0.5) * 0.022
    for i, ((kind, col, pat), x) in enumerate(zip(row, xs)):
        k = dict(KINDS[kind]); k['ln'] *= 0.95 + rng.random() * 0.1
        ob = garment('%s%d_%d' % (kind, b, i), k); ob.data.materials.append(mat_plain('etoffe%d_%d' % (b, i), col, 0.95 if kind != 'veste' else 0.85, pat == 'rayures')); gar.append((ob, k, x))
log('simulation de', len(gar), 'vêtements…')
scene.frame_set(1)
for f in range(2, FR + 1): scene.frame_set(f)
HANG = [(0.52, 0.38, 0.25), (0.78, 0.66, 0.50), (0.10, 0.10, 0.10)]
for ob, k, x in gar:
    dg = bpy.context.evaluated_depsgraph_get(); ev = ob.evaluated_get(dg); co = np.zeros(len(ev.data.vertices) * 3, dtype=np.float32); ev.data.vertices.foreach_get('co', co)
    for m in list(ob.modifiers): ob.modifiers.remove(m)
    co = co.reshape(-1, 3).astype(np.float64); sw = k['sw']
    pf, pb = PAIRS[ob.name][:, 0], PAIRS[ob.name][:, 1]; mid = (co[pf, 0] + co[pb, 0]) / 2; half = np.maximum((co[pf, 0] - co[pb, 0]) / 2, 0.006)
    co[pf, 0] = mid + half; co[pb, 0] = mid - half
    # manches ramenées sous l'épaule (elles tombent le long du corps, pas à côté) : le vêtement tient dans la profondeur du meuble
    ay = np.abs(co[:, 1]); out = ay > sw; co[out, 1] = np.sign(co[out, 1]) * (sw + (ay[out] - sw) * SQZ)
    log(ob.name, 'épaisseur %.3f largeur %.3f hauteur %.3f' % tuple(co.max(0) - co.min(0)))
    rz = (rng.random() - 0.5) * 0.2; dz = -rng.random() * 0.006; c, s_ = math.cos(rz), math.sin(rz)
    R = np.array([[c, -s_, 0], [s_, c, 0], [0, 0, 1]]); O = np.array([x, YR, ZR - ROD + dz]); set_coords(ob, co @ R.T + O)
    sm = ob.modifiers.new('lisse', 'SMOOTH'); sm.factor = 0.5; sm.iterations = 5          # ourlets et poignets : plus de chiffonnage
    bpy.context.view_layer.objects.active = ob; bpy.ops.object.modifier_apply(modifier='lisse')
    if k['sl'] > 0:
        for sgn in (-1, 1):
            sl_ = sleeve(k, sgn, ob.data.materials[0], ob.name + '_m%d' % sgn); set_coords(sl_, coords(sl_) @ R.T + O); extra.append(sl_)
    hp = np.array([(0, y, -SLOPE * abs(y) - 0.012) for y in np.linspace(-sw + 0.02, sw - 0.02, 15)])
    hk = np.array([(0, 0, -0.012), (0, 0, ROD - 0.03)] + [(0, 0.0145 * math.cos(a), ROD + 0.0145 * math.sin(a)) for a in np.linspace(-math.pi / 2 - 0.2, math.pi * 0.95, 16)])
    tube_acc(BOIS, hp @ R.T + O, 0.0075 if k['th'] < 0.02 else 0.012, HANG[int(rng.integers(2))], 8)
    tube_acc(METAL, hk @ R.T + O, 0.0021, STEELC, 6)

for ob in [g[0] for g in gar] + extra:
    me = ob.data; ctr = np.array(ob.bound_box).mean(0); good = sum(1 for p_ in me.polygons if (np.array(p_.center) - ctr)[0] * p_.normal[0] > 0)
    if good < 0.7 * len(me.polygons): log('ATTENTION normales', ob.name, good, len(me.polygons))
OB_B = BOIS.build('bois', M_BOIS); OB_M = METAL.build('metal', M_METAL); OB_T = TISSU.build('tissu', M_TISSU)
bpy.context.view_layer.update()

def gpu():
    scene.render.engine = 'CYCLES'; cy = scene.cycles
    try:
        pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices()
        for d in pr.devices: d.use = d.type == 'METAL'
        cy.device = 'GPU'
    except Exception: pass
    return cy
def preview(path):
    cy = gpu(); cy.samples = 128; cy.use_denoising = True
    scene.render.resolution_x = 1600; scene.render.resolution_y = 1100
    try: scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception: pass
    w = bpy.data.worlds.new('w'); scene.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (1, 0.96, 0.9, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.35
    la = bpy.data.objects.new('l', bpy.data.lights.new('l', 'AREA')); la.data.energy = 70; la.data.size = 1.6; la.location = (0.3, -1.6, 2.45)
    la.rotation_euler = (Vector((0, -0.3, 1.0)) - la.location).to_track_quat('-Z', 'Y').to_euler(); scene.collection.objects.link(la)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); scene.collection.objects.link(cam); scene.camera = cam
    for loc, tgt, lens, sfx in [((0.0, -2.9, 1.5), (0, -0.2, 1.22), 24, ''), ((-0.75, -1.5, 1.6), (-0.75, -0.2, 1.5), 28, '-court'), ((0.0, -1.35, 1.25), (0.0, -0.2, 1.05), 28, '-piles'),
                                 ((0.85, -1.5, 1.5), (0.8, -0.2, 1.35), 28, '-long'), ((-0.2, -1.2, 0.75), (-0.75, -0.3, 0.6), 28, '-bas')]:
        cam.data.lens = lens; cam.location = loc; cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = path[:-4] + sfx + path[-4:]; bpy.ops.render.render(write_still=True)
    for o in (la, cam): bpy.data.objects.remove(o)
if SHOT: preview(SHOT); log('rendu', SHOT)
if not BAKE: sys.exit(0)

# ---------------------------------------------------------------- deux maillages (bois + métal, étoffes), dépliage, cuisson couleur × ombres propres
def select(obs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = active or obs[0]
if KEEP < 1:
    for ob, _, _ in gar:
        d = ob.modifiers.new('leger', 'DECIMATE'); d.ratio = KEEP; select([ob]); bpy.ops.object.modifier_apply(modifier='leger')
select([OB_T] + [g[0] for g in gar] + extra, OB_T); bpy.ops.object.join(); OB_T = bpy.context.object
select([OB_B, OB_M], OB_B); bpy.ops.object.join(); OB_B = bpy.context.object
for ob in (OB_B, OB_T):
    ob.data.uv_layers.active = ob.data.uv_layers['UVMap']
    select([ob]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=0.0025, rotate=True)
    bpy.ops.object.mode_set(mode='OBJECT'); bpy.ops.object.shade_smooth()
    log(ob.name, ':', len(ob.data.polygons), 'triangles')
cy = gpu(); cy.use_denoising = False
def image(name, color):
    im = bpy.data.images.new(name, RES, RES, alpha=False); im.colorspace_settings.name = 'sRGB' if color else 'Non-Color'; return im
def target(ob, im):
    for s_ in ob.material_slots:
        nt = s_.material.node_tree; n_ = nt.nodes.get('cuisson') or nt.nodes.new('ShaderNodeTexImage'); n_.name = 'cuisson'; n_.image = im; nt.nodes.active = n_
def pixels(im):
    a = np.zeros(im.size[0] * im.size[1] * 4, dtype=np.float32); im.pixels.foreach_get(a); return a.reshape(im.size[1], im.size[0], 4)
bk = scene.render.bake; bk.use_selected_to_active = False; bk.margin = 8; bk.margin_type = 'EXTEND'
w = bpy.data.worlds.new('ao'); scene.world = w; w.light_settings.distance = 0.45
AO = {}
for ob in (OB_B, OB_T):
    select([ob], ob); cy.samples = 192; im = image('ao_' + ob.name, False); target(ob, im); bpy.ops.object.bake(type='AO'); AO[ob.name] = np.clip(pixels(im)[..., 0], 0, 1).copy(); log('ombres cuites', ob.name)
# couleur : la teinte de base de chaque matière, émise telle quelle (le métal n'a pas de couleur diffuse à cuire)
for ob in (OB_B, OB_T):
    for s_ in ob.material_slots:
        nt = s_.material.node_tree; b = next(n_ for n_ in nt.nodes if n_.type == 'BSDF_PRINCIPLED'); out = next(n_ for n_ in nt.nodes if n_.type == 'OUTPUT_MATERIAL')
        e = nt.nodes.new('ShaderNodeEmission'); bc = b.inputs['Base Color']
        if bc.is_linked: nt.links.new(bc.links[0].from_socket, e.inputs[0])
        else: e.inputs[0].default_value = bc.default_value
        nt.links.new(e.outputs[0], out.inputs[0])
tex = os.path.join(OUT, NAME, 'textures'); os.makedirs(tex, exist_ok=True)
scene.view_settings.view_transform = 'Standard'; scene.view_settings.look = 'None'
K = '%dk' % (RES // 1024); cy.samples = 4
for ob, key, lo in ((OB_B, 'bois', 0.42), (OB_T, 'tissu', 0.5)):
    select([ob], ob); im = image('c_' + key, True); target(ob, im); bpy.ops.object.bake(type='EMIT')
    c = pixels(im); c[..., :3] *= (lo + (1 - lo) * AO[ob.name] ** 0.9)[..., None]; c[..., 3] = 1; im.pixels.foreach_set(c.ravel())
    im.filepath_raw = os.path.join(tex, f'{NAME}_{key}_diff_{K}.png'); im.file_format = 'PNG'; im.save(); log('couleurs cuites', key)
arm = bpy.data.images.new('arm', 4, 4, alpha=False); arm.colorspace_settings.name = 'Non-Color'
arm.pixels.foreach_set(np.tile(np.array([1, 0.3, 1, 1], dtype=np.float32), 16)); arm.filepath_raw = os.path.join(tex, f'{NAME}_metal_arm.png'); arm.file_format = 'PNG'; arm.save()

# ---------------------------------------------------------------- export glTF (y en haut, façade vers +z) : trois matières
def loops(ob):
    me = ob.data; me.calc_loop_triangles(); nl = len(me.loops); lv = np.zeros(nl, dtype=np.int32); me.loops.foreach_get('vertex_index', lv)
    co = np.zeros(len(me.vertices) * 3, dtype=np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)[lv]
    try: nr = np.zeros(nl * 3, dtype=np.float32); me.corner_normals.foreach_get('vector', nr)
    except Exception: nr = np.zeros(nl * 3, dtype=np.float32); me.loops.foreach_get('normal', nr)
    nr = nr.reshape(-1, 3); uv = np.zeros(nl * 2, dtype=np.float32); me.uv_layers['UVMap'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    u2 = np.zeros(nl * 2, dtype=np.float32); me.uv_layers['detail'].data.foreach_get('uv', u2); u2 = u2.reshape(-1, 2)
    nt = len(me.loop_triangles); tri = np.zeros(nt * 3, dtype=np.int32); me.loop_triangles.foreach_get('loops', tri)
    tp = np.zeros(nt, dtype=np.int32); me.loop_triangles.foreach_get('polygon_index', tp); pm = np.zeros(len(me.polygons), dtype=np.int32); me.polygons.foreach_get('material_index', pm)
    names = np.array([s_.material.name for s_ in ob.material_slots])[pm[tp]]
    P = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1); Nn = np.stack([nr[:, 0], nr[:, 2], -nr[:, 1]], 1); UV = np.stack([uv[:, 0], 1 - uv[:, 1]], 1); U2 = np.stack([u2[:, 0], 1 - u2[:, 1]], 1)
    return P, Nn, UV, U2, tri.reshape(-1, 3), names
PB, PT = loops(OB_B), loops(OB_T)
allP = np.concatenate([PB[0], PT[0]]); box = {'x': [float(allP[:, 0].min()), float(allP[:, 0].max())], 'y': [float(allP[:, 1].min()), float(allP[:, 1].max())], 'z': [float(allP[:, 2].min()), float(allP[:, 2].max())]}
shift = np.array([(box['x'][0] + box['x'][1]) / 2, box['y'][0], (box['z'][0] + box['z'][1]) / 2], dtype=np.float32)
blob = bytearray(); views, acc, prims = [], [], []
def view(data, target):
    views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data), 'target': target}); blob.extend(data); return len(views) - 1
def prim(D_, mask, mat):
    P, Nn, UV, U2, tri, _ = D_; tri = tri[mask]
    if not len(tri): return
    lp = tri.ravel(); P, Nn, UV, U2 = P[lp] - shift, Nn[lp], UV[lp], U2[lp].copy(); U2 -= np.floor(U2.min(0))
    key = np.round(np.concatenate([P * 1e5, Nn * 1e3, UV * 1e5, U2 * 1e4], 1)).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    P, Nn, UV, U2 = P[first].astype(np.float32), Nn[first].astype(np.float32), UV[first].astype(np.float32), U2[first].astype(np.float32); idx = inv.ravel().astype(np.uint32); n = len(P)
    a0 = len(acc)
    acc.append({'bufferView': view(P.tobytes(), 34962), 'componentType': 5126, 'count': n, 'type': 'VEC3', 'min': P.min(0).tolist(), 'max': P.max(0).tolist()})
    acc.append({'bufferView': view(Nn.tobytes(), 34962), 'componentType': 5126, 'count': n, 'type': 'VEC3'})
    acc.append({'bufferView': view(UV.tobytes(), 34962), 'componentType': 5126, 'count': n, 'type': 'VEC2'})
    acc.append({'bufferView': view(U2.tobytes(), 34962), 'componentType': 5126, 'count': n, 'type': 'VEC2'})
    acc.append({'bufferView': view(idx.tobytes(), 34963), 'componentType': 5125, 'count': int(idx.size), 'type': 'SCALAR'})
    prims.append({'attributes': {'POSITION': a0, 'NORMAL': a0 + 1, 'TEXCOORD_0': a0 + 2, 'TEXCOORD_1': a0 + 3}, 'indices': a0 + 4, 'material': mat})
    log('primitive', mat, n, 'sommets,', len(idx) // 3, 'triangles')
prim(PB, PB[5] == 'bois', 0); prim(PB, PB[5] == 'metal', 1); prim(PT, np.ones(len(PT[4]), bool), 2)
g = {'asset': {'generator': 'Canopée outils/meubles/dressing.py', 'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': NAME}],
     'materials': [
         {'name': NAME + '_bois', 'normalTexture': {'index': 1, 'texCoord': 1, 'scale': 0.5}, 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'roughnessFactor': 0.55, 'metallicFactor': 0}},
         {'name': NAME + '_metal', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 2}}},
         {'name': NAME + '_tissu', 'normalTexture': {'index': 4, 'texCoord': 1, 'scale': 0.6}, 'pbrMetallicRoughness': {'baseColorTexture': {'index': 3}, 'roughnessFactor': 0.95, 'metallicFactor': 0}}],
     'meshes': [{'name': NAME, 'primitives': prims}],
     'textures': [{'sampler': 0, 'source': i_} for i_ in range(5)],
     'images': [{'mimeType': 'image/webp', 'uri': f'textures/{NAME}_bois_diff_{K}.webp'}, {'mimeType': 'image/jpeg', 'uri': '../../textures/oak_nor.jpg'},
                {'mimeType': 'image/png', 'uri': f'textures/{NAME}_metal_arm.png'}, {'mimeType': 'image/webp', 'uri': f'textures/{NAME}_tissu_diff_{K}.webp'}, {'mimeType': 'image/jpeg', 'uri': '../../textures/linen_nor.jpg'}],
     'accessors': acc, 'bufferViews': views, 'samplers': [{'magFilter': 9729, 'minFilter': 9987}], 'buffers': [{'byteLength': len(blob), 'uri': NAME + '.bin'}]}
open(os.path.join(OUT, NAME, NAME + '.bin'), 'wb').write(bytes(blob)); json.dump(g, open(os.path.join(OUT, NAME, NAME + '.gltf'), 'w'))
size = [round(box[k][1] - box[k][0], 3) for k in 'xyz']; json.dump({'size': size, 'box': box}, open(os.path.join(OUT, NAME, 'cotes.json'), 'w'))
log('écrit', NAME, 'taille', size, 'boîte', {k_: [round(v, 3) for v in b] for k_, b in box.items()})
