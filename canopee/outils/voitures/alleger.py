import bpy, sys, math, json
from mathutils import Vector, Matrix
a = sys.argv[sys.argv.index('--')+1:]
src, out, cfgp = a[0], a[1], a[2]
render = a[3] if len(a) > 3 else None
cfg = json.load(open(cfgp))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc = bpy.context.scene
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
# bake transforms
for o in meshes:
    o.data = o.data.copy() if o.data.users > 1 else o.data
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = Matrix.Identity(4); o.data.transform(mw)
    if mw.determinant() < 0: o.data.flip_normals()
pfx = cfg.get('prefix', '')
def mname(o): return o.data.materials[0].name.replace(pfx, '') if o.data.materials and o.data.materials[0] else '-'
import numpy as np
def clean(o):
    # le fichier contient chaque face en double (copie retournee) : on garde celle dont le sens suit les normales de l'auteur
    me = o.data
    nv, nl, npo = len(me.vertices), len(me.loops), len(me.polygons)
    co = np.empty(nv*3, 'f'); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    lv = np.empty(nl, 'i'); me.loops.foreach_get('vertex_index', lv)
    ln = np.empty(nl*3, 'f'); me.corner_normals.foreach_get('vector', ln); ln = ln.reshape(-1, 3)
    lt = np.empty(npo, 'i'); me.polygons.foreach_get('loop_total', lt)
    ls = np.empty(npo, 'i'); me.polygons.foreach_get('loop_start', ls)
    ok = lt == 3; ls = ls[ok]
    li = ls[:, None] + np.arange(3)[None, :]
    _, inv = np.unique(np.round(co / 0.0002).astype(np.int64), axis=0, return_inverse=True); inv = inv.reshape(-1)
    uco = np.zeros((inv.max()+1, 3), 'f'); uco[inv] = co
    tri = inv[lv[li]]
    good = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])
    tri = tri[good]; li = li[good]
    p = uco[tri]; gn = np.cross(p[:, 1]-p[:, 0], p[:, 2]-p[:, 0])
    agree = (gn * ln[li].sum(axis=1)).sum(axis=1)
    key = np.sort(tri, axis=1)
    order = np.lexsort((-agree, key[:, 2], key[:, 1], key[:, 0]))
    ks = key[order]; first = np.ones(len(ks), bool); first[1:] = (ks[1:] != ks[:-1]).any(axis=1)
    sel = order[first]
    tri = tri[sel]; nrm = ln[li[sel]].reshape(-1, 3)
    used, tri2 = np.unique(tri, return_inverse=True); tri2 = tri2.reshape(-1, 3)
    nm = bpy.data.meshes.new(me.name + '_c')
    nm.from_pydata(uco[used].tolist(), [], tri2.tolist()); nm.update()
    for q in nm.polygons: q.use_smooth = True
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
    nm.normals_split_custom_set(nrm.tolist())
    for m in me.materials: nm.materials.append(m)
    o.data = nm
# global bbox
mn = Vector((1e9,)*3); mx = Vector((-1e9,)*3)
for o in meshes:
    for v in o.data.vertices:
        for i in range(3): mn[i] = min(mn[i], v.co[i]); mx[i] = max(mx[i], v.co[i])
s = cfg['L'] / (mx.y - mn.y)
# small-part cull
small = cfg.get('small', 0.0); keepS = set(cfg.get('keepSmall', [])); dropM = set(cfg.get('drop', []))
kept = []; cut = 0
for o in meshes:
    bb = [Vector(c) for c in o.bound_box]
    d = max(max(v[i] for v in bb) - min(v[i] for v in bb) for i in range(3)) * s
    k = mname(o)
    if k in dropM or (d < small and k not in keepS):
        cut += len(o.data.polygons); bpy.data.objects.remove(o)
    else: kept.append(o)
