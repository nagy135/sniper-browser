"""Builds the precision rifle, bakes one PBR atlas and exports a GLB.
   blender -b -P tools/weapon/build_rifle.py -- <outdir> [res]
   Axes: +Y = muzzle, +X = right, +Z = up, origin on the bore axis above the trigger group. Metres."""
import bpy, bmesh, math, sys, os
from mathutils import Vector, Matrix
argv = sys.argv[sys.argv.index('--')+1:]
OUT = argv[0]; RES = int(argv[1]) if len(argv) > 1 else 4096
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
col = S.collection
PI = math.pi

# ------------------------------------------------------------------ helpers
def link(name, bm, mat, bevel=0, seg=2, angle=35):
    me = bpy.data.meshes.new(name); bm.normal_update(); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); col.objects.link(ob); me.materials.append(mat)
    if bevel: bev(ob, bevel, seg, angle)
    return ob
def apply(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg)); old = ob.data
    ob.modifiers.clear(); ob.data = me; bpy.data.meshes.remove(old)
def bev(ob, w, seg=2, angle=35):
    m = ob.modifiers.new('b', 'BEVEL'); m.width = w; m.segments = seg; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(angle); m.use_clamp_overlap = True
    apply(ob); return ob
def cut(ob, *tools, op='DIFFERENCE'):
    for t in tools:
        m = ob.modifiers.new('c', 'BOOLEAN'); m.operation = op; m.object = t; m.solver = 'EXACT'
        apply(ob); bpy.data.objects.remove(t)
    return ob
def lathe(name, prof, mat, c=(0, 0), axis='Y', seg=64, knurl=(), y0=0, close=True):
    """prof: [(along, radius)]; knurl: [(from, to, depth)] alternates the radius of every other vertex"""
    bm = bmesh.new(); rings = []
    for a, r in prof:
        d = max((k[2] for k in knurl if k[0] <= a <= k[1]), default=0)
        ring = []
        for i in range(seg):
            t = 2*PI*i/seg; rr = max(r - (d if i % 4 in (2, 3) else 0), 1e-5)
            u, v = math.sin(t)*rr, math.cos(t)*rr
            p = {'Y': (c[0]+u, a+y0, c[1]+v), 'X': (a+y0, c[0]+u, c[1]+v), 'Z': (c[0]+u, c[1]+v, a+y0)}[axis]
            ring.append(bm.verts.new(p))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(seg): bm.faces.new((a[i], a[(i+1) % seg], b[(i+1) % seg], b[i]))
    if close: bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return link(name, bm, mat)
def box(name, c, s, mat, bevel=0, seg=2, rot=None):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    M = Matrix.Translation(c) @ (rot.to_4x4() if rot else Matrix()) @ Matrix.Diagonal((*s, 1))
    bm.transform(M); return link(name, bm, mat, bevel, seg)
