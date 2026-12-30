"""Modelling helpers: smooth implicit bodies meshed with OpenVDB, cut with exact booleans, shaded with analytic normals.
   Game axes are used throughout (x left, y up, z forward, metres) and exported unchanged."""
import bpy, bmesh, math, numpy as np, openvdb as vdb
from mathutils import Vector, Matrix, Euler

bpy.ops.wm.read_factory_settings(use_empty=True)
import faulthandler; faulthandler.dump_traceback_later(int(__import__("os").environ.get("DUMP", "600")), repeat=True)
import time, collections; T0 = time.time(); TM = collections.Counter(); TN = collections.Counter()
def timed(f):
    def g(*a, **k):
        t = time.time(); r = f(*a, **k); TM[f.__name__] += time.time() - t; TN[f.__name__] += 1; return r
    return g
def stamp(m): print(f'[{time.time() - T0:6.1f}s] {m} ' + ' '.join(f'{k}:{v:.1f}/{TN[k]}' for k, v in TM.most_common(6)), flush=True)
SC = bpy.context.scene
MATS = {}
def mat(name):
    if name not in MATS: MATS[name] = bpy.data.materials.new(name)
    return MATS[name]

# ---------------------------------------------------------------- maths
def smax(a, b, k): h = np.maximum(k - np.abs(a - b), 0) / k; return np.maximum(a, b) + h * h * k * 0.25
def smin(a, b, k): return -smax(-a, -b, k)
def curve(pts, sigma=0.08):
    """Piecewise linear curve through (t, v), blurred with a Gaussian of `sigma`; linear outside."""
    pts = sorted(pts); t = np.array([p[0] for p in pts]); v = np.array([p[1] for p in pts], float)
    lo, hi = t[0] - 1.2, t[-1] + 1.2; T = np.linspace(lo, hi, 4000); Y = np.interp(T, t, v)
    s0 = (v[1] - v[0]) / (t[1] - t[0]); s1 = (v[-1] - v[-2]) / (t[-1] - t[-2])
    Y = np.where(T < t[0], v[0] + s0 * (T - t[0]), Y); Y = np.where(T > t[-1], v[-1] + s1 * (T - t[-1]), Y)
    if sigma > 0:
        d = T[1] - T[0]; n = int(3 * sigma / d) + 1; k = np.exp(-0.5 * (np.arange(-n, n + 1) * d / sigma) ** 2); k /= k.sum()
        Y = np.convolve(np.pad(Y, n, mode='reflect', reflect_type='odd'), k, 'valid')
    lo, inv, n = T[0], 1 / (T[1] - T[0]), len(T) - 2
    def f(q):
        u = (np.asarray(q, float) - lo) * inv; i = np.clip(u.astype(np.int32) if u.ndim else int(u), 0, n); a = Y[i]; return a + (Y[i + 1] - a) * np.clip(u - i, 0, 1)
    return f
def slope(f, q, e=0.01): return (f(q + e) - f(q - e)) / (2 * e)
def grad(F, P, e=1.5e-3):
    g = np.empty_like(P)
    for i in range(3):
        d = np.zeros(3); d[i] = e; g[:, i] = (F(P + d) - F(P - d)) / (2 * e)
    n = np.linalg.norm(g, axis=1, keepdims=True); return g / np.maximum(n, 1e-9), n[:, 0]
def project(F, P, off=0.0, it=5):
    for _ in range(it):
        g, n = grad(F, P); P = P - g * np.clip(((F(P) - off) / np.maximum(n, 0.3))[:, None], -0.03, 0.03)
    return P

# ---------------------------------------------------------------- objects
def obj(name, me):
    o = bpy.data.objects.new(name, me); SC.collection.objects.link(o); return o
def from_bm(bm, name, m=None):
    me = bpy.data.meshes.new(name); bm.normal_update(); bm.to_mesh(me); bm.free(); o = obj(name, me)
    if m: me.materials.append(mat(m))
    return o