print('CULL faces', cut, 'objects kept', len(kept))
# join by material
groups = {}
for o in kept: groups.setdefault(mname(o), []).append(o)
T = Matrix.Scale(s, 4) @ Matrix.Translation(Vector((-(mn.x+mx.x)/2, -(mn.y+mx.y)/2, -mn.z)))
res = []
for k, objs in groups.items():
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.data.transform(T); o.name = k
    r = cfg.get('ratio', {}).get(k, cfg.get('ratioDefault', 1.0))
    clean(o)
    if r < 1.0:
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = r
        bpy.ops.object.modifier_apply(modifier='d')
    o.data.calc_loop_triangles()
    nm = cfg.get('map', {}).get(k, k)
    o.data.materials[0].name = nm
    if cfg.get('roof') == k:          # toit panoramique : verre vu de dessus -> noir brillant opaque
        zs = [v.co.z for v in o.data.vertices]; zt = max(zs)
        rm = bpy.data.materials.new('trim'); o.data.materials.append(rm); nr = 0
        for q in o.data.polygons:
            if abs(q.normal.z) > 0.8 and q.center.z > zt - 0.12: q.material_index = 1; nr += 1
        print('ROOF faces', nr)
    res.append((k, nm, len(o.data.loop_triangles)))
    for p in o.data.polygons: p.use_smooth = True
    if nm == 'plate':
        import bmesh
        me = o.data; me.calc_loop_triangles()
        quads = {}
        for p in me.polygons: quads.setdefault(p.center.y > 0, []).append(p)
        newv = []; 
        for rear, ps in quads.items():
            c = sum((p.center for p in ps), Vector()) / len(ps); n = sum((p.normal for p in ps), Vector()).normalized()
            if (n.y > 0) != rear: n = -n
            right = Vector((-1 if rear else 1, 0, 0)); up = n.cross(right) if rear else right.cross(n)
            up = up.normalized() * (1 if up.z > 0 else -1)
            c = c + n * 0.004
            newv.append([c - right*0.26 - up*0.055, c + right*0.26 - up*0.055, c + right*0.26 + up*0.055, c - right*0.26 + up*0.055])
        bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
        for q in newv:
            vs = [bm.verts.new(v) for v in q]; f = bm.faces.new(vs)
            for l, uv in zip(f.loops, ((0,0),(1,0),(1,1),(0,1))): l[uvl].uv = uv
        bm.normal_update(); mat = me.materials[0]
        nme = bpy.data.meshes.new('plate'); bm.to_mesh(nme); bm.free(); nme.materials.append(mat); o.data = nme
        for q, (rear, _) in zip(nme.polygons, quads.items()):
            if (q.normal.y > 0) != rear: q.flip()
    elif r < 1.0:
        o.data.set_sharp_from_angle(angle=math.radians(cfg.get('sharp', 35)))
tot = sum(r[2] for r in res)
for r in sorted(res, key=lambda x: -x[2]): print('OUT %-18s -> %-10s %7d' % r)
allv = [v.co for o in bpy.data.objects if o.type == 'MESH' for v in o.data.vertices]
print('TOTAL', tot, 'dims', [round(max(v[i] for v in allv) - min(v[i] for v in allv), 3) for i in range(3)])
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=True, export_apply=True, export_tangents=False, export_image_format='NONE' if cfg.get('noTex') else 'AUTO', export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6, export_draco_position_quantization=14, export_draco_normal_quantization=12, export_draco_texcoord_quantization=12, export_draco_color_quantization=10, export_draco_generic_quantization=12)
if render:
    sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 1400; sc.render.resolution_y = 800
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.78, 0.82, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1.0
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sun.data.energy = 3; sun.rotation_euler = (0.9, 0, 0.6); sc.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=40)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 50
    for tag, pos in (('a', (4.2, -6.2, 1.7)), ('b', (-4.5, 6.0, 1.8)), ('c', (7.5, 0, 1.2))):
        cam.location = pos
        d = Vector((0, 0, 0.8)) - Vector(pos); cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = render + '-' + tag + '.png'; bpy.ops.render.render(write_still=True)