def ext(name, pts, x0, x1, mat, bevel=0, seg=2, angle=35, axis='X'):
    """polygon extruded; axis X takes (y,z), axis Y takes (x,z)"""
    f = (lambda p, a: (a, p[0], p[1])) if axis == 'X' else (lambda p, a: (p[0], a, p[1]))
    bm = bmesh.new(); A = [bm.verts.new(f(p, x0)) for p in pts]; B = [bm.verts.new(f(p, x1)) for p in pts]; n = len(pts)
    bm.faces.new(A); bm.faces.new(B[::-1])
    for i in range(n): bm.faces.new((A[i], B[i], B[(i+1) % n], A[(i+1) % n]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return link(name, bm, mat, bevel, seg, angle)
def cylp(name, a, b, r, mat, r2=None, seg=24, bevel=0):
    a, b = Vector(a), Vector(b); d = b-a; bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r2 if r2 is not None else r, depth=d.length)
    bm.transform(Matrix.Translation((a+b)/2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4()); return link(name, bm, mat, bevel)
def density(o):
    """texture density relative to the average, higher near the eye"""
    ys = [v.co.y for v in o.data.vertices]; y = sum(ys)/max(1, len(ys))
    n = o.name.split('.')[0]
    if n in ('ocular', 'ocring', 'mr', 'lever', 'shroud', 'te'): return 2.4
    if n in ('octube', 'cheek', 'pad', 'stock', 'spacer', 'l', 'cutters'): return 0.6
    return 1.7 if y < 0.02 else 1.35 if y < 0.13 else 0.85 if y < 0.6 else 0.7
def join(name, obs, origin=None):
    for o in obs:
        if 'den' not in o.data.attributes:
            at = o.data.attributes.new('den', 'FLOAT', 'FACE'); d = density(o); at.data.foreach_set('value', [d]*len(o.data.polygons))
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]; bpy.ops.object.join(); o = bpy.context.view_layer.objects.active; o.name = name; o.data.name = name
    if origin: o.data.transform(Matrix.Translation(-Vector(origin))); o.location = origin
    return o
def bez(p0, p1, p2, n=8): return [tuple((1-t)**2*a+2*t*(1-t)*b+t*t*c for a, b, c in zip(p0, p1, p2)) for t in [i/n for i in range(n+1)]]
def screw(p, axis, r, mat, h=0.0022):
    """socket head screw facing along axis"""
    ax = Vector(axis); p = Vector(p); o = cylp('scr', p, p+ax*h, r, mat, seg=20, bevel=0.0004)
    return cut(o, cylp('hex', p+ax*(h-0.0014), p+ax*(h+0.002), r*0.52, mat, seg=6))

# ------------------------------------------------------------------ materials
MATS = {}
def material(name, base, rough, metal, wear=(0.5, 0.5, 0.5), wear_metal=1, wear_rough=0.35, wear_amt=0.5, var=0.12, grain=900, bump=0.05, dirt=0.4, streak=0):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; N = nt.nodes; L = nt.links; N.clear()
    def nd(t, **k):
        n = N.new(t)
        for a, b in k.items(): setattr(n, a, b)
        return n
    def math_(op, a, b=None, clamp=False):
        n = nd('ShaderNodeMath', operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b)):
            if v is None: continue
            if hasattr(v, 'is_output'): L.new(v, n.inputs[i])
            else: n.inputs[i].default_value = v
        return n.outputs[0]
    def mixc(f, a, b):
        n = nd('ShaderNodeMix', data_type='RGBA'); L.new(f, n.inputs[0])
        for i, v in ((6, a), (7, b)):
            if hasattr(v, 'is_output'): L.new(v, n.inputs[i])
            else: n.inputs[i].default_value = (*v, 1)
        return n.outputs[2]
    def mixf(f, a, b):
        n = nd('ShaderNodeMix', data_type='FLOAT'); L.new(f, n.inputs[0])
        for i, v in ((2, a), (3, b)):
            if hasattr(v, 'is_output'): L.new(v, n.inputs[i])
            else: n.inputs[i].default_value = v
        return n.outputs[0]
    geo = nd('ShaderNodeNewGeometry'); tc = nd('ShaderNodeTexCoord')
    def noise(scale, detail=4, stretch=None):
        n = nd('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail
        if stretch:
            mp = nd('ShaderNodeMapping'); mp.inputs['Scale'].default_value = stretch; L.new(tc.outputs['Object'], mp.inputs[0]); L.new(mp.outputs[0], n.inputs['Vector'])
        else: L.new(tc.outputs['Object'], n.inputs['Vector'])
        return n.outputs[0]
    bv = nd('ShaderNodeBevel', samples=8); bv.inputs['Radius'].default_value = 0.0011
    dot = nd('ShaderNodeVectorMath', operation='DOT_PRODUCT'); L.new(bv.outputs[0], dot.inputs[0]); L.new(geo.outputs['Normal'], dot.inputs[1])
    ao = nd('ShaderNodeAmbientOcclusion', samples=16); ao.inputs['Distance'].default_value = 0.035
    aoi = nd('ShaderNodeAmbientOcclusion', samples=12, inside=True); aoi.inputs['Distance'].default_value = 0.0022
    aoc = nd('ShaderNodeAmbientOcclusion', samples=12); aoc.inputs['Distance'].default_value = 0.006
    # convex edges: bevel deviation, reduced where the outside is occluded
    edge = math_('SUBTRACT', 1.0, dot.outputs['Value'])
    edge = math_('MULTIPLY', edge, 9.0, True)
    edge = math_('MULTIPLY', edge, math_('POWER', aoc.outputs['AO'], 2.0))
    n1 = noise(38, 6); n2 = noise(210, 5); n3 = noise(grain, 3)
    w = math_('ADD', edge, math_('MULTIPLY', math_('SUBTRACT', n1, 0.5), 1.5))
    w = math_('ADD', w, math_('MULTIPLY', math_('SUBTRACT', n2, 0.5), 0.9))
    w = math_('ADD', w, math_('MULTIPLY', math_('SUBTRACT', n3, 0.5), 0.9))
    w = math_('MULTIPLY', math_('SUBTRACT', w, 1.10-wear_amt), 4.0, True)
    w = math_('MULTIPLY', w, math_('GREATER_THAN', edge, 0.06))
    # sparse scratches
    sc = noise(75, 2, (1.0, 0.045, 1.4)); scr = math_('MULTIPLY', math_('SUBTRACT', sc, 0.735), 22.0, True)
    scr = math_('MULTIPLY', scr, math_('MULTIPLY', math_('SUBTRACT', n1, 0.42), 5.0, True))
    w = math_('MAXIMUM', w, math_('MULTIPLY', scr, 0.45*wear_amt))
    b2 = tuple(min(1, c*(1+var*2.2)+0.004) for c in base); b1 = tuple(c*(1-var*1.6) for c in base)
    c = mixc(math_('ADD', math_('MULTIPLY', n1, 0.7), math_('MULTIPLY', n2, 0.3)), b1, b2)
    c = mixc(math_('MULTIPLY', math_('SUBTRACT', 1.0, ao.outputs['AO']), dirt, True), c, tuple(x*0.35+y for x, y in zip(base, (0.006, 0.005, 0.004))))
    c = mixc(w, c, wear)
    r = mixf(n2, max(0.02, rough-0.10), min(1, rough+0.10)); r = math_('ADD', r, math_('MULTIPLY', math_('SUBTRACT', n1, 0.5), 0.22), True)
    if streak: r = math_('ADD', r, math_('MULTIPLY', math_('SUBTRACT', noise(400, 2, (0.03, 1, 0.03) if streak == 1 else (1, 0.03, 1)), 0.5), 0.35), True)
    r = mixf(w, r, wear_rough); mt = mixf(w, metal, wear_metal)
    bp = nd('ShaderNodeBump'); bp.inputs['Strength'].default_value = min(1, bump); bp.inputs['Distance'].default_value = 0.0004
    h = math_('ADD', n3, math_('MULTIPLY', w, -0.6)); L.new(h, bp.inputs['Height']); L.new(bv.outputs[0], bp.inputs['Normal'])
    aof = math_('MULTIPLY', ao.outputs['AO'], 1.0)
    orm = nd('ShaderNodeCombineColor'); L.new(aof, orm.inputs[0]); L.new(r, orm.inputs[1]); L.new(mt, orm.inputs[2])
    em = nd('ShaderNodeEmission'); bs = nd('ShaderNodeBsdfPrincipled'); L.new(bp.outputs[0], bs.inputs['Normal']); out = nd('ShaderNodeOutputMaterial')
    img = nd('ShaderNodeTexImage'); N.active = img
    MATS[name] = dict(m=m, c=c, orm=orm.outputs[0], em=em, bs=bs, out=out, img=img)
    return m
STEEL = (0.52, 0.50, 0.47)
chas = material('chassis', (0.132, 0.108, 0.072), 0.50, 0.12, wear=(0.46, 0.44, 0.41), wear_amt=0.50, var=0.10, grain=1500, bump=0.16, dirt=0.75)
blk = material('black', (0.017, 0.0175, 0.019), 0.42, 0.55, wear=(0.36, 0.35, 0.34), wear_amt=0.46, grain=1700, bump=0.10, dirt=0.3)
scp = material('scopeblack', (0.014, 0.0145, 0.0155), 0.36, 0.45, wear=(0.30, 0.30, 0.30), wear_amt=0.32, grain=2100, bump=0.09, dirt=0.3)
bar = material('barrel', (0.030, 0.030, 0.032), 0.34, 0.85, wear=(0.38, 0.37, 0.36), wear_amt=0.28, grain=1200, bump=0.05, streak=1)
sup = material('suppressor', (0.060, 0.050, 0.040), 0.58, 0.45, wear=(0.36, 0.34, 0.31), wear_amt=0.36, grain=1300, bump=0.20, dirt=0.6)
stl = material('steel', (0.40, 0.39, 0.375), 0.27, 1.0, wear=(0.6, 0.59, 0.57), wear_amt=0.35, wear_rough=0.2, grain=700, bump=0.03, streak=1, dirt=0.7)
pol = material('polymer', (0.021, 0.021, 0.022), 0.66, 0.0, wear=(0.055, 0.053, 0.05), wear_metal=0, wear_rough=0.45, wear_amt=0.42, grain=620, bump=0.55, dirt=0.3)
rub = material('rubber', (0.016, 0.016, 0.0165), 0.84, 0.0, wear=(0.05, 0.048, 0.045), wear_metal=0, wear_rough=0.7, wear_amt=0.35, grain=480, bump=0.35, dirt=0.3)
brs = material('brass', (0.62, 0.40, 0.14), 0.26, 1.0, wear=(0.75, 0.52, 0.22), wear_amt=0.3, grain=500, bump=0.03)
cop = material('copper', (0.55, 0.26, 0.12), 0.30, 1.0, wear=(0.65, 0.35, 0.18), wear_amt=0.2, grain=500, bump=0.02)

ST = []  # static parts
# ------------------------------------------------------------------ action
rec = lathe('rec', [(-0.075, 0.0150), (-0.0735, 0.0172), (0.112, 0.0172), (0.1135, 0.0160)], blk, seg=72)
flat = box('t', (0, 0.02, 0.0225), (0.05, 0.3, 0.016), blk); cut(rec, flat)
cut(rec, cylp('t', (0, -0.09, 0), (0, 0.10, 0), 0.0105, blk, seg=40), box('t', (0.020, 0.042, 0.003), (0.030, 0.082, 0.0215), blk, 0.004, 4))
ST.append(rec)
ST.append(lathe('recoil lug', [(0.1135, 0.0205), (0.1145, 0.0212), (0.1190, 0.0212), (0.12, 0.0205)], stl))
# ------------------------------------------------------------------ chassis body
low = ext('low', [(-0.118, -0.0135), (-0.092, -0.0095), (0.150, -0.0045), (0.150, -0.030), (0.112, -0.040), (0.092, -0.0605), (-0.006, -0.0605), (-0.013, -0.041), (-0.040, -0.0385), (-0.100, -0.0385), (-0.118, -0.034)], -0.0205, 0.0205, chas, 0.0032, 4)
cut(low, box('t', (0.022, -0.086, 0.0), (0.03, 0.030, 0.044), chas, 0.004, 3), box('t', (0, 0.0395, -0.06), (0.0262, 0.0835, 0.07), chas, 0.002, 2))
for s in (-1, 1):
    # milled pockets
    cut(low, ext('t', [(0.004, -0.0165), (0.080, -0.0145), (0.080, -0.030), (0.068, -0.044), (0.012, -0.044)], s*0.0190, s*0.03, chas, 0.0015, 2),
        ext('t', [(-0.070, -0.0185), (-0.018, -0.0170), (-0.022, -0.031), (-0.066, -0.031)], s*0.0190, s*0.03, chas, 0.0012, 2))
    for p in ((-0.045, -0.0245), (0.098, -0.030)): ST.append(screw((s*0.0203 if p[0] > 0 else s*0.0188, *p), (s, 0, 0), 0.0036, stl if p[0] > 0 else blk))
ST.append(low)
# selector / safety and mag release
ST.append(cylp('safe', (0.018, -0.083, -0.0275), (0.0235, -0.083, -0.0275), 0.0052, blk, bevel=0.0006))
ST.append(box('safe2', (0.0238, -0.0775, -0.0262), (0.0032, 0.017, 0.0052), blk, 0.0012, 3))
ST.append(box('magrel', (0, -0.0125, -0.053), (0.018, 0.0042, 0.021), blk, 0.0012, 2))
# trigger guard
g_out = [(-0.012, -0.038)] + bez((-0.013, -0.058), (-0.016, -0.0715), (-0.034, -0.0725), 6) + bez((-0.066, -0.0725), (-0.092, -0.0725), (-0.100, -0.056), 6) + [(-0.102, -0.038)]
g_in = [(-0.0985, -0.038)] + bez((-0.0965, -0.0555), (-0.090, -0.0690), (-0.066, -0.0690), 6) + bez((-0.034, -0.0690), (-0.019, -0.0685), (-0.0165, -0.057), 6) + [(-0.0155, -0.038)]
ST.append(ext('guard', g_out + g_in, -0.0068, 0.0068, chas, 0.0011, 2, 40))
# pistol grip: stacked oval sections along a swept path
def loft(name, secs, mat, n=40, pw=2.6):
    bm = bmesh.new(); rings = []
    for (y, z, hw, hl, tilt) in secs:
        ring = []
        for i in range(n):
            t = 2*PI*i/n; ct, st = math.cos(t), math.sin(t)
            u = math.copysign(abs(ct)**(2/pw), ct)*hw; v = math.copysign(abs(st)**(2/pw), st)*hl
            ring.append(bm.verts.new((u, y+v*math.cos(tilt), z+v*math.sin(tilt))))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(n): bm.faces.new((a[i], a[(i+1) % n], b[(i+1) % n], b[i]))
    bm.faces.new(rings[0]); bm.faces.new(rings[-1][::-1]); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return link(name, bm, mat)
GT = 0.16
grip = loft('grip', [(-0.111, -0.030, 0.0150, 0.0230, GT), (-0.1125, -0.044, 0.0150, 0.0215, GT), (-0.1155, -0.058, 0.0154, 0.0212, GT), (-0.1190, -0.075, 0.0166, 0.0225, GT), (-0.1225, -0.092, 0.0170, 0.0235, GT), (-0.1262, -0.108, 0.0166, 0.0235, GT), (-0.1295, -0.124, 0.0164, 0.0242, GT), (-0.1312, -0.133, 0.0166, 0.0250, GT), (-0.1318, -0.136, 0.0150, 0.0235, GT)], pol)
ST.append(grip)
for s in (-1, 1):
    for i in range(8):
        z = -0.064-i*0.0074; y = -0.1175-i*0.00165
        ST.append(box('rib', (s*(0.0158+0.0006*min(i, 3)), y, z), (0.0022, 0.026, 0.0034), rub, 0.0008, 2, Matrix.Rotation(GT, 3, 'X')))
# ------------------------------------------------------------------ stock
st = ext('stock', [(-0.112, -0.0140), (-0.250, -0.0140), (-0.262, -0.006), (-0.405, -0.006), (-0.405, -0.128), (-0.385, -0.134), (-0.352, -0.128), (-0.205, -0.056), (-0.150, -0.043), (-0.112, -0.036)], -0.0165, 0.0165, chas, 0.0036, 4)
cut(st, ext('t', [(-0.215, -0.0300), (-0.372, -0.0300), (-0.372, -0.104), (-0.352, -0.104), (-0.235, -0.046)], -0.05, 0.05, chas, 0.004, 3))
cut(st, box('t', (0, -0.17, -0.004), (0.0236, 0.16, 0.0262), chas, 0.004, 3))
for s in (-1, 1):
    cut(st, ext('t', [(-0.128, -0.022), (-0.198, -0.022), (-0.198, -0.040), (-0.160, -0.034), (-0.128, -0.031)], s*0.0145, s*0.03, chas, 0.0012, 2))
    ST.append(screw((s*0.0163, -0.390, -0.028), (s, 0, 0), 0.0045, blk)); ST.append(screw((s*0.0163, -0.390, -0.110), (s, 0, 0), 0.0045, blk))
ST.append(st)
# folding hinge
ST.append(cylp('hinge', (-0.0205, -0.121, -0.037), (-0.0205, -0.121, -0.009), 0.0052, blk, bevel=0.0006))
ST.append(box('hingep', (0, -0.121, -0.0235), (0.0375, 0.0048, 0.028), blk, 0.0014, 3))
# cheek rest
ck = ext('cheek', [(-0.0215, -0.004), (-0.0225, 0.010), (-0.018, 0.0215), (-0.009, 0.0268), (0.009, 0.0268), (0.018, 0.0215), (0.0225, 0.010), (0.0215, -0.004), (0.0185, -0.004), (0.0185, 0.004), (-0.0185, 0.004), (-0.0185, -0.004)], -0.385, -0.243, pol, 0.0042, 4, 25, axis='Y')
ST.append(ck)
for y in (-0.285, -0.345):
    ST.append(cylp('ckpost', (0, y, -0.01), (0, y, 0.01), 0.006, stl)); ST.append(lathe('cknob', [(0.0165, 0.0075), (0.0172, 0.0082), (0.0245, 0.0082), (0.0252, 0.0075)], blk, (y, -0.0175), 'X', 48, [(0.0172, 0.0245, 0.0007)]))
ST.append(ext('spacer', [(-0.405, -0.004), (-0.412, -0.004), (-0.412, -0.131), (-0.405, -0.130)], -0.0168, 0.0168, blk, 0.0012, 2))
ST.append(ext('pad', [(-0.412, 0.002), (-0.428, -0.001), (-0.4335, -0.035), (-0.4325, -0.09), (-0.431, -0.134), (-0.412, -0.136)], -0.0195, 0.0195, rub, 0.0048, 4, 30))
# ------------------------------------------------------------------ handguard
W = 0.0272; C = 0.0118
octo = [(-W, -C), (-W, C), (-C, W-0.006), (C, W-0.006), (W, C), (W, -C), (C, -W), (-C, -W)]
hg = ext('hg', octo, 0.1235, 0.520, chas, 0.0016, 3, 30, axis='Y')
cut(hg, cylp('t', (0, 0.10, -0.001), (0, 0.55, -0.001), 0.0205, chas, seg=48))
tools = []
for i in range(8):
    y = 0.165+i*0.0445
    for s in (-1, 1): tools.append(box('t', (s*W, y, 0), (0.03, 0.032, 0.0072), chas, 0.0033, 4))
    if i not in (6,):
        tools.append(box('t', (0, y, -W), (0.0072, 0.032, 0.03), chas, 0.0033, 4))
    for s in (-1, 1): tools.append(box('t', (s*(W+C)/2, y+0.022, -(W+C)/2), (0.0085, 0.020, 0.03), chas, 0.004, 4, Matrix.Rotation(-s*PI/4, 3, 'Y')))
bm_t = join('cutters', tools); cut(hg, bm_t); ST.append(hg)
ST.append(lathe('hgnut', [(0.1195, 0.0215), (0.1205, 0.0232), (0.1262, 0.0232), (0.127, 0.022)], blk, seg=72, knurl=[(0.1205, 0.1262, 0.0007)]))
# picatinny rail
rail = [box('r', (0, 0.2105, 0.0192), (0.0158, 0.620, 0.0050), blk, 0.0004, 1)]
prof = [(-0.0078, 0.0200), (-0.0106, 0.0228), (-0.0106, 0.0236), (-0.0084, 0.0258), (0.0084, 0.0258), (0.0106, 0.0236), (0.0106, 0.0228), (0.0078, 0.0200)]
y = -0.0972
while y < 0.516:
    rail.append(ext('t', prof, y, y+0.0050, blk, 0.00035, 1, axis='Y')); y += 0.0100
ST.append(join('rail', rail))
# ------------------------------------------------------------------ barrel + suppressor
brl = lathe('barrel', [(0.113, 0.0150), (0.150, 0.0150), (0.190, 0.0122), (0.660, 0.0108), (0.6612, 0.0128), (0.682, 0.0128), (0.683, 0.0118), (0.70, 0.0118)], bar, seg=64)
fl = [cylp('t', (math.sin(a)*0.0155, 0.235, math.cos(a)*0.0155), (math.sin(a)*0.0140, 0.640, math.cos(a)*0.0140), 0.0042, bar, seg=16) for a in [i*PI/3 for i in range(6)]]
cut(brl, join('fl', fl)); ST.append(brl)
sp = [(0.6835, 0.0150), (0.6845, 0.0180), (0.701, 0.0180), (0.7020, 0.0172), (0.7045, 0.0172), (0.7060, 0.0218), (0.7075, 0.0226), (0.886, 0.0226), (0.8875, 0.0218), (0.8885, 0.0205), (0.8895, 0.0205), (0.8905, 0.0220), (0.902, 0.0214), (0.9035, 0.0200), (0.9035, 0.0070), (0.8980, 0.0052), (0.870, 0.0052)]
ST.append(lathe('supp', sp, sup, seg=96, knurl=[(0.6845, 0.701, 0.0008)]))
for i in range(4): ST.append(lathe('band', [(0.735+i*0.034, 0.0226), (0.7354+i*0.034, 0.02305), (0.7384+i*0.034, 0.02305), (0.7388+i*0.034, 0.0226)], sup, seg=96, close=False))
# ------------------------------------------------------------------ scope
Z = 0.0720
prof = [(-0.128, 0.0190), (-0.1378, 0.0190), (-0.1392, 0.0200), (-0.1392, 0.0216), (-0.1378, 0.0228), (-0.1255, 0.0229), (-0.1247, 0.0222), (-0.1230, 0.0222), (-0.1222, 0.0229), (-0.0990, 0.0229), (-0.0980, 0.0222), (-0.0850, 0.0216), (-0.0838, 0.0202), (-0.0805, 0.0196)]
ST.append(lathe('ocular', prof, scp, (0, Z), seg=112, close=False))
ST.append(lathe('ocring', [(-0.1378, 0.0229), (-0.1374, 0.0236), (-0.1264, 0.0236), (-0.1260, 0.0229)], rub, (0, Z), seg=240, knurl=[(-0.1376, -0.1262, 0.0005)], close=False))
ST.append(lathe('octube', [(-0.128, 0.0190), (-0.124, 0.0186), (-0.100, 0.0150), (-0.099, 0.0001)], scp, (0, Z), seg=48, close=False))
tb = [(-0.0560, 0.0196), (-0.0550, 0.0184), (-0.0460, 0.0171), (0.125, 0.0171), (0.150, 0.0205), (0.172, 0.0292), (0.178, 0.0304), (0.222, 0.0306), (0.2228, 0.0300), (0.2244, 0.0300), (0.2252, 0.0308), (0.268, 0.0308), (0.2692, 0.0300), (0.2692, 0.0290), (0.2670, 0.0282), (0.225, 0.0280)]
ST.append(lathe('tube', tb, scp, (0, Z), seg=112, close=False))
for a in (0.262, 0.2645): ST.append(lathe('objr', [(a, 0.0308), (a+0.0003, 0.0311), (a+0.0012, 0.0311), (a+0.0015, 0.0308)], scp, (0, Z), seg=112, close=False))
hs = [(0.0225, 0.0171), (0.0240, 0.0205), (0.0275, 0.0216), (0.0685, 0.0216), (0.0720, 0.0205), (0.0735, 0.0171)]
ST.append(lathe('turrethouse', hs, scp, (0, Z), seg=96))
hb = box('hb', (0, 0.048, Z), (0.0440, 0.0345, 0.0440), scp, 0.0050, 4); ST.append(hb)
# turret bases
ST.append(lathe('tb1', [(0.020, 0.0168), (0.0245, 0.0168), (0.0254, 0.0160)], scp, (0, 0.048), 'Z', 72, y0=Z))
ST.append(lathe('tb2', [(0.020, 0.0145), (0.0245, 0.0145), (0.0254, 0.0138)], scp, (0.048, Z), 'X', 72))
ST.append(lathe('tb3', [(-0.020, 0.0165), (-0.0250, 0.0165), (-0.0258, 0.0158)], scp, (0.048, Z), 'X', 72))
# rings and mount
for y in (-0.018, 0.100):
    r = lathe('ring', [(y-0.0105, 0.0172), (y-0.0105, 0.0212), (y-0.0097, 0.0220), (y+0.0097, 0.0220), (y+0.0105, 0.0212), (y+0.0105, 0.0172)], blk, (0, Z), seg=72)
    cut(r, cylp('t', (0, y-0.02, Z), (0, y+0.02, Z), 0.0170, blk, seg=72)); ST.append(r)
    for s in (-1, 1):
        ear = box('ear', (s*0.0238, y, Z), (0.0085, 0.0205, 0.0135), blk, 0.0012, 2); cut(ear, box('t', (s*0.024, y, Z), (0.02, 0.03, 0.0008), blk)); ST.append(ear)
        for yy in (-0.0055, 0.0055): ST.append(screw((s*0.0244, y+yy, Z+0.0060), (0, 0, 1), 0.0024, stl))
    ped = ext('ped', [(-0.0152, 0.0262), (-0.0165, 0.040), (-0.0130, Z-0.0178), (0.0130, Z-0.0178), (0.0165, 0.040), (0.0152, 0.0262)], y-0.0102, y+0.0102, blk, 0.0012, 2, axis='Y'); ST.append(ped)
mb = ext('mbase', [(-0.0118, 0.0222), (-0.0155, 0.0252), (-0.0155, 0.0372), (-0.0125, 0.0398), (0.0125, 0.0398), (0.0155, 0.0372), (0.0155, 0.0252), (0.0118, 0.0222)], -0.0300, 0.1120, blk, 0.0010, 2, axis='Y')
cut(mb, *[box('t', (0, yy, 0.031), (0.05, 0.022, 0.0082), blk, 0.0032, 3) for yy in (0.0145, 0.041, 0.0675)]); ST.append(mb)
for y in (-0.010, 0.092):
    ST.append(cylp('nut', (0.0150, y, 0.0285), (0.0212, y, 0.0285), 0.0060, stl, seg=6, bevel=0.0005)); ST.append(cylp('nut2', (0.0150, y, 0.0285), (0.0168, y, 0.0285), 0.0072, blk, bevel=0.0003))
# bubble level
ST.append(box('lvl', (-0.0275, -0.018, Z-0.001), (0.011, 0.010, 0.009), blk, 0.0014, 3))
# bipod mount
BP = Vector((0, 0.462, -0.0395))
ST.append(box('bpm', (0, BP.y, -0.0325), (0.030, 0.044, 0.0110), blk, 0.0018, 3)); ST.append(cylp('bpc', (0, BP.y, -0.036), (0, BP.y, -0.046), 0.0125, blk, bevel=0.001))
ST.append(box('bpy', (0, BP.y, -0.0465), (0.058, 0.0175, 0.0125), blk, 0.0024, 3))
ST.append(lathe('bpk', [(-0.0345, 0.0070), (-0.0350, 0.0078), (-0.0270, 0.0078), (-0.0265, 0.0070)], blk, (BP.y, -0.0325), 'X', 48, [(-0.0350, -0.0270, 0.0006)]))
static = join('rifle', ST)

# ------------------------------------------------------------------ moving parts
MV = []
BO = []
b = lathe('bolt', [(-0.082, 0.0098), (-0.0815, 0.0101), (0.078, 0.0101), (0.0785, 0.0085), (0.090, 0.0085), (0.0905, 0.0075)], stl, seg=48)
fl = [cylp('t', (math.sin(a)*0.0128, -0.062, math.cos(a)*0.0128), (math.sin(a)*0.0128, 0.062, math.cos(a)*0.0128), 0.0042, stl, seg=14) for a in [i*PI/3+0.3 for i in range(6)]]
cut(b, join('fl', fl)); BO.append(b)
BO.append(lathe('shroud', [(-0.1235, 0.0075), (-0.1225, 0.0092), (-0.1120, 0.0118), (-0.0935, 0.0124), (-0.0920, 0.0118)], blk, seg=48))
BO.append(lathe('pin', [(-0.1275, 0.0020), (-0.1270, 0.0032), (-0.1230, 0.0034)], stl, seg=24))
BO.append(lathe('collar', [(-0.0922, 0.0118), (-0.0915, 0.0126), (-0.0790, 0.0126), (-0.0782, 0.0118)], stl, seg=48))
A = Vector((0.0095, -0.0855, -0.0035)); B = Vector((0.0440, -0.0905, -0.0250)); D = (B-A).normalized()
BO.append(cylp('arm', A, B, 0.0056, stl, 0.0046, 24)); E1 = B + D*0.0335
def knob(a, d, prof, mat, seg=48, kn=0.0005):
    q = d.to_track_quat('Z', 'Y').to_matrix().to_4x4(); o = lathe('knob', prof, mat, (0, 0), 'Z', seg, [(0.006, 0.026, kn)]); o.data.transform(Matrix.Translation(a) @ q); return o
BO.append(knob(B-D*0.004, D, [(0.0, 0.0050), (0.002, 0.0068), (0.0055, 0.0088), (0.006, 0.0094), (0.012, 0.0104), (0.018, 0.0110), (0.026, 0.0112), (0.0265, 0.0106), (0.0290, 0.0100), (0.0320, 0.0072), (0.0330, 0.0030)], blk))
bolt = join('bolt', BO, (0, 0, 0)); MV.append(bolt)
KNOB = B + D*0.014
# magazine
MG = [ext('mag', [(-0.0005, -0.018), (0.0795, -0.018), (0.0795, -0.090), (0.0775, -0.1235), (-0.0045, -0.1160), (-0.0015, -0.085)], -0.0122, 0.0122, pol, 0.0020, 3)]
for s in (-1, 1):
    for i in range(4): cut(MG[0], box('t', (s*0.0132, 0.016+i*0.0150, -0.091), (0.0030, 0.0062, 0.036), pol, 0.0010, 2))
MG.append(ext('magp', [(-0.0075, -0.1145), (0.0815, -0.1225), (0.0830, -0.1300), (-0.0080, -0.1225)], -0.0148, 0.0148, rub, 0.0022, 3))
MG.append(cylp('mc', (0, 0.006, -0.0150), (0, 0.056, -0.0150), 0.0058, brs, seg=20)); MG.append(cylp('mb', (0, 0.056, -0.0150), (0, 0.076, -0.0150), 0.0038, cop, 0.0008, seg=20))
mag = join('mag', MG, (0, 0.038, -0.060)); MV.append(mag)
# trigger
tr = ext('trigger', bez((-0.0510, -0.036), (-0.0475, -0.050), (-0.0390, -0.0625), 8) + [(-0.0412, -0.0640)] + bez((-0.0480, -0.0555), (-0.0560, -0.048), (-0.0580, -0.036), 8), -0.0036, 0.0036, stl, 0.0011, 2, 40)
MV.append(join('trigger', [tr], (0, -0.054, -0.036)))
# scope controls
TE = [lathe('te', [(0.0260, 0.0150), (0.0264, 0.0158), (0.0330, 0.0158), (0.0336, 0.0152), (0.0340, 0.0152), (0.0346, 0.0160), (0.0470, 0.0160), (0.0482, 0.0150), (0.0484, 0.0100), (0.0476, 0.0096), (0.0476, 0.0002)], scp, (0, 0.048), 'Z', 128, [(0.0346, 0.0470, 0.0008)], y0=Z)]
MV.append(join('turret_elev', TE, (0, 0.048, Z)))
TW = [lathe('tw', [(0.0260, 0.0128), (0.0264, 0.0135), (0.0312, 0.0135), (0.0318, 0.0130), (0.0322, 0.0130), (0.0328, 0.0137), (0.0410, 0.0137), (0.0420, 0.0128), (0.0421, 0.0002)], scp, (0.048, Z), 'X', 112, [(0.0328, 0.0410, 0.0008)])]
MV.append(join('turret_wind', TW, (0, 0.048, Z)))
TP = [lathe('tp', [(-0.0262, 0.0146), (-0.0266, 0.0155), (-0.0310, 0.0155), (-0.0316, 0.0148), (-0.0320, 0.0148), (-0.0326, 0.0157), (-0.0405, 0.0157), (-0.0416, 0.0146), (-0.0417, 0.0002)], scp, (0.048, Z), 'X', 112, [(-0.0405, -0.0326, 0.0008)])]
MV.append(join('turret_focus', TP, (0, 0.048, Z)))
MR = [lathe('mr', [(-0.0805, 0.0196), (-0.0800, 0.0214), (-0.0790, 0.0220), (-0.0715, 0.0220), (-0.0708, 0.0216), (-0.0700, 0.0220), (-0.0578, 0.0220), (-0.0568, 0.0212), (-0.0560, 0.0196)], scp, (0, Z), seg=128, knurl=[(-0.0700, -0.0578, 0.0008)], close=False),
      box('lever', (-0.0165, -0.0640, Z+0.0200), (0.0062, 0.0085, 0.0150), scp, 0.0018, 3, Matrix.Rotation(-0.69, 3, 'Y'))]
MV.append(join('mag_ring', MR, (0, -0.064, Z)))
# bipod legs, modelled deployed (straight down); pivot at the yoke
for s, n in ((-1, 'leg_l'), (1, 'leg_r')):
    p = Vector((s*0.0325, BP.y, -0.0470)); L = [cylp('l', p+Vector((0, 0, 0.004)), p-Vector((0, 0, 0.118)), 0.0076, blk, bevel=0.0008), cylp('l', p+Vector((-0.007*s, 0, 0)), p+Vector((0.007*s, 0, 0)), 0.0098, blk, bevel=0.001),
        lathe('l', [(-0.124, 0.0088), (-0.123, 0.0096), (-0.108, 0.0096), (-0.107, 0.0088)], blk, (p.x, p.y), 'Z', 48, [(-0.1235, -0.1075, 0.0007)], y0=p.z), cylp('l', p-Vector((0, 0, 0.118)), p-Vector((0, 0, 0.196)), 0.0054, stl),
        lathe('l', [(-0.216, 0.0060), (-0.213, 0.0095), (-0.205, 0.0105), (-0.196, 0.0092), (-0.190, 0.0066)], rub, (p.x, p.y), 'Z', 32, y0=p.z)]
    for i in range(4): L.append(lathe('l', [(-0.130-i*0.014, 0.0054), (-0.1304-i*0.014, 0.0048), (-0.1330-i*0.014, 0.0048), (-0.1334-i*0.014, 0.0054)], stl, (p.x, p.y), 'Z', 24, y0=p.z))
    MV.append(join(n, L, p))
# cartridge parts, centred on their own origin, along +Y
casep = [(-0.0340, 0.0040), (-0.0340, 0.0058), (-0.0337, 0.0061), (-0.0326, 0.0061), (-0.0323, 0.0053), (-0.0316, 0.0052), (-0.0306, 0.0060), (0.0140, 0.0058), (0.0195, 0.0044), (0.0265, 0.0043), (0.0265, 0.0037), (0.0140, 0.0037)]
MV.append(join('casing', [lathe('casing', casep, brs, seg=32)], (0, 0, 0)))
MV.append(join('cartridge', [lathe('c1', casep, brs, seg=32), lathe('c2', [(0.0262, 0.0039), (0.034, 0.0039), (0.043, 0.0031), (0.050, 0.0018), (0.0535, 0.0006)], cop, seg=32)], (0, 0, 0)))
allo = [static] + MV
for o in allo:
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38))
    m = o.modifiers.new('tri', 'TRIANGULATE'); m.keep_custom_normals = True
    m = o.modifiers.new('wn', 'WEIGHTED_NORMAL'); m.keep_sharp = True; m.weight = 60
    apply(o)
    print(o.name, len(o.data.polygons))
