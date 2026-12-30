"""Renders whole saplings side-on into branch cards for the kit's conifers. blender -b -P tools/world/cards.py -- <model> <out prefix>"""
import bpy, sys, os, math
from mathutils import Vector
model, out = sys.argv[sys.argv.index('--') + 1:][:2]
root = os.path.abspath(f'.cache/world/models/{model}')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=f'{root}/{model}.gltf')
objs = sorted([o for o in bpy.context.scene.objects if o.type == 'MESH'], key=lambda o: o.name)[:3]
alpha = [f for f in os.listdir(root + '/alpha')] if os.path.isdir(root + '/alpha') else []
sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 12; sc.cycles.use_denoising = False; sc.render.film_transparent = True
sc.view_settings.view_transform = 'Standard'; sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
W, H = 2304, 1536; sc.render.resolution_x = W; sc.render.resolution_y = H
h = max(o.dimensions.z for o in objs) * 1.03; cellw = h * 0.5
bpy.context.view_layer.update()
import math as _m
def place(o, i, yaw, y):
    d = o.dimensions; wide = d.x if yaw == 0 else d.y
    o.rotation_mode = 'XYZ'; o.rotation_euler = (0, 0, yaw)
    c = [o.matrix_world @ Vector(b) for b in o.bound_box]
    sz = h * 0.97 / max(p.z for p in c); sx = cellw * 0.96 / wide
    o.scale = (sx, sz, sz) if yaw == 0 else (sz, sx, sz)
    o.location = (0, 0, 0); bpy.context.view_layer.update(); c = [o.matrix_world @ Vector(b) for b in o.bound_box]
    o.location = ((i - 1) * cellw - (min(p.x for p in c) + max(p.x for p in c)) / 2, y, 0)
copies = []
for i, o in enumerate(objs):
    o.location = (0, 0, 0); q = o.copy(); sc.collection.objects.link(q); copies.append(q)
bpy.context.view_layer.update()
for i, o in enumerate(objs): place(o, i, 0, 0)
for i, q in enumerate(copies): place(q, (i + 1) % 3, _m.pi / 2, 2)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = cellw * 3; cam.location = (0, -20, h / 2); cam.rotation_euler = (math.pi / 2, 0, 0)
def setup(kind):
    for m in bpy.data.materials:
        if not m.node_tree: continue
        nt = m.node_tree; bs = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None) or nt.nodes.get('keep_bsdf')
        outn = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
        for n in [n for n in nt.nodes if n.name.startswith('kit_')]: nt.nodes.remove(n)
        em = nt.nodes.new('ShaderNodeEmission'); em.name = 'kit_em'
        if kind == 'd':
            l = bs.inputs['Base Color'].links
            if l: nt.links.new(l[0].from_socket, em.inputs['Color'])
        else:
            l = bs.inputs['Normal'].links; geo = nt.nodes.new('ShaderNodeNewGeometry'); geo.name = 'kit_geo'
            ma = nt.nodes.new('ShaderNodeVectorMath'); ma.name = 'kit_ma'; ma.operation = 'MULTIPLY_ADD'; ma.inputs[1].default_value = (0.5, 0.5, 0.5); ma.inputs[2].default_value = (0.5, 0.5, 0.5)
            sep = nt.nodes.new('ShaderNodeSeparateXYZ'); sep.name = 'kit_sep'; com = nt.nodes.new('ShaderNodeCombineXYZ'); com.name = 'kit_com'; neg = nt.nodes.new('ShaderNodeMath'); neg.name = 'kit_neg'; neg.operation = 'ABSOLUTE'
            nt.links.new(geo.outputs['Normal'], sep.inputs[0]); nt.links.new(sep.outputs[0], com.inputs[0]); nt.links.new(sep.outputs[2], com.inputs[1]); nt.links.new(sep.outputs[1], neg.inputs[0]); nt.links.new(neg.outputs[0], com.inputs[2])
            nt.links.new(com.outputs[0], ma.inputs[0]); nt.links.new(ma.outputs[0], em.inputs['Color'])
        surf = em.outputs[0]
        a = [f for f in alpha if f.split('_alpha')[0].split('_')[-1] in m.name]
        if a and 'bark' not in m.name:
            img = nt.nodes.new('ShaderNodeTexImage'); img.name = 'kit_img'; img.image = bpy.data.images.load(f'{root}/alpha/{a[0]}', check_existing=True); img.image.colorspace_settings.name = 'Non-Color'
            tr = nt.nodes.new('ShaderNodeBsdfTransparent'); tr.name = 'kit_tr'; mx = nt.nodes.new('ShaderNodeMixShader'); mx.name = 'kit_mx'
            nt.links.new(img.outputs['Color'], mx.inputs[0]); nt.links.new(tr.outputs[0], mx.inputs[1]); nt.links.new(surf, mx.inputs[2]); surf = mx.outputs[0]
        nt.links.new(surf, outn.inputs['Surface'])
for kind in ('d', 'n'):
    setup(kind); sc.view_settings.view_transform = 'Standard' if kind == 'd' else 'Raw'
    sc.render.filepath = f'{out}_{kind}.png'; bpy.ops.render.render(write_still=True)
print('CARD', model, h)
