# Penderie : une rangée de vêtements sur cintres, sculptés par simulation de tissu. Chaque vêtement est un patron à
# deux faces cousues (corps, manches écartées), épinglé sur les épaules du cintre puis lâché sous la gravité : les
# manches retombent, le tissu fait ses plis. Couleurs et ombres propres cuites dans une texture, grain du lin scanné
# (3d/assets/textures/linen_nor), cintres en bois et crochets en acier. Sortie : glTF au format de 3d/models.js.
#   Blender -b -P outils/meubles/penderie.py -- <dossier 3d/assets/models> [nom=canopee_penderie] [court|long] [rendu.png]
#   PD_BAKE=0 : pas de textures ni d'export (mise au point de la forme avec le rendu de contrôle)
# Repère Blender : x le long de la tringle, y largeur d'épaules (façade du dressing vers −y), z hauteur ; base du col en z = 0,
# axe de la tringle en z = ROD.
import bpy, sys, os, math, json, time
import numpy as np
from mathutils import Vector

A = sys.argv[sys.argv.index('--') + 1:]
OUT = A[0]; NAME = A[1] if len(A) > 1 else 'canopee_penderie'; SET = A[2] if len(A) > 2 else 'court'; SHOT = A[3] if len(A) > 3 else None
BAKE = os.environ.get('PD_BAKE', '1') != '0'; RES = int(os.environ.get('PD_RES', 2048))
STEP = float(os.environ.get('PD_STEP', 0.018)); FR = int(os.environ.get('PD_FRAMES', 110))
GRAV = float(os.environ.get('PD_GRAV', 0.5)); PRES = float(os.environ.get('PD_PRES', 0.15)); KEEP = float(os.environ.get('PD_KEEP', 0.45))
TILE = 0.3; ROD = 0.05; WIDTH = 0.70
rng = np.random.default_rng(11 if SET == 'court' else 23)
T0 = time.time()
def log(*a): print('[penderie %5.1fs]' % (time.time() - T0), *a, flush=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

KINDS = {  # demi-largeur d'épaules, longueur, longueur de manche, demi-épaisseur sur le cintre, évasement, raideur
    'chemise': dict(sw=0.205, ln=0.74, sl=0.60, th=0.012, fl=0.015, bend=0.5),
    'maille':  dict(sw=0.210, ln=0.66, sl=0.58, th=0.016, fl=0.0, bend=0.9),
    'veste':   dict(sw=0.225, ln=0.72, sl=0.61, th=0.024, fl=0.01, bend=3.0),
    'robe':    dict(sw=0.175, ln=1.10, sl=0.0, th=0.010, fl=0.10, bend=0.35),
    'manteau': dict(sw=0.230, ln=1.02, sl=0.62, th=0.026, fl=0.035, bend=3.5),
}
if SET == 'court':
    ROW = [('chemise', (0.90, 0.89, 0.86), None), ('chemise', (0.60, 0.69, 0.80), 'rayures'), ('veste', (0.045, 0.055, 0.085), None), ('maille', (0.62, 0.55, 0.44), None),
           ('chemise', (0.86, 0.84, 0.79), None), ('veste', (0.115, 0.105, 0.095), None), ('maille', (0.28, 0.34, 0.26), None), ('chemise', (0.36, 0.45, 0.58), None), ('veste', (0.36, 0.22, 0.13), None)]
else:
    ROW = [('manteau', (0.05, 0.05, 0.055), None), ('robe', (0.80, 0.77, 0.70), None), ('manteau', (0.55, 0.45, 0.33), None), ('robe', (0.30, 0.37, 0.28), None),
           ('robe', (0.88, 0.87, 0.84), 'rayures'), ('manteau', (0.07, 0.085, 0.13), None), ('robe', (0.42, 0.20, 0.14), None)]

def coords(ob):
    co = np.zeros(len(ob.data.vertices) * 3, dtype=np.float32); ob.data.vertices.foreach_get('co', co); return co.reshape(-1, 3).astype(np.float64)
def set_coords(ob, co): ob.data.vertices.foreach_set('co', co.astype(np.float32).ravel()); ob.data.update()
SLOPE = 0.27
def top(y): return -SLOPE * abs(y) - (0.028 * max(0.0, 1 - (abs(y) / 0.065) ** 2))      # pente des épaules, encolure

PAIRS = {}
def garment(name, k):
    sw, ln, sl, th, fl = k['sw'], k['ln'], k['sl'], k['th'], k['fl']
    ys = np.arange(-0.52, 0.5201, STEP); zs = np.arange(0.0, -ln - 0.03, -STEP); ny, nz = len(ys), len(zs)
    arm = top(sw)                                   # hauteur de l'emmanchure
    def inside(y, z):
        ay = abs(y)
        if ay <= sw: return z <= top(y) and z >= -ln
        # manche : bande verticale le long du corps, cousue à l'emmanchure, séparée du corps plus bas
        if sl > 0 and ay <= sw + 0.15: return z <= top(ay) and z >= arm - sl and (ay > sw + 0.03 or z > arm - 0.17)
        return False
    cell = np.array([[inside((ys[i] + ys[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2) for j in range(nz - 1)] for i in range(ny - 1)])
    used = np.zeros((ny, nz), bool); edge = np.zeros((ny, nz), bool)
    for i in range(ny):
        for j in range(nz):
            around = [cell[a, b] if 0 <= a < ny - 1 and 0 <= b < nz - 1 else False for a, b in ((i - 1, j - 1), (i, j - 1), (i - 1, j), (i, j))]
            used[i, j] = any(around); edge[i, j] = any(around) and not all(around)
    co, idx, pin = [], {}, []
    for side in (-1, 1):
        for i in range(ny):
            for j in range(nz):
                if not used[i, j]: continue
                key = (i, j, 0 if edge[i, j] else side)
                if key in idx: continue
                y, z = ys[i], zs[j]; shoulder = abs(y) <= sw - 0.015 and z >= top(y) - 2.6 * STEP
                if j == 0 or not used[i, j - 1]: z = top(y)                       # bord haut posé sur la pente des épaules (pas d'escalier)
                if abs(y) <= sw + 1e-6: y *= 1 + fl / sw * min(1.0, -z / ln)          # évasement du corps vers l'ourlet
                x = 0.0 if edge[i, j] else side * (th if shoulder else 0.006)
                idx[key] = len(co); co.append((x, y, z))
                if shoulder: pin.append(idx[key])
    faces, fside = [], []
    for side in (-1, 1):
        for i in range(ny - 1):
            for j in range(nz - 1):
                if not cell[i, j]: continue
                q = [idx[(a, b, 0 if edge[a, b] else side)] for a, b in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                faces.append(tuple(q) if side > 0 else tuple(q[::-1])); fside.append(side)
    me = bpy.data.meshes.new(name); me.from_pydata(co, [], faces); me.update()
    for p in me.polygons: p.use_smooth = True
    uvl = me.uv_layers.new(name='UVMap'); du, dv = rng.random() * 3, rng.random() * 3
    for p_, sd in zip(me.polygons, fside):
        for li in p_.loop_indices: c = co[me.loops[li].vertex_index]; uvl.data[li].uv = (c[1] + (1.2 if sd > 0 else 0) + du, c[2] + dv)
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    PAIRS[name] = np.array([(idx[(i, j, 1)], idx[(i, j, -1)]) for (i, j, sd) in idx if sd == 1 and (i, j, -1) in idx])      # même point du patron, devant et dos
    vg = ob.vertex_groups.new(name='pin'); vg.add([int(i) for i in pin], 1.0, 'REPLACE')
    m = ob.modifiers.new('tissu', 'CLOTH'); s = m.settings
    s.quality = 10; s.mass = 0.3; s.vertex_group_mass = 'pin'; s.pin_stiffness = 1.0
    s.tension_stiffness = 18; s.compression_stiffness = 18; s.shear_stiffness = 7; s.bending_stiffness = k['bend']
    s.tension_damping = 5; s.compression_damping = 5; s.shear_damping = 5; s.bending_damping = 0.5; s.air_damping = 2.5
    s.use_pressure = True; s.uniform_pressure_force = PRES * (1.6 if th > 0.02 else 1.0); s.shrink_min = -0.02; s.effector_weights.gravity = GRAV
    m.collision_settings.use_collision = False; m.collision_settings.use_self_collision = False
    m.point_cache.frame_start = 1; m.point_cache.frame_end = FR
    return ob

def tube(name, pts, r, sides=8):
    P = np.array(pts, dtype=np.float64); n = len(P); T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1)[:, None]
    N1 = np.cross(T, np.array([1.0, 0, 0])); bad = np.linalg.norm(N1, axis=1) < 1e-6; N1[bad] = np.cross(T[bad], np.array([0, 1.0, 0])); N1 /= np.linalg.norm(N1, axis=1)[:, None]; N2 = np.cross(T, N1)
    arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    vs = [tuple(P[a] + r * (math.cos(2 * math.pi * b / sides) * N1[a] + math.sin(2 * math.pi * b / sides) * N2[a])) for a in range(n) for b in range(sides)]
    fs, uvs = [], []
    for a in range(n - 1):
        for b in range(sides):
            b2 = (b + 1) % sides; fs.append((a * sides + b, (a + 1) * sides + b, (a + 1) * sides + b2, a * sides + b2)); w = 2 * math.pi * r / sides
            uvs.append(((arc[a], b * w), (arc[a + 1], b * w), (arc[a + 1], (b + 1) * w), (arc[a], (b + 1) * w)))
    fs.append(tuple(range(sides))[::-1]); fs.append(tuple((n - 1) * sides + b for b in range(sides))); uvs += [tuple((0.001 * b, 0.0) for b in range(sides))] * 2
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); me.update()
    for p in me.polygons: p.use_smooth = True
    ul = me.uv_layers.new(name='UVMap')
    for p_, q in zip(me.polygons, uvs):
        for li, u_ in zip(p_.loop_indices, q): ul.data[li].uv = u_
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob); return ob

def material(name, col, rough, metal=0.0, stripes=False):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if stripes:   # fines rayures verticales (chemise) : blanc cassé sur la teinte
        tc = nt.nodes.new('ShaderNodeTexCoord'); w = nt.nodes.new('ShaderNodeTexWave'); w.wave_type = 'BANDS'; w.bands_direction = 'X'; w.inputs['Scale'].default_value = 190
        r = nt.nodes.new('ShaderNodeMapRange'); r.inputs[1].default_value = 0.35; r.inputs[2].default_value = 0.65
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.inputs[6].default_value = (*col, 1); mx.inputs[7].default_value = (0.9, 0.9, 0.88, 1)
        nt.links.new(tc.outputs['UV'], w.inputs['Vector']); nt.links.new(w.outputs[0], r.inputs[0]); nt.links.new(r.outputs[0], mx.inputs[0]); nt.links.new(mx.outputs[2], b.inputs['Base Color'])
    return m
WOOD = material('bois', (0.52, 0.36, 0.22), 0.5); STEEL = material('acier', (0.55, 0.55, 0.56), 0.35, 1.0)

n = len(ROW); xs = np.linspace(-WIDTH / 2 + 0.03, WIDTH / 2 - 0.03, n) + (rng.random(n) - 0.5) * 0.02
gar, hard = [], []
for i, (kind, col, pat) in enumerate(ROW):
    k = KINDS[kind]; ob = garment('%s%d' % (kind, i), k); ob.data.materials.append(material('tissu%d' % i, col, 0.95 if kind != 'veste' else 0.85, 0.0, pat == 'rayures')); gar.append((ob, k))
log('simulation de', n, 'vêtements…')
scene.frame_set(1)
for f in range(2, FR + 1): scene.frame_set(f)
for (ob, k), x in zip(gar, xs):
    dg = bpy.context.evaluated_depsgraph_get(); ev = ob.evaluated_get(dg); co = np.zeros(len(ev.data.vertices) * 3, dtype=np.float32); ev.data.vertices.foreach_get('co', co)
    for m in list(ob.modifiers): ob.modifiers.remove(m)
    co = co.reshape(-1, 3).astype(np.float64)
    # sans collision du tissu sur lui-même, le devant et le dos se traversent là où le vêtement est plat : on leur rend
    # une épaisseur minimale (12 mm) de part et d'autre de leur surface moyenne
    pf, pb = PAIRS[ob.name][:, 0], PAIRS[ob.name][:, 1]; mid = (co[pf, 0] + co[pb, 0]) / 2; half = np.maximum((co[pf, 0] - co[pb, 0]) / 2, 0.006)
    co[pf, 0] = mid + half; co[pb, 0] = mid - half
    log(ob.name, 'épaisseur %.3f largeur %.3f hauteur %.3f' % tuple(co.max(0) - co.min(0)))
    rz = (rng.random() - 0.5) * 0.22; dz = -rng.random() * 0.006; c, s_ = math.cos(rz), math.sin(rz)
    R = np.array([[c, -s_, 0], [s_, c, 0], [0, 0, 1]]); set_coords(ob, co @ R.T + np.array([x, 0, dz]))
    # cintre : barre d'épaules en bois cintré, crochet en acier passé sur la tringle
    sw = k['sw']; hp = [(0, y, top(y) * 0 - SLOPE * abs(y) - 0.012) for y in np.linspace(-sw + 0.025, sw - 0.025, 15)]
    hk = [(0, 0, -0.012), (0, 0, ROD - 0.02)] + [(0, 0.0145 * math.sin(a) - 0.0145 * 0, ROD + 0.0145 * math.cos(a)) for a in np.linspace(math.pi, -0.5, 14)]
    hk = [(0, 0, -0.012), (0, 0, ROD - 0.03)] + [(0, -0.0145 + 0.0145 * math.cos(a), ROD - 0.03 + 0.0145 * 0 + 0.0145 * math.sin(a) + 0.03 * 0) for a in []] + [(0, 0.0145 * math.cos(a), ROD + 0.0145 * math.sin(a)) for a in np.linspace(-math.pi / 2 - 0.2, math.pi * 0.95, 16)]
    for o2, mat in ((tube('cintre', hp, 0.0075 if k['th'] < 0.02 else 0.012), WOOD), (tube('crochet', hk, 0.0021, 6), STEEL)):
        set_coords(o2, coords(o2) @ R.T + np.array([x, 0, dz])); o2.data.materials.append(mat); hard.append(o2)
parts = [ob for ob, _ in gar] + hard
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
    cy = gpu(); cy.samples = 96; cy.use_denoising = True
    scene.render.resolution_x = 1400; scene.render.resolution_y = 1000
    try: scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception: pass
    w = bpy.data.worlds.new('w'); scene.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (1, 0.97, 0.93, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.9
    sun = bpy.data.objects.new('s', bpy.data.lights.new('s', 'SUN')); sun.data.energy = 2.0; sun.data.angle = math.radians(20)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-30)); scene.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0.3, 0), rotation=(math.pi / 2, 0, 0)); wl = bpy.context.object
    mw = bpy.data.materials.new('mur'); mw.use_nodes = True; mw.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.62, 0.5, 0.36, 1); wl.data.materials.append(mw)
    rod = tube('tringle', [(-0.6, 0, ROD), (0.6, 0, ROD)], 0.01, 12); rod.data.materials.append(STEEL)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); scene.collection.objects.link(cam); scene.camera = cam
    for loc, tgt, lens, sfx in [((0.9, -1.7, -0.1), (0, 0, -0.45), 40, ''), ((0.05, -2.2, -0.3), (0, 0, -0.45), 40, '-face'), ((1.4, -0.5, 0.1), (0, 0, -0.4), 40, '-cote')]:
        cam.data.lens = lens; cam.location = loc; cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = path[:-4] + sfx + path[-4:]; bpy.ops.render.render(write_still=True)
    for o in (wl, sun, cam, rod): bpy.data.objects.remove(o)
