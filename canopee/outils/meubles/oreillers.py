# Oreillers de lit sculptés par simulation de tissu : un grand oreiller carré adossé à la tête de lit et un oreiller
# de couchage affalé devant, tous deux gonflés (taie cousue sur son pourtour) puis lâchés sous la gravité contre la
# tête de lit et le matelas. Ombres propres cuites, lin scanné (3d/assets/textures/linen_*), sortie glTF au format du
# catalogue de 3d/models.js. Un fichier .gltf par teinte de la taie de devant (même maillage, mêmes textures).
#   Blender -b -P outils/meubles/oreillers.py -- <dossier 3d/assets/models> [nom=canopee_oreillers] [graine=1] [rendu.png]
#   OR_BAKE=0 : pas de textures ni d'export (mise au point de la forme avec le rendu de contrôle)
# Repère Blender : x largeur, y profondeur (tête de lit en y = 0, pied du lit vers −y), z hauteur (drap en z = 0).
import bpy, sys, os, math, json, time
import numpy as np
from mathutils import Vector

A = sys.argv[sys.argv.index('--') + 1:]
OUT = A[0]; NAME = A[1] if len(A) > 1 else 'canopee_oreillers'; SEED = int(A[2]) if len(A) > 2 else 1; SHOT = A[3] if len(A) > 3 else None
BAKE = os.environ.get('OR_BAKE', '1') != '0'; RES = int(os.environ.get('OR_RES', 2048))
STEP = float(os.environ.get('OR_STEP', 0.016)); FR = int(os.environ.get('OR_FRAMES', 70))
GRAV = float(os.environ.get('OR_GRAV', 0.04)); PRES = float(os.environ.get('OR_PRES', 5.0))
TILE = 0.3                                   # côté réel du lin scanné (m), comme dans 3d/lots.js
rng = np.random.default_rng(SEED)
T0 = time.time()
def log(*a): print('[oreillers %5.1fs]' % (time.time() - T0), *a, flush=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def coords(ob):
    co = np.zeros(len(ob.data.vertices) * 3, dtype=np.float32); ob.data.vertices.foreach_get('co', co); return co.reshape(-1, 3).astype(np.float64)
def set_coords(ob, co): ob.data.vertices.foreach_set('co', co.astype(np.float32).ravel()); ob.data.update()

# taie : deux faces cousues sur leur pourtour (plan x–z, épaisseur selon y), coins arrondis
def pillow(name, w, h, cr=0.035):
    nx, nz = max(8, round(w / STEP)), max(8, round(h / STEP)); U, V = np.linspace(-w / 2, w / 2, nx + 1), np.linspace(-h / 2, h / 2, nz + 1)
    co, faces, idx = [], [], {}
    for side in (-1, 1):
        for j in range(nz + 1):
            for i in range(nx + 1):
                edge = i in (0, nx) or j in (0, nz); key = (i, j, 0 if edge else side)
                if key in idx: continue
                u, v = U[i], V[j]; qu = max(-w / 2 + cr, min(w / 2 - cr, u)); qv = max(-h / 2 + cr, min(h / 2 - cr, v)); du, dv = u - qu, v - qv; L = math.hypot(du, dv)
                if L > cr: u, v = qu + du / L * cr, qv + dv / L * cr
                idx[key] = len(co); co.append((u, 0 if edge else side * 0.012, v))
        for j in range(nz):
            for i in range(nx):
                q = [idx[(a, b, 0 if (a in (0, nx) or b in (0, nz)) else side)] for a, b in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                faces.append(tuple(q) if side < 0 else tuple(q[::-1]))
    me = bpy.data.meshes.new(name); me.from_pydata(co, [], faces); me.update()
    for p in me.polygons: p.use_smooth = True
    uvl = me.uv_layers.new(name='UVMap'); nf = len(faces) // 2; du, dv = rng.random() * 2, rng.random() * 2
    for fi, p_ in enumerate(me.polygons):
        for li in p_.loop_indices: c = co[me.loops[li].vertex_index]; uvl.data[li].uv = (c[0] + (w + 0.05) * (fi >= nf) + du, c[2] + dv)
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob); return ob

def place(ob, loc, tilt, rz=0.0, roll=0.0):
    co = coords(ob)
    cr, sr = math.cos(roll), math.sin(roll); co = co @ np.array([[cr, 0, sr], [0, 1, 0], [-sr, 0, cr]]).T       # de travers dans son plan
    ct, st = math.cos(-tilt), math.sin(-tilt); co = co @ np.array([[1, 0, 0], [0, ct, -st], [0, st, ct]]).T     # haut renversé vers la tête de lit
    cz, sz = math.cos(rz), math.sin(rz); co = co @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]).T
    set_coords(ob, co + np.array(loc))