def raw(verts, faces, m, name='raw'):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(f) for f in faces]); me.update(); me.materials.append(mat(m)); return obj(name, me)
@timed
def rm(*os):
    for o in os:
        if o is not None: me = o.data; bpy.data.objects.remove(o); (bpy.data.meshes.remove(me) if me and me.users == 0 else None)
@timed
def dup(o): n = obj(o.name, o.data.copy()); return n
def applymods(o):
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); old = o.data; o.modifiers.clear(); o.data = me
    if old.users == 0: bpy.data.meshes.remove(old)
    return o
@timed
def boolean(o, tool, op='DIFFERENCE', keep=False):
    n0 = len(o.data.polygons)
    md = o.modifiers.new('b', 'BOOLEAN'); md.operation = op; md.object = tool; md.solver = 'MANIFOLD'; md.material_mode = 'TRANSFER'
    back = o.data.copy(); applymods(o)
    if len(o.data.polygons) == 0 and op == 'DIFFERENCE' and n0:
        print('manifold failed, exact:', o.name, tool.name); o.data = back; md = o.modifiers.new('b', 'BOOLEAN'); md.operation = op; md.object = tool; md.solver = 'EXACT'; md.material_mode = 'TRANSFER'; applymods(o)
    if not keep: rm(tool)
    return o
def cut(o, *tools):
    for t in tools: boolean(o, t)
    return o
def inter(o, tool, keep=False): return boolean(o, tool, 'INTERSECT', keep)
@timed
def join(objs, name):
    """Merge into one mesh object with shared material slots."""
    bm = bmesh.new(); names = []
    for o in objs:
        slots = [s.name for s in o.data.materials]; before = len(bm.faces); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
        M = o.matrix_world
        idx = {}
        for i, s in enumerate(slots):
            if s not in names: names.append(s)
            idx[i] = names.index(s)
        for f in bm.faces[before:]: f.material_index = idx.get(f.material_index, 0)
    r = from_bm(bm, name)
    for n in names: r.data.materials.append(mat(n))
    rm(*objs); return r

# ---------------------------------------------------------------- implicit meshing
class Field:
    def __init__(s, F, lo, hi, h):
        s.F = F; s.lo = np.array(lo, float); s.h = h; n = np.ceil((np.array(hi) - s.lo) / h).astype(int) + 1
        g = np.stack(np.meshgrid(*[s.lo[i] + np.arange(n[i]) * h for i in range(3)], indexing='ij'), -1).reshape(-1, 3)
        s.a = np.clip(F(g), -.2, 4 * h).reshape(n).astype(np.float32)
    @timed
    def mesh(s, off=0.0, m='paint', keep=1.0, name='S', it=3):
        G = vdb.FloatGrid(4 * s.h); G.copyFromArray(s.a); P, Q = G.convertToQuads(isovalue=off)
        P = project(s.F, P.astype(float) * s.h + s.lo, off, it); Q = Q.astype(int)
        a, b, c = P[Q[:, 0]], P[Q[:, 1]], P[Q[:, 2]]
        if (np.cross(b - a, c - a) * (a - P.mean(0))).sum() < 0: Q = Q[:, ::-1]
        bm = bmesh.new(); vs = [bm.verts.new(p) for p in P]
        for q in Q:
            try: bm.faces.new([vs[i] for i in q])
            except ValueError: pass
        bmesh.ops.triangulate(bm, faces=bm.faces[:]); o = from_bm(bm, name, m)
        if keep < 1:
            d = o.modifiers.new('d', 'DECIMATE'); d.ratio = keep; d.use_symmetry = False; applymods(o)
            co = np.empty(len(o.data.vertices) * 3); o.data.vertices.foreach_get('co', co); co = project(s.F, co.reshape(-1, 3), off, max(1, it - 1)); o.data.vertices.foreach_set('co', co.ravel()); o.data.update()
        return o