if SHOT: preview(SHOT); log('rendu', SHOT)
if not BAKE: sys.exit(0)

# ---------------------------------------------------------------- un seul maillage allégé, dépliage, cuisson (couleur × ombres propres)
def select(obs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = active or obs[0]
for ob, _ in gar:
    d = ob.modifiers.new('leger', 'DECIMATE'); d.ratio = KEEP; select([ob]); bpy.ops.object.modifier_apply(modifier='leger')
select(parts); bpy.ops.object.join(); L = bpy.context.object; L.name = NAME
me = L.data; det = me.uv_layers.new(name='detail'); me.uv_layers.active = me.uv_layers['UVMap']
nl = len(me.loops); uv0 = np.zeros(nl * 2, dtype=np.float32); me.uv_layers['UVMap'].data.foreach_get('uv', uv0); det.data.foreach_set('uv', (uv0 / TILE).ravel())
select([L]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.quads_convert_to_tris()
bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=0.004, rotate=True)
bpy.ops.object.mode_set(mode='OBJECT'); bpy.ops.object.shade_smooth()
log('maille :', len(L.data.polygons), 'triangles')
cy = gpu(); cy.use_denoising = False
def image(name, color):
    im = bpy.data.images.new(name, RES, RES, alpha=False); im.colorspace_settings.name = 'sRGB' if color else 'Non-Color'; return im
def target(im):
    for s_ in L.material_slots:
        nt = s_.material.node_tree; n_ = nt.nodes.get('cuisson') or nt.nodes.new('ShaderNodeTexImage'); n_.name = 'cuisson'; n_.image = im; nt.nodes.active = n_
def pixels(im):
    a = np.zeros(im.size[0] * im.size[1] * 4, dtype=np.float32); im.pixels.foreach_get(a); return a.reshape(im.size[1], im.size[0], 4)
bk = scene.render.bake; bk.use_selected_to_active = False; bk.margin = 10; bk.margin_type = 'EXTEND'; select([L], L)
w = bpy.data.worlds.new('ao'); scene.world = w; w.light_settings.distance = 0.3
cy.samples = 160; im_a = image('ao', False); target(im_a); bpy.ops.object.bake(type='AO'); log('ombres cuites')
# rugosité et métal avant de toucher aux couleurs : émis par des matières de service (vert = rugosité, bleu = métal)
cy.samples = 4; im_c = image('couleur', True); target(im_c); bk.use_pass_direct = False; bk.use_pass_indirect = False; bk.use_pass_color = True
bpy.ops.object.bake(type='DIFFUSE'); log('couleurs cuites')
for s_ in list(L.material_slots):
    nt = s_.material.node_tree; b = next(n_ for n_ in nt.nodes if n_.type == 'BSDF_PRINCIPLED'); out = next(n_ for n_ in nt.nodes if n_.type == 'OUTPUT_MATERIAL')
    e = nt.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = (1, b.inputs['Roughness'].default_value, b.inputs['Metallic'].default_value, 1); nt.links.new(e.outputs[0], out.inputs[0])
im_r = image('rm', False); target(im_r); bpy.ops.object.bake(type='EMIT'); log('rugosité cuite')
ao = np.clip(pixels(im_a)[..., 0], 0, 1); c = pixels(im_c); rm = pixels(im_r)
steel = rm[..., 2] > 0.5; c[steel, :3] = (0.55, 0.55, 0.56)                # le métal n'a pas de couleur diffuse : teinte de l'acier
c[..., :3] *= (0.5 + 0.5 * ao ** 0.9)[..., None]; c[..., 3] = 1         # plis et creux assombris dans la couleur
arm = rm.copy(); arm[..., 0] = 1; arm[..., 3] = 1
im_c.pixels.foreach_set(c.ravel()); im_arm = image('arm', False); im_arm.pixels.foreach_set(arm.ravel())
tex = os.path.join(OUT, NAME, 'textures'); os.makedirs(tex, exist_ok=True)
scene.view_settings.view_transform = 'Standard'; scene.view_settings.look = 'None'
K = '%dk' % (RES // 1024)
for im, f in ((im_c, f'{NAME}_diff_{K}.png'), (im_arm, f'{NAME}_arm_{K}.png')): im.filepath_raw = os.path.join(tex, f); im.file_format = 'PNG'; im.save()

# ---------------------------------------------------------------- export glTF (y en haut, façade vers +z)
me = L.data; me.calc_loop_triangles()
nl = len(me.loops); lv = np.zeros(nl, dtype=np.int32); me.loops.foreach_get('vertex_index', lv)
co = np.zeros(len(me.vertices) * 3, dtype=np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)[lv]
try: nr = np.zeros(nl * 3, dtype=np.float32); me.corner_normals.foreach_get('vector', nr)
except Exception: nr = np.zeros(nl * 3, dtype=np.float32); me.loops.foreach_get('normal', nr)
nr = nr.reshape(-1, 3); uv = np.zeros(nl * 2, dtype=np.float32); me.uv_layers['UVMap'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
u2 = np.zeros(nl * 2, dtype=np.float32); me.uv_layers['detail'].data.foreach_get('uv', u2); u2 = u2.reshape(-1, 2)
tri = np.zeros(len(me.loop_triangles) * 3, dtype=np.int32); me.loop_triangles.foreach_get('loops', tri)
P = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1); Nn = np.stack([nr[:, 0], nr[:, 2], -nr[:, 1]], 1); UV = np.stack([uv[:, 0], 1 - uv[:, 1]], 1); U2 = np.stack([u2[:, 0], 1 - u2[:, 1]], 1); U2 -= np.floor(U2.min(0))
box = {'x': [float(P[:, 0].min()), float(P[:, 0].max())], 'y': [float(P[:, 1].min()), float(P[:, 1].max())], 'z': [float(P[:, 2].min()), float(P[:, 2].max())], 'tringle': ROD}
P[:, 0] -= (P[:, 0].max() + P[:, 0].min()) / 2; P[:, 2] -= (P[:, 2].max() + P[:, 2].min()) / 2; P[:, 1] -= P[:, 1].min()
key = np.round(np.concatenate([P * 1e5, Nn * 1e3, UV * 1e5, U2 * 1e4], 1)).astype(np.int64)
_, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
P, Nn, UV, U2 = P[first].astype(np.float32), Nn[first].astype(np.float32), UV[first].astype(np.float32), U2[first].astype(np.float32); idx = inv.ravel()[tri].astype(np.uint32)
n = len(P); blob = bytearray(P.tobytes() + Nn.tobytes() + UV.tobytes() + U2.tobytes())
views = [{'buffer': 0, 'byteOffset': 0, 'byteLength': n * 12, 'target': 34962}, {'buffer': 0, 'byteOffset': n * 12, 'byteLength': n * 12, 'target': 34962},
         {'buffer': 0, 'byteOffset': n * 24, 'byteLength': n * 8, 'target': 34962}, {'buffer': 0, 'byteOffset': n * 32, 'byteLength': n * 8, 'target': 34962},
         {'buffer': 0, 'byteOffset': len(blob), 'byteLength': idx.size * 4, 'target': 34963}]
blob += idx.tobytes()
acc = [{'bufferView': 0, 'componentType': 5126, 'count': n, 'type': 'VEC3', 'min': P.min(0).tolist(), 'max': P.max(0).tolist()},
       {'bufferView': 1, 'componentType': 5126, 'count': n, 'type': 'VEC3'}, {'bufferView': 2, 'componentType': 5126, 'count': n, 'type': 'VEC2'}, {'bufferView': 3, 'componentType': 5126, 'count': n, 'type': 'VEC2'},
       {'bufferView': 4, 'componentType': 5125, 'count': int(idx.size), 'type': 'SCALAR'}]
g = {'asset': {'generator': 'Canopée outils/meubles/penderie.py', 'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': NAME}],
     'materials': [{'name': NAME + '_tissu', 'normalTexture': {'index': 1, 'texCoord': 1, 'scale': 0.6},
                    'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 2}}}],
     'meshes': [{'name': NAME, 'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2, 'TEXCOORD_1': 3}, 'indices': 4, 'material': 0}]}],
     'textures': [{'sampler': 0, 'source': i_} for i_ in range(3)],
     'images': [{'mimeType': 'image/webp', 'uri': f'textures/{NAME}_diff_{K}.webp'}, {'mimeType': 'image/jpeg', 'uri': '../../textures/linen_nor.jpg'}, {'mimeType': 'image/webp', 'uri': f'textures/{NAME}_arm_{K}.webp'}],
     'accessors': acc, 'bufferViews': views, 'samplers': [{'magFilter': 9729, 'minFilter': 9987}], 'buffers': [{'byteLength': len(blob), 'uri': NAME + '.bin'}]}
open(os.path.join(OUT, NAME, NAME + '.bin'), 'wb').write(bytes(blob)); json.dump(g, open(os.path.join(OUT, NAME, NAME + '.gltf'), 'w'))
size = np.round(P.max(0) - P.min(0), 3).tolist(); json.dump({'size': size, 'box': box}, open(os.path.join(OUT, NAME, 'cotes.json'), 'w'))
log('écrit', NAME, n, 'sommets,', len(idx) // 3, 'triangles, taille', size, 'boîte', {k_: ([round(v, 3) for v in b] if isinstance(b, list) else b) for k_, b in box.items()})
