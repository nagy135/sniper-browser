"""Quick Eevee preview of the baked GLB: blender -b -P preview_rifle.py -- <dir> <out.png> camx camy camz tx ty tz lens"""
import bpy, sys, math
from mathutils import Vector
a = sys.argv[sys.argv.index('--')+1:]; d, out = a[0], a[1]; v = [float(x) for x in a[2:9]]
bpy.ops.wm.open_mainfile(filepath=d+'/rifle.blend'); S = bpy.context.scene
m = bpy.data.materials['rifle']; m.use_nodes = True; n = m.node_tree.nodes; l = m.node_tree.links; b = n['Principled BSDF']
def t(f, nc):
    x = n.new('ShaderNodeTexImage'); x.image = bpy.data.images.load(d+'/'+f+'.png'); x.image.colorspace_settings.name = 'Non-Color' if nc else 'sRGB'; return x
l.new(t('rifle_color', 0).outputs[0], b.inputs['Base Color']); o = t('rifle_orm', 1); s = n.new('ShaderNodeSeparateColor'); l.new(o.outputs[0], s.inputs[0]); l.new(s.outputs[1], b.inputs['Roughness']); l.new(s.outputs[2], b.inputs['Metallic'])
nm = n.new('ShaderNodeNormalMap'); l.new(t('rifle_normal', 1).outputs[0], nm.inputs[1]); l.new(nm.outputs[0], b.inputs['Normal'])
for o in ('casing', 'cartridge'): bpy.data.objects[o].location = (0.12, 0, 0)
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; e = w.node_tree.nodes.new('ShaderNodeTexEnvironment'); e.image = bpy.data.images.load(d+'/../../../public/assets/weapon/dev/field_2k.hdr'); w.node_tree.links.new(e.outputs[0], w.node_tree.nodes['Background'].inputs[0])
c = bpy.data.objects.new('c', bpy.data.cameras.new('c')); S.collection.objects.link(c); c.location = v[:3]; c.rotation_euler = (Vector(v[3:6])-c.location).to_track_quat('-Z', 'Y').to_euler(); c.data.lens = v[6]; c.data.clip_start = 0.005; S.camera = c
S.render.engine = 'CYCLES'; S.cycles.samples = 32; S.cycles.use_denoising = True
try:
    p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'METAL'; p.get_devices(); [setattr(x, 'use', True) for x in p.devices]; S.cycles.device = 'GPU'
except Exception: pass
S.render.resolution_x = 1600; S.render.resolution_y = 900; S.render.filepath = out; bpy.ops.render.render(write_still=True)