def ray(F, axis, p, a, b, off=0.0):
    """First surface point along an axis from coordinate a (outside) to b. p = the point with the axis value ignored."""
    t = np.linspace(a, b, 400); P = np.repeat(np.array(p, float)[None], 400, 0); P[:, axis] = t; v = F(P) - off; i = int(np.argmax(v < 0))
    if i == 0: return P[-1]
    P[0, axis] = t[i - 1] + (t[i] - t[i - 1]) * v[i - 1] / (v[i - 1] - v[i]); return P[0].copy()

# ---------------------------------------------------------------- cutters
AX = {'x': lambda u, v, w: (w, v, u), 'z': lambda u, v, w: (u, v, w), 'y': lambda u, v, w: (u, w, v)}  # x: (z, y), z: (x, y), y: (x, z)
def rnd(pts, r, seg=5):
    out = []; n = len(pts); R = r if hasattr(r, '__len__') else [r] * n
    for i in range(n):
        p = np.array(pts[i], float); a = np.array(pts[i - 1], float) - p; b = np.array(pts[(i + 1) % n], float) - p; la, lb = np.linalg.norm(a), np.linalg.norm(b); a /= la; b /= lb
        c = np.clip(a @ b, -1, 1); ang = math.acos(c)
        if R[i] <= 0 or ang > 3.05: out.append(tuple(p)); continue
        d = min(R[i] / math.tan(ang / 2), la * 0.48, lb * 0.48)
        for k in range(seg + 1):
            t = k / seg; out.append(tuple((1 - t) ** 2 * (p + a * d) + 2 * t * (1 - t) * p + t * t * (p + b * d)))
    return out
@timed
def prism(axis, pts, a, b, m='black'):
    if a > b: a, b = b, a
    bm = bmesh.new(); f = AX[axis]; lo = [bm.verts.new(f(u, v, a)) for u, v in pts]; hi = [bm.verts.new(f(u, v, b)) for u, v in pts]; n = len(pts)
    bm.faces.new(lo); bm.faces.new(hi)
    for i in range(n): bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:]); bmesh.ops.triangulate(bm, faces=[x for x in bm.faces if len(x.verts) > 4]); return from_bm(bm, 'cutter', m)
def mirror(pts): return [(-u, v) for u, v in pts][::-1]
def grow(pts, d):
    """Offset a closed polygon outwards."""
    P = np.array(pts, float); n = len(P); area = 0.5 * sum(P[i - 1][0] * P[i][1] - P[i][0] * P[i - 1][1] for i in range(n)); s = 1 if area > 0 else -1; out = []
    for i in range(n):
        a = P[i] - P[i - 1]; b = P[(i + 1) % n] - P[i]; a /= max(np.linalg.norm(a), 1e-9); b /= max(np.linalg.norm(b), 1e-9); na = np.array([a[1], -a[0]]) * s; nb = np.array([b[1], -b[0]]) * s
        q = na + nb; l = np.linalg.norm(q); q = q / l if l > 1e-6 else na; out.append(tuple(P[i] + q * d / max(0.5, q @ na)))
    return out