def cloth(ob, pressure, shrink=-0.05, tension=14, bending=0.25):
    m = ob.modifiers.new('tissu', 'CLOTH'); s = m.settings
    s.quality = 16; s.mass = 0.3
    s.tension_stiffness = tension; s.compression_stiffness = tension; s.shear_stiffness = tension * 0.4; s.bending_stiffness = bending
    s.tension_damping = 5; s.compression_damping = 5; s.shear_damping = 5; s.bending_damping = 0.5; s.air_damping = 4
    s.use_pressure = True; s.uniform_pressure_force = pressure; s.shrink_min = shrink; s.effector_weights.gravity = GRAV
    c = m.collision_settings; c.use_collision = True; c.collision_quality = 8; c.distance_min = 0.006; c.friction = 40; c.use_self_collision = False
    m.point_cache.frame_start = 1; m.point_cache.frame_end = FR
def collider(ob):
    m = ob.modifiers.new('obstacle', 'COLLISION'); ob.collision.thickness_outer = 0.006; ob.collision.thickness_inner = 0.05; ob.collision.cloth_friction = 40; ob.collision.damping = 0.6
def freeze(ob):
    dg = bpy.context.evaluated_depsgraph_get(); ev = ob.evaluated_get(dg)
    co = np.zeros(len(ev.data.vertices) * 3, dtype=np.float32); ev.data.vertices.foreach_get('co', co)
    for m in list(ob.modifiers): ob.modifiers.remove(m)
    ob.data.vertices.foreach_set('co', co); ob.data.update()
def run():
    scene.frame_set(1)
    for f in range(2, FR + 1): scene.frame_set(f)

# obstacles : matelas (dessus en z = 0) et tête de lit (face en y = 0)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -1, -0.25)); bed = bpy.context.object; bed.scale = (4, 4, 0.5); bed.name = 'matelas'
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0.25, 1)); head = bpy.context.object; head.scale = (4, 0.5, 3); head.name = 'tete'
bpy.ops.object.select_all(action='DESELECT')
for o in (bed, head): o.select_set(True); bpy.context.view_layer.objects.active = o
bpy.ops.object.transform_apply(scale=True)
collider(bed); collider(head)

j = lambda s: (rng.random() - 0.5) * s
parts = []
# 1. grand oreiller carré (63 cm), presque droit contre la tête de lit
E = pillow('carre', 0.63, 0.63); t1 = 0.2 + j(0.06)
place(E, (j(0.02), -0.13, 0.63 / 2 * math.cos(t1) + 0.035), t1, j(0.06), j(0.05)); cloth(E, PRES, -0.05)
log('simulation du grand oreiller…'); run(); freeze(E); collider(E); parts.append((E, 'tissu'))
# 2. oreiller de couchage (66 × 44 cm), affalé contre le premier
S = pillow('couchage', 0.66, 0.44); t2 = 0.5 + j(0.1)
place(S, (j(0.05), -0.52, 0.44 / 2 * math.cos(t2) + 0.05), t2, j(0.09), j(0.06)); cloth(S, PRES * 0.85, -0.06, tension=12, bending=0.2)
log('simulation de l’oreiller de couchage…'); run(); freeze(S); parts.append((S, 'coussinA'))
for o in (bed, head): bpy.data.objects.remove(o)
for m in list(E.modifiers): E.modifiers.remove(m)
for ob, _ in parts:
    c = coords(ob); log(ob.name, 'x %.3f…%.3f  y %.3f…%.3f  z %.3f…%.3f' % (c[:, 0].min(), c[:, 0].max(), c[:, 1].min(), c[:, 1].max(), c[:, 2].min(), c[:, 2].max()))

