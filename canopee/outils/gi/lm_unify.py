# Raccord des murs et plafonds dans la texture de lumière (après outils/gi/blender_lm.py).
# Le dépliage découpe chaque mur en dizaines d'îlots (un par pan de cloison) : à leurs bords les valeurs diffèrent un
# peu, d'où des rectangles visibles sur un mur uni et des ombres en escalier le long des encadrements. Ici, tous les
# texels d'un même plan (même mur, même plafond) sont remis dans un repère commun, en mètres, lissés ensemble
# (gaussienne de quelques centimètres, pondérée par la couverture) puis réécrits : le mur redevient continu.
#   python3 outils/gi/lm_unify.py <dossier d'export> <étage> <lm-K.png|webp> <lm-K.json> <lm-K.uv.bin> <sortie.png> [sigma_cm=4]
import sys, json, re, math
import numpy as np
from PIL import Image
SRC, K, IMG, JS, UVB, OUT = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6]
SIGMA = float(sys.argv[7]) / 100 if len(sys.argv) > 7 else 0.04
CELL = 0.015                                   # maille du repère commun (m), proche de la taille d'un texel
TARGET = re.compile(r':(wall|ceil)$')

meta = json.load(open(SRC + '/floor%d.json' % K)); pos = np.fromfile(SRC + '/floor%d.pos.bin' % K, dtype=np.float32).reshape(-1, 3)
off = {}; o = 0
for e in meta['list']: off[e['name']] = (o, e['n']); o += e['n']
info = json.load(open(JS)); uv = np.fromfile(UVB, dtype=np.uint16).reshape(-1, 2).astype(np.float64) / 65535
im = Image.open(IMG).convert('RGB'); SIZE = im.size[0]; A = np.asarray(im).astype(np.float32) / 255
lin = np.where(A <= 0.04045, A / 12.92, ((A + 0.055) / 1.055) ** 2.4)       # lumière linéaire (÷ max)

cover = np.zeros((SIZE, SIZE), bool)            # texels dont le centre est dans un triangle (tous maillages)
T_idx, T_key, T_a, T_b = [], [], [], []         # texels des murs et plafonds : indice, plan, coordonnées dans le plan
B_idx, B_tri, B_cen, B_thin = [], [], [], []; ntri = 0     # tous les texels des murs et plafonds, par triangle (faces enfouies)
T_q = []                                        # position monde des texels lissés (pour retrouver le mur voisin)
planes = {}
uo = 0
for e in info['list']:
    n = e['n']; U = uv[uo:uo + n]; uo += n
    if e['name'] not in off or off[e['name']][1] != n: continue
    P = pos[off[e['name']][0]:off[e['name']][0] + n].astype(np.float64); tgt = bool(TARGET.search(e['name']))
    X = U[:, 0] * SIZE - 0.5; Y = (1 - U[:, 1]) * SIZE - 0.5                # repère de l'image (ligne 0 en haut)
    for t in range(0, n, 3):
        x0, x1, x2 = X[t:t + 3]; y0, y1, y2 = Y[t:t + 3]
        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(den) < 1e-9: continue
        ix0 = max(0, int(math.floor(min(x0, x1, x2)))); ix1 = min(SIZE - 1, int(math.ceil(max(x0, x1, x2))))
        iy0 = max(0, int(math.floor(min(y0, y1, y2)))); iy1 = min(SIZE - 1, int(math.ceil(max(y0, y1, y2))))
        if ix1 < ix0 or iy1 < iy0: continue
        gx, gy = np.meshgrid(np.arange(ix0, ix1 + 1), np.arange(iy0, iy1 + 1))
        w0 = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / den; w1 = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / den; w2 = 1 - w0 - w1
        m = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if not m.any(): continue
        cover[gy[m], gx[m]] = True
        if not tgt: continue
        p0, p1, p2 = P[t], P[t + 1], P[t + 2]
        B_idx.append(gy[m] * SIZE + gx[m]); B_tri.append(np.full(m.sum(), ntri)); B_cen.append((p0 + p1 + p2) / 3); B_thin.append(np.sort(np.ptp(np.stack([p0, p1, p2]), 0))[1] <= 0.36); ntri += 1; nrm = np.cross(p1 - p0, p2 - p0); ln = np.linalg.norm(nrm)
        if ln < 1e-12: continue
        nrm /= ln; ax = int(np.argmax(np.abs(nrm)))
        if abs(nrm[ax]) < 0.995: continue                                     # plans obliques : laissés tels quels
        key = (ax, 1 if nrm[ax] > 0 else -1, int(round(p0[ax] / 0.01)))
        kid = planes.setdefault(key, len(planes))
        W = np.stack([w0[m], w1[m], w2[m]], 1); Q = W @ np.stack([p0, p1, p2])
        a, b = [c for c in range(3) if c != ax]
        T_idx.append(gy[m] * SIZE + gx[m]); T_key.append(np.full(m.sum(), kid)); T_a.append(Q[:, a]); T_b.append(Q[:, b]); T_q.append(Q.astype(np.float32))