print('KNOB', KNOB)
# ------------------------------------------------------------------ UV
bpy.ops.object.select_all(action='DESELECT')
for o in allo: o.data.uv_layers.new(name='UVMap'); o.select_set(True)
bpy.context.view_layer.objects.active = static
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0008, area_weight=0.2, correct_aspect=False, scale_to_bounds=False)
bpy.ops.object.mode_set(mode='OBJECT')
for o in allo:
    uv = o.data.uv_layers['UVMap'].data; den = o.data.attributes['den'].data
    for p in o.data.polygons:
        for li in p.loop_indices: uv[li].uv = uv[li].uv * den[p.index].value
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=0.0008)
bpy.ops.object.mode_set(mode='OBJECT')
for o in allo: o.data.attributes.remove(o.data.attributes['den'])
# ------------------------------------------------------------------ bake
S.render.engine = 'CYCLES'
try:
    pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices()
    for d in pr.devices: d.use = True
    S.cycles.device = 'GPU'
except Exception as e: print('cpu', e)
S.cycles.samples = 8; S.cycles.use_denoising = False
S.render.bake.margin = 6; S.render.bake.use_clear = False
def bake(kind, name, fill, noncolor):
    img = bpy.data.images.new(name, RES, RES, alpha=False, float_buffer=False); img.generated_color = (*fill, 1)
    if noncolor: img.colorspace_settings.name = 'Non-Color'
    for M in MATS.values():
        L = M['m'].node_tree.links; M['img'].image = img
        if kind == 'N': L.new(M['bs'].outputs[0], M['out'].inputs[0])
        else: L.new(M[kind], M['em'].inputs[0]); L.new(M['em'].outputs[0], M['out'].inputs[0])
    for grp, hide in (([static], []), (MV, [static])):
        for o in allo: o.hide_render = o in hide
        # moving parts are baked one at a time so they do not darken each other
        for o in grp:
            for q in MV: q.hide_render = (grp is MV and q is not o) or q.name in ('casing', 'cartridge') and q is not o
            bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
            bpy.ops.object.bake(type='NORMAL' if kind == 'N' else 'EMIT')
    for o in allo: o.hide_render = False
    p = os.path.join(OUT, name+'.png'); img.filepath_raw = p; img.file_format = 'PNG'; img.save(); print('baked', name, flush=True); return img
os.makedirs(OUT, exist_ok=True)
bake('c', 'rifle_color', (0.05, 0.05, 0.05), False); bake('orm', 'rifle_orm', (1, 0.5, 0.5), True); bake('N', 'rifle_normal', (0.5, 0.5, 1), True)
# ------------------------------------------------------------------ export
em = bpy.data.materials.new('rifle')
for o in allo: o.data.materials.clear(); o.data.materials.append(em); [setattr(p, 'material_index', 0) for p in o.data.polygons]
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'rifle_raw.glb'), export_format='GLB', export_apply=False, export_tangents=True, export_animations=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'rifle.blend'))