# ---------------------------------------------------------------- matières (rendu de contrôle et cuisson)
COL = {'tissu': (0.86, 0.84, 0.80), 'coussinA': (0.52, 0.49, 0.44)}
MATS = {}
for name, col in COL.items():
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Roughness'].default_value = 0.93
    try: b.inputs['Sheen Weight'].default_value = 0.3; b.inputs['Sheen Roughness'].default_value = 0.5
    except Exception: pass
    MATS[name] = m
for o, mat in parts: o.data.materials.clear(); o.data.materials.append(MATS[mat])

def gpu():
    scene.render.engine = 'CYCLES'; cy = scene.cycles
    try:
        pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices()
        for d in pr.devices: d.use = d.type == 'METAL'
        cy.device = 'GPU'
    except Exception: pass
    return cy

def preview(path):
    cy = gpu(); cy.samples = 96; cy.use_denoising = True
    scene.render.resolution_x = 1400; scene.render.resolution_y = 900
    try: scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception: pass
    w = bpy.data.worlds.new('w'); scene.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.9, 0.95, 1, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.6
    sun = bpy.data.objects.new('s', bpy.data.lights.new('s', 'SUN')); sun.data.energy = 2.4; sun.data.angle = math.radians(12)
    sun.rotation_euler = (math.radians(55), 0, math.radians(-50)); scene.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=30); fl = bpy.context.object
    mf = bpy.data.materials.new('sol'); mf.use_nodes = True; mf.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.8, 0.78, 0.74, 1); fl.data.materials.append(mf)
    bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0, 0), rotation=(math.pi / 2, 0, 0)); wl = bpy.context.object
    mw = bpy.data.materials.new('mur'); mw.use_nodes = True; mw.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.5, 0.44, 0.36, 1); wl.data.materials.append(mw)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); scene.collection.objects.link(cam); scene.camera = cam
    for loc, tgt, lens, sfx in [((0.9, -1.5, 0.75), (0, -0.2, 0.25), 45, ''), ((1.25, -0.25, 0.4), (0, -0.25, 0.25), 45, '-profil'), ((-0.5, -1.1, 1.1), (0, -0.25, 0.2), 45, '-haut')]:
        cam.data.lens = lens; cam.location = loc; cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = path[:-4] + sfx + path[-4:]; bpy.ops.render.render(write_still=True)
    for o in (fl, wl, sun, cam): bpy.data.objects.remove(o)
if SHOT: preview(SHOT); log('rendu', SHOT)
if not BAKE: sys.exit(0)