@timed
def ribbon(axis, pts, w, a, b, closed=False, m='black'):
    P = np.array(pts, float); n = len(P); L, Rr = [], []
    for i in range(n):
        p = P[i - 1] if (i or closed) else P[i]; q = P[(i + 1) % n] if (i < n - 1 or closed) else P[i]; d = q - p; d /= np.linalg.norm(d); nn = np.array([-d[1], d[0]]) * w / 2; L.append(P[i] + nn); Rr.append(P[i] - nn)
    bm = bmesh.new(); f = AX[axis]; v = [[bm.verts.new(f(*q[i], h)) for i in range(n)] for q in (L, Rr) for h in (a, b)]; la, lb, ra, rb = v
    for i in range(n if closed else n - 1):
        j = (i + 1) % n
        for q in ((la[i], la[j], lb[j], lb[i]), (ra[j], ra[i], rb[i], rb[j]), (la[j], la[i], ra[i], ra[j]), (lb[i], lb[j], rb[j], rb[i])): bm.faces.new(q)
    if not closed:
        for i in (0, n - 1): bm.faces.new((la[i], lb[i], rb[i], ra[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:]); return from_bm(bm, 'ribbon', m)
def cylinder(axis, u, v, r, a, b, m='black', seg=64):
    return prism(axis, [(u + r * math.cos(i / seg * 2 * math.pi), v + r * math.sin(i / seg * 2 * math.pi)) for i in range(seg)], a, b, m)

# ---------------------------------------------------------------- solids
def rbox(c, size, r=0.02, m='black', rot=(0, 0, 0), seg=2, taper=None):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
        if taper and v.co.y > 0: v.co.x *= taper[0]; v.co.z *= taper[1]
    if r > 0: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(r, min(size) * 0.49), segments=seg, profile=0.6, affect='EDGES', clamp_overlap=True)
    bm.transform(Matrix.Translation(c) @ Euler(rot).to_matrix().to_4x4()); return from_bm(bm, 'rbox', m)
def cyl(c, r, h, axis='y', m='black', seg=24, r2=None, bevel=0.0):
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    if bevel: bmesh.ops.bevel(bm, geom=[e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-6], offset=bevel, segments=2, affect='EDGES', profile=0.6)
    R = {'y': Euler((-math.pi / 2, 0, 0)), 'x': Euler((0, math.pi / 2, 0)), 'z': Euler((0, 0, 0))}[axis]; bm.transform(Matrix.Translation(c) @ R.to_matrix().to_4x4()); return from_bm(bm, 'cyl', m)
def ellipsoid(c, r, m='black', p=2.0, u=24, v=14, rot=(0, 0, 0)):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=1); R = Euler(rot).to_matrix()
    for x in bm.verts:
        q = x.co; l = (abs(q.x) ** p + abs(q.y) ** p + abs(q.z) ** p) ** (1 / p); q = q / l; x.co = R @ Vector((q.x * r[0], q.y * r[1], q.z * r[2])) + Vector(c)
    return from_bm(bm, 'ell', m)
@timed
def tube(path, r, m='black', seg=8, ry=None, closed=False, up=(0, 1, 0), caps=True):
    P = np.array(path, float); n = len(P); rings = []; ry = r if ry is None else ry
    for i in range(n):
        a = P[i - 1] if (i or closed) else P[i]; b = P[(i + 1) % n] if (i < n - 1 or closed) else P[i]; t = b - a; t /= max(np.linalg.norm(t), 1e-9); u = np.array(up, float); s = np.cross(u, t)
        if np.linalg.norm(s) < 0.05: s = np.cross((0, 0, 1), t)
        s /= np.linalg.norm(s); w = np.cross(t, s); rr = r[i] if hasattr(r, '__len__') else r; q = ry[i] if hasattr(ry, '__len__') else ry
        rings.append([P[i] + s * rr * math.cos(k / seg * 2 * math.pi) + w * q * math.sin(k / seg * 2 * math.pi) for k in range(seg)])
    V = [p for g in rings for p in g]; F = []
    for i in range(n if closed else n - 1):
        j = (i + 1) % n; F += [(i * seg + k, i * seg + (k + 1) % seg, j * seg + (k + 1) % seg, j * seg + k) for k in range(seg)]
    if not closed and caps: F += [tuple(range(seg))[::-1], tuple((n - 1) * seg + k for k in range(seg))]
    return raw(V, F, m, 'tube')
