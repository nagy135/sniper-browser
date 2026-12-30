"""Extracts gloved arms from a Microsoft Rocketbox avatar (MIT), smooths them and exports a skinned GLB.
   blender -b -P tools/weapon/build_arms.py -- <Military_Male_01.fbx> <out.glb>"""
import bpy, sys, bmesh
from mathutils import Matrix
a = sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.fbx(filepath=a[0], ignore_leaf_bones=False)
arm = bpy.data.objects['Bip01']; me = next(o for o in bpy.data.objects if o.type == 'MESH')
arm.animation_data_clear()
for o in (arm, me):
    bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = arm
KEEP = ('Forearm', 'Hand', 'Finger', 'UpperArm')
names = {g.index: g.name for g in me.vertex_groups}
bm = bmesh.new(); bm.from_mesh(me.data); dl = bm.verts.layers.deform.active
def armw(v): return sum(w for g, w in v[dl].items() if any(k in names[g] for k in KEEP))
bad = [f for f in bm.faces if f.material_index != 0 or min(armw(v) for v in f.verts) < 0.5]
bmesh.ops.delete(bm, geom=bad, context='FACES')
bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.02)
bmesh.ops.join_triangles(bm, faces=bm.faces, angle_face_threshold=0.7, angle_shape_threshold=0.9, cmp_seam=False, cmp_sharp=False, cmp_uvs=True, cmp_vcols=False, cmp_materials=False)
uv = bm.loops.layers.uv.active
for f in bm.faces:
    f.smooth = True
    for l in f.loops:
        u, v = l[uv].uv; l[uv].uv = ((u if u < 0.5 else u-0.28)/0.72, v/0.56)
for e in bm.edges: e.smooth = True
bm.to_mesh(me.data); bm.free()
if me.data.has_custom_normals:
    bpy.context.view_layer.objects.active = me; bpy.ops.mesh.customdata_custom_splitnormals_clear()
while len(me.data.materials) > 1: me.data.materials.pop()
m = bpy.data.materials.new('arms'); me.data.materials[0] = m
sub = me.modifiers.new('s', 'SUBSURF'); sub.levels = 2; sub.uv_smooth = 'PRESERVE_BOUNDARIES'
me.modifiers.move(len(me.modifiers)-1, 0)
bpy.context.view_layer.objects.active = me; me.select_set(True); bpy.ops.object.modifier_apply(modifier='s')
print('ATTR', [(x.name, x.domain) for x in me.data.attributes])
for n in ('custom_normal', 'sharp_edge', 'sharp_face'):
    if n in me.data.attributes: me.data.attributes.remove(me.data.attributes[n])
while me.data.color_attributes: me.data.color_attributes.remove(me.data.color_attributes[0])
me.data.shade_smooth()
bpy.ops.object.vertex_group_limit_total(limit=4); bpy.ops.object.vertex_group_normalize_all(lock_active=False)
# bones: keep the arm chains only
bpy.ops.object.select_all(action='DESELECT'); arm.select_set(True); bpy.context.view_layer.objects.active = arm
mw = arm.matrix_world.copy(); print('ARM', mw)
bpy.ops.object.mode_set(mode='EDIT')
for b in list(arm.data.edit_bones):
    if not any(k in b.name for k in KEEP): arm.data.edit_bones.remove(b)
bpy.ops.object.mode_set(mode='OBJECT')
arm.select_set(True); me.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
print('verts', len(me.data.vertices), 'faces', len(me.data.polygons), me.dimensions)
for b in arm.data.bones: print(b.name, [round(x, 4) for x in b.head_local], b.parent.name if b.parent else None)
bpy.ops.export_scene.gltf(filepath=a[1], export_format='GLB', use_selection=True, export_animations=False, export_tangents=True, export_skins=True, export_rest_position_armature=True)