T_idx = np.concatenate(T_idx); T_key = np.concatenate(T_key); T_a = np.concatenate(T_a); T_b = np.concatenate(T_b)
print('texels couverts %.1f %%, murs et plafonds %d texels sur %d plans' % (100 * cover.mean(), len(T_idx), len(planes)))

def blur(M, s):                                  # gaussienne séparable
    r = max(1, int(math.ceil(3 * s))); k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2); k /= k.sum()
    M = np.apply_along_axis(lambda v: np.convolve(v, k, mode='same'), 0, M)
    return np.apply_along_axis(lambda v: np.convolve(v, k, mode='same'), 1, M)
flat = lin.reshape(-1, 3).copy(); order = np.argsort(T_key, kind='stable'); bounds = np.flatnonzero(np.diff(T_key[order])) + 1
s = SIGMA / CELL; done = 0
for grp in np.split(order, bounds):
    if len(grp) < 12: continue
    a = T_a[grp]; b = T_b[grp]; ia = np.floor((a - a.min()) / CELL).astype(int); ib = np.floor((b - b.min()) / CELL).astype(int)
    H, Wd = ia.max() + 1, ib.max() + 1
    if H * Wd > 6e6: continue
    cnt = np.zeros((H, Wd)); np.add.at(cnt, (ia, ib), 1)
    cb = blur(cnt, s); V = flat[T_idx[grp]]
    for c in range(3):
        acc = np.zeros((H, Wd)); np.add.at(acc, (ia, ib), V[:, c])
        flat[T_idx[grp], c] = (blur(acc, s) / np.maximum(cb, 1e-6))[ia, ib]
    done += len(grp)
print('lissés : %d texels' % done)
# faces enfouies (tranche d'un pan de cloison plaquée contre le pan voisin) : noires dans le calcul, elles dépassent
# parfois d'un pixel à la jonction — trait noir pointillé sur un mur uni. Chacune prend la lumière du mur éclairé le
# plus proche dans l'espace (et non une teinte moyenne : une pièce sans fenêtre doit rester sombre).
from scipy.spatial import cKDTree
B_idx = np.concatenate(B_idx); B_tri = np.concatenate(B_tri); B_cen = np.array(B_cen); T_q = np.concatenate(T_q)
W3 = np.array([0.2126, 0.7152, 0.0722]); Lm = flat[B_idx] @ W3; med = float(np.median(Lm))
mean = np.bincount(B_tri, Lm, ntri) / np.maximum(np.bincount(B_tri, None, ntri), 1)
# tranche étroite (au plus l'épaisseur d'un mur) et sombre : enfouie, ou à défaut un tableau de porte qui prendra la
# lumière du mur d'à côté — erreur sans conséquence
dark = ((mean < 0.25 * med) & np.array(B_thin)) | (mean < 0.04 * med)
lit = np.flatnonzero((flat[T_idx] @ W3) > 0.3 * med)[::6]
if dark.any() and len(lit):
    _, nn = cKDTree(T_q[lit]).query(B_cen[dark]); val = np.zeros((ntri, 3)); val[dark] = flat[T_idx[lit[nn]]]
    sel = dark[B_tri]; flat[B_idx[sel]] = val[B_tri[sel]]
print('faces enfouies : %d triangles sur %d' % (int(dark.sum()), ntri))
E2 = flat.reshape(SIZE, SIZE, 3)
# marges : chaque texel hors îlot reprend la valeur du texel couvert le plus proche (8 passes), pour que le filtrage
# au bord des îlots ne ramène pas les anciennes valeurs
c = cover.copy(); E2[~c] = 0
for _ in range(8):
    cf = c.astype(np.float32); acc = np.zeros_like(E2); cn = np.zeros((SIZE, SIZE), np.float32)
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)): acc += np.roll(E2 * cf[:, :, None], (dy, dx), (0, 1)); cn += np.roll(cf, (dy, dx), (0, 1))
    new = (~c) & (cn > 0); E2[new] = acc[new] / cn[new][:, None]; c |= new
rest = ~c; E2[rest] = lin[rest]
X = np.clip(E2, 0, 1); X = np.where(X <= 0.0031308, 12.92 * X, 1.055 * np.power(np.maximum(X, 1e-9), 1 / 2.4) - 0.055)
Image.fromarray((X * 255 + 0.5).astype(np.uint8)).save(OUT)
print('écrit', OUT)
