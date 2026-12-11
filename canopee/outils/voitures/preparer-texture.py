# modèle texturé déjà léger (FBX) : mise à l'échelle, orientation, renommage des matériaux clés, export GLB avec textures
import bpy, sys, math, json
from mathutils import Vector, Matrix
a = sys.argv[sys.argv.index('--')+1:]
src, out, cfgp = a[0], a[1], a[2]; render = a[3] if len(a) > 3 else None
cfg = json.load(open(cfgp))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src); bpy.context.view_layer.update()
sc = bpy.context.scene
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
for o in meshes:
    print('OBJ', o.name, [m.name for m in o.data.materials if m], len(o.data.polygons), [md.type for md in o.modifiers])
for o in meshes:
    for md in list(o.modifiers): o.modifiers.remove(md)
    if o.data.users > 1: o.data = o.data.copy()
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = Matrix.Identity(4); o.data.transform(mw)
    if mw.determinant() < 0: o.data.flip_normals()
for o in list(meshes):
    names = ' '.join([o.name] + [m.name for m in o.data.materials if m])
    if any(d.lower() in names.lower() for d in cfg.get('drop', [])): meshes.remove(o); bpy.data.objects.remove(o)
for o in [o for o in bpy.data.objects if o.type != 'MESH']: bpy.data.objects.remove(o)
R = Matrix.Rotation(math.radians(cfg.get('rotZ', 0)), 4, 'Z')
for o in meshes: o.data.transform(R)
mn = Vector((1e9,)*3); mx = Vector((-1e9,)*3)
for o in meshes:
    for v in o.data.vertices:
        for i in range(3): mn[i] = min(mn[i], v.co[i]); mx[i] = max(mx[i], v.co[i])
s = cfg['L'] / (mx.y - mn.y)
T = Matrix.Scale(s, 4) @ Matrix.Translation(Vector((-(mn.x+mx.x)/2, -(mn.y+mx.y)/2, -mn.z)))
for o in meshes: o.data.transform(T)
print('DIMS', [round((mx[i]-mn[i])*s, 3) for i in range(3)])
for m in bpy.data.materials:
    for k, v in cfg.get('map', {}).items():
        if k.lower() in m.name.lower(): m.name = v; break
    else: m.name = m.name.replace('S:Mini_CooperSElite_2014', '').replace('_Material1', '').strip('_')
    b = m.node_tree.nodes.get('Principled BSDF') if m.node_tree else None
    if b: print('MAT', m.name, round(b.inputs['Roughness'].default_value, 2), round(b.inputs['Metallic'].default_value, 2), round(b.inputs['Alpha'].default_value, 2), m.blend_method if hasattr(m, 'blend_method') else '')
# réglages de matière (le FBX n'en porte pas) : rugosité, alpha débranché sauf verres
for m in bpy.data.materials:
    b = m.node_tree.nodes.get('Principled BSDF') if m.node_tree else None
    if not b: continue
    for k, v in cfg.get('rough', {}).items():
        if k.lower() in m.name.lower(): b.inputs['Roughness'].default_value = v
    for l in list(b.inputs['Alpha'].links): m.node_tree.links.remove(l)
    b.inputs['Alpha'].default_value = cfg.get('alpha', {}).get(m.name, 1.0)
    if m.name in cfg.get('color', {}): b.inputs['Base Color'].default_value = (*cfg['color'][m.name], 1)
    if m.name in cfg.get('metal', {}): b.inputs['Metallic'].default_value = cfg['metal'][m.name]
# plaques : quads 52 x 11 cm à la place de la plaque d'origine
import bmesh
for o in list(meshes):
    if cfg.get('plate') and cfg['plate'].lower() in o.name.lower():
        me = o.data; quads = {}
        for p in me.polygons: quads.setdefault(p.center.y > 0, []).append(p)
        bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
        for rear, ps in quads.items():
            ar = sum(p.area for p in ps); c = sum((p.center * p.area for p in ps), Vector()) / ar; n = sum((p.normal * p.area for p in ps), Vector()).normalized()
            if (n.y > 0) != rear: n = -n
            right = Vector((-1 if rear else 1, 0, 0)); up = (n.cross(right) if not rear else right.cross(n)); up = up.normalized() * (1 if up.z > 0 else -1)
            c = c + n * 0.006
            q = [c - right*0.26 - up*0.055, c + right*0.26 - up*0.055, c + right*0.26 + up*0.055, c - right*0.26 + up*0.055]
            f = bm.faces.new([bm.verts.new(v) for v in q])
            for l, uv in zip(f.loops, ((0,0),(1,0),(1,1),(0,1))): l[uvl].uv = uv
            if (f.calc_center_median() - c).length < 1 : 
                f.normal_update()
                if f.normal.dot(n) < 0: f.normal_flip()
        nme = bpy.data.meshes.new('plate'); bm.to_mesh(nme); bm.free()
        pm = bpy.data.materials.new('plate'); nme.materials.append(pm); o.data = nme
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=True, export_apply=True, export_tangents=False, export_image_format='WEBP', export_image_quality=88, export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6, export_draco_position_quantization=14, export_draco_normal_quantization=12, export_draco_texcoord_quantization=12, export_draco_color_quantization=10, export_draco_generic_quantization=12)
if render:
    sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 1400; sc.render.resolution_y = 800
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.78, 0.82, 1)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sun.data.energy = 3; sun.rotation_euler = (0.9, 0, 0.6); sc.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=40)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 50
    for tag, pos in (('a', (3.6, -5.4, 1.5)), ('b', (-3.8, 5.2, 1.6))):
        cam.location = pos; d = Vector((0, 0, 0.7)) - Vector(pos); cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = render + '-' + tag + '.png'; bpy.ops.render.render(write_still=True)