# ---------------------------------------------------------------- un seul maillage, dépliage, ombres propres cuites
def select(obs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = active or obs[0]
select([o for o, _ in parts]); bpy.ops.object.join(); L = bpy.context.object; L.name = NAME
me = L.data; det = me.uv_layers.new(name='detail'); me.uv_layers.active = me.uv_layers['UVMap']
nl = len(me.loops); uv0 = np.zeros(nl * 2, dtype=np.float32); me.uv_layers['UVMap'].data.foreach_get('uv', uv0); det.data.foreach_set('uv', (uv0 / TILE).ravel())
select([L]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.quads_convert_to_tris()
bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=0.006, rotate=True)
bpy.ops.object.mode_set(mode='OBJECT')
log('maille :', len(L.data.polygons), 'triangles')
cy = gpu(); cy.samples = 192; cy.use_denoising = False
im_a = bpy.data.images.new('ao', RES // 2, RES // 2, alpha=False); im_a.colorspace_settings.name = 'Non-Color'
for s_ in L.material_slots:
    nt = s_.material.node_tree; n = nt.nodes.new('ShaderNodeTexImage'); n.name = 'cuisson'; n.image = im_a; nt.nodes.active = n
bpy.ops.mesh.primitive_plane_add(size=30); fl = bpy.context.object
bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0.004, 0), rotation=(math.pi / 2, 0, 0)); wl = bpy.context.object
w = bpy.data.worlds.new('ao'); scene.world = w; w.light_settings.distance = 0.4
bk = scene.render.bake; bk.use_selected_to_active = False; bk.margin = 12; bk.margin_type = 'EXTEND'; select([L], L)
bpy.ops.object.bake(type='AO'); log('ombres cuites')
for o in (fl, wl): bpy.data.objects.remove(o)
a = np.zeros(im_a.size[0] * im_a.size[1] * 4, dtype=np.float32); im_a.pixels.foreach_get(a); a = a.reshape(im_a.size[1], im_a.size[0], 4)
arm = np.ones_like(a); arm[..., 0] = np.clip(a[..., 0], 0, 1) ** 0.9; arm[..., 1] = 0.93; arm[..., 2] = 0.0      # occlusion, rugosité, métal
im_arm = bpy.data.images.new('arm', RES // 2, RES // 2, alpha=False); im_arm.colorspace_settings.name = 'Non-Color'; im_arm.pixels.foreach_set(arm.ravel())
tex = os.path.join(OUT, NAME, 'textures'); os.makedirs(tex, exist_ok=True)
scene.view_settings.view_transform = 'Standard'; scene.view_settings.look = 'None'
ARM = f'{NAME}_arm_{RES // 1024}k'
im_arm.filepath_raw = os.path.join(tex, ARM + '.png'); im_arm.file_format = 'PNG'; im_arm.save()

# ---------------------------------------------------------------- export glTF (y en haut, pied du lit vers +z)
me = L.data; me.calc_loop_triangles()
nl = len(me.loops); lv = np.zeros(nl, dtype=np.int32); me.loops.foreach_get('vertex_index', lv)
co = np.zeros(len(me.vertices) * 3, dtype=np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)[lv]
try: nr = np.zeros(nl * 3, dtype=np.float32); me.corner_normals.foreach_get('vector', nr)
except Exception: nr = np.zeros(nl * 3, dtype=np.float32); me.loops.foreach_get('normal', nr)
nr = nr.reshape(-1, 3); uv = np.zeros(nl * 2, dtype=np.float32); me.uv_layers['UVMap'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
u2 = np.zeros(nl * 2, dtype=np.float32); me.uv_layers['detail'].data.foreach_get('uv', u2); u2 = u2.reshape(-1, 2)
tri = np.zeros(len(me.loop_triangles) * 3, dtype=np.int32); me.loop_triangles.foreach_get('loops', tri)
tm = np.zeros(len(me.loop_triangles), dtype=np.int32); me.loop_triangles.foreach_get('material_index', tm)
P = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1); Nn = np.stack([nr[:, 0], nr[:, 2], -nr[:, 1]], 1); UV = np.stack([uv[:, 0], 1 - uv[:, 1]], 1); U2 = np.stack([u2[:, 0], 1 - u2[:, 1]], 1); U2 -= np.floor(U2.min(0))
box = {'x': [float(P[:, 0].min()), float(P[:, 0].max())], 'y': [float(P[:, 1].min()), float(P[:, 1].max())], 'z': [float(P[:, 2].min()), float(P[:, 2].max())]}   # avant recentrage : z = distance à la tête de lit
P[:, 0] -= (P[:, 0].max() + P[:, 0].min()) / 2; P[:, 2] -= (P[:, 2].max() + P[:, 2].min()) / 2; P[:, 1] -= P[:, 1].min()
key = np.round(np.concatenate([P * 1e5, Nn * 1e3, UV * 1e5, U2 * 1e4], 1)).astype(np.int64)
_, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
P, Nn, UV, U2 = P[first].astype(np.float32), Nn[first].astype(np.float32), UV[first].astype(np.float32), U2[first].astype(np.float32); idx = inv.ravel()[tri].astype(np.uint32)
names = [s_.material.name.split('.')[0] for s_ in L.material_slots]; tri3 = idx.reshape(-1, 3)
n = len(P); blob = bytearray(P.tobytes() + Nn.tobytes() + UV.tobytes() + U2.tobytes())
views = [{'buffer': 0, 'byteOffset': 0, 'byteLength': n * 12, 'target': 34962}, {'buffer': 0, 'byteOffset': n * 12, 'byteLength': n * 12, 'target': 34962},
         {'buffer': 0, 'byteOffset': n * 24, 'byteLength': n * 8, 'target': 34962}, {'buffer': 0, 'byteOffset': n * 32, 'byteLength': n * 8, 'target': 34962}]
acc = [{'bufferView': 0, 'componentType': 5126, 'count': n, 'type': 'VEC3', 'min': P.min(0).tolist(), 'max': P.max(0).tolist()},
       {'bufferView': 1, 'componentType': 5126, 'count': n, 'type': 'VEC3'}, {'bufferView': 2, 'componentType': 5126, 'count': n, 'type': 'VEC2'}, {'bufferView': 3, 'componentType': 5126, 'count': n, 'type': 'VEC2'}]
prims, order = [], []
for mi_, nm in enumerate(names):
    sel = tri3[tm == mi_]
    if not len(sel): continue
    views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': sel.size * 4, 'target': 34963}); blob += sel.astype(np.uint32).tobytes()
    acc.append({'bufferView': len(views) - 1, 'componentType': 5125, 'count': int(sel.size), 'type': 'SCALAR'})
    prims.append({'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2, 'TEXCOORD_1': 3}, 'indices': len(acc) - 1, 'material': len(order)}); order.append(nm)
os.makedirs(os.path.join(OUT, NAME), exist_ok=True)
open(os.path.join(OUT, NAME, NAME + '.bin'), 'wb').write(bytes(blob))
# teintes : drap blanc cassé pour le grand oreiller ; une variante de fichier par teinte de la taie de devant
WHITE = (0.86, 0.845, 0.815)
TINTS = {'': (0.6, 0.575, 0.53), '_sable': (0.74, 0.69, 0.61), '_avoine': (0.78, 0.74, 0.67), '_grege': (0.68, 0.645, 0.59)}
for sfx, tint in TINTS.items():
    mats = [{'name': f'{NAME}{sfx}_{nm}', 'normalTexture': {'index': 1, 'texCoord': 1, 'scale': 0.7}, 'occlusionTexture': {'index': 2},
             'pbrMetallicRoughness': {'baseColorFactor': [*(WHITE if nm == 'tissu' else tint), 1], 'baseColorTexture': {'index': 0, 'texCoord': 1}, 'metallicRoughnessTexture': {'index': 2}}} for nm in order]
    g = {'asset': {'generator': 'Canopée outils/meubles/oreillers.py', 'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': NAME + sfx}],
         'materials': mats, 'meshes': [{'name': NAME + sfx, 'primitives': prims}], 'textures': [{'sampler': 0, 'source': i_} for i_ in range(3)],
         'images': [{'mimeType': 'image/jpeg', 'uri': '../../textures/linen_diff.jpg'}, {'mimeType': 'image/jpeg', 'uri': '../../textures/linen_nor.jpg'},
                    {'mimeType': 'image/webp', 'uri': f'../{NAME}/textures/{ARM}.webp'}],
         'accessors': acc, 'bufferViews': views, 'samplers': [{'magFilter': 9729, 'minFilter': 9987}], 'buffers': [{'byteLength': len(blob), 'uri': f'../{NAME}/{NAME}.bin'}]}
    os.makedirs(os.path.join(OUT, NAME + sfx), exist_ok=True); json.dump(g, open(os.path.join(OUT, NAME + sfx, NAME + sfx + '.gltf'), 'w'))
size = np.round(P.max(0) - P.min(0), 3).tolist()
json.dump({'size': size, 'box': box}, open(os.path.join(OUT, NAME, 'cotes.json'), 'w'))
log('écrit', NAME, n, 'sommets,', len(idx) // 3, 'triangles, taille', size, 'boîte', {k: [round(v, 3) for v in b] for k, b in box.items()})
