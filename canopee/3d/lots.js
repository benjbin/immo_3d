/**
 * Canopée — lots, plans d'étage, visite intérieure et volumes de disponibilité (Three.js 0.160)
 *
 *   export function createLots(THREE, M, buildingUserData, lotsData) → API (SPEC, révision 3 + passe 6)
 *
 * Chaque étage existe en deux présentations, partageant sols et mobilier :
 *  - 'plan'  : maquette coupée à 1,2 m (tranche de coupe sombre unique, portes avec vantail et arc,
 *              vitrages en traits fins, étiquettes) — matériaux éclairés par la scène ;
 *  - 'walk'  : intérieur pleine hauteur pour la visite à pied (doublages des façades percés des baies,
 *              cloisons, linteaux, plafond avec spots) — éclairage baké dans les couleurs de sommet,
 *              matériaux non éclairés.
 * Les plans suivent le gabarit exporté par building.js (userData.layout). Les pièces modélisées et
 * simulées d'interiors.js sont masquées dans la tranche de l'étage affiché (setInteriorBand).
 *
 * Conventions : mètres, Y vers le haut, rue vers +Z. yaw : rotation de caméra three.js (ordre 'YXZ'),
 * yaw = 0 regarde vers -Z, yaw = π regarde la rue, yaw = -π/2 regarde vers +X.
 */
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { drawParquet, mulberry32 } from './interiors.js';
import { createCar } from './cars.js';
import { hallMaterials, buildHall, HALL_KEYS } from './hall.js';
import { decorMaterials, createDecor, furnishUpper, loadFurnitureAssets } from './decor.js';
export const preload = () => loadFurnitureAssets();   // mobilier sculpté : à charger avant createLots
import { createModels, CATALOG as MODEL_CATALOG, fitSize } from './models.js';

// Gabarit de repli (identique à building.js passe 5) si building.js ne l'exporte pas
const DEF_LAYOUT = {
  HW: 6, T: 0.42, SOCLE: 6.72, FLOORS: [3, 6, 9], SLAB: 0.4, DECK: 12.45,
  slab: { x0: -0.6, x1: 6.72, z0: -1.2, z1: 1.5, retX: 4.8, retZ: -11 },
  loggias: { A: [-4.6, -2.8], B: [-9.0, -7.2], C: [-17.6, -15.4], depthX: 4.8 },
  loggiaDoors: { A: [-4.15, -3.05], B: [-8.55, -7.45], C: [-16.8, -15.7] },
  frontBaie: [-4.296, -0.984], loggiaGlass: [1.08, 4.92], lame: [-6, -4.488], sideWall: [-1.02, -0.6],
  leftWin: [-2.4, -5.4, -6.9, -12.1, -13.6, -15.2, -17.6], leftWinW: 0.95, stairWin: [-10.15, -9.15],
  backWinX: [-4.5, -1.5, 1.5, 4.5], rdcLeftWin: [-5.4, -12.1, -15.2, -17.6],
  edicule: { x: [-4.8, -1.92], z: [-10.6, -7.6] },
  rdc: { garages: [[-4.02, -0.78], [-0.6, 2.64]], door: [2.82, 4.14], window: [-5.52, -4.44], socleDepth: -1.4 },
};
const DEF_LEVELS = [
  { key: 0, name: 'RDC', y0: 0, y1: 3 }, { key: 1, name: 'R+1', y0: 3, y1: 6 }, { key: 2, name: 'R+2', y0: 6, y1: 9 },
  { key: 3, name: 'R+3', y0: 9, y1: 12 }, { key: 4, name: 'Toit', y0: 12, y1: 13.2 },
];
const STATUS_DEF = { disponible: '#3f8f5f', reserve: '#c9932f', vendu: '#b0503c' };
const CUT = 1.2;            // plan de coupe : 1,2 m au-dessus du sol fini
const WALL_T = 0.25;        // murs porteurs intérieurs (noyau, séparatifs)
const PART_T = 0.08;        // cloisons
const DOOR_H = 2.04;        // hauteur de passage des portes
const SK_H = 0.07, SK_T = 0.012;  // plinthes : 7 cm × 12 mm

// ---------- géométrie plane ----------
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length]; a += x0 * z1 - x1 * z0; } return a / 2; };
const centroid = (P) => {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < P.length; i++) { const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length], c = x0 * z1 - x1 * z0; a += c; cx += (x0 + x1) * c; cz += (z0 + z1) * c; }
  a /= 2; return [cx / (6 * a), cz / (6 * a)];
};
const inside = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, zi] = P[i], [xj, zj] = P[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
const rect = (x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
// décalage d'un polygone orthogonal : d(i) > 0 vers l'extérieur pour l'arête i
function offsetOrtho(P, d) {
  const s = Math.sign(area(P)) || 1, n = P.length, lines = [];
  for (let i = 0; i < n; i++) {
    const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % n];
    const horiz = Math.abs(z1 - z0) < 1e-9;
    const nx = (z1 - z0) * s, nz = -(x1 - x0) * s, L = Math.hypot(nx, nz) || 1;
    lines.push({ horiz, c: horiz ? z0 + (nz / L) * d(i) : x0 + (nx / L) * d(i) });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = lines[(i - 1 + n) % n], b = lines[i];
    if (a.horiz === b.horiz) { out.push(P[i]); continue; }
    out.push(a.horiz ? [b.c, a.c] : [a.c, b.c]);
  }
  return out;
}
// désindexation limitée aux attributs que push() conserve (position, normale, UV, ombre propre) : mêmes valeurs que
// toNonIndexed(), sans convertir les attributs qui seront supprimés juste après
function unindex(THREE, g) {
  const A = g.attributes, idx = g.index.array, n = idx.length;
  for (const k in A) if (A[k].isInterleavedBufferAttribute) return g.toNonIndexed();
  const out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv', 'shade']) {
    const a = A[k]; if (!a) continue;
    const sz = a.itemSize, src = a.array, dst = new src.constructor(n * sz);
    if (sz === 3) for (let i = 0, j = 0; i < n; i++, j += 3) { const o = idx[i] * 3; dst[j] = src[o]; dst[j + 1] = src[o + 1]; dst[j + 2] = src[o + 2]; }
    else if (sz === 2) for (let i = 0, j = 0; i < n; i++, j += 2) { const o = idx[i] * 2; dst[j] = src[o]; dst[j + 1] = src[o + 1]; }
    else for (let i = 0; i < n; i++) for (let c = 0; c < sz; c++) dst[i * sz + c] = src[idx[i] * sz + c];
    out.setAttribute(k, new THREE.BufferAttribute(dst, sz, a.normalized));
  }
  return out;
}
const segDist = (x, z, s) => {
  const ax = s.a[0], az = s.a[1], dx = s.b[0] - ax, dz = s.b[1] - az, L2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
};

// pas de maillage de la coque de visite (murs, plafonds, sols) : la lumière précalculée est portée par les sommets
const GI_STEP = 0.32;