def lathe(profile, m, seg=64, axis='x', c=(0, 0, 0), radial=None):
    """profile: (axial, radius). radial(k, i) may offset the radius per segment."""
    V, F = [], []; n = len(profile)
    for k in range(seg):
        a = k / seg * 2 * math.pi
        for i, (h, r) in enumerate(profile):
            if radial: r = r + radial(k, i)
            y, z = math.cos(a) * r, math.sin(a) * r; V.append((c[0] + h, c[1] + y, c[2] + z) if axis == 'x' else (c[0] + z, c[1] + h, c[2] + y))
    for k in range(seg):
        j = (k + 1) % seg; F += [(j * n + i, j * n + i + 1, k * n + i + 1, k * n + i) for i in range(n - 1)]
    return raw(V, F, m, 'lathe')

# ---------------------------------------------------------------- finishing
@timed
def shade(o, F=None, offs=(0.0,), angle=42):
    """Split normals: analytic on the implicit surface, area weighted within `angle` elsewhere."""
    me = o.data; bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-5); bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges[:]); bmesh.ops.triangulate(bm, faces=bm.faces[:]); bm.normal_update()
    c = math.cos(math.radians(angle)); bm.to_mesh(me); bm.verts.ensure_lookup_table(); fn = {f.index: (f.normal.copy(), f.calc_area()) for f in bm.faces}; N = []
    bm.faces.ensure_lookup_table(); co = np.array([v.co[:] for v in bm.verts]); G = None
    if F is not None and len(co):
        d = F(co); hit = np.zeros(len(co), bool)
        for q in offs: hit |= np.abs(d - q) < 1.2e-3
        G = grad(F, co)[0]; Vg = [Vector(g) for g in G]
    for f in bm.faces:
        nf = f.normal
        for l in f.loops:
            v = l.vert
            if G is not None and hit[v.index] and nf.dot(Vg[v.index]) > 0.72: N.append(Vg[v.index][:]); continue
            s = Vector((0, 0, 0))
            for g in v.link_faces:
                n, a = fn[g.index]
                if n.dot(nf) >= c: s += n * a
            N.append((s.normalized() if s.length > 1e-12 else nf)[:])
    bm.free(); me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); me.normals_split_custom_set(N); return o
def paint_below(o, y, m='black', only='paint', test=None):
    """Split along a horizontal plane and give the lower faces another material."""
    bm = bmesh.new(); bm.from_mesh(o.data); names = [s.name for s in o.data.materials]
    if only not in names: bm.free(); return o
    if m not in names: o.data.materials.append(mat(m)); names.append(m)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, y, 0), plane_no=(0, 1, 0)); a, b = names.index(only), names.index(m)
    for f in bm.faces:
        if f.material_index == a and f.calc_center_median().y < y and (test is None or test(f.calc_center_median())): f.material_index = b
    bm.to_mesh(o.data); bm.free(); return o
def remat(o, fn):
    names = [s.name for s in o.data.materials]
    for p in o.data.polygons:
        n = fn(names[p.material_index], p.center, p.normal)
        if n:
            if n not in names: o.data.materials.append(mat(n)); names.append(n)
            p.material_index = names.index(n)
    return o
@timed
def keep_faces(o, fn):
    bm = bmesh.new(); bm.from_mesh(o.data); names = [s.name for s in o.data.materials]; bmesh.ops.delete(bm, geom=[f for f in bm.faces if not fn(names[f.material_index], f.calc_center_median(), f.normal)], context='FACES'); bm.to_mesh(o.data); bm.free(); return o
def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
def move_origin(o, p):
    o.data.transform(Matrix.Translation(-Vector(p))); o.location = p
def empty(name, p, parent=None):
    e = bpy.data.objects.new(name, None); SC.collection.objects.link(e); e.location = p; e.parent = parent; return e
def decimated(objs, target, name):
    o = join([dup(x) for x in objs], name); t = tris(o)
    if t > target: d = o.modifiers.new('d', 'DECIMATE'); d.ratio = target / t; applymods(o)
    return shade(o, None, angle=50)
def export(path):
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=False, export_apply=False, export_normals=True, export_texcoords=True, export_materials='EXPORT', export_animations=False, export_cameras=False, export_lights=False)