export function createLots(THREE, M, buildingUserData = {}, lotsData = {}) {
  const bud = buildingUserData || {};
  const LY = { ...DEF_LAYOUT, ...(bud.layout || {}) };
  const HW = LY.HW, T = LY.T, FL = LY.FLOORS, SLAB = LY.SLAB, DECK = LY.DECK;
  const IN = HW - T;                                    // nu intérieur des façades latérales
  const levels = bud.levels || DEF_LEVELS;
  const lotsList = (lotsData && lotsData.lots) || [];
  const zones = (lotsData && lotsData.zones) || {};
  const statusColor = (s) => new THREE.Color(((lotsData.statuts || {})[s] || {}).color || STATUS_DEF[s] || '#888888');
  const floorY = (k) => (k === 0 ? 0 : k === 4 ? DECK : FL[k - 1] + SLAB);
  const ceilH = (k) => (k === 0 ? 2.7 : k === 4 ? 0 : 2.5);      // hauteur sous plafond (balade)
  const walkCeilingY = (k) => (k === 4 || k == null ? null : +(floorY(+k) + ceilH(+k)).toFixed(3));
  const floors = levels.map((l) => ({ key: l.key, name: l.name, y0: l.y0, cutY: +(floorY(l.key) + CUT).toFixed(3), floorY: floorY(l.key), ceilingY: walkCeilingY(l.key) }));

  const group = new THREE.Group();
  group.name = 'lots';
  const disposables = [];
  // mobilier photogrammétrique (models.js) : chargé à la demande, étage par étage
  const MODELS = createModels(THREE);
  const ffOf = (k) => (k <= 0 ? FL[0] + SLAB : k === 3 ? DECK - (FL[2] + SLAB) : 3.0);   // hauteur d'étage à étage
  let STAIR = null;   // géométrie de la cage d'escalier (core), pour la marche dans l'escalier
  // ombres de contact à la forme exacte : empreinte de chaque meuble rastérisée vue de dessus (triangles proches
  // du sol, plus sombres en bas), floutée, rangée dans un atlas commun 2048² (cellules 64 px) ; décalque unique
  // par meuble, même matériau 'contact' (l'atlas devient sa carte alpha, canal vert) — aucun coût par image
  const CA = { cv: document.createElement('canvas'), N: 64, per: 32, next: 1 };
  CA.cv.width = CA.cv.height = CA.N * CA.per; CA.g = CA.cv.getContext('2d'); CA.g.fillStyle = '#000'; CA.g.fillRect(0, 0, CA.cv.width, CA.cv.height);
  { // cellule 0 : empreinte générique (rectangle arrondi flou) pour les décalques sans géométrie (modèles chargés plus tard)
    const g = CA.g; g.save(); g.filter = 'blur(6px)'; g.fillStyle = 'rgb(150,150,150)'; g.beginPath(); g.roundRect(12, 12, 40, 40, 12); g.fill();
    g.filter = 'blur(3px)'; g.fillStyle = 'rgb(210,210,210)'; g.beginPath(); g.roundRect(17, 17, 30, 30, 8); g.fill(); g.restore(); }
  const cellUV = (i) => { const n = CA.N, S = CA.cv.width, cx = (i % CA.per) * n, cy = Math.floor(i / CA.per) * n; return [(cx + 1) / S, 1 - (cy + n - 1) / S, (n - 2) / S, (n - 2) / S]; };
  function bakeFootprint(list, fy) {
    const N = CA.N, band = 0.9, m = 0.22;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    const tris = [];
    for (const g of list) {
      const p = g.attributes.position.array, nt = p.length / 9, st = 9 * Math.max(1, Math.ceil(nt / 1500));   // maillages denses (couettes, coussins) : un triangle sur k suffit, le flou comble
      if (g.boundingBox && g.boundingBox.min.y - fy > band) continue;
      for (let i = 0; i + 8 < p.length; i += st) {
        const ymin = Math.min(p[i + 1], p[i + 4], p[i + 7]) - fy, ymax = Math.max(p[i + 1], p[i + 4], p[i + 7]) - fy; if (ymin > band || ymin < -0.05) continue;
        if (ymax < 0.03) continue;                                   // nappes posées au sol (tapis, dessous de socle) : pas d'ombre
        const yy = Math.max(0, ymin), w = yy < 0.3 ? 1 - yy / 0.6 : 0.5 * (1 - yy / band);   // pieds et socles sombres, plateaux hauts en pénombre légère
        tris.push(p[i], p[i + 2], p[i + 3], p[i + 5], p[i + 6], p[i + 8], w);
        x0 = Math.min(x0, p[i], p[i + 3], p[i + 6]); x1 = Math.max(x1, p[i], p[i + 3], p[i + 6]); z0 = Math.min(z0, p[i + 2], p[i + 5], p[i + 8]); z1 = Math.max(z1, p[i + 2], p[i + 5], p[i + 8]);
      }
    }
    if (!tris.length) return null;
    x0 -= m; x1 += m; z0 -= m; z1 += m;
    // même meuble au même endroit sur un autre étage (plans identiques) : empreinte réutilisée
    let h = tris.length; for (let t = 0; t < tris.length; t += 37) h = (h * 31 + Math.round((tris[t] - x0) * 997 + (tris[t + 1] - z0) * 577)) | 0;
    const sig = [h, x0.toFixed(3), z0.toFixed(3), x1.toFixed(3), z1.toFixed(3)].join('|');
    let cell = CA.cache && CA.cache.get(sig);
    const W = x1 - x0, D = z1 - z0;
    if (cell == null) {
    if (CA.next >= CA.per * CA.per) return null;
    const grid = new Float32Array(N * N), sx = N / W, sz = N / D;
    for (let t = 0; t < tris.length; t += 7) {
      const ax = (tris[t] - x0) * sx, az = (tris[t + 1] - z0) * sz, bx = (tris[t + 2] - x0) * sx, bz = (tris[t + 3] - z0) * sz, cx = (tris[t + 4] - x0) * sx, cz = (tris[t + 5] - z0) * sz, w = tris[t + 6];
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      const i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), i1 = Math.min(N - 1, Math.ceil(Math.max(ax, bx, cx))), j0 = Math.max(0, Math.floor(Math.min(az, bz, cz))), j1 = Math.min(N - 1, Math.ceil(Math.max(az, bz, cz)));
      if (Math.abs(den) < 1e-9) { for (const [px, pz] of [[ax, az], [bx, bz], [cx, cz]]) { const i = Math.min(N - 1, Math.max(0, px | 0)), j = Math.min(N - 1, Math.max(0, pz | 0)); grid[j * N + i] = Math.max(grid[j * N + i], w); } continue; }
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const px = i + 0.5, pz = j + 0.5, l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den, l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
        if (l1 >= -0.02 && l2 >= -0.02 && l1 + l2 <= 1.02) grid[j * N + i] = Math.max(grid[j * N + i], w);
      }
    }
    // flou : deux passes de boîte séparables (rayon 3 px) — pénombre d'environ 10 cm
    const tmp = new Float32Array(N * N), r = 4;
    const k2 = 1 / (2 * r + 1), cl = (v) => (v < 0 ? 0 : v > N - 1 ? N - 1 : v);
    for (let pass = 0; pass < 2; pass++) {   // moyennes glissantes (coût indépendant du rayon)
      for (let j = 0; j < N; j++) { const row = j * N; let a = 0; for (let k = -r; k <= r; k++) a += grid[row + cl(k)]; for (let i = 0; i < N; i++) { tmp[row + i] = a * k2; a += grid[row + cl(i + r + 1)] - grid[row + cl(i - r)]; } }
      for (let i = 0; i < N; i++) { let a = 0; for (let k = -r; k <= r; k++) a += tmp[cl(k) * N + i]; for (let j = 0; j < N; j++) { grid[j * N + i] = a * k2; a += tmp[cl(j + r + 1) * N + i] - tmp[cl(j - r) * N + i]; } }
    }
    cell = CA.next++; const img = CA.g.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const v = Math.min(255, Math.round(255 * Math.pow(grid[j * N + i], 0.65))), o = ((N - 1 - j) * N + i) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = v; img.data[o + 3] = 255; }
    CA.g.putImageData(img, (cell % CA.per) * N, Math.floor(cell / CA.per) * N);
    (CA.cache || (CA.cache = new Map())).set(sig, cell);
    }
    // décalque horizontal (axes du monde) ; UV : cellule de l'atlas (z croissant vers le bas de la cellule)
    const [u0, v0, du, dv] = cellUV(cell), y = fy + 0.0185;   // au-dessus des tapis (1,6 cm)
    const pos = [x0, y, z0, x1, y, z1, x1, y, z0, x0, y, z0, x0, y, z1, x1, y, z1];   // faces tournées vers +y
    const uvf = (x, z) => [u0 + (x - x0) / W * du, v0 + dv - (z - z0) / D * dv];
    const uv = [...uvf(x0, z0), ...uvf(x1, z1), ...uvf(x1, z0), ...uvf(x0, z0), ...uvf(x0, z1), ...uvf(x1, z1)];
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.userData.atlasUV = true; g.userData.keepUV = true;
    return g;
  }

  // ---------------------------------------------------------------- textures & matériaux
  const tex = (cv, rep) => { const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; disposables.push(t); return t; };
  const texParquet = tex(drawParquet(mulberry32(77)), 1 / 2.4);
  const texTile = (() => { // carrelage grand format 60 × 60, joints fins (1,2 m par répétition)
    const S = 512, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d'), r = mulberry32(5);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const l = 86 + r() * 4; g.fillStyle = `hsl(205,10%,${l}%)`; g.fillRect(i * S / 2, j * S / 2, S / 2, S / 2); }
    for (let k = 0; k < 3000; k++) { g.fillStyle = `rgba(0,0,0,${0.03 * r()})`; g.fillRect(r() * S, r() * S, 2, 2); }
    g.fillStyle = '#9fa6ab'; g.fillRect(0, 0, S, 2); g.fillRect(0, S / 2 - 1, S, 2); g.fillRect(0, 0, 2, S); g.fillRect(S / 2 - 1, 0, 2, S);
    return tex(cv, 1 / 1.2);
  })();
  const std = (name, color, p = {}) => { const m = new THREE.MeshStandardMaterial({ name, color, roughness: 0.85, metalness: 0, ...p }); disposables.push(m); return m; };
  const basic = (name, color, p = {}) => { const m = new THREE.MeshBasicMaterial({ name, color, ...p }); disposables.push(m); return m; };
  const MAT = {
    wall: std('planWall', 0xf1eee8, { roughness: 0.92 }),
    cut: basic('planCut', 0x2a2b2c),
    sill: basic('planSill', 0xdcd8d1),
    parquet: std('planParquet', 0xe9d2b5, { map: texParquet, roughness: 0.6 }),
    tile: std('planTile', 0xffffff, { map: texTile, roughness: 0.35 }),
    concrete: std('planConcrete', 0xb4b0a9, { roughness: 0.95 }),
    ceil: std('planCeiling', 0xf5f3ef, { roughness: 0.95 }),
    furn: std('planFurn', 0xf3f0ea, { roughness: 0.7 }),
    wood: std('planWood', 0xb88d60, { roughness: 0.6 }),
    fabric: std('planFabric', 0xd9d0c3, { roughness: 0.95, map: (M && M.fabric && M.fabric.map) || null }),
    bedding: std('planBedding', 0xf7f5f1, { roughness: 0.95 }),
    ceramic: std('planCeramic', 0xffffff, { roughness: 0.15 }),
    dark: std('planDark', 0x3b3d40, { roughness: 0.55 }),
    green: std('planGreen', 0x5e7d47, { roughness: 0.9 }),
    glass: basic('planGlass', 0x4f7f9a),
    screen: basic('planScreen', 0xbfd6e0, { transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
    arc: basic('planArc', 0x6e6a64, { side: THREE.DoubleSide }),
    rail: basic('planRail', 0x8a8780),
    spot: basic('planSpot', 0xffffff, { reflectivity: 0 }),   // diffuseur lumineux : pas de reflet d'ambiance (vu d'en dessous il le rendait noir)
    paintA: std('carPaintA', 0x2c3136, { roughness: 0.3, metalness: 0.6 }),
    paintB: std('carPaintB', 0xe8e8e6, { roughness: 0.3, metalness: 0.4 }),
    paintC: std('carPaintC', 0x5d6b78, { roughness: 0.3, metalness: 0.6 }),
    carGlass: std('carGlass', 0x1a2026, { roughness: 0.05, metalness: 0.2 }),
    tire: std('carTire', 0x1c1c1d, { roughness: 0.9 }),
    lightF: basic('carLightF', 0xf3f1e6), lightR: basic('carLightR', 0xa3261f),
  };
  MAT.spot.color.setRGB(3.2, 2.9, 2.4);
  // surfaces d'intérieur partagées (materials.js, réglées pour l'éclairage intérieur) quand elles existent
  if (M) { if (M.oakParquet) MAT.parquet = M.oakParquet; if (M.wallPaint) MAT.wall = M.wallPaint; if (M.ceilingPaint) MAT.ceil = M.ceilingPaint; if (M.tileFloor) MAT.tile = M.tileFloor; }
  // mobilier et décoration (decor.js) : matériaux propres, variantes par teinte de sommet
  Object.assign(MAT, decorMaterials(THREE, M, std, { disposables }));
  // hall d'entrée du rez-de-chaussée (hall.js) : matériaux à lumière propre
  const HALL = hallMaterials(THREE, MAT, { disposables, leather: M && M.leatherCognac });
  Object.assign(MAT, HALL.mats);
  if (HALL.mats.hallConc && HALL.mats.hallConc.map) { MAT.concrete.map = HALL.mats.hallConc.map; MAT.concrete.color.set(0xe6e3dd); MAT.concrete.roughness = 0.8; }   // garages, caves : dalle béton texturée (taches, traces), plus d'aplat uni en vue de dessus
  for (const m of Object.values(MAT)) m.userData.lotsPlan = true;
  // variantes « visite » : mêmes couleurs et textures, éclairage baké (couleurs de sommet), non éclairées
  const WALK = {};
  const OUT = { k: { value: new THREE.Vector4(1, 0, 0, 0) }, lamp: { value: new THREE.Vector3(0, 0, 0) }, gi: { value: 1 }, lm: [{ value: null }, { value: null }, { value: null }], lmP: { value: new THREE.Vector4(1, 1, 0, 2) }, lmMax: { value: new THREE.Vector3(1, 1, 1) }, lmRef: { value: new THREE.Vector3(1, 1, 1) } };
  { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; for (const u of OUT.lm) u.value = t; OUT.lmBlank = t; disposables.push(t); }
  const walkMat = (k) => {
    if (WALK[k]) return WALK[k];
    const s = MAT[k];
    if (!s || s.isMeshBasicMaterial) return (WALK[k] = s);
    // visite éclairée : même matériau PBR (soleil, ombres, environnement), occlusion bakée en couleurs de sommet
    const m = s.clone(); m.name = s.name + 'Walk'; m.vertexColors = true; m.userData = { ...s.userData }; disposables.push(m);
    if (s.onBeforeCompile && s.customProgramCacheKey) { m.onBeforeCompile = s.onBeforeCompile; const ck = s.customProgramCacheKey(); m.customProgramCacheKey = () => ck + ':walk'; }
    // en visite, les doublages affleurent la face intérieure des façades : ils doivent toujours gagner
    // (sinon le bardage traverse en rayures sombres quand on bouge)
    // décalage constant seulement (facteur de pente à 0) : avec un facteur de pente, la tranche enterrée d'un pan de
    // cloison, vue de biais, passait devant la face du pan voisin et dessinait un trait noir à chaque jonction
    // hall (hall.js) : ses plinthes, cadres et équipements passent devant ses peaux de mur (sinon éclats clairs sur
    // les plinthes noires et le cadre du miroir quand on marche)
    Object.assign(m, { polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: HALL_KEYS.includes(k) && !/^hall(Wall|Ceil|Stone|Faience|Gres|Conc|Block|Park1|Park2)$/.test(k) ? -16 : -4 });
    // logements vus de dehors (derrière les vitrages) : même matériau, lumière ramenée à celle d'une pièce vue de la
    // rue (cnpOut.x : part de l'éclairage extérieur ; cnpOutLamp : ambiance propre, lampes le soir). Nul en visite.
    lightPatch(m);
    return (WALK[k] = m);
  };
  // lecture de la lumière précalculée (texture ou par sommet) dans le shader d'un matériau : variantes « visite », et
  // matières des modèles sculptés (canapé, fauteuil), branchées par viewer.js à leur création (patchLight)
  function lightPatch(m) {
    const prevC = Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile') ? m.onBeforeCompile : null;
    const prevK = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey() : '';
    m.onBeforeCompile = function (sh, r) {
      if (prevC) prevC.call(this, sh, r);
      if (!sh.fragmentShader.includes('#include <dithering_fragment>') || !sh.fragmentShader.includes('vec4 diffuseColor')) return;
      sh.uniforms.cnpOut = OUT.k; sh.uniforms.cnpOutLamp = OUT.lamp;
      sh.fragmentShader = 'uniform vec4 cnpOut;\nuniform vec3 cnpOutLamp;\n' + sh.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
      if ( cnpOut.w > 0.5 ) gl_FragColor.rgb = gl_FragColor.rgb * cnpOut.x + diffuseColor.rgb * cnpOutLamp;`);
      // lumière du ciel précalculée (outils/gi, par sommet : applyGI) : écart à l'occlusion analytique, nul sans donnée
      if (sh.vertexShader.includes('#include <begin_vertex>') && sh.fragmentShader.includes('#include <color_fragment>')) {
        sh.uniforms.cnpGiK = OUT.gi;
        sh.vertexShader = 'attribute float cnpGi;\nvarying float vCnpGi;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vCnpGi = cnpGi;');
        sh.fragmentShader = 'uniform float cnpGiK;\nvarying float vCnpGi;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= max( 0.0, 1.0 + vCnpGi * cnpGiK );');
        // même lumière calculée par Blender (Cycles) à la résolution d'une texture, pour les grandes surfaces (applyLM) :
        // coordonnées nulles = maillage sans texture de lumière. Une texture par étage : la partie entière de x la désigne.
        sh.uniforms.cnpLmMap0 = OUT.lm[0]; sh.uniforms.cnpLmMap1 = OUT.lm[1]; sh.uniforms.cnpLmMap2 = OUT.lm[2];
        sh.vertexShader = 'attribute vec2 cnpLm;\nattribute vec3 cnpLv;\nvarying vec2 vCnpLm;\nvarying vec3 vCnpLv;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vCnpLm = cnpLm; vCnpLv = cnpLv;');
        // La texture porte la lumière reçue hors soleil direct (ciel, rebonds du ciel et du soleil, en couleur). De jour
        // (cnpLmP.z = 1) elle remplace tout l'éclairage diffus temps réel de ces surfaces, sauf le soleil direct (seule
        // lumière directionnelle, isolée dans cnpSun) ; la nuit (z = 0) elle ne sert plus que de facteur d'ombrage.
        const TD = 'vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;', DIR = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )', RECT = '#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )';
        const LB = THREE.ShaderChunk.lights_fragment_begin;
        if (sh.fragmentShader.includes(TD) && sh.fragmentShader.includes('#include <lights_fragment_begin>') && LB.includes(DIR) && LB.includes(RECT)) {
          sh.uniforms.cnpLmP = OUT.lmP; sh.uniforms.cnpLmMax = OUT.lmMax; sh.uniforms.cnpLmRef = OUT.lmRef;
          sh.fragmentShader = 'uniform sampler2D cnpLmMap0;\nuniform sampler2D cnpLmMap1;\nuniform sampler2D cnpLmMap2;\nuniform vec4 cnpLmP;\nuniform vec3 cnpLmMax;\nuniform vec3 cnpLmRef;\nvarying vec2 vCnpLm;\nvarying vec3 vCnpLv;\n' + sh.fragmentShader
            .replace('#include <lights_fragment_begin>', LB.replace(DIR, 'vec3 cnpD0 = reflectedLight.directDiffuse;\n' + DIR).replace(RECT, 'vec3 cnpSun = reflectedLight.directDiffuse - cnpD0;\n' + RECT))
            .replace(TD, TD + `
  bool cnpLmT = vCnpLm.x + vCnpLm.y > 0.0;
  if ( cnpLmT || vCnpLv.r + vCnpLv.g + vCnpLv.b > 0.0 ) {
    vec2 cnpLmUv = vec2( fract( vCnpLm.x ), vCnpLm.y );
    // niveaux de détail réduits bridés : les îlots de la texture sont serrés (3 texels de marge), et un niveau trop
    // réduit mélangeait un pan de mur avec son voisin d'atlas — fines lignes aux jonctions. La lumière varie lentement :
    // rester près du niveau 0 ne crée pas de scintillement.
    vec2 cnpLmDx = dFdx( cnpLmUv ) * 0.3, cnpLmDy = dFdy( cnpLmUv ) * 0.3;
    vec3 cnpLmV; float cnpLmR;
    if ( ! cnpLmT ) {   // tissus : lumière par sommet (racine)
      cnpLmV = vCnpLv * vCnpLv * cnpLmP.w; cnpLmR = ( cnpLmRef.x + cnpLmRef.y + cnpLmRef.z ) / 3.0;
      // calage sur le rendu Blender de référence (outils/pano) : le rebond du parquet teintait trop les tissus
      cnpLmV = mix( vec3( dot( cnpLmV, vec3( 0.2126, 0.7152, 0.0722 ) ) ), cnpLmV, 0.4 ) * 1.3;   // × 1,3 : les sommets tombent dans les creux, plus sombres que la surface
      // de jour, plus de reflet temps réel des projecteurs de ciel : sur le relief du bouclé il scintille près des baies
      reflectedLight.directSpecular *= 1.0 - cnpLmP.z;
      #ifdef USE_SHEEN
        sheenSpecularDirect *= 1.0 - cnpLmP.z;
      #endif
    }
    else if ( vCnpLm.x < 1.0 ) { cnpLmV = textureGrad( cnpLmMap0, cnpLmUv, cnpLmDx, cnpLmDy ).rgb * cnpLmMax.x; cnpLmR = cnpLmRef.x; }
    else if ( vCnpLm.x < 2.0 ) { cnpLmV = textureGrad( cnpLmMap1, cnpLmUv, cnpLmDx, cnpLmDy ).rgb * cnpLmMax.y; cnpLmR = cnpLmRef.y; }
    else { cnpLmV = textureGrad( cnpLmMap2, cnpLmUv, cnpLmDx, cnpLmDy ).rgb * cnpLmMax.z; cnpLmR = cnpLmRef.z; }
    // relief des matières : la lumière précalculée ignore les cartes de normales (grain du tissu, veinage, enduit) ;
    // on la module par l'inclinaison du grain face à une lumière venant d'en haut et des baies, sinon tout paraît lisse
    #ifdef USE_NORMALMAP_TANGENTSPACE
    {
      vec3 cnpUp = normalize( ( viewMatrix * vec4( 0.25, 1.0, 0.35, 0.0 ) ).xyz );
      vec3 cnpL = normalize( nonPerturbedNormal * 0.55 + cnpUp );
      float cnpB = dot( normal, cnpL ) / max( dot( nonPerturbedNormal, cnpL ), 0.35 );
      cnpLmV *= clamp( 1.0 + ( cnpB - 1.0 ) * ( cnpLmT ? 0.3 : 1.0 ), 0.5, 1.45 );
    }
    #endif
    float cnpLmF = mix( 1.0, clamp( sqrt( dot( cnpLmV, vec3( 0.2126, 0.7152, 0.0722 ) ) / cnpLmR ), 0.3, 1.0 ), cnpGiK );
    totalDiffuse = mix( totalDiffuse * cnpLmF, cnpSun + material.diffuseColor * cnpLmV, cnpLmP.z );
  }`);
        } else sh.fragmentShader = 'varying vec2 vCnpLm;\nvarying vec3 vCnpLv;\n' + sh.fragmentShader;
      }
    };
    m.customProgramCacheKey = () => prevK + ':walk-out-gi-lm12';
    m.needsUpdate = true;
  }

  // ---------------------------------------------------------------- constructeur d'un étage
  function FloorBuilder(key) {
    const fy = floorY(key), cy = fy + CUT, H = ceilH(key), buckets = {}, rooms = [], labels = [], colliders = [], lights = [], furniture = [], skirts = [];
    // spots encastrés : émis à la fin (emitSpots) en évitant les suspensions posées par la déco (markPendant)
    const spots = [], pendants = [], modelList = [];
    const markPendant = (x, z, r = 0.3) => pendants.push({ x, z, r });
    const emitSpots = () => {
      for (const sp of spots) {
        if (pendants.some(q => Math.hypot(q.x - sp.x, q.z - sp.z) < q.r + 0.45)) continue;   // la suspension éclaire déjà
        lights.push({ x: sp.x, y: fy + H - 0.2, z: sp.z, I: sp.I, r2: 4.5 });
        walkOnly(() => { CY('spot', 0.06, 0.06, 0.008, sp.x, H - 0.009, sp.z, 40); CY('skirt', 0.078, 0.078, 0.004, sp.x, H - 0.005, sp.z, 24); });   // collerette blanche
      }
      spots.length = 0;
    };
    let xf = null, tag = 'common', track = null, noTrack = false, piece = null;
    // objets plaqués aux murs (prises, plaques) : hors de l'emprise de collision du meuble qui les pose
    const untracked = (fn) => { const p = noTrack; noTrack = true; fn(); noTrack = p; };
    const FIN = key >= 1 && key <= 3;                 // finitions (plinthes, chambranles, poignées) dans les logements
    const withTag = (t, fn) => { const p = tag; tag = t; fn(); tag = p; };
    // tint : multiplicateur de couleur par objet (variantes d'un même matériau dans un seul appel de dessin) ;
    // keepUV : conserve les UV propres de la géométrie (atlas, textures orientées) au lieu des UV « boîte » en mètres
    let tint = [1, 1, 1], planToo = false;
    const push = (mk, g, o = {}) => {
      // ombre de contact : remplacée par l'empreinte cuite du meuble qui la demande (at() englobant) ; décalques
      // génériques (modèles, hors meuble) : cellule 0 de l'atlas
      if (mk === 'contact' && !(g.userData && (g.userData.atlasUV || g.userData.contactGeneric))) {
        if (tag === 'px') return;
        if (piece) { piece.want = true; return; }
      }
      const keepUV = o.keepUV || (g.userData && g.userData.keepUV);
      const tn = o.tint || g.userData.tint || tint;
      if (g.index) g = unindex(THREE, g);
      if (xf) g.applyMatrix4(xf);
      // 'shade' (facultatif) : ombre propre par sommet (creux entre coussins, plis), multipliée à la teinte
      const shade = g.attributes.shade ? g.attributes.shade.array : null;
      for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (piece && mk !== 'contact' && tag !== 'px' && tag !== 'plan') piece.list.push(g);   // après transformation (coordonnées monde, non indexées)
      if (!keepUV || !g.attributes.uv) boxUV(g);
      if (mk === 'contact' && !(g.userData && g.userData.atlasUV)) { const [u0, v0, du, dv] = cellUV(0), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv); }
      const n = g.attributes.position.count, tc = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { const sh = shade ? shade[i] : 1; tc[i * 3] = tn[0] * sh; tc[i * 3 + 1] = tn[1] * sh; tc[i * 3 + 2] = tn[2] * sh; }
      g.setAttribute('tint', new THREE.BufferAttribute(tc, 3));
      g.clearGroups();
      const k = tag + '|' + mk;
      (buckets[k] || (buckets[k] = [])).push(g);
      if (planToo && tag === 'walk') { const kp = 'pdeco|' + mk; (buckets[kp] || (buckets[kp] = [])).push(g.clone()); }   // copie montrée en vue de dessus (mobilier des parties communes)
      // collisions de visite : seules les pièces qui occupent la tranche du corps (10 cm – 1 m au-dessus du sol)
      // comptent, rattachées au meuble le plus intérieur (une chaise, la table, le lit…) ; suspensions, tapis,
      // objets muraux hauts n'entrent pas dans l'emprise
      if (track && tag !== 'plan' && tag !== 'px' && !noTrack) {
        g.computeBoundingBox(); const bb = g.boundingBox;
        if (bb.min.y < fy + 1.0 && bb.max.y > fy + 0.1) track.union(bb);
      }
    };
    // boîte en coordonnées « étage » (y relatif au sol fini) ; seg : subdivisions pour la cuisson
    const B = (mk, x0, x1, y0, y1, z0, z1, skip = '', seg = 0) => {
      const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), d = Math.abs(z1 - z0);
      if (w < 1e-4 || h < 1e-4 || d < 1e-4) return;
      // pans de cloison : 1,5 mm de recouvrement dans leur longueur et leur hauteur (jamais dans l'épaisseur), pour fermer
      // les fissures d'un pixel aux jonctions de deux pans (trait noir pointillé sur un mur uni). Le découpage, donc le
      // nombre de sommets, reste celui des dimensions d'origine : la lumière précalculée s'applique toujours.
      const ov = mk === 'wall' ? 0.0015 : 0, ex = ov && w >= d ? 2 * ov : 0, ez = ov && d > w ? 2 * ov : 0, ey = 2 * ov;
      const g = seg ? new THREE.BoxGeometry(w + ex, h + ey, d + ez, Math.max(1, Math.ceil(w / seg)), Math.max(1, Math.ceil(h / seg)), Math.max(1, Math.ceil(d / seg))) : new THREE.BoxGeometry(w + ex, h + ey, d + ez);
      g.translate((x0 + x1) / 2, fy + (y0 + y1) / 2, (z0 + z1) / 2);
      if (skip) { // faces à retirer : 'px nx py ny pz nz' (ordre des groupes de BoxGeometry)
        const names = ['px', 'nx', 'py', 'ny', 'pz', 'nz'], keep = [];
        const idx = g.index.array;
        g.groups.forEach((gr, i) => { if (!skip.includes(names[i])) for (let j = gr.start; j < gr.start + gr.count; j++) keep.push(idx[j]); });
        g.setIndex(keep);
      }
      push(mk, g);
    };
    const RB = (mk, w, h, d, r, x, y, z, rx = 0) => {
      const g = new RoundedBoxGeometry(w, h, d, 1, r);
      if (rx) g.rotateX(rx);
      g.translate(x, fy + y, z);
      push(mk, g);
    };
    const CY = (mk, rt, rb, h, x, y, z, seg = 14) => { const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1); g.translate(x, fy + y + h / 2, z); push(mk, g); };
    const SPH = (mk, r, x, y, z, sy = 1) => { const g = new THREE.SphereGeometry(r, 12, 8); g.scale(1, sy, 1); g.translate(x, fy + y, z); push(mk, g); };
    // polygone horizontal à la hauteur absolue y (simple, pour les tranches)
    const flat = (mk, P, y, down = false) => {
      const g = new THREE.ShapeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))));
      g.rotateX(down ? Math.PI / 2 : -Math.PI / 2);
      if (down) g.scale(1, 1, -1);
      g.translate(0, y, 0);
      push(mk, g);
    };
    // polygone horizontal maillé (≈ 0,4 m) pour recevoir l'éclairage baké (sols, plafonds)
    const gridPoly = (mk, P, y, down = false, step = GI_STEP) => {
      const xs = [...new Set(P.map(p => p[0]))].sort((a, b) => a - b), zs = [...new Set(P.map(p => p[1]))].sort((a, b) => a - b);
      const refine = (arr) => { const o = []; for (let i = 0; i < arr.length - 1; i++) { const n = Math.max(1, Math.ceil((arr[i + 1] - arr[i]) / step)); for (let k = 0; k < n; k++) o.push(arr[i] + (arr[i + 1] - arr[i]) * k / n); } o.push(arr[arr.length - 1]); return o; };
      const gx = refine(xs), gz = refine(zs), pos = [];
      for (let i = 0; i < gx.length - 1; i++) for (let j = 0; j < gz.length - 1; j++) {
        const x0 = gx[i], x1 = gx[i + 1], z0 = gz[j], z1 = gz[j + 1];
        if (!inside(P, (x0 + x1) / 2, (z0 + z1) / 2)) continue;
        if (!down) pos.push(x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z1, x1, y, z0, x0, y, z0);
        else pos.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1);
      }
      if (!pos.length) return;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      push(mk, g);
    };
    // chaque at() est un meuble : sa propre emprise de collision (les meubles imbriqués — chaises autour
    // d'une table, tabourets d'un îlot — ont la leur, au lieu d'un grand rectangle qui bouche la pièce)
    const at = (x, z, ry, fn, y = 0) => {   // y : surélévation (dallage de la loggia C)
      const prev = xf, parent = track, pp = piece;
      const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z); xf = prev ? prev.clone().multiply(m) : m;
      track = new THREE.Box3(); piece = { list: [], want: false };
      fn();
      xf = prev;
      const b = track; track = parent;
      const pc = piece; piece = pp;
      if (pc.want) { const xs = xf; xf = null; const g = bakeFootprint(pc.list, fy); if (g) { const pt = tag; tag = tag === 'plan' ? 'plan' : 'common'; push('contact', g, { keepUV: true }); tag = pt; } xf = xs; }
      // posé au sol, qu'on heurte en marchant (îlot, table, chaise, lit, canapé, meuble bas…)
      if (!b.isEmpty() && b.min.y - fy < 0.6 && b.max.y - b.min.y > 0.15 && (b.max.x - b.min.x) * (b.max.z - b.min.z) > 0.02)
        furniture.push({ kind: 'meuble', min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] });
    };
    const planOnly = (fn) => withTag('plan', fn), walkOnly = (fn) => withTag('walk', fn);
    // modèle photogrammétrique (models.js) posé dans le repère courant de at() ; `proxy` : meuble procédural
    // affiché tant que le modèle n'est pas chargé (pas de collision propre). Collision : emprise du modèle mis à
    // l'échelle (connue sans le charger), dans la tranche 10 cm – 1 m comme les autres meubles
    const model = (id, o = {}, proxy = null) => {
      if (!MODEL_CATALOG[id]) { if (proxy) proxy(); return; }
      if (proxy) withTag('px', proxy);
      const m = new THREE.Matrix4().makeRotationY(o.ry || 0).setPosition(o.x || 0, fy + (o.y || 0), o.z || 0);
      const world = xf ? xf.clone().multiply(m) : m;
      modelList.push({ id, world, fit: o.fit || {}, tag: tag === 'walk' || o.walk ? 'walk' : 'common', cast: o.cast });
      if (track && o.collide !== false) {
        const [w, h, d] = fitSize(id, o.fit || {}), y0 = Math.max(0.1, 0), y1 = Math.min(h, 1.0);
        if (y1 > y0) { const bb = new THREE.Box3(new THREE.Vector3(-w / 2, y0, -d / 2), new THREE.Vector3(w / 2, y1, d / 2)); bb.applyMatrix4(world); track.union(bb); }
      }
    };

    // ----- murs -----
    // mur intérieur : plan = 1,2 m + tranche ; visite = pleine hauteur ; façades (faces=false) : tranche seule
    const wallRect = (x0, x1, z0, z1, faces = true, collide = true) => {
      if (x1 - x0 < 1e-3 || z1 - z0 < 1e-3) return;
      planOnly(() => {
        if (faces) B('wall', x0, x1, 0, CUT, z0, z1, 'py ny');
        flat('cut', rect(x0, x1, z0, z1), cy + 0.002);
      });
      solids.push([x0, x1, z0, z1]);
      if (faces && H > 0) wallViz.push(Object.assign([x0, x1, z0, z1], { o: [x0, x1, z0, z1] }));          // volumes de visite émis par flushWalls (jonctions recouvrantes)
      if (faces && H > 0 && FIN) skirts.push([x0, x1, z0, z1]);
      if (collide) colliders.push(...rectSegs(x0, x1, z0, z1));
    };
    // jonctions en T : un mur qui vient buter contre un autre (cloison contre mur porteur, façade…) est prolongé
    // de 2 cm dans celui-ci, pour supprimer la fente lumineuse d'une arête non partagée ; seulement si le mur
    // touché déborde des deux côtés de l'épaisseur (jamais deux faces coplanaires → pas de z-fighting)
    const solids = [], wallViz = [];
    const flushWalls = () => {
      const E = 0.02, eps = 0.001;
      const hit = (self, px, pz, alongX, t0, t1) => solids.some(r => r !== self && px > r[0] && px < r[1] && pz > r[2] && pz < r[3] && (alongX ? r[2] < t0 - eps && r[3] > t1 + eps : r[0] < t0 - eps && r[1] > t1 + eps));
      // deux murs alignés bout à bout d'épaisseurs à peine différentes (quelques mm) : la tranche du plus épais
      // dépasse et se lit comme un trait sombre vertical ; on leur donne la même épaisseur (faces affleurantes)
      for (let pass = 0; pass < 2; pass++) for (const a of wallViz) for (const b of wallViz) {
        if (a === b) continue;
        const ax = a[1] - a[0] >= a[3] - a[2], bx = b[1] - b[0] >= b[3] - b[2];
        if (ax !== bx) continue;
        if (ax) {
          const touch = Math.abs(a[1] - b[0]) < 0.03 || Math.abs(b[1] - a[0]) < 0.03;
          if (!touch || a[3] < b[2] || b[3] < a[2] || Math.abs(a[2] - b[2]) > 0.03 || Math.abs(a[3] - b[3]) > 0.03) continue;
          const z0 = Math.min(a[2], b[2]), z1 = Math.max(a[3], b[3]); a[2] = b[2] = z0; a[3] = b[3] = z1;
        } else {
          const touch = Math.abs(a[3] - b[2]) < 0.03 || Math.abs(b[3] - a[2]) < 0.03;
          if (!touch || a[1] < b[0] || b[1] < a[0] || Math.abs(a[0] - b[0]) > 0.03 || Math.abs(a[1] - b[1]) > 0.03) continue;
          const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[1], b[1]); a[0] = b[0] = x0; a[1] = b[1] = x1;
        }
      }
      for (const w of wallViz) {
        let [x0, x1, z0, z1] = w; const o = w.o || w, self = solids.find(r => r[0] === o[0] && r[1] === o[1] && r[2] === o[2] && r[3] === o[3]);
        if (x1 - x0 >= z1 - z0) { const zc = (z0 + z1) / 2; if (hit(self, x0 - 0.01, zc, true, z0, z1)) x0 -= E; if (hit(self, x1 + 0.01, zc, true, z0, z1)) x1 += E; }
        else { const xc = (x0 + x1) / 2; if (hit(self, xc, z0 - 0.01, false, x0, x1)) z0 -= E; if (hit(self, xc, z1 + 0.01, false, x0, x1)) z1 += E; }
        walkOnly(() => B('wall', x0, x1, 0, H, z0, z1, 'py ny', GI_STEP));
        cap(x0, x1, z0, z1);
      }
      wallViz.length = 0;
    };
    // couvre-joint de plafond au-dessus d'un mur (visite) : les plafonds des pièces s'arrêtent au nu des murs,
    // sans lui on voit le ciel par la fente entre deux plafonds (l'étage du dessus est coupé) ; 3 mm au-dessus
    // du plafond pour ne jamais combattre avec lui
    function cap(x0, x1, z0, z1) {
      if (H <= 0) return;
      const e = 0.015;
      // pas de débord dans la cage d'escalier (ouverte sur deux niveaux) : la bande de 15 mm s'y voyait par-dessous,
      // en liseré sombre au droit de la dalle, sur les parois de la cage
      const cX0 = -IN - 0.001, cX1 = -3.3 + 0.001, cZ0 = -11.4 + WALL_T / 2 - 0.001, cZ1 = -7.6 - WALL_T / 2 + 0.001;
      const inCageAt = (x, z) => x > cX0 && x < cX1 && z > cZ0 && z < cZ1, zm = (z0 + z1) / 2, xm = (x0 + x1) / 2;
      const ex0 = inCageAt(x0 - e / 2, zm) ? 0 : e, ex1 = inCageAt(x1 + e / 2, zm) ? 0 : e, ez0 = inCageAt(xm, z0 - e / 2) ? 0 : e, ez1 = inCageAt(xm, z1 + e / 2) ? 0 : e;
      walkOnly(() => gridPoly('ceil', rect(x0 - ex0, x1 + ex1, z0 - ez0, z1 + ez1), fy + H + 0.003, true, GI_STEP));
    }
    const lintel = (axis, c0, c1, a, b) => {
      if (H <= DOOR_H) return;
      walkOnly(() => axis === 'x' ? B('wall', a, b, DOOR_H, H, c0, c1, 'py', GI_STEP) : B('wall', c0, c1, DOOR_H, H, a, b, 'py', GI_STEP));
      if (axis === 'x') cap(a, b, c0, c1); else cap(c0, c1, a, b);
    };
    // mur le long d'un axe avec ouvertures : axis 'x' (mur parallèle à X, épaisseur en z) ou 'z'
    // openings : [{a, b, type: 'win'|'door'|'void'|'gdoor', noLintel}]
    const run = (axis, c0, c1, s0, s1, openings = [], faces = true) => {
      const ops = openings.filter(o => o.b > s0 && o.a < s1).sort((p, q) => p.a - q.a);
      let s = s0;
      const R = (a, b, collide = true) => axis === 'x' ? wallRect(a, b, c0, c1, faces, collide) : wallRect(c0, c1, a, b, faces, collide);
      const R2 = (a, b, g0, g1) => (axis === 'x' ? rect(a, b, g0, g1) : rect(g0, g1, a, b));
      for (const o of ops) {
        if (o.a > s) R(s, o.a);
        const a = Math.max(o.a, s0), b = Math.min(o.b, s1), mid = (c0 + c1) / 2;
        if (o.type === 'win' || o.type === 'door') planOnly(() => { // baie : tableau clair + trait de vitrage fin
          if (o.type === 'win') flat('sill', R2(a, b, c0, c1), cy + 0.002);
          flat('glass', R2(a, b, mid - 0.012, mid + 0.012), cy + 0.004);
          flat('cut', R2(a - 0.0, a + 0.03, c0, c1), cy + 0.003); flat('cut', R2(b - 0.03, b, c0, c1), cy + 0.003);
        });
        if (o.type === 'win') colliders.push(...(axis === 'x' ? rectSegs(a, b, c0, c1) : rectSegs(c0, c1, a, b)));
        // passage ouvert dans un mur intérieur : sol continu dans l'épaisseur du mur (plus de fente sur le vide / l'herbe)
        if (o.type === 'void' && faces) gridPoly(key === 0 || key === 4 ? 'tile' : 'tile', R2(a, b, c0, c1), fy + 0.004);
        if (o.type === 'gdoor') { // porte sectionnelle fermée : tablier sombre + rails en pointillé
          planOnly(() => flat('cut', R2(a, b, mid - 0.035, mid + 0.035), cy + 0.003));
          colliders.push(...rectSegs(...(axis === 'x' ? [a, b, mid - 0.035, mid + 0.035] : [mid - 0.035, mid + 0.035, a, b])));
        }
        if (o.type === 'void' && faces && !o.noLintel) lintel(axis, c0, c1, a, b);
        s = Math.max(s, o.b);
      }
      if (s < s1) R(s, s1);
    };
    // cloison / mur intérieur centré sur une ligne, avec portes {a, b, hinge:'a'|'b', side:±1}
    const partition = (axis, c, s0, s1, doors = [], t = PART_T) => {
      run(axis, c - t / 2, c + t / 2, s0, s1, doors.map(d => ({ a: d.a, b: d.b, type: 'void' })));
      for (const d of doors) { if (!d.open) door(axis, c, d); frame(axis, c, t, d); }   // open : simple passage encadré, sans vantail
    };
    // vantail ouvert à 90° (plan : coupé à 1,2 m ; visite : 2,04 m) + arc de débattement au sol
    const door = (axis, c, d) => {
      const w = d.b - d.a, hs = d.hinge === 'b' ? d.b : d.a, dir = d.hinge === 'b' ? -1 : 1, side = d.side || 1, th = d.entry ? 0.058 : 0.04;
      const leaf = (h, draw = true) => {
        if (axis === 'x') { const x0 = dir > 0 ? hs : hs - th, z0 = c, z1 = c + side * w; if (draw) B('furn', x0, x0 + th, 0, h, Math.min(z0, z1), Math.max(z0, z1)); return rect(x0, x0 + th, Math.min(z0, z1), Math.max(z0, z1)); }
        const z0 = dir > 0 ? hs : hs - th, x0 = c, x1 = c + side * w; if (draw) B('furn', Math.min(x0, x1), Math.max(x0, x1), 0, h, z0, z0 + th); return rect(Math.min(x0, x1), Math.max(x0, x1), z0, z0 + th);
      };
      planOnly(() => {
        const R = leaf(CUT - 0.02); flat('cut', R, cy + 0.003);
        if (axis === 'x') arc(hs, c, w, dir > 0 ? 0 : Math.PI, side > 0 ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2));
        else arc(c, hs, w, dir > 0 ? Math.PI / 2 : -Math.PI / 2, side > 0 ? (dir > 0 ? -Math.PI / 2 : Math.PI / 2) : (dir > 0 ? Math.PI / 2 : -Math.PI / 2));
      });
      if (H > 0 && !d.planOnly) walkOnly(() => {
        const hL = DOOR_H - 0.01, L = leaf(hL, !FIN);
        // vantail ouvert : boîte fine de collision (on ne le traverse plus en visite)
        const xs = L.map(p => p[0]), zs = L.map(p => p[1]), lx0 = Math.min(...xs), lx1 = Math.max(...xs), lz0 = Math.min(...zs), lz1 = Math.max(...zs);
        furniture.push({ kind: 'meuble', min: [lx0, fy, lz0], max: [lx1, fy + DOOR_H, lz1] });
        if (!FIN) return;
        // Porte à panneaux (deux panneaux en retrait, montants et traverses de 10,5 cm, arêtes adoucies), paumelles,
        // béquille coudée sur rosace ronde et rosace de condamnation. Repère local : u du chant des paumelles vers le
        // chant libre, y vers le haut, t dans l'épaisseur ; ramené dans la maquette par une matrice (miroir possible).
        const O = axis === 'x' ? [(lx0 + lx1) / 2, c] : [c, (lz0 + lz1) / 2];
        const U = axis === 'x' ? [0, 0, side] : [side, 0, 0], Tn = axis === 'x' ? [1, 0, 0] : [0, 0, 1];
        const Mx = new THREE.Matrix4().set(U[0], 0, Tn[0], O[0], 0, 1, 0, fy, U[2], 0, Tn[2], O[1], 0, 0, 0, 1), mirror = Mx.determinant() < 0;
        const put = (mk, g, o) => {
          g = g.index ? g.toNonIndexed() : g; g.applyMatrix4(Mx);
          // fil du bois vertical : UV « boîte » permutés (le chêne scanné a son fil le long de u), décalés par lame
          if (o && o.vgrain != null) { boxUV(g); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) + o.vgrain, uv.getX(i) + o.vgrain * 0.37); o = { keepUV: true, tint: o.tint }; }
          if (mirror) for (const n of ['position', 'normal', 'uv']) { const at = g.attributes[n]; if (!at) continue; const a = at.array, q = at.itemSize; for (let i = 0; i < at.count; i += 3) for (let e = 0; e < q; e++) { const v = a[(i + 1) * q + e]; a[(i + 1) * q + e] = a[(i + 2) * q + e]; a[(i + 2) * q + e] = v; } }
          push(mk, g, o);
        };
        const rb = (mk, u0, u1, y0, y1, t0, t1, r, o) => { const g = new RoundedBoxGeometry(u1 - u0, y1 - y0, Math.abs(t1 - t0), 2, r); g.translate((u0 + u1) / 2, (y0 + y1) / 2, (t0 + t1) / 2); put(mk, g, o); };
        const cyT = (mk, r, u, y, t0, t1, seg = 28) => { const g = new THREE.CylinderGeometry(r, r, Math.abs(t1 - t0), seg, 1); g.rotateX(Math.PI / 2); g.translate(u, y, (t0 + t1) / 2); put(mk, g); };
        if (d.entry) {
          // Porte palière : vantail épais (58 mm) à âme laquée, parement du palier en lames de chêne verticales, béquilles
          // inox sur plaques longues, cylindre laiton (bouton de condamnation côté logement), judas, quatre paumelles,
          // têtière inox à trois pênes sur le chant, joint bas. Le parement est du côté t de signe « dir » (face palier).
          const C2 = 0.026, SK = 0.006, te = dir * C2, OAK = [0.74, 0.62, 0.49], NB = 5, bw = w / NB;
          rb('furn', 0, w, 0.008, hL, -C2, C2, 0.002);
          for (let i = 0; i < NB; i++) rb('oak', i * bw, (i + 1) * bw, 0.008, hL, Math.min(te, te + dir * SK), Math.max(te, te + dir * SK), 0.002, { vgrain: 0.31 * i + 0.07 * w, tint: OAK });
          for (let i = 1; i < NB; i++) rb('black', i * bw - 0.0016, i * bw + 0.0016, 0.009, hL - 0.001, Math.min(te, te + dir * (SK - 0.0011)), Math.max(te, te + dir * (SK - 0.0011)), 0.0003);   // fond sombre des joints en V
          const uh = w - 0.066, yh = 1.03, yc = yh - 0.092, R = 0.0095, far = 0.056, bend = 0.016;
          for (const sg of [-1, 1]) {
            const ext = sg === dir, tf = sg * C2 + (ext ? sg * SK : 0), tp = tf + sg * 0.006, o2 = (a, b) => [Math.min(a, b), Math.max(a, b)];
            rb('steel', uh - 0.021, uh + 0.021, yh - 0.168, yh + 0.062, ...o2(tf - sg * 0.001, tp), 0.0028);          // plaque longue
            cyT('steel', 0.0125, uh, yh, tp - sg * 0.001, tp + sg * 0.007, 24);                                     // embase de béquille
            const path = new THREE.CurvePath();
            path.add(new THREE.LineCurve3(new THREE.Vector3(uh, yh, tp + sg * 0.004), new THREE.Vector3(uh, yh, tf + sg * (far - bend))));
            path.add(new THREE.QuadraticBezierCurve3(new THREE.Vector3(uh, yh, tf + sg * (far - bend)), new THREE.Vector3(uh, yh, tf + sg * far), new THREE.Vector3(uh - bend, yh, tf + sg * far)));
            path.add(new THREE.LineCurve3(new THREE.Vector3(uh - bend, yh, tf + sg * far), new THREE.Vector3(uh - 0.135, yh, tf + sg * far)));
            put('steel', new THREE.TubeGeometry(path, 40, R, 14, false));
            { const g = new THREE.SphereGeometry(R, 14, 10); g.translate(uh - 0.135, yh, tf + sg * far); put('steel', g); }
            cyT('brass', 0.0085, uh, yc, tp - sg * 0.001, tp + sg * 0.004, 20);                                     // cylindre
            if (ext) rb('black', uh - 0.0011, uh + 0.0011, yc - 0.0045, yc + 0.0045, ...o2(tp + sg * 0.0035, tp + sg * 0.0046), 0.0004);   // entrée de clé
            else { cyT('steel', 0.0045, uh, yc, tp + sg * 0.003, tp + sg * 0.016, 12); rb('steel', uh - 0.0055, uh + 0.0055, yc - 0.017, yc + 0.017, ...o2(tp + sg * 0.014, tp + sg * 0.03), 0.004); }   // bouton de condamnation
            // judas
            cyT('steel', ext ? 0.0115 : 0.015, w / 2, 1.5, tf - sg * 0.001, tf + sg * 0.004, 24);
            cyT(MAT.glassBlack ? 'glassBlack' : 'black', ext ? 0.0075 : 0.009, w / 2, 1.5, tf + sg * 0.003, tf + sg * 0.0048, 20);
          }
          for (const yk of [0.2, 0.74, 1.3, hL - 0.2]) { const g = new THREE.CylinderGeometry(0.009, 0.009, 0.13, 16, 1); g.translate(-0.008, yk, -dir * (C2 + 0.005)); put('steel', g); }
          rb('steel', w - 0.001, w + 0.0022, 0.3, hL - 0.3, -0.011, 0.011, 0.001);                                   // têtière
          for (const yk of [0.45, yh - 0.1, 1.72]) rb('black', w + 0.0016, w + 0.003, yk - 0.022, yk + 0.022, -0.0075, 0.0075, 0.0006);   // pênes dormants (logements)
          rb('steel', w + 0.0015, w + 0.011, yh - 0.012, yh + 0.012, -0.0065, 0.0065, 0.0025);                         // pêne demi-tour
          rb('black', 0.004, w - 0.004, 0.0, 0.01, -0.019, 0.019, 0.001);                                           // joint bas
          return;
        }
        const ST = 0.105, RT = 0.006, CO = 0.014;
        rb('furn', 0, w, 0.008, hL, -CO, CO, 0.002);                                           // âme (fond des panneaux)
        for (const sg of [-1, 1]) {
          const t0 = sg > 0 ? CO - 0.001 : -CO - RT, t1 = sg > 0 ? CO + RT : -CO + 0.001;
          rb('furn', 0, ST, 0.008, hL, t0, t1, 0.0025); rb('furn', w - ST, w, 0.008, hL, t0, t1, 0.0025);                                   // montants
          rb('furn', ST - 0.001, w - ST + 0.001, hL - ST, hL, t0, t1, 0.0025);                                                              // traverse haute
          rb('furn', ST - 0.001, w - ST + 0.001, 0.93, 0.93 + ST + 0.02, t0, t1, 0.0025);                                                   // traverse de serrure
          rb('furn', ST - 0.001, w - ST + 0.001, 0.008, 0.21, t0, t1, 0.0025);                                                              // traverse basse
          // béquille : rosace ronde, col, levier coudé à angle arrondi, bout arrondi ; rosace de condamnation dessous
          const uh = w - 0.058, yh = 1.03, tf = sg * (CO + RT), R = 0.0095, far = 0.052, bend = 0.016;
          cyT('black', 0.026, uh, yh, tf, tf + sg * 0.008); cyT('black', 0.026, uh, yh - 0.075, tf, tf + sg * 0.008);
          cyT('black', 0.0075, uh, yh - 0.075, tf + sg * 0.008, tf + sg * 0.0105, 16);
          const path = new THREE.CurvePath();
          path.add(new THREE.LineCurve3(new THREE.Vector3(uh, yh, tf + sg * 0.006), new THREE.Vector3(uh, yh, tf + sg * (far - bend))));
          path.add(new THREE.QuadraticBezierCurve3(new THREE.Vector3(uh, yh, tf + sg * (far - bend)), new THREE.Vector3(uh, yh, tf + sg * far), new THREE.Vector3(uh - bend, yh, tf + sg * far)));
          path.add(new THREE.LineCurve3(new THREE.Vector3(uh - bend, yh, tf + sg * far), new THREE.Vector3(uh - 0.128, yh, tf + sg * far)));
          put('black', new THREE.TubeGeometry(path, 40, R, 14, false));
          { const g = new THREE.SphereGeometry(R, 14, 10); g.translate(uh - 0.128, yh, tf + sg * far); put('black', g); }
        }
        // paumelles (trois) sur le chant des gonds, côté huisserie
        for (const yk of [0.22, 1.02, hL - 0.22]) { const g = new THREE.CylinderGeometry(0.0075, 0.0075, 0.1, 14, 1); g.translate(-0.006, yk, -dir * (CO + RT + 0.004)); put('black', g); }
      });
    };
    // interrupteur mural (appareillage 80 × 80) : plaque blanche aux angles arrondis, joint d'ombre, touche basculante
    // inclinée de 4°, voyant ; s : position le long du mur, y : hauteur du centre, f : nu du mur, sd : sens de la saillie
    const wallSwitch = (axis, s, y, f, sd) => {
      const Mx = axis === 'x' ? new THREE.Matrix4().set(1, 0, 0, s, 0, 1, 0, fy + y, 0, 0, sd, f, 0, 0, 0, 1) : new THREE.Matrix4().set(0, 0, sd, f, 0, 1, 0, fy + y, 1, 0, 0, s, 0, 0, 0, 1), mirror = Mx.determinant() < 0;
      const put = (mk, g, o) => {
        g = g.index ? g.toNonIndexed() : g; g.applyMatrix4(Mx);
        if (mirror) for (const n of ['position', 'normal', 'uv']) { const at = g.attributes[n]; if (!at) continue; const a = at.array, q = at.itemSize; for (let i = 0; i < at.count; i += 3) for (let e = 0; e < q; e++) { const v = a[(i + 1) * q + e]; a[(i + 1) * q + e] = a[(i + 2) * q + e]; a[(i + 2) * q + e] = v; } }
        push(mk, g, o);
      };
      const W = [0.97, 0.965, 0.95];
      const pl = (w, h, d, r, z, mk, rx = 0) => { const g = new RoundedBoxGeometry(w, h, d, 2, r); if (rx) g.rotateX(rx); g.translate(0, 0, z); put(mk, g, mk === 'ceramic' ? { tint: W } : {}); };
      pl(0.08, 0.08, 0.0075, 0.0035, 0.00375, 'ceramic');                    // plaque
      pl(0.0575, 0.0575, 0.0012, 0.0005, 0.0077, 'black');                   // joint d'ombre autour de la touche
      pl(0.055, 0.055, 0.006, 0.0022, 0.0092, 'ceramic', -0.07);             // touche basculée (haut enfoncé)
      pl(0.0022, 0.006, 0.0008, 0.0003, 0.0118, 'black');                    // voyant
    };
    // chambranles (3 pièces, 6 cm) sur les deux faces, interrupteur côté gâche ; c : axe du mur, t : épaisseur
    const frame = (axis, c, t, d) => {
      if (!FIN || H <= 0) return;
      const a = d.a, b = d.b, W2 = 0.06, E = 0.014;
      if (d.entry) {
        // huisserie métallique de porte palière : cadre gris anthracite côté palier et dans l'épaisseur du mur, feuillure
        // à joint, gâches inox, seuil inox ; chambranle blanc côté logement (comme les portes intérieures)
        const side = d.side || 1, AN = [0.17, 0.18, 0.19], fi = c + side * t / 2, fp = c - side * t / 2, W3 = 0.07;
        const bx = (mk, s0, s1, y0, y1, g0, g1) => axis === 'x' ? B(mk, s0, s1, y0, y1, Math.min(g0, g1), Math.max(g0, g1)) : B(mk, Math.min(g0, g1), Math.max(g0, g1), y0, y1, s0, s1);
        walkOnly(() => {
          bx('skirt', a - W2, a + 0.008, 0, DOOR_H - 0.008, fi, fi + side * E); bx('skirt', b - 0.008, b + W2, 0, DOOR_H - 0.008, fi, fi + side * E); bx('skirt', a - W2, b + W2, DOOR_H - 0.008, DOOR_H + W2, fi, fi + side * E);
          withTintFn(AN, () => {
            bx('lacquer', a - W3, a + 0.01, 0, DOOR_H - 0.01, fp, fp - side * 0.018); bx('lacquer', b - 0.01, b + W3, 0, DOOR_H - 0.01, fp, fp - side * 0.018); bx('lacquer', a - W3, b + W3, DOOR_H - 0.01, DOOR_H + W3, fp, fp - side * 0.018);
            bx('lacquer', a, a + 0.01, 0, DOOR_H, fp, fi); bx('lacquer', b - 0.01, b, 0, DOOR_H, fp, fi); bx('lacquer', a + 0.01, b - 0.01, DOOR_H - 0.01, DOOR_H, fp, fi);   // ébrasement
            const s0 = fi - side * 0.062, s1 = fi - side * 0.08;                                                    // feuillure (butée du vantail)
            bx('lacquer', a + 0.01, a + 0.026, 0, DOOR_H - 0.01, s0, s1); bx('lacquer', b - 0.026, b - 0.01, 0, DOOR_H - 0.01, s0, s1); bx('lacquer', a + 0.026, b - 0.026, DOOR_H - 0.026, DOOR_H - 0.01, s0, s1);
          });
          const j0 = fi - side * 0.058, j1 = fi - side * 0.062;                                                     // joint
          bx('black', a + 0.011, a + 0.024, 0, DOOR_H - 0.011, j0, j1); bx('black', b - 0.024, b - 0.011, 0, DOOR_H - 0.011, j0, j1); bx('black', a + 0.024, b - 0.024, DOOR_H - 0.024, DOOR_H - 0.011, j0, j1);
          const lk = d.hinge === 'b' ? a + 0.01 : b - 0.01, ls = d.hinge === 'b' ? 1 : -1;                          // gâches côté serrure
          for (const [y0, y1] of [[0.39, 0.51], [0.86, 1.1], [1.66, 1.78]]) bx('steel', lk, lk + ls * 0.0015, y0, y1, fi - side * 0.012, fi - side * 0.05);
          bx('tile', a, b, 0, 0.006, fp - side * 0.002, fi + side * 0.002);                                       // le dallage du palier se prolonge sous la porte
          bx('steel', a + 0.01, b - 0.01, 0.006, 0.013, fi - side * 0.03, fi - side * 0.085);                       // seuil
          const sw = d.hinge === 'b' ? a - W2 - 0.1 : b + W2 + 0.1;
          wallSwitch(axis, sw, 1.1, fi, side);
        });
        return;
      }
      walkOnly(() => {
        for (const sgn of [-1, 1]) {
          const f = c + sgn * t / 2, g0 = Math.min(f, f + sgn * E), g1 = Math.max(f, f + sgn * E);
          const pc = (s0, s1, y0, y1) => axis === 'x' ? B('skirt', s0, s1, y0, y1, g0, g1) : B('skirt', g0, g1, y0, y1, s0, s1);
          pc(a - W2, a + 0.008, 0, DOOR_H - 0.008); pc(b - 0.008, b + W2, 0, DOOR_H - 0.008); pc(a - W2, b + W2, DOOR_H - 0.008, DOOR_H + W2);   // montants arrêtés sous la traverse (plus de faces superposées dans les angles) ; le chambranle recouvre le chant de la fourrure (8 mm), qui dessinait une bande sombre
          // ébrasement (fourrure) dans l'épaisseur du mur
          if (sgn > 0) { if (axis === 'x') { B('skirt', a, a + 0.008, 0, DOOR_H, c - t / 2, c + t / 2); B('skirt', b - 0.008, b, 0, DOOR_H, c - t / 2, c + t / 2); B('skirt', a, b, DOOR_H - 0.008, DOOR_H, c - t / 2, c + t / 2); } else { B('skirt', c - t / 2, c + t / 2, 0, DOOR_H, a, a + 0.008); B('skirt', c - t / 2, c + t / 2, 0, DOOR_H, b - 0.008, b); B('skirt', c - t / 2, c + t / 2, DOOR_H - 0.008, DOOR_H, a, b); } }
        }
        // seuil en chêne dans l'épaisseur du mur (pas de jour sous la porte)
        if (axis === 'x') B('wood', a, b, 0, 0.006, c - t / 2 - 0.002, c + t / 2 + 0.002); else B('wood', c - t / 2 - 0.002, c + t / 2 + 0.002, 0, 0.006, a, b);
        // interrupteur (côté où s'ouvre la porte, côté gâche)
        const side = d.side || 1, sw = d.hinge === 'b' ? a - W2 - 0.1 : b + W2 + 0.1;
        wallSwitch(axis, sw, 1.1, c + side * t / 2, side);
      });
    };
    const arc = (x, z, r, a0, da) => {
      const pos = [], n = 16;
      for (let i = 0; i < n; i++) {
        const t0 = a0 + da * i / n, t1 = a0 + da * (i + 1) / n;
        const p = (t, rr) => [x + Math.cos(t) * rr, fy + 0.01, z + Math.sin(t) * rr];
        const A = p(t0, r - 0.02), Bq = p(t0, r), C = p(t1, r), D = p(t1, r - 0.02);
        pos.push(...A, ...Bq, ...C, ...A, ...C, ...D);
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      push('arc', g);
    };
    // doublage intérieur d'une façade (visite) : plaque de 12 mm au nu intérieur, percée des baies
    // axis 'x' : façade parallèle à X au nu cIn, pièce du côté dir (±1) ; holes [{a, b, y0, y1}] (y relatifs)
    const lining = (axis, cIn, dir, s0, s1, holes = []) => {
      if (H <= 0) return;
      const c0 = Math.min(cIn, cIn + dir * 0.012), c1 = Math.max(cIn, cIn + dir * 0.012);
      const Hs = holes.map(h => [Math.max(h.a, s0), Math.min(h.b, s1), Math.max(0, h.y0), Math.min(H, h.y1)]).filter(h => h[1] > h[0] && h[3] > h[2]);
      const uniq = (a) => [...new Set(a.map(v => Math.round(v * 1e4) / 1e4))].sort((p, q) => p - q);
      const ss = uniq([s0, s1, ...Hs.flatMap(h => [h[0], h[1]])]), ys = uniq([0, H, ...Hs.flatMap(h => [h[2], h[3]])]);
      walkOnly(() => {
        // appuis de fenêtre intérieurs : pierre claire de 2,5 cm, débord de 3 cm et arêtes adoucies, jusqu'au dormant
        if (FIN) for (const h of Hs) if (h[2] > 0.3 && h[2] < 1.2) {
          const f = cIn + dir * 0.012, cA = Math.min(cIn - dir * 0.15, f + dir * 0.03), cB = Math.max(cIn - dir * 0.15, f + dir * 0.03), sa = h[0] - 0.025, sb = h[1] + 0.025, ya = h[2] - 0.025, yb = h[2] + 0.002;
          const g = new RoundedBoxGeometry(axis === 'x' ? sb - sa : cB - cA, yb - ya, axis === 'x' ? cB - cA : sb - sa, 3, 0.008);
          g.translate(axis === 'x' ? (sa + sb) / 2 : (cA + cB) / 2, fy + (ya + yb) / 2, axis === 'x' ? (cA + cB) / 2 : (sa + sb) / 2); push('stone', g, { tint: [1.0, 0.985, 0.96] });   // pierre claire fine (le travertin, piqué, faisait sale)
        }
        for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < ss.length - 1; i++) {
          const cs = (ss[i] + ss[i + 1]) / 2, cyy = (ys[j] + ys[j + 1]) / 2;
          if (Hs.some(h => cs > h[0] && cs < h[1] && cyy > h[2] && cyy < h[3])) continue;
          // jonctions en T entre panneaux : recouvrement de 1,5 mm (sinon liseré clair le long des baies)
          const o = 0.0015, sa = i > 0 ? ss[i] - o : ss[i], sb = i < ss.length - 2 ? ss[i + 1] + o : ss[i + 1], ya = j > 0 ? ys[j] - o : ys[j], yb2 = j < ys.length - 2 ? ys[j + 1] + o : ys[j + 1];
          // faces de jonction invisibles retirées (sol / plafond) : vues en rasante depuis la cage d'escalier, elles
          // perçaient la face du mur en un liseré clair d'un pixel à hauteur de dalle
          const hole = (ii, jj) => { const a = (ss[ii] + ss[ii + 1]) / 2, c = (ys[jj] + ys[jj + 1]) / 2; return Hs.some(h => a > h[0] && a < h[1] && c > h[2] && c < h[3]); };
          const sA = axis === 'x' ? ['nx', 'px'] : ['nz', 'pz'];
          const sk = [(j === 0 || !hole(i, j - 1)) && 'ny', (j === ys.length - 2 || !hole(i, j + 1)) && 'py',
            i > 0 && !hole(i - 1, j) && sA[0], i < ss.length - 2 && !hole(i + 1, j) && sA[1]].filter(Boolean).join(' ');
          if (axis === 'x') B('wall', sa, sb, ya, yb2, c0, c1, sk, GI_STEP);
          else B('wall', c0, c1, ya, yb2, sa, sb, sk, GI_STEP);
          if (j === 0 && FIN) { // plinthe au pied du doublage, côté pièce
            const f = cIn + dir * 0.012, g0 = Math.min(f, f + dir * SK_T), g1 = Math.max(f, f + dir * SK_T);
            // cage d'escalier (étages) : pas de plinthe au-dessus de la trémie (pas de sol au droit des volées ;
            // la plinthe flottante dessinait un liseré clair à hauteur de dalle sur les parois de la cage)
            let parts = [[ss[i], ss[i + 1]]];
            if (key > 0 && key < 4) {
              const cxW = -IN - 0.05, cxE = -3.3 + 0.05, czl = -11.4 + WALL_T / 2 + 0.95, czN = -7.6 - WALL_T / 2 + 0.05;
              const cut = (a, b) => { parts = parts.flatMap(([u, v]) => [[u, Math.min(v, a)], [Math.max(u, b), v]]); };
              if (axis === 'z' && cIn > cxW && cIn < cxE) cut(czl, czN);
              else if (axis === 'x' && cIn > czl && cIn < czN) cut(cxW, cxE);
            }
            for (const [pa, pb] of parts) if (pb > pa + 0.005) { if (axis === 'x') B('skirt', pa, pb, 0, Math.min(SK_H, ys[1]), g0, g1); else B('skirt', g0, g1, 0, Math.min(SK_H, ys[1]), pa, pb); }
          }
        }
      });
    };

    // ----- pièces -----
    const room = (name, P, floorMat, lot = null, labelAt = null, show = true) => {
      if (floorMat !== 'none') gridPoly(floorMat, P, fy + 0.004);
      if (H > 0 && floorMat !== 'none') walkOnly(() => gridPoly('ceil', P, fy + H, true, GI_STEP));
      const s = Math.abs(area(P));
      const c = labelAt || centroid(P);
      rooms.push({ name, surface: +s.toFixed(1), poly: P.map(p => [+p[0].toFixed(3), +p[1].toFixed(3)]), lot, level: key, label: c });
      if (show) labels.push({ name, surface: s, x: c[0], z: c[1], y: cy + 0.12 });
      // spots de plafond (éclairage baké de la visite)
      if (H > 0 && floorMat !== 'none' && s > 1.5) {
        const xs = P.map(p => p[0]), zs = P.map(p => p[1]), w = Math.max(...xs) - Math.min(...xs), d = Math.max(...zs) - Math.min(...zs);
        const pts = s > 14 ? (w > d ? [[c[0] - w / 4, c[1]], [c[0] + w / 4, c[1]]] : [[c[0], c[1] - d / 4], [c[0], c[1] + d / 4]]) : [c];
        for (const [x, z] of pts) {
          if (!inside(P, x, z)) continue;
          spots.push({ x, z, I: s > 8 ? 0.6 : 0.45 });
        }
      }
    };

    // ----- mobilier simplifié (repère meuble : sol y = 0, face avant vers +z) -----
    const F = {
      bed(w, L = 2.0) {
        B('wood', -w / 2 - 0.03, w / 2 + 0.03, 0, 0.28, 0, L + 0.02);
        RB('bedding', w, 0.2, L - 0.04, 0.05, 0, 0.38, L / 2 + 0.02);
        RB('fabric', w + 0.02, 0.07, L * 0.55, 0.03, 0, 0.5, L * 0.7);
        for (const s of [-1, 1]) RB('bedding', w / 2 - 0.12, 0.13, 0.4, 0.06, s * w / 4, 0.53, 0.32);
        B('fabric', -w / 2 - 0.05, w / 2 + 0.05, 0, 1.0, -0.06, 0.03);
        for (const s of [-1, 1]) B('wood', s * (w / 2 + 0.07), s * (w / 2 + 0.52), 0, 0.48, 0.0, 0.4);
        walkOnly(() => { for (const s of [-1, 1]) { CY('dark', 0.05, 0.07, 0.3, s * (w / 2 + 0.3), 0.48, 0.2); CY('spot', 0.11, 0.14, 0.16, s * (w / 2 + 0.3), 0.78, 0.2); } });
      },
      sofa(w) {
        B('dark', -w / 2 + 0.1, w / 2 - 0.1, 0, 0.08, -0.35, 0.35);
        RB('fabric', w, 0.25, 0.9, 0.04, 0, 0.2, 0);
        RB('fabric', w, 0.42, 0.2, 0.06, 0, 0.55, -0.35);
        for (const s of [-1, 1]) RB('fabric', 0.18, 0.32, 0.9, 0.05, s * (w / 2 - 0.09), 0.48, 0);
        const n = Math.max(1, Math.round((w - 0.36) / 0.7));
        for (let i = 0; i < n; i++) RB('bedding', (w - 0.36) / n - 0.03, 0.12, 0.62, 0.05, -w / 2 + 0.18 + (w - 0.36) * (i + 0.5) / n, 0.38, 0.07);
      },
      armchair() { RB('fabric', 0.8, 0.4, 0.82, 0.06, 0, 0.2, 0); RB('fabric', 0.8, 0.42, 0.18, 0.06, 0, 0.6, -0.32); RB('bedding', 0.5, 0.1, 0.55, 0.04, 0, 0.45, 0.06); },
      coffee(w, d) { B('wood', -w / 2, w / 2, 0.34, 0.38, -d / 2, d / 2); for (const sx of [-1, 1]) for (const sz of [-1, 1]) B('dark', sx * (w / 2 - 0.06) - 0.02, sx * (w / 2 - 0.06) + 0.02, 0, 0.34, sz * (d / 2 - 0.06) - 0.02, sz * (d / 2 - 0.06) + 0.02); },
      rug(w, d) { B('fabric', -w / 2, w / 2, 0, 0.012, -d / 2, d / 2); },
      dining(w, d, n) {
        B('wood', -w / 2, w / 2, 0.72, 0.76, -d / 2, d / 2);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) B('dark', sx * (w / 2 - 0.08) - 0.025, sx * (w / 2 - 0.08) + 0.025, 0, 0.72, sz * (d / 2 - 0.08) - 0.025, sz * (d / 2 - 0.08) + 0.025);
        const per = Math.ceil(n / 2);
        for (let s = 0; s < 2; s++) for (let i = 0; i < per; i++) at(-w / 2 + w * (i + 0.5) / per, (s ? 1 : -1) * (d / 2 + 0.2), s ? Math.PI : 0, () => F.chair());
        walkOnly(() => { for (const x of [-w / 4, w / 4]) { B('dark', x - 0.004, x + 0.004, 1.75, H, -0.004, 0.004); CY('dark', 0.05, 0.2, 0.22, x, 1.55, 0, 18); CY('spot', 0.18, 0.18, 0.005, x, 1.548, 0, 18); } });
      },
      chair() { RB('furn', 0.44, 0.05, 0.44, 0.02, 0, 0.45, 0); B('furn', -0.22, 0.22, 0.45, 0.85, -0.22, -0.19); for (const sx of [-1, 1]) for (const sz of [-1, 1]) B('dark', sx * 0.19 - 0.012, sx * 0.19 + 0.012, 0, 0.45, sz * 0.19 - 0.012, sz * 0.19 + 0.012); },
      kitchen(w) { // linéaire contre le mur (face avant +z), colonne four-frigo
        B('furn', -w / 2, w / 2 - 0.62, 0, 0.88, -0.3, 0.3);
        B('dark', -w / 2, w / 2 - 0.62, 0.88, 0.92, -0.31, 0.31);
        B('ceramic', -w / 2 + 0.3, -w / 2 + 0.85, 0.921, 0.925, -0.2, 0.15);
        B('dark', 0.1, 0.7, 0.922, 0.926, -0.22, 0.18);
        planOnly(() => { B('furn', w / 2 - 0.62, w / 2, 0, CUT - 0.01, -0.3, 0.3); flat('cut', [[w / 2 - 0.62, -0.3], [w / 2, -0.3], [w / 2, 0.3], [w / 2 - 0.62, 0.3]], cy + 0.003); });
        walkOnly(() => { B('furn', w / 2 - 0.62, w / 2, 0, 2.2, -0.3, 0.3); B('wood', -w / 2, w / 2 - 0.62, 1.5, 2.2, -0.3, 0.05); B('ceramic', -w / 2, w / 2 - 0.62, 0.92, 1.5, -0.305, -0.295); });
      },
      island(w) { B('wood', -w / 2, w / 2, 0, 0.88, -0.45, 0.45); B('ceramic', -w / 2 - 0.03, w / 2 + 0.03, 0.88, 0.92, -0.48, 0.48); for (let i = 0; i < 3; i++) CY('dark', 0.17, 0.17, 0.05, -w / 2 + w * (i + 0.5) / 3, 0.62, 0.72); },
      wardrobe(w, d = 0.6) {
        planOnly(() => { B('furn', -w / 2, w / 2, 0, CUT - 0.01, -d / 2, d / 2); flat('cut', [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]], cy + 0.003); });
        walkOnly(() => { B('furn', -w / 2, w / 2, 0, 2.3, -d / 2, d / 2); for (let i = 1; i < Math.round(w / 0.6); i++) { const x = -w / 2 + i * w / Math.round(w / 0.6); B('dark', x - 0.003, x + 0.003, 0.05, 2.25, d / 2, d / 2 + 0.004); } });
      },
      bath() { B('ceramic', -0.85, 0.85, 0, 0.55, -0.37, 0.37); B('glass', -0.75, 0.75, 0.551, 0.552, -0.28, 0.28); },
      shower(s = 0.9) { B('ceramic', -s / 2, s / 2, 0, 0.04, -s / 2, s / 2); B('screen', -s / 2, s / 2, 0.04, H > 0 ? 2.0 : 1.15, s / 2 - 0.01, s / 2); },
      wc() { RB('ceramic', 0.38, 0.4, 0.5, 0.12, 0, 0.2, 0.05); B('ceramic', -0.2, 0.2, 0.0, 0.8, -0.25, -0.1); },
      vanity(w) { B('wood', -w / 2, w / 2, 0.35, 0.82, -0.23, 0.23); B('ceramic', -w / 2, w / 2, 0.82, 0.86, -0.25, 0.25); CY('ceramic', 0.18, 0.15, 0.06, 0, 0.86, 0); walkOnly(() => B('glass', -w / 2 + 0.05, w / 2 - 0.05, 1.05, 1.8, -0.25, -0.24)); },
      desk(w) { B('furn', -w / 2, w / 2, 0.72, 0.75, -0.35, 0.35); for (const s of [-1, 1]) B('dark', s * (w / 2 - 0.04) - 0.015, s * (w / 2 - 0.04) + 0.015, 0, 0.72, -0.3, 0.3); at(0, 0.55, Math.PI, () => F.chair()); },
      tvUnit(w) { B('wood', -w / 2, w / 2, 0.1, 0.5, -0.22, 0.22); B('dark', -0.65, 0.65, 0.5, 1.15, -0.04, 0.0); },
      plant(x, z, h = 1.0) { CY('furn', 0.18, 0.14, 0.38, x, 0, z); SPH('green', 0.32 * h, x, 0.38 + 0.3 * h, z, 1.2); },
      shelves(w, d = 0.35) {
        const top = H > 0 ? 2.1 : CUT - 0.05;
        planOnly(() => { for (const y of [0.0, 0.4, 0.8, CUT - 0.05]) B('furn', -w / 2, w / 2, y, y + 0.03, -d / 2, d / 2); for (const s of [-1, 1]) B('furn', s * w / 2 - 0.015, s * w / 2 + 0.015, 0, CUT - 0.02, -d / 2, d / 2); });
        walkOnly(() => { for (const y of [0.0, 0.4, 0.8, 1.2, 1.6, top]) B('furn', -w / 2, w / 2, y, y + 0.03, -d / 2, d / 2); for (const s of [-1, 1]) B('furn', s * w / 2 - 0.015, s * w / 2 + 0.015, 0, top + 0.03, -d / 2, d / 2); });
      },
      // voiture : caisse galbée, habitacle vitré trapézoïdal, roues, optiques
      car(paint = 'paintA') {
        RB(paint, 1.82, 0.56, 4.45, 0.16, 0, 0.6, 0);
        RB(paint, 1.78, 0.22, 1.05, 0.1, 0, 0.82, 1.55);           // capot
        const cab = new THREE.BoxGeometry(1.6, 0.52, 2.35, 1, 1, 1);
        const p = cab.attributes.position;
        for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * 0.84); p.setZ(i, p.getZ(i) * (p.getZ(i) > 0 ? 0.62 : 0.86)); }
        cab.computeVertexNormals(); cab.translate(0, fy + 1.13, -0.2); push('carGlass', cab);
        const roof = new THREE.BoxGeometry(1.3, 0.04, 1.6); roof.translate(0, fy + 1.4, -0.32); push(paint, roof);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const g = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 20); g.rotateZ(Math.PI / 2); g.translate(sx * 0.8, fy + 0.33, sz * 1.42); push('tire', g);
          const r = new THREE.CylinderGeometry(0.2, 0.2, 0.25, 16); r.rotateZ(Math.PI / 2); r.translate(sx * 0.8, fy + 0.33, sz * 1.42); push('ceramic', r);
        }
        for (const sx of [-1, 1]) { B('lightF', sx * 0.72 - 0.16, sx * 0.72 + 0.16, 0.72, 0.8, 2.2, 2.235); B('lightR', sx * 0.72 - 0.16, sx * 0.72 + 0.16, 0.74, 0.82, -2.235, -2.2); }
      },
      bikes(n, len) { for (let i = 0; i < n; i++) { const x = -len / 2 + len * (i + 0.5) / n; B('dark', x - 0.02, x + 0.02, 0.3, 0.95, -0.85, 0.85); for (const s of [-1, 1]) { const g = new THREE.TorusGeometry(0.33, 0.025, 6, 18); g.rotateY(Math.PI / 2); g.translate(x, fy + 0.35, s * 0.52); push('dark', g); } } },
    };

    // ----- noyau : escalier à deux volées, palier intermédiaire, ascenseur -----
    const core = (opts = {}) => {
      const roof = !!opts.roof;   // toit : débouché de l'escalier (édicule) et cage vue d'en haut
      const zN = -7.6, zS = -11.4, xW = -IN, xE = -1.4;
      const nN = zN - WALL_T / 2, nS = zS + WALL_T / 2, nE = xE - WALL_T / 2;
      // escalier à deux volées droites (dog-leg) : palier d'étage au sud (on y entre depuis le palier commun), volée 1
      // côté est qui monte vers le nord jusqu'au palier de demi-niveau, volée 2 côté ouest qui revient vers le sud
      // jusqu'au palier de l'étage supérieur ; la volée descendante (volée 2 de l'étage inférieur) se voit par la trémie,
      // derrière un garde-corps. Volées pleines (paillasse), marches en pierre à nez arrondi, mur d'échiffre central
      const ff = key === 0 ? FL[0] + SLAB : key === 3 ? DECK - floorY(3) : 3.0;   // hauteur d'étage à étage (R+3 → toit : 3,05 m)
      const HH = 2.2;                                            // hauteur sous plafond de l'édicule
      const S1a = xW + 0.02, S1b = S1a + 1.05, S2b = -3.32, S2a = S2b - 1.05;      // volée 2 (ouest), volée 1 (est)
      const zl = nS + 0.95, zn = nN - 0.9, nR = 9, runL = zn - zl, tr = runL / (nR - 1);
      const plan = rect(xW, -3.3, nS, nN);
      // pièce (étiquette, lumière) ; sol et plafond seulement sur le palier d'étage (le reste est la trémie)
      rooms.push({ name: 'Escalier', surface: +Math.abs(area(plan)).toFixed(1), poly: plan.map(q => [+q[0].toFixed(3), +q[1].toFixed(3)]), lot: null, level: key, label: [-4.45, -9.5] });
      labels.push({ name: 'Escalier', surface: Math.abs(area(plan)), x: -4.45, z: -9.5, y: cy + 0.12 });
      if (!roof) gridPoly('tile', key === 0 ? plan : rect(xW, -3.3, nS, zl), fy + 0.004);
      // volée : profil (z, y) extrudé sur la largeur ; marches en pierre (giron + nez de 2 cm)
      const flight = (xa, xb, z0, dirZ, y0, rise, solid = false) => {
        const sh = new THREE.Shape(), th = 0.17, slope = Math.hypot(tr, rise) / tr;
        sh.moveTo(0, 0);
        for (let i = 0; i < nR; i++) { sh.lineTo(i * tr, (i + 1) * rise); sh.lineTo((i + 1) * tr, (i + 1) * rise); }
        if (solid) { sh.lineTo((nR - 1) * tr, -y0); sh.lineTo(0, -y0); }                      // paillasse pleine jusqu'au sol (RDC)
        else { sh.lineTo((nR - 1) * tr, nR * rise - th * slope); sh.lineTo(0, -th * slope); }
        sh.lineTo(0, 0);
        const g = new THREE.ExtrudeGeometry(sh, { depth: xb - xa, bevelEnabled: false });
        // repère de la forme : x = avancée, y = hauteur, z = largeur → monde
        const m = new THREE.Matrix4().set(0, 0, 1, xa, 0, 1, 0, fy + y0, dirZ, 0, 0, z0, 0, 0, 0, 1);
        let gg = g.index ? g.toNonIndexed() : g; gg.applyMatrix4(m);
        if (m.determinant() < 0) { const pa = gg.attributes.position; for (let t = 0; t < pa.count; t += 3) for (const ax of ['X', 'Y', 'Z']) { const v = pa['get' + ax](t + 1); pa['set' + ax](t + 1, pa['get' + ax](t + 2)); pa['set' + ax](t + 2, v); } }
        gg.deleteAttribute('normal'); gg.computeVertexNormals(); push('wall', gg);
        for (let i = 0; i < nR - 1; i++) {
          const za = z0 + dirZ * (i * tr - 0.02), zb = z0 + dirZ * ((i + 1) * tr);
          const yt = y0 + (i + 1) * rise;
          const st = new RoundedBoxGeometry(xb - xa - 0.01, 0.03, Math.abs(zb - za), 2, 0.008);
          st.translate((xa + xb) / 2, fy + yt + 0.005, (za + zb) / 2); push('tile', st);
        }
      };
      const landing = (z0, z1, y, xa = S1a, xb = S2b) => { B('wall', xa, xb, y - 0.2, y - 0.02, z0, z1); const g = new RoundedBoxGeometry(xb - xa, 0.03, z1 - z0, 2, 0.008); g.translate((xa + xb) / 2, fy + y - 0.005, (z0 + z1) / 2); push('tile', g); };
      const rise = ff / (2 * nR);
      const [wz0, wz1] = LY.stairWin;
      const paneAt = (y0) => {
        B('black', xW - 0.03, xW + 0.02, y0, y0 + 0.05, wz0, wz1); B('black', xW - 0.03, xW + 0.02, y0 + 2.45, y0 + 2.5, wz0, wz1);
        B('black', xW - 0.03, xW + 0.02, y0, y0 + 2.5, wz0, wz0 + 0.05); B('black', xW - 0.03, xW + 0.02, y0, y0 + 2.5, wz1 - 0.05, wz1);
        B('black', xW - 0.03, xW + 0.02, y0 + 1.0, y0 + 1.04, wz0, wz1);
        B('glassClear', xW - 0.012, xW - 0.008, y0 + 0.05, y0 + 2.45, wz0 + 0.05, wz1 - 0.05);
      };
      // débouché de l'escalier sur le toit (palier à y0) : édicule prolongé, garde-corps sur la trémie de la volée 1,
      // porte vers le palier de l'ascenseur puis porte de service sur la toiture (côté est)
      const xL = -2.12, zLift = -9.4, dz0 = -11.1, dz1 = -10.0;
      const head = (y0, yb) => {
        landing(nS + 0.01, zl, y0);
        for (let x = S2a + 0.06; x < S2b - 0.02; x += 0.11) B('black', x - 0.006, x + 0.006, y0 + 0.02, y0 + 0.98, zl + 0.015, zl + 0.027);
        B('black', S2a, S2b, y0 + 0.02, y0 + 0.04, zl + 0.01, zl + 0.035);
        { const hr = new RoundedBoxGeometry(S2b - S2a, 0.04, 0.06, 2, 0.015); hr.translate((S2a + S2b) / 2, fy + y0 + 1.0, zl + 0.021); push('oak', hr); }
        const yb2 = yb > 0 ? yb - 0.004 : yb;   // recouvrement et faces de jonction retirées (liseré à hauteur de dalle)
        B('wall', xW - 0.03, xW + 0.012, yb2, y0 + HH, nS, nN, 'ny');
        B('wall', xW, -3.3, yb2, y0 + HH, nN - 0.012, nN + 0.03, 'ny');
        B('wall', xW, xL, yb2, y0 + HH, nS - 0.03, nS + 0.012, 'ny');
        B('wall', -3.312, -3.27, yb2, y0 + 0.004, nS, nN, 'ny'); B('wall', -3.312, -3.27, y0, y0 + HH, zl - 0.02, nN, 'ny'); B('wall', -3.312, -3.27, y0, y0 + HH, nS, nS + 0.1, 'ny');
        B('wall', -3.312, -3.27, y0 + DOOR_H, y0 + HH, nS + 0.1, zl - 0.02);
        gridPoly('ceil', rect(xW, -3.3, nS, nN), fy + y0 + HH, true, GI_STEP);
        // palier de l'ascenseur (toit)
        gridPoly('tile', rect(-3.3, xL, nS, zLift), fy + y0 + 0.004); gridPoly('ceil', rect(-3.3, xL, nS, zLift), fy + y0 + HH, true, GI_STEP);
        B('wall', -3.3, xL, y0, y0 + HH, zLift, zLift + 0.03);
        B('wall', xL, xL + 0.03, y0, y0 + HH, nS, dz0); B('wall', xL, xL + 0.03, y0, y0 + HH, dz1, zLift); B('wall', xL, xL + 0.03, y0 + DOOR_H, y0 + HH, dz0, dz1);
        B('black', xL - 0.01, xL + 0.04, y0 + DOOR_H - 0.04, y0 + DOOR_H, dz0, dz1);
        B('ceramic', -3.29, -3.27, y0 + 2.07, y0 + 2.17, -10.95, -10.6); B('lightF', -3.27, -3.265, y0 + 2.09, y0 + 2.15, -10.92, -10.63);
      };
      if (roof) {
        // ----- toit : la cage vue d'en haut (volées du R+3) et le débouché ; collisions de l'édicule
        const fb = ffOf(3), rb = fb / (2 * nR);
        walkOnly(() => {
          head(0, 0);
          flight(S1a, S1b, zn, -1, -fb / 2, rb);                      // volée 2 du R+3 (arrive au toit)
          landing(zn, nN - 0.01, -fb / 2);                            // palier de demi-niveau du R+3
          flight(S2a, S2b, zl, 1, -fb, rb);                           // volée 1 du R+3
          landing(nS + 0.01, zl, -fb);
          B('wall', S1a, S2b, -fb / 2 - 0.2, -0.02, zl - 0.01, zl);
          B('wall', S1b + 0.005, S2a - 0.005, -fb, 0.02, zl + 0.25, zn);
          B('wall', xW - 0.03, xW + 0.012, -fb, 0.004, nS, wz0, 'py'); B('wall', xW - 0.03, xW + 0.012, -fb, 0.004, wz1, nN, 'py'); B('wall', xW - 0.03, xW + 0.012, -fb + 2.5, 0.004, wz0, wz1, 'py'); paneAt(-fb);
          B('wall', xW, -3.3, -fb, 0.004, nN - 0.012, nN + 0.03, 'py'); B('wall', -3.312, -3.27, -fb, 0.004, nS, nN, 'py'); B('wall', xW, -3.3, -fb, 0.004, nS - 0.03, nS + 0.012, 'py');
          gridPoly('ceil', rect(xW, -3.3, nS, nN), fy - fb - 0.3, false, GI_STEP);
        });
        rooms.push({ name: 'Escalier', surface: 8.1, poly: plan.map(q => q.slice()), lot: null, level: key, label: [-4.45, -9.5] });
        rooms.push({ name: 'Palier', surface: 2.2, poly: rect(-3.3, xL, nS, zLift), lot: null, level: key, label: [-2.7, -10.3] });
        // collisions : parois de l'édicule, garde-corps de la trémie (volée 1), porte vers la toiture
        colliders.push(...rectSegs(xW, -3.3, nS, nN).filter(sg => !(sg.a[0] === -3.3 && sg.b[0] === -3.3)));
        colliders.push({ a: [-3.3, nS], b: [-3.3, nS + 0.1] }, { a: [-3.3, zl - 0.02], b: [-3.3, nN] });
        colliders.push({ a: [S2a, zl], b: [S2b, zl] }, { a: [S1b + 0.005, zl + 0.25], b: [S1b + 0.005, zn] }, { a: [S2a - 0.005, zl + 0.25], b: [S2a - 0.005, zn] });
        colliders.push({ a: [-3.3, zLift], b: [xL, zLift] }, { a: [-3.3, nS], b: [xL, nS] }, { a: [xL, nS], b: [xL, dz0] }, { a: [xL, dz1], b: [xL, zLift] });
        STAIR = STAIR || { S1a, S1b, S2a, S2b, zl, zn, nN, nS, xW, xE: -3.3 };
        return;
      }
      planOnly(() => {
        let z = zl, h = 0;
        while (h + rise <= CUT - 0.02 && z + tr < zn) { h += rise; B('concrete', S2a, S2b, 0, h, z, z + tr); z += tr; }
        flat('cut', rect(S2a, S2b, z - tr, z), cy + 0.004);
        for (let k2 = 0; k2 < 8; k2++) { const zz = zl + 0.1 + k2 * tr; B('dark', S1a, S1b, 0, 0.012, zz, zz + 0.012); }
      });
      if (H > 0) walkOnly(() => {
        // doublage de 12 mm sur les murs du noyau côté cage (est, nord), du sol au plafond : la paroi de la cage reste
        // d'un seul nu sur toute sa hauteur (sinon ressaut de 12 mm à hauteur de dalle = liseré sombre vu d'en bas)
        // (0,5 mm devant les parois « niveau voisin » de l'étage du dessous, affiché en même temps : pas de moirage)
        B('wall', -3.3125, -3.3, 0, H + 0.004, nS, nS + 0.1, 'py'); B('wall', -3.3125, -3.3, 0, H + 0.004, zl - 0.02, nN, 'py');
        B('wall', -3.3125, -3.3, DOOR_H, H + 0.004, nS + 0.1, zl - 0.02, 'py');
        B('wall', xW, -3.3125, 0, H + 0.004, nN - 0.0125, nN, 'py');
        flight(S2a, S2b, zl, 1, 0, rise);                              // volée 1 : vers le palier de demi-niveau
        landing(zn, nN - 0.01, ff / 2);                                // palier de demi-niveau
        flight(S1a, S1b, zn, -1, ff / 2, rise, key === 0);             // volée 2 : vers l'étage supérieur (traverse le plafond)
        if (key > 0) {                                                 // volée descendante et palier inférieur (trémie)
          flight(S1a, S1b, zn, -1, -ff / 2, ff / (2 * nR));
          landing(zn, nN - 0.01, -ff / 2 + 0.0);
          B('wall', S1a, S1b, -ff / 2 - 0.2, -0.02, zl - 0.01, zl);    // nez de dalle sous le palier
        }
        // mur d'échiffre entre les volées, sur toute la hauteur visible
        B('wall', S1b + 0.005, S2a - 0.005, key > 0 ? -ff / 2 - 0.25 : 0, ff + 0.05, zl + 0.25, zn);
        // au-dessus : la cage reste ouverte jusqu'à l'étage suivant — volées et palier de l'étage supérieur (sous-faces
        // visibles), plafond seulement sous le palier d'étage du dessus, parois de la cage sur deux niveaux (fenêtre
        // de l'étage supérieur laissée ouverte), fond de cage au-dessus
        gridPoly('ceil', rect(xW, -3.3, nS, zl), fy + H, true, GI_STEP);
        B('wall', S1a, S2b, H, ff, zl - 0.005, zl + 0.005);              // nez de la dalle du palier supérieur
        if (key === 3) head(ff, H);
        else { flight(S2a, S2b, zl, 1, ff, rise); landing(zn, nN - 0.01, ff * 1.5); flight(S1a, S1b, zn, -1, ff * 1.5, rise); }
        const top = 2 * ff + 0.05;
        if (key !== 3) {
        B('wall', xW - 0.03, xW + 0.012, H - 0.004, ff + 0.004, nS, nN, 'py ny');                 // ouest (façade), bandeau de dalle
        B('wall', xW - 0.03, xW + 0.012, ff - 0.004, top, nS, wz0, 'ny'); B('wall', xW - 0.03, xW + 0.012, ff - 0.004, top, wz1, nN, 'ny');
        B('wall', xW - 0.03, xW + 0.012, ff + 2.5, top, wz0, wz1);
        B('wall', xW, -3.3, H - 0.004, top, nN - 0.012, nN + 0.03, 'ny');               // nord
        B('wall', -3.312, -3.27, H - 0.004, top, nS, nN, 'ny');                         // est
        B('wall', xW, -3.3, H - 0.004, top, nS - 0.03, nS + 0.012, 'ny');              // sud (bandeau de dalle et palier supérieur : sinon trou sur le dehors)
        B('wall', S1b + 0.005, S2a - 0.005, ff + 0.05, top, zl + 0.25, zn); // échiffre, niveau supérieur
        gridPoly('ceil', rect(xW, -3.3, nS, nN), fy + top, true, GI_STEP);    // fond de cage
        }
        // fenêtre de la cage aux niveaux voisins (au-dessus et au-dessous de la coupe de l'étage affiché, la façade du
        // bâtiment n'est pas dessinée) : dormant noir et vitrage
        const pane = paneAt;
        if (key !== 3) pane(ff);
        if (key > 0) {
          // niveau inférieur vu par la trémie : volée 1 et palier d'étage de l'étage du dessous, parois de la cage
          const fb = key === 1 ? FL[0] + SLAB : 3.0, rb = fb / (2 * nR);
          flight(S2a, S2b, zl, 1, -fb, rb);
          landing(nS + 0.01, zl, -fb + 0.0);
          B('wall', xW - 0.03, xW + 0.012, -fb, 0.004, nS, wz0, 'py'); B('wall', xW - 0.03, xW + 0.012, -fb, 0.004, wz1, nN, 'py');
          B('wall', xW - 0.03, xW + 0.012, -fb + 2.5, 0.004, wz0, wz1, 'py'); pane(-fb);
          B('wall', xW, -3.3, -fb, 0.004, nN - 0.012, nN + 0.03, 'py');
          B('wall', -3.312, -3.27, -fb, 0.004, nS, nN, 'py');
          B('wall', xW, -3.3, -fb, 0.004, nS - 0.03, nS + 0.012, 'py');
          B('wall', S1b + 0.005, S2a - 0.005, -fb, -fb / 2 - 0.25, zl + 0.25, zn);
        }
        // garde-corps du palier d'étage le long de la trémie : main courante chêne sur barreaudage noir
        if (false) {
          for (let x = S1a + 0.06; x < S1b - 0.02; x += 0.11) B('black', x - 0.006, x + 0.006, 0.02, 0.98, zl + 0.015, zl + 0.027);
          B('black', S1a, S1b, 0.02, 0.04, zl + 0.01, zl + 0.035);
          const hr = new RoundedBoxGeometry(S1b - S1a, 0.04, 0.06, 2, 0.015); hr.translate((S1a + S1b) / 2, fy + 1.0, zl + 0.021); push('oak', hr);
        }
        // mains courantes murales (chêne sur consoles noires), parallèles aux volées
        const rail = (x, z0, z1, y0, y1) => {
          const pts = [new THREE.Vector3(x, fy + y0, z0), new THREE.Vector3(x, fy + y1, z1)];
          // UV propres au tube (fil du bois le long de la main courante, en mètres) : la projection par face
          // étirait le veinage en volutes sur la pente
          const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 4, 0.021, 12, false), len = pts[0].distanceTo(pts[1]), tu = tg.attributes.uv;
          for (let i = 0; i < tu.count; i++) tu.setXY(i, tu.getX(i) * len, tu.getY(i) * 2 * Math.PI * 0.021);
          push('oak', tg, { keepUV: true });
          for (const t of [0.15, 0.85]) { const z = z0 + (z1 - z0) * t, y = y0 + (y1 - y0) * t; B('black', x - 0.03 * Math.sign(x - (S1a + S2b) / 2), x, y - 0.03, y - 0.015, z - 0.008, z + 0.008); }
        };
        rail(S2b - 0.05, zl, zn, 0.9 + rise, 0.9 + ff / 2);
        rail(S1a + 0.05, zn, zl, 0.9 + ff / 2, 0.9 + ff);
        // bloc autonome de sortie au-dessus de l'accès de la cage
        B('ceramic', -3.29, -3.27, 2.12, 2.24, -10.95, -10.6); B('lightF', -3.27, -3.265, 2.15, 2.21, -10.92, -10.63);
      });
      // collisions : on ne monte pas les volées (balade à niveau), garde-corps sur la trémie
      // escalier praticable (sol de visite : stairFloor) ; au RDC, la volée 2 est pleine jusqu'au sol
      STAIR = { S1a, S1b, S2a, S2b, zl, zn, nN, nS, xW, xE: -3.3 };
      if (key === 0) colliders.push({ a: [S1a, zl + 0.02], b: [S1b, zl + 0.02] });
      wallRect(S1b + 0.005, S2a - 0.005, zl + 0.25, zn, false);       // tranche du mur d'échiffre en plan + collision
      // cage d'ascenseur
      const lx0 = -3.1, lx1 = nE, lz0 = -9.3, d0 = -2.75, d1 = -1.95, dc = (d0 + d1) / 2;
      run('x', lz0 - 0.1, lz0, lx0, lx1, [{ a: d0, b: d1, type: 'void' }]);
      run('z', lx0 - 0.2, lx0, lz0 - 0.1, nN, []);
      planOnly(() => {
        B('dark', lx0 + 0.08, lx1 - 0.08, 0, 0.01, lz0 + 0.08, nN - 0.08);
        for (const sgn of [-1, 1]) { const g = new THREE.BoxGeometry(Math.hypot(lx1 - lx0, nN - lz0) - 0.2, 0.012, 0.03); g.rotateY(sgn * Math.atan2(nN - lz0, lx1 - lx0)); g.translate((lx0 + lx1) / 2, fy + 0.016, (lz0 + nN) / 2); push('furn', g); }
      });
      if (H > 0) walkOnly(() => {
        // portes palières inox brossé à ouverture centrale, chambranle fin, seuil encastré, boîte à boutons, indicateur
        const zf = lz0 - 0.1, st = [0.78, 0.79, 0.8];
        B('black', d0, d1, 0, DOOR_H, zf + 0.03, zf + 0.04);                                            // fond de gaine
        for (const [a, b] of [[d0 + 0.005, dc - 0.003], [dc + 0.003, d1 - 0.005]]) { const g = new RoundedBoxGeometry(b - a, DOOR_H - 0.01, 0.025, 1, 0.003); g.translate((a + b) / 2, fy + DOOR_H / 2 + 0.005, zf + 0.015); push('steel', g, { tint: st }); }
        for (const [a, b] of [[d0 - 0.06, d0], [d1, d1 + 0.06]]) B('steel', a, b, 0, DOOR_H + 0.06, zf - 0.012, zf + 0.04, '', 0);
        B('steel', d0 - 0.06, d1 + 0.06, DOOR_H, DOOR_H + 0.06, zf - 0.012, zf + 0.04);
        B('steel', d0, d1, 0, 0.006, zf - 0.08, zf + 0.04);                                             // seuil
        B('black', dc - 0.12, dc + 0.12, DOOR_H + 0.11, DOOR_H + 0.19, zf - 0.008, zf);                  // indicateur d'étage
        B('lightF', dc - 0.02, dc + 0.02, DOOR_H + 0.13, DOOR_H + 0.17, zf - 0.0095, zf - 0.008);
        B('steel', d1 + 0.15, d1 + 0.25, 1.0, 1.24, zf - 0.008, zf, '', 0);                              // boîte à boutons
        for (const y of [1.08, 1.16]) { const g = new THREE.CylinderGeometry(0.014, 0.014, 0.006, 16); g.rotateX(Math.PI / 2); g.translate(d1 + 0.2, fy + y, zf - 0.01); push('black', g); }
      });
      room('Ascenseur', rect(lx0, lx1, lz0, nN), 'concrete', null, null, false);
      room('Palier', rect(-3.3, nE, nS, lz0 - 0.1), 'tile', null, null, false);
      fill(-3.3, -3.1, nS + 0.1, zl - 0.02, 'tile');                   // seuil de la cage (épaisseur de mur ouverte)
      run('x', zN - WALL_T / 2, zN + WALL_T / 2, xW, xE + WALL_T / 2, []);
      run('x', zS - WALL_T / 2, zS + WALL_T / 2, xW, xE + WALL_T / 2, []);
      run('z', xE - WALL_T / 2, xE + WALL_T / 2, zS, zN, [{ a: -11.15, b: -9.55, type: 'void' }]);
      fill(xE - WALL_T / 2, xE + WALL_T / 2, -11.15, -9.55, 'tile');   // passage entre les deux paliers : sol continu (plus de fente sur le vide)
      run('z', -3.3, -3.1, nS, nN, [{ a: nS + 0.1, b: zl - 0.02, type: 'void' }]);
    };

    const setTint = (c) => { const p = tint; tint = c ? (Array.isArray(c) ? c : [c.r, c.g, c.b]) : [1, 1, 1]; return p; };
    const withTintFn = (c, fn) => { const p = setTint(c); fn(); tint = p; };
    // bande de sol + plafond sans pièce (passage ouvert entre deux pièces : épaisseur d'une cloison absente)
    const fill = (x0, x1, z0, z1, mat = 'parquet') => { gridPoly(mat, rect(x0, x1, z0, z1), fy + 0.004); if (H > 0) walkOnly(() => gridPoly('ceil', rect(x0, x1, z0, z1), fy + H, true, GI_STEP)); };
    return { model, modelList, withTag, untracked, markPendant, emitSpots, fill, cap, flushWalls, key, fy, cy, H, B, RB, CY, SPH, flat, at, F, run, partition, wallRect, lining, room, core, rooms, labels, colliders, lights, buckets, door, frame, planOnly, walkOnly, planToo(v) { planToo = !!v; }, furniture, push, setTint, withTint: withTintFn, skirts, get tag() { return tag; } };
  }

  function rectSegs(x0, x1, z0, z1) { return [{ a: [x0, z0], b: [x1, z0] }, { a: [x1, z0], b: [x1, z1] }, { a: [x1, z1], b: [x0, z1] }, { a: [x0, z1], b: [x0, z0] }]; }
  function boxUV(g) {
    const p = g.attributes.position.array, n = p.length / 3, uv = new Float32Array(n * 2);
    for (let i = 0; i + 2 < n; i += 3) {
      const o = i * 3;
      const ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2], bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
      const nx = Math.abs(ay * bz - az * by), ny = Math.abs(az * bx - ax * bz), nz = Math.abs(ax * by - ay * bx);
      for (let k = 0; k < 3; k++) { const j = i + k, x = p[j * 3], y = p[j * 3 + 1], z = p[j * 3 + 2]; let u, v; if (nx >= ny && nx >= nz) { u = z; v = y; } else if (ny >= nz) { u = x; v = -z; } else { u = x; v = y; } uv[j * 2] = u; uv[j * 2 + 1] = v; }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }

  // ---------------------------------------------------------------- façades (tranche, vitrages, doublages)
  const win = (c, w = LY.leftWinW) => ({ a: c - w / 2, b: c + w / 2, type: 'win' });
  function facadesUpper(P) {
    const [ba, bb] = LY.frontBaie, [ga, gb] = LY.loggiaGlass, [sw0, sw1] = LY.sideWall, rx = LY.loggias.depthX;
    const L = LY.loggias, D = LY.loggiaDoors;
    const sq = (c) => ({ ...win(c), y0: 0.55, y1: 1.6 });          // fenêtres carrées : sol fini + 0,55 → 1,6
    P.run('x', -T, 0, -IN, sw1, [{ a: ba, b: bb, type: 'win' }], false);
    P.wallRect(LY.lame[0], LY.lame[1], -0.02, 0.25, false);
    P.wallRect(sw0, sw1, LY.slab.z0, -T, false);
    P.wallRect(sw0, sw1, LY.slab.z0 - T, LY.slab.z0, false);
    P.run('x', LY.slab.z0 - T, LY.slab.z0, sw1, IN, [{ a: ga, b: gb, type: 'door' }], false);
    P.run('z', -HW, -IN, -19, 0, [...LY.leftWin.map(z => win(z)), { a: LY.stairWin[0], b: LY.stairWin[1], type: 'win' }], false);
    P.run('x', -19, -19 + T, -HW, HW, LY.backWinX.map(x => win(x)), false);
    P.run('z', IN, HW, -19 + T, LY.slab.z0, [L.A, L.B, L.C].map(([a, b]) => ({ a, b, type: 'void' })), false);
    for (const k of ['A', 'B', 'C']) {
      const [za, zb] = L[k];
      P.run('z', rx - T, rx, za, zb, [{ a: D[k][0], b: D[k][1], type: 'door' }], false);
      P.wallRect(rx, HW, zb, zb + 0.3, false); P.wallRect(rx, HW, za - 0.3, za, false);
      // visite : retours des loggias (faces côté pièce) et doublage du fond de loggia
      // les retours partent du nu intérieur du mur de la porte (rx − T) : sinon on voit le bardage extérieur
      // et le ciel par le vide de 41 × 31 cm à l'angle ; ce pilier est aussi solide pour la visite
      const x0r = rx - T - 0.012;
      P.walkOnly(() => { P.B('wall', x0r, IN, 0, P.H, zb, zb + 0.312, 'py ny nz', GI_STEP); P.B('wall', x0r, IN, 0, P.H, za - 0.312, za, 'py ny pz', GI_STEP); });   // face côté loggia omise (le bardage y reste visible)
      P.cap(x0r, IN, zb, zb + 0.312); P.cap(x0r, IN, za - 0.312, za);
      P.colliders.push(...rectSegs(rx - T, rx, zb, zb + 0.3), ...rectSegs(rx - T, rx, za - 0.3, za));
      const sill = k === 'C' ? 0.15 : 0, [d0, d1] = D[k], top = sill + 2.08, xf = rx - 0.135;   // dormant de la porte-fenêtre à 13,5 cm du nu extérieur
      P.lining('z', rx - T, -1, za, zb, [{ a: d0, b: d1, y0: sill, y1: top }]);
      // embrasure peinte (tableaux + linteau) jusqu'au dormant, seuil en chêne dans l'épaisseur du mur
      if (P.H > 0) P.walkOnly(() => {
        P.B('wall', rx - T - 0.012, xf, 0, top + 0.012, d0, d0 + 0.012, '', GI_STEP);
        P.B('wall', rx - T - 0.012, xf, 0, top + 0.012, d1 - 0.012, d1, '', GI_STEP);
        P.B('wall', rx - T - 0.012, xf, top, top + 0.012, d0, d1, '', GI_STEP);
        P.B('wood', rx - T - 0.004, rx - 0.07, sill - (sill ? 0.012 : 0), sill + 0.006, d0 + 0.012, d1 - 0.012);
        if (sill) P.B('wall', rx - T - 0.012, rx - T + 0.002, 0, sill, d0, d1);
      });
    }
    // doublages des façades (visite)
    P.lining('x', -T, -1, -IN, sw0, [{ a: ba, b: bb, y0: 0.1, y1: 2.15 }]);
    P.lining('x', LY.slab.z0 - T, -1, sw0, IN, [{ a: ga, b: gb, y0: 0, y1: 2.25 }]);
    P.lining('z', -IN, 1, -19 + T, -T, [...LY.leftWin.map(sq), { a: LY.stairWin[0], b: LY.stairWin[1], y0: 0, y1: 2.5 }]);
    P.lining('x', -19 + T, 1, -IN, IN, LY.backWinX.map(x => ({ ...win(x), y0: 0.55, y1: 1.6 })));
    const segs = []; let z = -19 + T;
    for (const [a, b] of [L.C, L.B, L.A]) { segs.push([z, a - 0.312]); z = b + 0.312; }
    segs.push([z, LY.slab.z0 - T]);
    for (const [a, b] of segs) P.lining('z', IN, -1, a, b, []);
  }

  // ---------------------------------------------------------------- plans par étage
  const plans = new Map();
  const lotRooms = new Map();
  const lotsByLevel = (lv) => lotsList.filter(l => l.level === lv);
  const lotOfZone = (lv, zone) => lotsByLevel(lv).find(l => l.zone === zone) || null;

  function planUpper(key) {
    const P = FloorBuilder(key), F = P.F;
    const lotA = lotOfZone(key, 'A'), lotB = lotOfZone(key, 'B');
    const idA = lotA && lotA.id, idB = lotB && lotB.id, suite = lotA && lotA.attique;
    facadesUpper(P);
    P.core();
    P.room('Palier', rect(-1.4 + WALL_T / 2, 2.2 - WALL_T / 2, -11.4 + WALL_T / 2, -9.4 - WALL_T / 2), 'tile', null, [0.4, -10.4]);
    P.run('x', -9.4 - WALL_T / 2, -9.4 + WALL_T / 2, -1.4, IN, [{ a: 0.75, b: 1.65, type: 'void' }]);
    P.door('x', -9.4 + WALL_T / 2, { a: 0.75, b: 1.65, hinge: 'b', side: 1, entry: true }); P.frame('x', -9.4, WALL_T, { a: 0.75, b: 1.65, hinge: 'b', side: 1, entry: true });
    P.run('x', -11.4 - WALL_T / 2, -11.4 + WALL_T / 2, -1.4, 2.2 + WALL_T / 2, [{ a: -0.3, b: 0.6, type: 'void' }]);
    P.door('x', -11.4 - WALL_T / 2, { a: -0.3, b: 0.6, hinge: 'a', side: -1, entry: true }); P.frame('x', -11.4, WALL_T, { a: -0.3, b: 0.6, hinge: 'a', side: -1, entry: true });
    P.run('z', 2.2 - WALL_T / 2, 2.2 + WALL_T / 2, -11.4, -9.4, []);
    // portes palières : plaque laiton au numéro du lot (chiffres en relief), sonnette inox à bouton, paillasson coco
    P.walkOnly(() => {
      const GLY = {
        0: [{ c: [[0.5, 1], [0.22, 0.76], [0.22, 0.24], [0.5, 0], [0.78, 0.24], [0.78, 0.76]], closed: true }],
        1: [{ l: [[0.3, 0.74], [0.56, 1], [0.56, 0]] }],
        2: [{ c: [[0.2, 0.74], [0.33, 0.94], [0.55, 1], [0.76, 0.9], [0.8, 0.7], [0.64, 0.44], [0.2, 0]] }, { l: [[0.2, 0], [0.82, 0]] }],
        3: [{ c: [[0.2, 0.85], [0.48, 1], [0.76, 0.86], [0.74, 0.62], [0.45, 0.52]] }, { c: [[0.45, 0.52], [0.78, 0.4], [0.8, 0.15], [0.5, 0], [0.2, 0.14]] }],
      };
      for (const [x, z, dz, id, xm] of [[1.79, -9.525, -1, idA, 1.2], [-0.44, -11.275, 1, idB, 0.15]]) {
        P.RB('brass', 0.13, 0.08, 0.005, 0.002, x, 1.56, z + dz * 0.0025);
        const txt = String(id || ''), hD = 0.036, wD = 0.024, adv = 0.029, x0 = -((txt.length - 1) * adv + wD) / 2;
        [...txt].forEach((ch, i) => {
          for (const st of GLY[ch] || []) {
            const V = (st.c || st.l).map(([gx, gy]) => new THREE.Vector3(x + dz * (x0 + i * adv + gx * wD), P.fy + 1.542 + gy * hD, z + dz * 0.0056));
            let cv; if (st.c) cv = new THREE.CatmullRomCurve3(V, !!st.closed, 'catmullrom', 0.5); else { cv = new THREE.CurvePath(); for (let k = 0; k + 1 < V.length; k++) cv.add(new THREE.LineCurve3(V[k], V[k + 1])); }
            P.push('black', new THREE.TubeGeometry(cv, st.c ? 28 : 12, 0.0017, 6, !!st.closed));
          }
        });
        P.RB('steel', 0.07, 0.105, 0.007, 0.003, x, 1.16, z + dz * 0.0035);
        for (const [mk, r, t0, t1] of [['brass', 0.016, 0.006, 0.0085], ['black', 0.0115, 0.008, 0.011]]) { const g = new THREE.CylinderGeometry(r, r, t1 - t0, 24, 1); g.rotateX(Math.PI / 2); g.translate(x, P.fy + 1.16, z + dz * (t0 + t1) / 2); P.push(mk, g); }
        P.withTint([0.5, 0.39, 0.27], () => P.RB('jute', 0.7, 0.014, 0.42, 0.005, xm, 0.007, z + dz * 0.3));
      }
    });

    // ===== lot A =====
    const zA = LY.loggias.A, zB = LY.loggias.B, rx = LY.loggias.depthX - T;
    P.room('Séjour-cuisine', [[-0.92, -1.62], [IN, -1.62], [IN, zA[1]], [rx, zA[1]], [rx, zA[0]], [IN, zA[0]], [IN, -5.86], [2.11, -5.86], [2.11, -7.56], [-0.92, -7.56]], 'parquet', idA, [2.4, -3.4]);
    P.room(suite ? 'Suite parentale' : 'Chambre 1', rect(-IN, -1.02, -3.96, -T), 'parquet', idA);
    P.room('Chambre 2', rect(-IN, -2.89, -7.475, -4.04), 'parquet', idA);
    P.room('Chambre 3', [[2.19, -5.94], [IN, -5.94], [IN, zB[1]], [rx, zB[1]], [rx, zB[0]], [IN, zB[0]], [IN, -9.275], [2.19, -9.275]], 'parquet', idA, [3.2, -7.6]);
    P.room('Dégagement', rect(-2.81, -0.93, -5.21, -4.04), 'parquet', idA, null, false);
    P.room('Salle de bains', rect(-2.81, -1.01, -7.475, -5.29), 'tile', idA);
    P.room("Salle d'eau · WC", rect(-1.275, 0.47, -9.275, -7.64), 'tile', idA, [-0.4, -8.45]);
    P.room('Entrée', rect(0.55, 2.11, -9.275, -7.64), 'parquet', idA, [1.33, -8.25]);
    P.wallRect(-1.02, -0.6, -1.62, -1.2, false);
    P.partition('z', -0.97, -4.0, -1.62, []);
    P.partition('x', -4.0, -IN, -0.92, [{ a: -2.6, b: -1.8, hinge: 'a', side: 1 }]);
    P.partition('z', -2.85, -7.475, -4.04, [{ a: -5.0, b: -4.2, hinge: 'b', side: -1 }]);
    P.partition('x', -5.25, -2.81, -0.92, [{ a: -2.2, b: -1.5, hinge: 'a', side: -1 }]);
    P.partition('z', -0.97, -7.6, -5.21, []);
    P.partition('z', 2.15, -9.275, -5.9, [{ a: -9.05, b: -8.25, hinge: 'a', side: 1 }]);
    P.partition('x', -5.9, 2.11, IN, []);
    P.partition('x', -7.6, -1.275, 0.7, []);
    P.partition('x', -7.6, 1.9, 2.11, []);
    P.walkOnly(() => P.B('wall', 0.7, 1.9, DOOR_H + 0.1, P.H, -7.64, -7.56, 'py', GI_STEP));    // retombée de l'entrée
    P.partition('z', 0.51, -9.275, -7.64, [{ a: -8.75, b: -8.0, hinge: 'b', side: -1 }]);
    // passages ouverts : sol et plafond dans l'épaisseur de cloison absente (plus de fente herbe / ciel)
    P.fill(0.7, 1.9, -7.64, -7.56); P.fill(-0.93, -0.92, -5.21, -4.04);
    // angle nord-est de la salle de bains : vide de 26 × 9 cm entre le mur du noyau, la cloison z −7,6 et la cloison x −0,97 (ciel visible)
    P.walkOnly(() => P.B('wall', -1.275, -0.995, 0, P.H, -7.6, -7.475, 'py ny', GI_STEP)); P.cap(-1.275, -0.995, -7.6, -7.475);   // affleurant au mur voisin (sinon tranche de 5 mm = trait sombre) P.colliders.push(...rectSegs(-1.275, -1.01, -7.56, -7.475));
    // chambre 1 / suite : doublage peint du mur est (le bardage de façade se voyait entre l'armoire et la baie)
    P.lining('z', -1.02, -1, -1.62, -T, []); P.cap(-1.02, -0.6, -1.62, -T);
    // retombée plâtre le long de la façade droite : masque la sous-face des dalles de balcon (retour jusqu'à z = −11)
    {
      const xr = (LY.slab.retX ?? 4.8) - 0.03, zr = LY.slab.retZ ?? -11, yb = 2.37;
      for (const [z0, z1] of [[-2.8, -1.62], [-5.86, -4.6], [-7.2, -5.94], [-9.275, -9.0], [Math.max(zr - 0.06, -11.525), -9.525]]) if (z1 > zr - 0.1) P.walkOnly(() => P.B('wall', xr, IN, yb, P.H, Math.max(z0, zr - 0.06), z1, 'py'));
    }
    const D = createDecor(THREE, P, { CUT });
    furnishUpper(THREE, P, D, { suite, level: key, idA, idB });   // déco déclinée par lot (101/201/302, 102/202/301)

    // ===== lot B =====
    const zC = LY.loggias.C;
    P.room('Séjour-cuisine', [[2.325, -9.525], [IN, -9.525], [IN, zC[1]], [rx, zC[1]], [rx, zC[0]], [IN, zC[0]], [IN, -19 + T], [1.38, -19 + T], [1.38, -11.525], [2.325, -11.525]], 'parquet', idB, [3.0, -15.0]);
    P.room('Entrée', rect(-2.52, 1.3, -13.9, -11.525), 'parquet', idB, [-0.6, -12.6]);
    P.room('Chambre 2', rect(-IN, -2.6, -15.87, -11.525), 'parquet', idB);
    P.room('Chambre 1', rect(-IN, -0.75, -19 + T, -15.95), 'parquet', idB);
    P.room('Dressing', rect(-0.67, 1.3, -19 + T, -15.95), 'parquet', idB);
    P.room('Dégagement', rect(-2.52, -1.62, -15.87, -13.98), 'parquet', idB, null, false);
    P.room('WC', rect(-1.54, -0.5, -15.87, -13.98), 'tile', idB);
    P.room("Salle d'eau", rect(-0.42, 1.3, -15.87, -13.98), 'tile', idB);
    P.partition('z', -2.56, -15.91, -11.525, [{ a: -15.2, b: -14.4, hinge: 'a', side: -1 }]);   // vantail côté chambre (ne barre plus le dégagement)
    P.partition('x', -13.94, -1.58, 1.34, [{ a: 0.0, b: 0.75, hinge: 'b', side: -1 }]);   // salle d'eau : ouvre vers l'intérieur (ne barre plus l'entrée)
    P.partition('z', -1.58, -15.91, -13.94, [{ a: -15.0, b: -14.3, hinge: 'b', side: 1 }]);   // WC : vantail rangé côté sud, la cuvette reste dégagée
    P.partition('z', -0.46, -15.91, -13.98, []);
    P.partition('x', -15.91, -IN, 1.34, [{ a: -2.45, b: -1.7, hinge: 'b', side: -1 }]);   // chambre 1 : vantail côté dressing, loin du chevet
    P.partition('z', -0.71, -19 + T, -15.95, [{ a: -17.0, b: -16.2, hinge: 'b', side: 1 }]);
    P.partition('z', 1.34, -19 + T, -13.9, []);
    P.fill(1.3, 1.38, -13.9, -11.525); P.fill(-2.52, -1.58, -13.98, -13.9);

    // garde-corps des balcons et de la loggia C (collisions de la balade)
    const s = LY.slab, e = 0.07;
    const rail = [[s.x0 + 0.05, 0], [s.x0 + 0.05, s.z1 - e], [s.x1 - e, s.z1 - e], [s.x1 - e, s.retZ + e], [HW, s.retZ + e]];
    for (let i = 0; i < rail.length - 1; i++) P.colliders.push({ a: rail[i], b: rail[i + 1] });
    P.colliders.push({ a: [HW - 0.06, zC[0]], b: [HW - 0.06, zC[1]] });
    return finish(P);
  }

  function planRDC() {
    const P = FloorBuilder(0), F = P.F, R = LY.rdc, S = LY.SOCLE;
    const [g1, g2] = R.garages, dr = R.door, zf0 = 0.4 - T, zf1 = 0.4;
    P.wallRect(-S, g1[0] - 0.18, zf0, zf1, false);
    P.wallRect(dr[1] + 1.98, S, zf0, zf1, false);
    P.run('x', 0.15, 0.25, g1[0] - 0.18, dr[1] + 1.98, [{ a: g1[0], b: g1[1], type: 'gdoor' }, { a: g2[0], b: g2[1], type: 'gdoor' }, { a: dr[0], b: dr[1], type: 'door' }], false);
    P.door('x', 0.15, { a: dr[0] + 0.05, b: dr[1] - 0.05, hinge: 'b', side: -1, planOnly: true });   // en visite : vantail de la façade (building.js), animé
    // rails des portes sectionnelles (pointillés au sol, comme sur un plan)
    P.planOnly(() => { for (const [a, b] of [g1, g2]) for (const x of [a + 0.12, b - 0.12]) for (let z = 0.0; z > -3.2; z -= 0.3) P.B('rail', x - 0.012, x + 0.012, 0.005, 0.012, z - 0.16, z); });
    P.wallRect(-S, -HW, -1.4, -0.02, false); P.wallRect(HW, S, -1.4, -0.02, false);
    P.run('z', -HW, -IN, -19, -0.02, LY.rdcLeftWin.map(z => win(z)), false);
    P.run('z', IN, HW, -19 + T, -1.2, [], false);
    P.run('x', -19, -19 + T, -HW, HW, LY.backWinX.map(x => win(x)), false);
    // doublages (visite du hall)
    P.lining('x', 0.15, -1, dr[1], dr[1] + 1.98, []);
    P.lining('x', 0.15, -1, 2.74 + 0.075, dr[0], []);
    P.walkOnly(() => P.B('wall', dr[0], dr[1], 2.35, P.H, 0.138, 0.15));
    P.walkOnly(() => P.B('dark', 2.78, HW, 0, 0.012, -0.03, 0.18));   // seuil du hall jusqu'à la façade (on voyait le terrain au pied du mur)
    P.lining('z', IN, -1, -11.275, -1.2, []);
    P.walkOnly(() => P.B('wall', IN, HW - 0.012, 0, P.H, -1.212, -1.2));
    P.lining('z', HW, -1, -1.2, -0.02, []);
    P.core();
    P.room('Garages 1 et 2', rect(-IN, -0.73, -7.475, -0.02), 'concrete', null, [-3.2, -5.6]);
    P.room('Garages 3 et 4', rect(-0.65, 2.7, -9.275, -0.02), 'concrete', null, [1.0, -4.8]);
    P.partition('z', -0.69, -9.4, 0.15, [{ a: -7.3, b: -6.4, open: true }], 0.08);   // passage entre les garages 1-2 et 3-4
    P.B('concrete', -0.735, -0.645, 0, 0.004, -7.3, -6.4);                                     // sol dans l'épaisseur de la cloison
    // gaine technique entre l'ascenseur et les garages 3 et 4 : volume fermé, plein en vue de dessus (on y voyait le terrain)
    P.planOnly(() => { const gx0 = -1.4 + WALL_T / 2 - 0.004, gx1 = -0.726, gz0 = -9.4 + WALL_T / 2 - 0.004, gz1 = -7.471; P.B('wall', gx0, gx1, 0, CUT, gz0, gz1, 'py ny'); P.flat('cut', [[gx0, gz0], [gx1, gz0], [gx1, gz1], [gx0, gz1]], P.cy + 0.003); });
    P.partition('z', 2.74, -9.4, 0.15, [{ a: -8.9, b: -8.1, hinge: 'b', side: 1, planOnly: true }], 0.15);   // en visite : passage libre vers les garages (le vantail ouvert barrait le hall)
    // voitures (cars.js) : groupes éclairés séparés, ajoutés au plan après assemblage ; repli : volumes simplifiés
    const CARS = [
      { x: -4.38, z: -3.3, ry: 0.06, glb: 'mini', model: 'citadine', color: 0x1d3f8a, seed: 11, rimFinish: 'alu', caliper: 'grey' },
      { x: -2.1, z: -3.6, ry: -0.02, glb: 'range', model: 'suv', color: 0x9a9c96, seed: 12, rimFinish: 'graphite', caliper: 'grey' },
      { x: 1.0, z: -3.3, ry: 0, glb: 'audi', model: 'berline', color: 0x1b1d21, seed: 13, rimFinish: 'alu', caliper: 'red' },
    ];
    let cars = null;
    try { cars = CARS.map((c) => { const g = createCar(THREE, c); g.position.set(c.x, P.fy, c.z); g.rotation.y = c.ry; return g; }); } catch (e) { console.warn('[lots] cars.js indisponible, voitures simplifiées', e); }
    if (!cars) for (const c of CARS) P.at(c.x, c.z, c.ry, () => F.car(c.color === 0xe9e7e1 ? 'paintB' : 'paintA'));
    else for (const [i, c] of CARS.entries()) { // emprise au sol pour les collisions de la balade
      const d = cars[i].userData.dims, cs = Math.cos(c.ry), sn = Math.sin(c.ry), hw = d.W / 2 - 0.1, hl = d.L / 2;
      const q = [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]].map(([x, z]) => [c.x + x * cs + z * sn, c.z - x * sn + z * cs]);
      for (let k = 0; k < 4; k++) P.colliders.push({ a: q[k], b: q[(k + 1) % 4] });
    }
    P.room("Hall d'entrée", [[2.78, -0.02], [HW, -0.02], [HW, -1.2], [IN, -1.2], [IN, -11.275], [-1.4 + WALL_T / 2, -11.275], [-1.4 + WALL_T / 2, -9.525], [2.78, -9.525]], 'tile', null, [4.2, -4.5]);
    P.run('x', -9.4 - WALL_T / 2, -9.4 + WALL_T / 2, -1.4, 2.78, []);
    // hall d'entrée aménagé (hall.js) : pierre, tasseaux de chêne, boîtes aux lettres, miroir, banc, gorge lumineuse
    const hall = buildHall(THREE, P, { xW: 2.815, xE: IN - 0.012, xNiche: HW - 0.024, zS: -0.02, zDoor: 0.138, doorH: 2.35, zNiche: -1.2, zN: -11.275, zBranch: -9.525, xBranch: -1.4 + WALL_T / 2,
      park: [{ x0: -IN, x1: -0.73, z0: -7.475, z1: -0.02 }, { x0: -0.65, x1: 2.7, z0: -9.275, z1: -0.02 }],
      gaine: { x0: -1.4, x1: -0.73, z: -7.47 },
      door: [dr[0], dr[1]], garage: [-8.9, -8.1], north: [[-0.9, 0.0], [1.2, 2.1]],
      bins: { x0: 0.68, x1: IN, z0: -15.375, z1: -11.525, door: [1.2, 2.1] },
      bikes: { x0: -IN, x1: 0.6, z0: -15.375, z1: -11.525, door: [-0.9, 0.0], cave: [-3.0, -2.1], caveH: DOOR_H, win: [[-12.575, -11.625], [-15.675, -14.725]], winY: [0.97, 2.0] },
      caves: { x0: -IN, x1: IN, z0: -19 + T, zp: -16.55, z1: -15.525, n: 6, t: PART_T, door: [-3.0, -2.1], doorH: DOOR_H, winN: [[-4.975, -4.025], [-1.975, -1.025], [1.025, 1.975], [4.025, 4.975]], winW: [[-18.075, -17.125], [-15.675, -14.725]], winY: [0.97, 2.0] }, gpass: { x: -0.69, t: 0.08, a: -7.3, b: -6.4 }, gdoor: { x: 2.74, t: 0.15, a: -8.9, b: -8.1 }, lamps: HALL.lamps });
    P.at(hall.plant[0], hall.plant[1], 0.6, () => P.model('potted_plant_01', { fit: { h: 1.5 } }, () => F.plant(0, 0, 1.3)));   // visible aussi en vue de dessus
    P.run('x', -11.4 - WALL_T / 2, -11.4 + WALL_T / 2, -IN, IN, [{ a: -0.9, b: 0.0, type: 'void' }, { a: 1.2, b: 2.1, type: 'void' }]);
    P.door('x', -11.4 - WALL_T / 2, { a: -0.9, b: 0.0, hinge: 'b', side: -1, planOnly: true });   // en visite : vantail modélisé dans hall.js
    P.door('x', -11.4 - WALL_T / 2, { a: 1.2, b: 2.1, hinge: 'a', side: -1, planOnly: true });   // en visite : vantail modélisé dans hall.js
    P.room('Local vélos et poussettes', rect(-IN, 0.6, -15.4, -11.525), 'concrete', null, [-2.6, -13.4]);
    P.room('Local poubelles', rect(0.68, IN, -15.4, -11.525), 'concrete', null, [3.2, -13.4]);
    P.partition('z', 0.64, -15.45, -11.525, []);
    P.partition('x', -15.45, -IN, IN, [{ a: -3.0, b: -2.1, hinge: 'a', side: -1, planOnly: true }], 0.15);   // en visite : porte modélisée dans hall.js
    P.room('Caves', rect(-IN, IN, -19 + T, -15.525), 'concrete', null, [0, -16.0]);
    P.partition('x', -16.55, -IN, IN, Array.from({ length: 6 }, (_, i) => { const x = -IN + (2 * IN) * (i + 0.5) / 6; return { a: x - 0.4, b: x + 0.4, hinge: 'a', side: -1, planOnly: true }; }));   // en visite : portes métalliques modélisées dans hall.js
    for (let i = 1; i < 6; i++) P.partition('z', -IN + (2 * IN) * i / 6, -19 + T, -16.55, []);
    const res = finish(P);
    if (cars) { const cg = new THREE.Group(); cg.name = 'plan:0:voitures'; cg.add(...cars); res.group.add(cg); }
    return res;
  }

  function planRoof() {
    const P = FloorBuilder(4), E = LY.edicule;
    const lot302 = lotsList.find(l => l.level === 3 && l.zone === 'A') || null;
    P.room('Terrasse privative', rect(-IN, IN, -7.5, -T), 'none', lot302 && lot302.id, [1.2, -1.2]);
    P.room('Toiture végétalisée', rect(-IN + 0.4, IN - 0.4, -18.2, -10.8), 'none', null, [1.5, -14.5]);
    const [x0, x1] = E.x, [z0, z1] = E.z, t = 0.2;
    // édicule prolongé au-dessus de la cage d'escalier (building.js) : débouché de l'escalier, palier de l'ascenseur,
    // porte de service à l'est vers la toiture ; la façade vitrée côté terrasse n'est plus une porte
    P.core({ roof: true });
    P.colliders.push({ a: [-IN, z1], b: [x1, z1] }, { a: [x1, z1], b: [x1, -10.0] }, { a: [x1, -11.1], b: [x1, -11.525] }, { a: [-IN, -11.525], b: [x1, -11.525] });
    P.planOnly(() => { P.B('dark', -IN, x1, 0, 0.01, -11.525, z1); });
    const r = HW - 0.18;
    P.colliders.push({ a: [-r, -0.2], b: [r, -0.2] }, { a: [r, -0.2], b: [r, -18.82] }, { a: [r, -18.82], b: [-r, -18.82] }, { a: [-r, -18.82], b: [-r, -0.2] });
    P.colliders.push({ a: [x1 + 1.4, -7.5], b: [IN, -7.5] }, { a: [-IN, -7.5], b: [-IN + 0.01, -7.5] });   // passage de la toiture à la terrasse le long de l'édicule
    return finish(P);
  }

  // ---------------------------------------------------------------- assemblage d'un plan
  const labelMats = [];
  const labels = new THREE.Group();
  labels.name = 'lots:etiquettes';
  group.add(labels);
  let labelsOn = true;
  const _cam = new THREE.Vector3(), _size = new THREE.Vector2();
  const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const _p = new THREE.Vector3(), _n = new THREE.Vector3();
  // occlusion au pied des murs : murs rangés dans une grille de 1 m (emprise élargie de SEG_R). Au-delà de SEG_R,
  // l'assombrissement (0,32·e^(−d/0,28) < 0,0015) est invisible : seuls les murs proches sont testés, au lieu de
  // tous les murs de l'étage pour chaque sommet de sol
  const SEG_R = 1.5, segGrids = new WeakMap();
  function segGrid(segs) {
    let G = segGrids.get(segs);
    if (G && G.n === segs.length) return G;
    G = { n: segs.length, cells: new Map() };
    for (const s of segs) {
      const x0 = Math.floor(Math.min(s.a[0], s.b[0]) - SEG_R), x1 = Math.floor(Math.max(s.a[0], s.b[0]) + SEG_R);
      const z0 = Math.floor(Math.min(s.a[1], s.b[1]) - SEG_R), z1 = Math.floor(Math.max(s.a[1], s.b[1]) + SEG_R);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const k = x * 4096 + z; let c = G.cells.get(k); if (!c) G.cells.set(k, c = []); c.push(s); }
    }
    segGrids.set(segs, G);
    return G;
  }
  const NO_SEGS = [];
  // Peinture des murs, pièce par pièce : teintes mates et douces (nuancier de peintre), différentes d'un logement à
  // l'autre. Chaque sommet de mur prend la couleur de la pièce vers laquelle sa face est tournée ; les parties
  // communes et les plafonds restent blancs. Teinte = couleur voulue / blanc du matériau (le nombre de sommets ne
  // change pas : la lumière précalculée reste valable).
  const PAINT_WHITE = new THREE.Color('#ece9e3');
  const PAINTS = [
    [/^S[ée]jour/i, ['#ece9e3', '#ebe6dc', '#e7e9e4']],                 // blanc chaud, lin, blanc verdi
    [/^Chambre 1/i, ['#c8d1c0', '#dccfc0', '#c6cfd6']],                 // sauge, sable, gris-bleu
    [/^Chambre 2/i, ['#d3d9de', '#e4d2c6', '#d2d8c8']],                 // bleu pâle, rose terre, vert tilleul
    [/^Chambre/i, ['#e2d0bf', '#cdd6d2', '#ddd5c4']],                   // terre cuite claire, eucalyptus, ficelle
    [/^(Entr[ée]e|D[ée]gagement)/i, ['#ddd8cf', '#d7dad3', '#e1d9ce']], // grège
    [/^(Salle|WC)/i, ['#e9ebe8', '#ebe8e2', '#e6e9ea']],
  ];
  const _paintC = new THREE.Color(), inPolyXZ = (x, z, pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
  function paintRooms(g, P) {
    const rooms = P.rooms.filter((r) => r.lot && r.poly && r.poly.length > 2).map((r) => {
      const set = (PAINTS.find(([re]) => re.test(r.name)) || [null, ['#ece9e3']])[1], lot = String(r.lot), k = (+lot[0] + (lot.endsWith('2') ? 1 : 0)) % set.length;
      _paintC.set(set[k]);
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of r.poly) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
      return { poly: r.poly, x0, x1, z0, z1, t: [_paintC.r / PAINT_WHITE.r, _paintC.g / PAINT_WHITE.g, _paintC.b / PAINT_WHITE.b] };
    });
    if (!rooms.length) return;
    const pos = g.attributes.position, nor = g.attributes.normal, n = pos.count, had = g.attributes.tint, tint = had ? had.array : new Float32Array(n * 3).fill(1);
    const pa = pos.array, na = nor.array, direct = !pos.isInterleavedBufferAttribute && !nor.isInterleavedBufferAttribute && !pos.normalized && !nor.normalized;
    for (let i = 0; i < n; i++) {
      const o = i * 3, nx = direct ? na[o] : nor.getX(i), nz = direct ? na[o + 2] : nor.getZ(i); if (Math.abs(direct ? na[o + 1] : nor.getY(i)) > 0.7) continue;
      const x = (direct ? pa[o] : pos.getX(i)) + nx * 0.07, z = (direct ? pa[o + 2] : pos.getZ(i)) + nz * 0.07;
      for (const r of rooms) if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1 && inPolyXZ(x, z, r.poly)) { tint[i * 3] *= r.t[0]; tint[i * 3 + 1] *= r.t[1]; tint[i * 3 + 2] *= r.t[2]; break; }
    }
    if (!had) g.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
  }
  // éclairage baké : ambiance (occlusion près du sol, du plafond et des murs) + spots chauds
  function bake(g, P) {
    const pos = g.attributes.position, nor = g.attributes.normal, col = new Float32Array(pos.count * 3), occU = new Uint8Array(pos.count), H = P.H || 2.6;
    const tn = g.attributes.tint ? g.attributes.tint.array : new Float32Array(pos.count * 3).fill(1);
    const grid = segGrid(P.colliders);
    const pa = pos.array, na = nor.array, direct = !pos.isInterleavedBufferAttribute && !nor.isInterleavedBufferAttribute && !pos.normalized && !nor.normalized;
    for (let i = 0; i < pos.count; i++) {
      if (direct) { const o = i * 3; _p.x = pa[o]; _p.y = pa[o + 1]; _p.z = pa[o + 2]; _n.y = na[o + 1]; }
      else { _p.fromBufferAttribute(pos, i); _n.fromBufferAttribute(nor, i); }
      const y = _p.y - P.fy;
      let occ = (1 - 0.32 * Math.exp(-Math.max(0, y) / 0.25)) * (1 - 0.22 * Math.exp(-Math.max(0, H - y) / 0.3));
      // cage d'escalier (ouverte sur plusieurs niveaux) et tout ce qui dépasse la tranche de l'étage : pas d'occlusion
      // bakée (sol / plafond de l'étage) — elle laissait des bandes sombres horizontales au droit des dalles
      if (y < -0.02 || y > H + 0.02 || (STAIR && _p.x > STAIR.xW - 0.06 && _p.x < STAIR.xE + 0.06 && _p.z > STAIR.nS - 0.06 && _p.z < STAIR.nN + 0.06)) occ = 1;
      if (_n.y > 0.5 && y < 0.05) {
        let d = 9; const near = grid.cells.get(Math.floor(_p.x) * 4096 + Math.floor(_p.z)) || NO_SEGS;
        for (const s of near) d = Math.min(d, segDist(_p.x, _p.z, s));
        occ *= 1 - 0.32 * Math.exp(-d / 0.28);
      }
      // matériaux éclairés : la couleur de sommet ne porte que l'occlusion (et la teinte de l'objet)
      const a = occ, ti = i * 3;
      col[ti] = a * tn[ti]; col[ti + 1] = a * tn[ti + 1]; col[ti + 2] = a * tn[ti + 2];
      occU[i] = Math.round(a * 255);
    }
    g.userData.occ = occU;   // pour applyGI (lumière précalculée exprimée par rapport à cette occlusion)
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  // petits objets : pas d'ombre portée (économise les passes d'ombre des projecteurs de baie)
  // zellige : carrelage plaqué aux murs et tablier de baignoire, ombre portée inutile (elle noircissait le fond de la cuve)
  const NO_CAST = new Set([...HALL_KEYS, 'zellige', 'jute', 'ceil', 'parquet', 'tile', 'concrete', 'brass', 'steel', 'bulb', 'shade', 'paper', 'glassBlack', 'mirror', 'art', 'skirt', 'black', 'bark', 'stoneware', 'ceramic', 'spot', 'travertine']);
  function finish(P) {
    P.flushWalls();
    P.emitSpots();
    // plinthes au pied des cloisons et murs intérieurs (4 faces, retours compris)
    if (P.skirts.length) P.walkOnly(() => { for (const [x0, x1, z0, z1] of P.skirts) { const e = SK_T, h = SK_H; P.B('skirt', x0 - e, x1 + e, 0, h, z0 - e, z0); P.B('skirt', x0 - e, x1 + e, 0, h, z1, z1 + e); P.B('skirt', x0 - e, x0, 0, h, z0, z1); P.B('skirt', x1, x1 + e, 0, h, z0, z1); } });
    const root = new THREE.Group(); root.name = 'plan:' + P.key;
    const gPlan = new THREE.Group(); gPlan.name = 'plan:' + P.key + ':coupe';
    const gWalk = new THREE.Group(); gWalk.name = 'plan:' + P.key + ':visite'; gWalk.visible = false;
    const gProxy = new THREE.Group(); gProxy.name = 'plan:' + P.key + ':doublures';
    root.add(gPlan, gWalk, gProxy);
    const common = [];
    for (const [k, list] of Object.entries(P.buckets)) {
      const [tag, mk] = k.split('|');
      if (mk === 'none' || !list.length) continue;
      const base = mk.split('#')[0];                    // 'mirror#12' : un maillage par miroir, même matériau
      const mat = MAT[base];
      if (!mat) continue;
      const geo = mergeGeometries(list, false); for (const x of list) x.dispose();
      if (base === 'wall' && tag !== 'plan') paintRooms(geo, P);
      if (tag !== 'plan' && !mat.isMeshBasicMaterial) bake(geo, P);
      geo.deleteAttribute('tint');
      geo.computeBoundingSphere();
      const walkM = walkMat(base);
      const mesh = new THREE.Mesh(geo, tag === 'walk' || tag === 'pdeco' ? walkM : mat);
      mesh.name = `lots:${P.key}:${tag}:${mk}`;
      // visite : les intérieurs reçoivent le soleil des baies ; meubles et cloisons portent ombre
      const lit = tag !== 'plan' && tag !== 'pdeco' && !mat.isMeshBasicMaterial && !mat.transparent;
      mesh.castShadow = lit && !NO_CAST.has(base); mesh.receiveShadow = lit;
      if (base === 'mirror') { // repère pour viewer.js (reflets) : centre, normale, demi-taille
        geo.computeBoundingBox(); const bb = geo.boundingBox, nrm = geo.attributes.normal;
        mesh.userData.mirror = true; mesh.castShadow = false;
        mesh.userData.mirrorCenter = bb.getCenter(new THREE.Vector3()).toArray(); mesh.userData.mirrorNormal = [nrm.getX(0), nrm.getY(0), nrm.getZ(0)]; mesh.userData.mirrorSize = bb.getSize(new THREE.Vector3()).toArray();
      }
      if (['glass', 'arc', 'cut', 'sill', 'rail', 'screen', 'spot', 'contact', 'sheer', 'glassClear', 'mirror'].includes(base)) mesh.userData.noAO = true;
      if (tag === 'plan' || tag === 'pdeco') gPlan.add(mesh); else if (tag === 'walk') gWalk.add(mesh); else { (tag === 'px' ? gProxy : root).add(mesh); common.push({ mesh, plan: mat, walk: walkM }); }
    }
    const lg = new THREE.Group(); lg.name = 'labels:' + P.key;
    for (const L of P.labels) {
      const sp = makeLabel(L.name, L.surface, P.fy);
      sp.position.set(L.x, L.y, L.z);
      sp.userData.noAO = true;
      lg.add(sp);
    }
    root.visible = false; lg.visible = false;
    group.add(root); labels.add(lg);
    MODELS.bind(P.key, { list: P.modelList, root, walk: gWalk, proxy: gProxy });
    for (const r of P.rooms) if (r.lot) { if (!lotRooms.has(r.lot)) lotRooms.set(r.lot, []); lotRooms.get(r.lot).push({ name: r.name, surface: r.surface, poly: r.poly, level: r.level, label: r.label }); }
    return { group: root, plan: gPlan, walk: gWalk, labels: lg, common, rooms: P.rooms, colliders: P.colliders, labelList: P.labels, fy: P.fy, cy: P.cy, furniture: P.furniture };
  }
  function makeLabel(name, surface, fy) {
    const W = 512, H = 150, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const txt = `${surface.toFixed(1).replace('.', ',')} m²`;
    g.font = '700 44px Montserrat, "Helvetica Neue", Arial, sans-serif';
    const w1 = g.measureText(name).width; g.font = '500 38px Jost, "Helvetica Neue", Arial, sans-serif';
    const w = Math.min(W - 8, Math.max(w1, g.measureText(txt).width) + 56);
    g.fillStyle = 'rgba(22,24,27,0.78)'; g.beginPath(); g.roundRect((W - w) / 2, 6, w, H - 12, 26); g.fill();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#ffffff'; g.font = '700 44px Montserrat, "Helvetica Neue", Arial, sans-serif'; g.fillText(name, W / 2, 52, W - 40);
    g.fillStyle = '#7fa6ff'; g.font = '500 38px Jost, "Helvetica Neue", Arial, sans-serif'; g.fillText(txt, W / 2, 104);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; disposables.push(t);
    const m = new THREE.SpriteMaterial({ map: t, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false });
    disposables.push(m); labelMats.push(m);
    const sp = new THREE.Sprite(m);
    sp.scale.set(1.9, 1.9 * H / W, 1);
    sp.renderOrder = 20;
    sp.raycast = () => {};
    // fondu quand l'œil est à moins de ~4 m au-dessus du sol fini ou à moins de 4 m ; hauteur écran 16–30 px
    const aspect = W / H;
    sp.onBeforeRender = function (renderer, scene, camera) {
      if (!camera.isPerspectiveCamera) return;
      _cam.setFromMatrixPosition(camera.matrixWorld);
      const dist = Math.max(0.1, _cam.distanceTo(this.position));
      this.material.opacity = sstep(2.6, 4.2, _cam.y - fy) * sstep(2.5, 4.0, dist);
      renderer.getSize(_size);
      const pxPerM = _size.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * dist);
      const hM = Math.min(30, Math.max(16, 0.556 * pxPerM)) / pxPerM;
      this.scale.set(hM * aspect, hM, 1);
      this.updateMatrixWorld();
    };
    return sp;
  }

  for (const l of levels) {
    let p = null;
    if (l.key >= 1 && l.key <= 3) p = planUpper(l.key);
    else if (l.key === 0) p = planRDC();
    else if (l.key === 4) p = planRoof();
    if (p) plans.set(l.key, p);
  }

  if (MAT.contact) { const t = new THREE.CanvasTexture(CA.cv); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; disposables.push(t); MAT.contact.alphaMap = t; MAT.contact.opacity = 0.72; MAT.contact.needsUpdate = true; }

  // textures photographiques (Poly Haven CC0) chargées avec le mobilier : parquet point de Hongrie en chêne
  // clair, chêne fil droit, lin lavé (tissus, rideaux) ; tile = taille réelle d'une répétition (m)
  for (const [k, key, o] of [
    ['parquet', 'parquet', { tile: [3.4], ns: 0.8, detail: 0, rough: 0.72 }],   // scan 4k à sa taille réelle (3,40 m)
    ['tile', 'tile', { tile: [3.0], ns: 0.7, rough: 0.5 }],                       // pierre claire 75 × 75 (salles d'eau, paliers)
    ['stone', 'stone', { tile: [3.4, 1.8], ns: 0.3, rough: 0.5 }],                // plan de travail : une dalle de marbre scannée, blanchie, répétée en miroir
    ['oak', 'oak', { tile: [0.6], rot: Math.PI / 2, ns: 0.35 }],   // relief du fil discret (le grain « rayé » faisait sale)
    ['textile', 'linen', { tile: [0.3], ns: 0.55, all: true }],   // lin lavé scanné (draps, oreillers, rideaux, stores) : la toile peinte se lisait en rayures de près
    ['cloth', 'linen', { tile: [0.3], ns: 0.55, all: true }],
    // tapis (laine, jute) : textures procédurales d'origine — la laine photo, trop fine, lisait comme un aplat gris
  ]) { if (MAT[k]) MODELS.upgrade(MAT[k], key, o); if (WALK[k] && WALK[k] !== MAT[k]) MODELS.upgrade(WALK[k], key, o); }

  // ---------------------------------------------------------------- lots : couleurs, contours, volumes
  const lotState = new Map();
  const availGroup = new THREE.Group(); availGroup.name = 'lots:volumes'; availGroup.visible = false; group.add(availGroup);
  const pickables = [];
  const envelope = (x0, z0, x1, z1) => (Math.abs(x0 - x1) < 1e-6 && Math.abs(Math.abs(x0) - HW) < 1e-6) || (Math.abs(z0 - z1) < 1e-6 && (Math.abs(z0) < 1e-6 || Math.abs(z0 + 19) < 1e-6));
  for (const lot of lotsList) {
    const zone = zones[lot.zone]; if (!zone) continue;
    const poly = zone.poly.map(p => [p[0], p[1]]);
    const yl = FL[lot.level - 1] ?? (lot.level * 3), fy = floorY(lot.level), cy = fy + CUT;
    const col = statusColor(lot.status);
    const tintM = basic('lotTint:' + lot.id, col, { transparent: true, opacity: 0.1, depthWrite: false });
    const lineM = basic('lotLine:' + lot.id, col, { transparent: true, opacity: 0.95, depthWrite: false });
    const tg = new THREE.ShapeGeometry(new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)))); tg.rotateX(-Math.PI / 2); tg.translate(0, fy + 0.03, 0);
    const tint = new THREE.Mesh(tg, tintM); tint.renderOrder = 3; tint.userData.noAO = true;
    const line = new THREE.Mesh(stripGeometry(offsetOrtho(poly, () => -0.07), 0.12, cy + 0.008), lineM); line.renderOrder = 4; line.userData.noAO = true;
    const pl = plans.get(lot.level);
    if (pl) pl.plan.add(tint, line);
    const vpoly = offsetOrtho(poly, (i) => { const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length]; return envelope(x0, z0, x1, z1) ? 0.08 : -0.04; });
    const y0 = yl + 0.03, y1 = yl + 2.97;
    const vg = new THREE.ExtrudeGeometry(new THREE.Shape(vpoly.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: y1 - y0, bevelEnabled: false });
    vg.rotateX(-Math.PI / 2); vg.translate(0, y0, 0);
    const volM = basic('lotVolume:' + lot.id, col, { transparent: true, opacity: 0.0, depthWrite: false });
    const vol = new THREE.Mesh(vg, volM); vol.renderOrder = 6; vol.userData.noAO = true; vol.userData.lotId = lot.id; vol.raycast = () => {};
    const edgeM = basic('lotEdge:' + lot.id, col.clone().lerp(new THREE.Color(1, 1, 1), 0.35), { transparent: true, opacity: 0.0, depthWrite: false });
    const edges = new THREE.Mesh(edgeGeometry(vpoly, y0, y1, 0.035), edgeM); edges.renderOrder = 7; edges.userData.noAO = true; edges.raycast = () => {};
    availGroup.add(vol, edges);
    // picking hors coupe : faces d'enveloppe seulement (pas de lot atteint à travers le bâtiment) ; en coupe : sol du lot
    const extPos = [];
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length];
      if (!envelope(x0, z0, x1, z1)) continue;
      const a = vpoly[i], b = vpoly[(i + 1) % vpoly.length];
      extPos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y0, a[1], b[0], y1, b[1], a[0], y1, a[1]);
    }
    const pickExt = new THREE.BufferGeometry(); pickExt.setAttribute('position', new THREE.Float32BufferAttribute(extPos, 3)); pickExt.computeVertexNormals();
    {
      const pa = pickExt.attributes.position, na = pickExt.attributes.normal, cc = centroid(poly);
      for (let t = 0; t < pa.count; t += 3) {
        const mx = (pa.getX(t) + pa.getX(t + 1) + pa.getX(t + 2)) / 3 - cc[0], mz = (pa.getZ(t) + pa.getZ(t + 1) + pa.getZ(t + 2)) / 3 - cc[1];
        if (na.getX(t) * mx + na.getZ(t) * mz < 0) for (const ax of ['X', 'Y', 'Z']) { const v = pa['get' + ax](t + 1); pa['set' + ax](t + 1, pa['get' + ax](t + 2)); pa['set' + ax](t + 2, v); }
      }
      pickExt.computeVertexNormals(); pickExt.computeBoundingSphere();
    }
    const fg = new THREE.ShapeGeometry(new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)))); fg.rotateX(-Math.PI / 2); fg.translate(0, fy + 0.05, 0); fg.computeBoundingSphere();
    let roofG = null;
    if (lot.attique) { roofG = new THREE.ShapeGeometry(new THREE.Shape(rect(-IN, IN, -7.5, -T).map(([x, z]) => new THREE.Vector2(x, -z)))); roofG.rotateX(-Math.PI / 2); roofG.translate(0, DECK + 0.05, 0); roofG.computeBoundingSphere(); }
    const pick = new THREE.Mesh(pickExt, basic('lotPick:' + lot.id, 0xffffff, { visible: false }));
    pick.userData.geoms = { ext: pickExt, floor: fg, roof: roofG };
    pick.name = 'lotPick:' + lot.id; pick.userData.lotId = lot.id; pick.userData.level = lot.level; pick.userData.noAO = true;
    group.add(pick); pickables.push(pick);
    const c = centroid(poly);
    lotState.set(lot.id, {
      data: lot, col, tintM, lineM, volM, edgeM, pick, match: true, poly, yl, fy,
      center: new THREE.Vector3(c[0], fy + 1.3, c[1]),
      cur: { tint: 0.1, line: 0.95, vol: 0, edge: 0, mix: 0 }, tgt: { tint: 0.1, line: 0.95, vol: 0, edge: 0, mix: 0 },
    });
  }
  function stripGeometry(P, w, y) {
    const pos = [];
    for (let i = 0; i < P.length; i++) {
      const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length];
      const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1, nx = -dz / L * w / 2, nz = dx / L * w / 2, ex = dx / L * w / 2, ez = dz / L * w / 2;
      const a = [x0 - ex + nx, y, z0 - ez + nz], b = [x1 + ex + nx, y, z1 + ez + nz], c = [x1 + ex - nx, y, z1 + ez - nz], d = [x0 - ex - nx, y, z0 - ez - nz];
      pos.push(...a, ...b, ...c, ...a, ...c, ...d, ...a, ...c, ...b, ...a, ...d, ...c);   // double face
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return g;
  }
  function edgeGeometry(P, y0, y1, t) {
    const parts = [];
    for (let i = 0; i < P.length; i++) {
      const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length];
      for (const y of [y0, y1]) { const g = new THREE.BoxGeometry(Math.abs(x1 - x0) + t, t, Math.abs(z1 - z0) + t); g.translate((x0 + x1) / 2, y, (z0 + z1) / 2); parts.push(g); }
      const v = new THREE.BoxGeometry(t, y1 - y0, t); v.translate(x0, (y0 + y1) / 2, z0); parts.push(v);
    }
    const g = mergeGeometries(parts.map(p => p.toNonIndexed()), false); parts.forEach(p => p.dispose());
    return g;
  }

  // ---------------------------------------------------------------- état et API
  let floorKey = null, mode = 'none', viewMode = 'plan', hoverId = null, selId = null, filter = null, animating = false;
  const refreshTargets = () => {
    const outside = floorKey == null;
    const selHere = selId && lotState.has(selId) && floorKey != null && (lotState.get(selId).data.level === floorKey || (floorKey === 4 && lotState.get(selId).data.attique));
    for (const [id, s] of lotState) {
      const on = s.match, isSel = id === selId, isHov = id === hoverId;
      // plan en coupe : lot sélectionné nettement en avant, les autres atténués
      if (!on) { s.tgt.tint = 0.03; s.tgt.line = 0.2; }
      else if (selHere) { s.tgt.tint = isSel ? 0.24 : isHov ? 0.12 : 0.035; s.tgt.line = isSel ? 1 : isHov ? 0.8 : 0.3; }
      else { s.tgt.tint = isHov ? 0.2 : 0.1; s.tgt.line = 0.95; }
      s.tgt.mix = on && (isSel || isHov) ? (isSel ? 0.16 : 0.1) : 0;
      // volumes : mode disponibilités, ou survol / sélection en vue extérieure
      if (mode === 'availability') { s.tgt.vol = !on ? 0.05 : isSel ? 0.55 : isHov ? 0.46 : 0.32; s.tgt.edge = !on ? 0.15 : (isSel || isHov) ? 1 : 0.85; }
      else if (outside && (isHov || isSel)) { s.tgt.vol = isHov ? 0.4 : 0.3; s.tgt.edge = 1; }
      else { s.tgt.vol = 0; s.tgt.edge = 0; }
    }
    availGroup.visible = true;
    animating = true;
  };
  const white = new THREE.Color(1, 1, 1), grey = new THREE.Color(0.55, 0.56, 0.58), tmp = new THREE.Color();
  function applyState(s) {
    s.tintM.opacity = s.cur.tint; s.lineM.opacity = s.cur.line; s.volM.opacity = s.cur.vol; s.edgeM.opacity = s.cur.edge;
    tmp.copy(s.match ? s.col : grey).lerp(white, s.cur.mix);
    s.tintM.color.copy(tmp); s.lineM.color.copy(tmp); s.volM.color.copy(tmp);
    s.edgeM.color.copy(s.match ? s.col : grey).lerp(white, 0.3 + 2.5 * s.cur.mix);
    s.volM.visible = s.cur.vol > 0.003; s.edgeM.visible = s.cur.edge > 0.003;
  }
  // logements réels montrés derrière les vitrages (vue extérieure et étages sous la coupe) à la place des pièces
  // simulées d'interiors.js : étages 1 à outTop, révélés un à un par viewer.js une fois leurs programmes compilés
  let outTop = 0, cutLimit = 1e9, outSig = '';
  const outOn = (k) => k >= 1 && k <= outTop && k !== floorKey && viewMode === 'plan' && floorY(k) + ceilH(k) <= cutLimit + 0.05;
  function applyVisibility() {
    let sig = '';
    for (const [k, p] of plans) {
      const cur = k === floorKey, ext = !cur && outOn(k), walkLook = cur ? viewMode === 'walk' : ext;
      p.group.visible = cur || ext;
      p.plan.visible = cur && viewMode === 'plan';
      p.walk.visible = walkLook;
      p.labels.visible = cur && viewMode === 'plan';
      for (const c of p.common) c.mesh.material = walkLook || (!cur && p.staged) ? c.walk : c.plan;
      // vus de dehors : pas d'ombre portée (l'enveloppe du bâtiment la porte déjà)
      if (ext !== !!p.shadowOff) { p.shadowOff = ext; p.group.traverse((o) => { if (!o.isMesh) return; if (ext) { if (o.castShadow) { o.castShadow = false; o.userData.castOff = true; } } else if (o.userData.castOff) { o.castShadow = true; o.userData.castOff = false; } }); }
      if (ext) sig += k;
    }
    OUT.k.value.w = viewMode === 'plan' ? 1 : 0;
    HALL.planGain.value = viewMode === 'plan' ? 3.4 : 1;   // vue de dessus : locaux du rez-de-chaussée à la clarté des sols voisins (éclairés par le ciel)
    outSig = sig;
    labels.visible = labelsOn;
    applyBand();
  }
  function applyBand() {
    if (typeof bud.setInteriorBand !== 'function') return;
    let y0 = null, y1 = null;
    if (floorKey === 0) { y0 = -0.5; y1 = 2.95; }
    else if (floorKey === 4) { y0 = 12.3; y1 = 15; }
    else if (floorKey != null) { const yl = FL[floorKey - 1]; y0 = yl + 0.05; y1 = yl + 2.98; }
    if (outTop > 0 && viewMode === 'plan') { const a = FL[0] + 0.05, b = FL[outTop - 1] + 2.98; y0 = y0 == null ? a : Math.min(y0, a); y1 = y1 == null ? b : Math.max(y1, b); }
    bud.setInteriorBand(y0, y1);
  }
  function setFloor(key) {
    floorKey = key == null ? null : +key;
    applyVisibility();
    if (floorKey != null) MODELS.request(floorKey);
    const noRay = () => {};
    for (const p of pickables) {
      const G = p.userData.geoms;
      const geo = floorKey == null ? G.ext : p.userData.level === floorKey ? G.floor : floorKey === 4 && G.roof ? G.roof : null;
      if (geo) { p.geometry = geo; p.raycast = THREE.Mesh.prototype.raycast; } else p.raycast = noRay;
    }
    refreshTargets();
  }
  // viewer.js : stageOutside(k) met l'étage dans son état « vu de dehors » sans l'afficher (compilation), puis
  // setOutside(n) affiche les étages 1 à n (0 : pièces simulées, comme avant) ; setCutLimit suit le plan de coupe
  // lumière précalculée d'un étage : index [{ name, n }] + un octet par sommet (0–255 = facteur 0–1 sur l'albédo).
  // Stockée en écart à l'occlusion analytique déjà cuite dans la couleur (attribut signé, 0 = inchangé).
  function applyGI(key, index, bytes) {
    const p = plans.get(+key); if (!p) return 0;
    const by = new Map(); p.group.traverse((o) => { if (o.isMesh) by.set(o.name, o); });
    let off = 0, done = 0;
    for (const e of index) {
      const o = by.get(e.name), g = o && o.geometry, occ = g && g.userData.occ;
      if (g && occ && g.attributes.position.count === e.n) {
        const a = new Int8Array(e.n);
        for (let i = 0; i < e.n; i++) { const f = (bytes[off + i] / 255) / Math.max(0.05, occ[i] / 255) - 1; a[i] = Math.max(-127, Math.min(127, Math.round(f * 127))); }
        g.setAttribute('cnpGi', new THREE.BufferAttribute(a, 1, true));
        done++;
      }
      off += e.n;
    }
    return done;
  }
  // texture de lumière d'un étage (outils/gi/blender_lm.py) : index [{ name, n }] + 2 × uint16 par sommet (coordonnées dans
  // la texture). La couleur de sommet perd son occlusion analytique (la texture la remplace) et l'écart par sommet est annulé.
  function applyLM(key, index, uv, texture, info = {}, vc = null) {
    const p = plans.get(+key), slot = +key - 1; if (!p || !OUT.lm[slot]) return 0;
    const by = new Map(); p.group.traverse((o) => { if (o.isMesh) by.set(o.name, o); });
    let off = 0, done = 0;
    for (const e of index) {
      const o = by.get(e.name), g = o && o.geometry, occ = g && g.userData.occ, col = g && g.attributes.color;
      if (g && occ && col && g.attributes.position.count === e.n) {
        const c = col.array;
        for (let i = 0; i < e.n; i++) { const k = 255 / Math.max(13, occ[i]); c[i * 3] *= k; c[i * 3 + 1] *= k; c[i * 3 + 2] *= k; }
        col.needsUpdate = true; g.userData.occ = null;
        if (g.attributes.cnpGi) g.deleteAttribute('cnpGi');
        const a = new Float32Array(e.n * 2);   // x : numéro de texture (étage − 1) + abscisse ; y : ordonnée
        for (let i = 0, j = off * 2; i < e.n; i++, j += 2) { a[i * 2] = slot + Math.min(0.99998, uv[j] / 65535); a[i * 2 + 1] = uv[j + 1] / 65535; }
        g.setAttribute('cnpLm', new THREE.BufferAttribute(a, 2));
        done++;
      }
      off += e.n;
    }
    done += applyLV(key, info, vc, by);
    if (done) { const u = OUT.lm[slot]; if (u.value && u.value !== texture && u.value !== OUT.lmBlank) u.value.dispose(); u.value = texture; OUT.lmMax.value.setComponent(slot, info.max || 1); OUT.lmRef.value.setComponent(slot, info.ref || 1); OUT.lmOn = true; }
    return done;
  }
  // tissus d'ameublement : même lumière, par sommet (3 octets, racine de E / vmax). Rappelée quand les modèles chargés
  // remplacent leur doublure (canapé et fauteuil sculptés : pas d'occlusion analytique à retirer, la lumière seule).
  function applyLV(key, info, vc, by0) {
    const p = plans.get(+key); let done = 0; if (!p || !vc || !info || !info.vlist) return 0;
    const by = by0 || new Map(); if (!by0) p.group.traverse((o) => { if (o.isMesh) by.set(o.name, o); });
    {
      let o2 = 0;
      for (const e of info.vlist) {
        const o = by.get(e.name), g = o && o.geometry, occ = g && g.userData.occ, col = g && g.attributes.color;
        const model = !!(o && o.material && o.material.userData && o.material.userData.model);
        if (g && ((occ && col) || (model && !g.attributes.cnpLv)) && g.attributes.position.count === e.n && (o2 + e.n) * 3 <= vc.length) {
          if (!model) {
          const c = col.array;
          for (let i = 0; i < e.n; i++) { const k = 255 / Math.max(13, occ[i]); c[i * 3] *= k; c[i * 3 + 1] *= k; c[i * 3 + 2] *= k; }
          col.needsUpdate = true; g.userData.occ = null;
          }
          if (g.attributes.cnpGi) g.deleteAttribute('cnpGi');
          const a = vc.slice(o2 * 3, (o2 + e.n) * 3); for (let i = 0; i < a.length; i += 3) if (a[i] + a[i + 1] + a[i + 2] === 0) a[i + 1] = 1;
          g.setAttribute('cnpLv', new THREE.BufferAttribute(a, 3, true));
          done++;
        }
        o2 += e.n;
      }
      if (info.vmax) OUT.lmP.value.w = info.vmax;
    }
    return done;
  }
  function stageOutside(k) { const p = plans.get(k); if (!p) return null; p.staged = true; applyVisibility(); return p.group; }
  function setOutside(n) { n = Math.max(0, Math.min(3, n | 0)); if (n === outTop) return false; outTop = n; applyVisibility(); return true; }
  function setCutLimit(y) {
    cutLimit = y;
    if (!outTop) return false;
    let sig = ''; for (const k of plans.keys()) if (k !== floorKey && outOn(k)) sig += k;
    if (sig === outSig) return false;
    applyVisibility(); return true;
  }
  function setViewMode(m) { viewMode = m === 'walk' ? 'walk' : 'plan'; applyVisibility(); animating = true; }
  function setMode(m) { mode = m === 'availability' ? 'availability' : 'none'; refreshTargets(); }
  function setHover(id) { hoverId = id == null ? null : String(id); refreshTargets(); }
  function setSelected(id) { selId = id == null ? null : String(id); refreshTargets(); }
  function setFilter(pred) { filter = typeof pred === 'function' ? pred : null; for (const s of lotState.values()) s.match = filter ? !!filter(s.data) : true; refreshTargets(); }
  function update(dt = 0.016) {
    if (!animating) return false;
    const k = 1 - Math.exp(-dt * 10);
    let moving = false;
    for (const s of lotState.values()) {
      for (const f of ['tint', 'line', 'vol', 'edge', 'mix']) {
        const d = s.tgt[f] - s.cur[f];
        if (Math.abs(d) > 0.002) { s.cur[f] += d * k; moving = true; } else s.cur[f] = s.tgt[f];
      }
      applyState(s);
    }
    if (!moving) animating = false;
    return true;
  }

  // ---------------------------------------------------------------- fiches, repères, collisions
  const look = (pos, [dx, dz], pitch = -8) => {
    const L = Math.hypot(dx, dz), d = 20, t = Math.tan(THREE.MathUtils.degToRad(pitch));
    return { pos, tgt: [pos[0] + dx / L * d, pos[1] + t * d, pos[2] + dz / L * d], fov: 60 };
  };
  function lot(id) {
    const s = lotState.get(String(id)); if (!s) return null;
    const L = s.data, fy = s.fy, all = lotRooms.get(L.id) || [];
    let viewpoint;
    if (L.zone === 'A' && L.attique) viewpoint = look([-2.4, DECK + 1.65, -1.1], [0.12, 1]);   // hors de la table du toit-terrasse
    else if (L.zone === 'A') viewpoint = look([3.2, fy + 0.008 + 1.65, 0.0], [0.18, 1], -9);
    else { const zc = (LY.loggias.C[0] + LY.loggias.C[1]) / 2, yC = s.yl + 0.55; viewpoint = look([HW - 1.15, yC + 0.012 + 1.65, zc], [1, 0.22], -10); }
    const entry = L.zone === 'A' ? { pos: [2.4, fy + 1.65, -4.4], yaw: Math.PI } : { pos: [2.1, fy + 1.65, -14.4], yaw: -1.03 };
    const own = all.filter(r => r.level === L.level), other = all.filter(r => r.level !== L.level);
    const sej = own.find(r => /^Séjour/.test(r.name)) || own[0];
    const c = sej ? sej.label : centroid(s.poly);
    const cp = (r) => ({ name: r.name, surface: r.surface, poly: r.poly.map(p => p.slice()), level: r.level });
    return {
      ...L,
      center: s.center.clone(),
      labelAnchor: new THREE.Vector3(c[0], fy + 0.1, c[1]),
      viewpoint, entry,
      rooms: own.map(cp),
      roomsOther: other.map(cp),
      surfaceCalculee: +own.reduce((a, r) => a + r.surface, 0).toFixed(1),
    };
  }
  // hauteur du sol de visite en (x, z) : sol fini du niveau, + 15 cm sur le dallage surélevé de la loggia C
  // (seuil de la porte-fenêtre compris) ; viewer.js doit l'appeler à la place de floorY(cfg.walkFloor)
  function walkFloorAt(key, x, z) {
    const k = +key, y = floorY(k);
    if (k >= 1 && k <= 3 && x > LY.loggias.depthX - T + 0.1 && x < HW + 0.1 && z > LY.loggias.C[0] && z < LY.loggias.C[1]) return y + 0.15;
    return y;
  }
  function commonRooms(key) { const p = plans.get(+key); return p ? p.rooms.filter(r => !r.lot && H_OK(r)).map(r => ({ name: r.name, poly: r.poly.map(q => q.slice()) })) : []; }
  const H_OK = (r) => /Palier|Escalier|Ascenseur|Hall/.test(r.name);
  // ---- escalier praticable : hauteur de marche (rampe continue) dans la cage, par étage affiché k
  function inCage(x, z) { const S = STAIR; return !!S && x > S.xW - 0.05 && x < S.xE + 0.02 && z > S.nS - 0.05 && z < S.nN + 0.05; }
  // surface praticable sous le pied (foot = hauteur actuelle du pied), sinon null hors de la cage
  function stairFloor(k, x, z, foot) {
    const S = STAIR; if (!S || !inCage(x, z) || k < 0 || k > 4) return null;
    const F = floorY(k), ff = ffOf(k), fb = k > 0 ? ffOf(k - 1) : 0, run = S.zn - S.zl;
    if (z <= S.zl) return k === 3 && Math.abs(foot - (F + ff)) < Math.abs(foot - F) ? F + ff : F;   // R+3 : palier d'étage ou débouché du toit
    const t = Math.min(1, Math.max(0, (z - S.zl) / run)), cand = [];
    if (k === 4) return z >= S.zn ? F - fb / 2 : x < S.S2a - 0.06 ? F - t * fb / 2 : F;   // toit : seule la descente
    if (z >= S.zn) { cand.push(F + ff / 2); if (k > 0) cand.push(F - fb / 2); }
    else if (x >= S.S2a - 0.06) cand.push(F + t * ff / 2);                                   // volée 1 (montée)
    else { cand.push(F + ff / 2 + (1 - t) * ff / 2); if (k > 0) cand.push(F - t * fb / 2); else cand.push(F); }   // volée 2 / volée descendante
    let best = cand[0];
    for (const c of cand) if (Math.abs(c - foot) < Math.abs(best - foot)) best = c;
    return best;
  }
  // étage affiché selon la hauteur du pied dans la cage (bascule au-dessus des paliers de demi-niveau, hystérésis 10 cm)
  function stairLevel(k, foot, x, z) {
    if (!STAIR || k == null || k < 0 || k > 4) return k;
    // toit : on reste dans l'étage R+3 (cage, coupe levée) tant qu'on est dans le débouché ; on passe au toit en sortant
    // de la cage (palier de l'ascenseur, puis toiture), on revient au R+3 en y rentrant
    if (k === 3 && foot > floorY(3) + ffOf(3) - 0.3) return x != null && !inCage(x, z) && x > -3.35 && x < -1.85 && z > -11.4 && z < -9.35 ? 4 : 3;   // palier de l'ascenseur du toit
    if (k === 4) return x != null && inCage(x, z) ? 3 : 4;
    if (k < 3 && foot > floorY(k) + ffOf(k) / 2 + 0.12) return k + 1;
    if (k > 0 && foot < floorY(k) - ffOf(k - 1) / 2 + 0.02) return k - 1;
    return k;
  }
  function colliders(key) { const p = plans.get(key == null ? floorKey : +key); return p ? p.colliders.map(s => ({ a: s.a.slice(), b: s.b.slice() })) : []; }
  // ancres des étiquettes de pièces (rendu HTML côté viewer)
  function roomLabels(key) {
    const p = plans.get(key == null ? floorKey : +key); if (!p) return [];
    return p.labelList.map(L => ({ text: L.name, sub: `${L.surface.toFixed(1).replace('.', ',')} m²`, pos: [+L.x.toFixed(3), +(p.cy + 0.05).toFixed(3), +L.z.toFixed(3)], floorPos: [+L.x.toFixed(3), +(p.fy + 0.1).toFixed(3), +L.z.toFixed(3)] }));
  }
  // sortie d'ascenseur sur le palier de l'étage (téléportation « ascenseur »)
  function liftStop(key) {
    const k = +key, fy = floorY(k);
    if (k === 4) { const E = LY.edicule; return { pos: [E.x[1] - 0.6, fy + 1.65, E.z[1] + 0.9], yaw: Math.PI }; }
    return { pos: [-2.35, fy + 1.65, -10.25], yaw: -Math.PI / 2 };
  }
  // boîtes de collision 3D (drone / balade) : volumes extérieurs du bâtiment
  function collisionBoxes() {
    const s = LY.slab, out = [], b = (kind, x0, x1, y0, y1, z0, z1) => out.push({ kind, min: [x0, y0, z0], max: [x1, y1, z1] });
    const yl = [...FL, LY.ROOF ?? 12];
    yl.forEach((y, i) => {
      const lo = i === 0 ? y : y - 0.2, hi = y + SLAB;
      b('dalle', s.x0, s.x1, lo, hi, s.z0, s.z1);
      b('dalle', s.retX, s.x1, lo, hi, s.retZ, s.z0);
      if (i < FL.length) {
        const r0 = hi, r1 = hi + 1.0, e = 0.07, t = 0.05;
        b('garde-corps', s.x0, s.x1, r0, r1, s.z1 - e - t, s.z1 - e + t);
        b('garde-corps', s.x1 - e - 0.02, s.x1 - e + t, r0, r1, s.retZ, s.z1);   // côté coursive : lisse fine
        b('garde-corps', s.x0 + 0.05 - t, s.x0 + 0.05 + t, r0, r1, 0, s.z1);
        b('garde-corps', HW, s.x1, r0, r1, s.retZ + e - t, s.retZ + e + t);
        const [za, zb] = LY.loggias.C;
        b('garde-corps', HW - 0.1, HW - 0.02, y + 0.56, y + 1.56, za, zb);
      }
    });
    b('corps', -HW, LY.sideWall[1], 3, 12.4, -19, 0);
    b('corps', LY.sideWall[1], HW, 3, 12.0, -19, s.z0);
    b('corps', -HW, HW, 0, 3, -19, -0.02);
    b('socle', -LY.SOCLE, LY.SOCLE, 0, 3, LY.rdc.socleDepth ?? -1.4, 0.4);
    b('lame', LY.lame[0], LY.lame[1], 3, 12.45, -0.02, 0.25);
    b('toiture', -HW, HW, 12.0, 12.45, -19, 0);
    b('acrotere', -HW - 0.02, HW + 0.02, 12.4, 13.5, -19.02, -18.6);
    b('acrotere', -HW - 0.02, -HW + 0.4, 12.4, 13.5, -19.02, 0);
    b('acrotere', HW - 0.4, HW + 0.02, 12.4, 13.5, -19.02, 0);
    b('garde-corps', -HW, HW, 12.42, 13.5, -0.25, -0.15);
    const E = LY.edicule;
    b('edicule', -HW - 0.02, E.x[1] + 0.1, 12.3, 14.9, -11.625, E.z[1] + 0.1);   // prolongé au-dessus de la cage d'escalier
    // fonds de loggia (le corps couvre déjà les creux : le drone n'y entre pas) ; la porte-fenêtre reste libre
    // pour la visite (une boîte de part et d'autre du passage)
    for (const k of ['A', 'B', 'C']) {
      const [za, zb] = LY.loggias[k], [d0, d1] = LY.loggiaDoors[k], x0 = LY.loggias.depthX - T, x1 = LY.loggias.depthX;
      b('loggia', x0, x1, 3, 12, za, d0); b('loggia', x0, x1, 3, 12, d1, zb);
      // meneau central de la porte-fenêtre : on passe par l'un ou l'autre vantail, pas au travers
      const zm = (d0 + d1) / 2; for (const y of FL) out.push({ kind: 'meuble', min: [x1 - 0.17, y + SLAB, zm - 0.03], max: [x1 - 0.06, y + SLAB + 2.2, zm + 0.03] });
    }
    // jardinières des balcons et loggias (building.js) : on ne les traverse plus. Emprise réduite côté passage
    // (on s'approche du bord comme d'un muret ; la coursive est n'a que 65 cm entre façade et garde-corps)
    for (const q of (bud.planters || [])) {
      if (q.kind !== 'balcony' && q.kind !== 'loggia') continue;
      const t = 0.035, px0 = q.x - q.w / 2 - t, px1 = q.x + q.w / 2 + t, pz0 = q.z - q.d / 2 - t, pz1 = q.z + q.d / 2 + t, y1 = q.y + 0.06, y0 = y1 - 0.45;
      if (q.kind === 'loggia') { out.push({ kind: 'meuble', min: [px0 + 0.1, y0, pz0], max: [px1, y1, pz1] }); continue; }
      if (pz1 - pz0 < px1 - px0) { out.push({ kind: 'meuble', min: [px0, y0, pz0 + 0.1], max: [px1, y1, pz1] }); continue; }   // rive sud : bord nord accessible
      // rive est (devant les loggias A/B, angle sud-est) : bord ouest et extrémités accessibles
      out.push({ kind: 'meuble', min: [px0 + 0.15, y0, pz0 + 0.2], max: [px1, y1, pz1 - (q.z > -1.5 ? 0 : 0.2)] });
    }
    // mobilier des étages (îlots, tables, lits…) : bloque la visite à pied
    for (const p of plans.values()) for (const f of (p.furniture || [])) out.push({ kind: f.kind, min: f.min.slice(), max: f.max.slice() });
    return out;
  }
  function dispose() {
    group.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.userData.geoms) for (const g of Object.values(o.userData.geoms)) g && g.dispose(); });
    for (const d of disposables) d.dispose && d.dispose();
    group.removeFromParent();
  }

  setFloor(null);
  update(1);

  let tris = 0;
  group.traverse((o) => { if (o.isMesh && o.geometry && o.geometry.attributes.position && !o.name.startsWith('lotPick')) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
  group.userData.stats = { triangles: Math.round(tris), plans: plans.size };

  return {
    group, floors, pickables, labels,
    setFloor, setMode, setHover, setSelected, setFilter, setViewMode,
    hall: HALL.uniform, hallPlan: HALL.planGain, stageOutside, setOutside, setCutLimit, applyGI, applyLM, applyLV, patchLight: lightPatch, outdoor: OUT, get outside() { return outTop; },
    models: MODELS, commonRooms, stairFloor, stairLevel, inCage, get stair() { return STAIR; },
    lot, colliders, floorY, walkFloorAt, walkCeilingY, roomLabels, liftStop, collisionBoxes, update, dispose,
    setLabelsVisible(v) { labelsOn = !!v; labels.visible = labelsOn; },
    get floor() { return floorKey; }, get mode() { return mode; }, get viewMode() { return viewMode; },
  };
}
