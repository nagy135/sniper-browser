"""Builds the anatomy that the replay shows inside a body. Run it through tools/anatomy/build.sh.

BodyParts3D gives the skeleton, organs and vessels, the HRA reference body the lungs. Everything is written in metres with
y up, the front at +z and the body's left at +x. A node is one part: `kind` says how it is drawn and breaks, `seg` which
piece of the body it moves with. COLOR_0 is the tissue's colour and, in alpha, how open to the light it lies."""
import bpy, bmesh, json, math, os, re, struct, sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

BP, HRA, OUT = sys.argv[sys.argv.index('--') + 1:][:3]
PREVIEW = os.environ.get('PREVIEW')
NAMES = {}
for f in sorted(os.listdir(BP)):
    if not f.endswith('.obj'): continue
    with open(f'{BP}/{f}', errors='replace') as h:
        for line in h:
            if line[0] != '#': break
            if 'English name' in line: NAMES[f[:-4]] = line.split(':', 1)[1].strip()

def srgb(h): return [((c / 255 + 0.055) / 1.055) ** 2.4 if c > 10 else c / 255 / 12.92 for c in ((h >> 16) & 255, (h >> 8) & 255, h & 255)]
BONE, CARTILAGE, DISC, TOOTH = 0xe6d8b8, 0xc9d3cf, 0xb9c3bd, 0xf2ead6
ARTERY, VEIN, PULM = 0xc2231f, 0x4a4f8f, 0x6f4a86
bpy.ops.wm.read_factory_settings(use_empty=True)
parts = {}   # node name: dict(seg, kind, label, pieces [(object, colour)], tris)

def load(fid):
    bpy.ops.wm.obj_import(filepath=f'{BP}/{fid}.obj', forward_axis='Y', up_axis='Z')
    o = bpy.context.selected_objects[0]; m = o.data
    co = np.empty(len(m.vertices) * 3, np.float32); m.vertices.foreach_get('co', co); co = co.reshape(-1, 3) / 1000
    m.vertices.foreach_set('co', co.ravel()); m.update()
    bm = bmesh.new(); bm.from_mesh(m); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(m); bm.free()
    return o

def find(pattern, skip=None):
    r = [f for f, n in NAMES.items() if re.fullmatch(pattern, n, re.I) and not (skip and f in skip)]
    # The same mesh is filed under two concepts now and then
    seen, out = set(), []
    for f in r:
        key = (NAMES[f], os.path.getsize(f'{BP}/{f}.obj') // 200)
        if key not in seen or re.search('artery|vein|ileum|jejunum|bronch', NAMES[f], re.I): out.append(f)
        seen.add(key)
    if not r: print('## MISSING', pattern)
    return out

def add(node, seg, kind, label, pattern, tris, colour, skip=None, remesh=0):
    ids = find(pattern, skip) if isinstance(pattern, str) else [f'FJ{i}' for i in pattern]
    p = parts.setdefault(node, dict(seg=seg, kind=kind, label=label, pieces=[]))
    objs = [load(f) for f in ids]
    if objs: p['pieces'].append((join(objs), colour, tris, remesh))

def join(objs):
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, selected_objects=objs, object=objs[0]):
        if len(objs) > 1: bpy.ops.object.join()
    return objs[0]

def modify(o, **mods):
    for kind, args in mods.items():
        m = o.modifiers.new(kind, kind.upper())
        for k, v in args.items(): setattr(m, k, v)
    deps = bpy.context.evaluated_depsgraph_get(); new = bpy.data.meshes.new_from_object(o.evaluated_get(deps))
    o.modifiers.clear(); o.data = new

def reduce(o, tris):
    o.data.calc_loop_triangles(); n = len(o.data.loop_triangles)
    if n > tris: modify(o, decimate=dict(ratio=tris / n, use_collapse_triangulate=True))

def verts(o):
    co = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', co); return co.reshape(-1, 3)

ROMAN = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth', 'Eleventh', 'Twelfth']
# --- Skeleton of the trunk
for i, n in enumerate(ROMAN):
    for s in ('Left', 'Right'): add(f'rib{i + 1}_{s[0]}', 'torso', 'bone', 'Rib', f'{s} {n} rib', 560 if i < 10 else 300, BONE)
    add(f't{i + 1}', 'torso', 'bone', 'Spine', f'{n} thoracic vertebra', 620, BONE)
    if i < 5: add(f'l{i + 1}', 'torso', 'bone', 'Spine', f'{n} lumbar vertebra', 700, BONE)
    if 2 <= i < 7: add(f'c{i + 1}', 'torso', 'bone', 'Neck vertebra', f'{n} cervical vertebra', 460, BONE)
    if i < 10:
        for s in ('Left', 'Right'): 
            if i < 7: add(f'cartilage_{s[0]}', 'torso', 'cartilage', 'Rib cartilage', f'{s} {n} costal cartilage', 110, CARTILAGE)
add('c1', 'torso', 'bone', 'Neck vertebra', 'Atlas', 500, BONE); add('c2', 'torso', 'bone', 'Neck vertebra', 'Axis', 500, BONE)
add('discs', 'torso', 'cartilage', 'Spine', 'Intervertebral disk.*', 2300, DISC)
add('sternum', 'torso', 'bone', 'Breastbone', 'Manubrium|Body of sternum|Xiphoid process', 1100, BONE)
add('sacrum', 'torso', 'bone', 'Sacrum', 'Sacrum', 1500, BONE)
for s in ('Left', 'Right'):
    k = s[0]
    add(f'pelvis_{k}', 'torso', 'bone', 'Pelvis', f'{s} hip bone', 1700, BONE)
    add(f'clavicle_{k}', 'torso', 'bone', 'Collarbone', f'{s} clavicle', 420, BONE)
    add(f'scapula_{k}', 'torso', 'bone', 'Shoulder blade', f'{s} scapula', 1500, BONE)
# --- Skull
add('skull', 'head', 'bone', 'Skull', 'Frontal bone|(Left|Right) parietal bone|Occipital bone', 9000, BONE)
add('skull', 'head', 'bone', 'Skull', '(Left|Right) (temporal|zygomatic|nasal|lacrimal|palatine) bone|(Left|Right) maxilla|(Left|Right) inferior nasal concha|Sphenoid bone|Vomer|Ethmoid', 5600, BONE)
add('skull', 'head', 'bone', 'Skull', '(Left|Right) upper .* tooth', 1700, TOOTH)
add('jaw', 'head', 'bone', 'Jaw', 'Mandible', 1700, BONE); add('jaw', 'head', 'bone', 'Jaw', '(Left|Right) lower .* tooth', 1500, TOOTH)
GYRI = dict(frontal=('(superior|middle|inferior) frontal gyrus|precentral gyrus|insula|cingulate gyrus', 0xc99a8b), parietal=('postcentral gyrus|superior parietal lobule|angular gyrus|supramarginal gyrus', 0xc8968a),
            temporal=('(superior|middle|inferior) temporal gyrus|fusiform gyrus|parahippocampal gyrus', 0xc79286), occipital=('occipital lobe', 0xc4918a))
for s in ('Left', 'Right'):
    for lobe, (r, c) in GYRI.items(): add(f'brain_{lobe}_{s[0]}', 'head', 'brain', 'Brain', f'{s} ({r})', dict(frontal=4600, parietal=3000, temporal=2200, occipital=1000)[lobe], c)
    add(f'brain_temporal_{s[0]}', 'head', 'brain', 'Brain', f'White matter of {s.lower()} cerebral hemisphere', 2400, 0xbd8a7e)
    add(f'eye_{s[0]}', 'head', 'organ', f'{s} eye', f'{s} sclera', 500, 0xe9e2d6); add(f'eye_{s[0]}', 'head', 'organ', f'{s} eye', f'{s} iris', 200, 0x4c5a55)
add('cerebellum', 'head', 'brain', 'Cerebellum', [1781, 1830], 3600, 0xb97f74); add('brainstem', 'head', 'brain', 'Brainstem', [1769, 1775, 1770, 1831, 1822, 1817], 1400, 0xd3b39c)
add('cord', 'torso', 'nerve', 'Spinal cord', [1737], 420, 0xe3cf9c)
# --- Neck and chest
add('larynx', 'torso', 'cartilage', 'Larynx', 'Thyroid cartilage|Cricoid cartilage|Epiglottis', 1300, CARTILAGE); add('hyoid', 'torso', 'bone', 'Larynx', [2772], 260, BONE)
add('trachea', 'torso', 'airway', 'Windpipe', 'Trachea', 1500, 0xd9bdb0); add('bronchi', 'torso', 'airway', 'Bronchi', '(Left|Right) main bronchus|.*(lobar|intermediate) bronch.*', 1500, 0xd0aca0)
add('bronchi', 'torso', 'airway', 'Bronchi', '.*segmental bronchial tree|.*lingular bronchial tree', 7000, 0xcaa095)
add('oesophagus', 'torso', 'organ', 'Oesophagus', 'Esophagus', 420, 0xb7746a)
add('heart', 'torso', 'heart', 'Heart', 'Wall of ventricle', 5200, 0x9c2f2a); add('heart', 'torso', 'heart', 'Heart', 'Wall of (left|right) atrium', 3600, 0x8a3a3c)
CORONARY = '.*(coronary artery|conus artery)'
add('heart', 'torso', 'heart', 'Heart', CORONARY, 4200, 0xd0442f); add('heart', 'torso', 'heart', 'Heart', 'Coronary sinus|Great cardiac vein|Small cardiac vein|Right marginal vein', 900, 0x54558c)
add('aorta', 'torso', 'artery', 'Aorta', [3413, 3411, 1931, 1932], 2300, ARTERY)
add('great_arteries', 'torso', 'artery', 'Carotid artery', 'Brachiocephalic artery|(Left|Right) (common|internal|external) carotid artery', 1700, ARTERY)
add('subclavian', 'torso', 'artery', 'Subclavian artery', '(Left|Right) (subclavian|axillary) artery', 1500, ARTERY)
add('vena_cava', 'torso', 'vein', 'Vena cava', '(Superior|Inferior) vena cava', 1300, VEIN)
add('great_veins', 'torso', 'vein', 'Jugular vein', '(Left|Right) (brachiocephalic|internal jugular) vein', 1000, VEIN); add('subclavian', 'torso', 'artery', 'Subclavian artery', '(Left|Right) (subclavian|axillary) vein', 800, VEIN)
add('pulmonary', 'torso', 'vein', 'Pulmonary artery', 'Pulmonary trunk|(Left|Right) pulmonary artery', 2000, PULM); add('pulmonary', 'torso', 'vein', 'Pulmonary artery', '.*(right|left) (superior|inferior) pulmonary vein.*', 900, 0xb0453f)
def tube(node, points, r, colour, tris=160):
    c = bpy.data.curves.new('t', 'CURVE'); c.dimensions = '3D'; c.bevel_depth = r; c.bevel_resolution = 2; c.resolution_u = 4; sp = c.splines.new('NURBS'); sp.points.add(len(points) - 1); sp.use_endpoint_u = True; sp.order_u = 3
    for q, pt in zip(points, sp.points): pt.co = (*q, 1)
    o = bpy.data.objects.new('t', c); bpy.context.scene.collection.objects.link(o); m = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(o); o = bpy.data.objects.new('t', m); bpy.context.scene.collection.objects.link(o); parts[node]['pieces'].append((o, colour, tris, 0))
for x in (1, -1): # the atlas has no vessels between the collarbones and the skull
    tube('great_arteries', [(0.0155 * x, -0.1085, 1.368), (0.018 * x, -0.104, 1.395), (0.022 * x, -0.099, 1.425), (0.024 * x, -0.095, 1.45), (0.024 * x, -0.0925, 1.47)], 0.0036, ARTERY)
    tube('great_veins', [(0.0245 * x, -0.117, 1.374), (0.029 * x, -0.11, 1.4), (0.032 * x, -0.1, 1.43), (0.032 * x, -0.09, 1.46), (0.03 * x, -0.084, 1.48)], 0.0052, VEIN)
# --- Abdomen
add('liver', 'torso', 'liver', 'Liver', 'Hepatovenous segment .*|Caudate lobe of liver', 4200, 0x6f261f, remesh=0.0018)
add('gallbladder', 'torso', 'organ', 'Gallbladder', 'Gallbladder', 450, 0x6f7f35)
add('stomach', 'torso', 'organ', 'Stomach', 'Stomach', 1500, 0xc98577); add('spleen', 'torso', 'liver', 'Spleen', 'Spleen', 1000, 0x6b2433)
add('pancreas', 'torso', 'organ', 'Pancreas', [1895], 1400, 0xd0a06c)
for s in ('Left', 'Right'):
    add(f'kidney_{s[0]}', 'torso', 'liver', f'{s} kidney', f'{s} kidney', 1300, 0x8a3530); add(f'kidney_{s[0]}', 'torso', 'liver', f'{s} kidney', f'{s} ureter', 360, 0xd6b080)
    add(f'iliac_{s[0]}', 'torso', 'artery', 'Iliac artery', f'{s} (common|external|internal) iliac artery', 700, ARTERY); add(f'iliac_{s[0]}', 'torso', 'artery', 'Iliac artery', f'{s} (common|external|internal) iliac vein', 700, VEIN)
add('bowel', 'torso', 'bowel', 'Small intestine', 'Duodenum|.*(jejunum|ileum)|Ileocecal junction', 9000, 0xcf8f83)
add('colon', 'torso', 'bowel', 'Large intestine', 'Ascending colon|Descending colon|Transverse colon|Rectum', 5200, 0xb9796b); add('colon', 'torso', 'bowel', 'Large intestine', 'Taenia (libera|omentalis|mesocolica)', 3000, 0xd8a890)
add('bladder', 'torso', 'organ', 'Bladder', 'Urinary bladder', 226, 0xcf9a84)
add('visceral_arteries', 'torso', 'artery', 'Mesenteric artery', 'Superior mesenteric artery|Inferior mesenteric artery|Splenic artery|Celiac trunk|.*division of (left|right) renal artery|Ureteric segment of (left|right) renal artery|Hepatic artery proper|Common hepatic artery', 3200, ARTERY)
add('visceral_veins', 'torso', 'vein', 'Portal vein', 'Pre-hepatic portal vein|Superior mesenteric vein|Inferior mesenteric vein|Splenic vein|(Left|Right) renal vein', 2200, VEIN)
# --- Limbs
FINGERS = ['thumb', 'index finger', 'middle finger', 'ring finger', 'little finger']
for s in ('Left', 'Right'):
    k, kk = s[0], s.lower()
    add(f'humerus_{k}', f'upper_{k}', 'bone', 'Upper arm bone', f'{s} humerus', 1100, BONE)
    add(f'radius_{k}', f'fore_{k}', 'bone', 'Forearm bones', f'{s} radius', 640, BONE); add(f'ulna_{k}', f'fore_{k}', 'bone', 'Forearm bones', f'{s} ulna', 640, BONE)
    add(f'brachial_{k}', f'upper_{k}', 'artery', 'Brachial artery', f'{s} (brachial|deep brachial) artery', 900, ARTERY); add(f'brachial_{k}', f'upper_{k}', 'artery', 'Brachial artery', f'{s} medial brachial vein', 500, VEIN)
    add(f'radial_{k}', f'fore_{k}', 'artery', 'Radial artery', f'{s} (radial|ulnar) artery', 1400, ARTERY); add(f'radial_{k}', f'fore_{k}', 'artery', 'Radial artery', f'{s} median antebrachial vein', 500, VEIN)
    add(f'palm_{k}', f'hand_{k}', 'bone', 'Hand bones', f'{s} (capitate|hamate|lunate|pisiform|scaphoid|trapezium|trapezoid|triquetral|(second|third|fourth|fifth) metacarpal bone)', 2300, BONE)
    for i, n in enumerate(FINGERS):
        if i == 0: add(f'finger0_{k}', f'finger0_{k}', 'bone', 'Hand bones', f'{s} first metacarpal bone', 240, BONE)
        else: add(f'finger{i}_{k}', f'finger{i}_{k}', 'bone', 'Finger', f'Proximal phalanx of {kk} {n}', 240, BONE)
        add(f'finger{i}1_{k}', f'finger{i}1_{k}', 'bone', 'Finger', f"{'Proximal' if i == 0 else 'Middle'} phalanx of {kk} {n}", 180, BONE)
        add(f'finger{i}2_{k}', f'finger{i}2_{k}', 'bone', 'Finger', f'Distal phalanx of {kk} {n}', 130, BONE)
    add(f'femur_{k}', f'thigh_{k}', 'bone', 'Thigh bone', f'{s} femur', 1500, BONE)
    add(f'patella_{k}', f'calf_{k}', 'bone', 'Kneecap', f'{s} patella', 200, BONE)
    add(f'tibia_{k}', f'calf_{k}', 'bone', 'Shin bone', f'{s} tibia', 1000, BONE); add(f'fibula_{k}', f'calf_{k}', 'bone', 'Shin bone', f'{s} fibula', 480, BONE)
    add(f'femoral_{k}', f'thigh_{k}', 'artery', 'Femoral artery', f'{s} femoral artery', 600, ARTERY); add(f'femoral_{k}', f'thigh_{k}', 'artery', 'Femoral artery', f'{s} (femoral|deep femoral) vein', 800, VEIN)
    add(f'tibial_{k}', f'calf_{k}', 'artery', 'Popliteal artery', f'{s} (popliteal|anterior tibial|posterior tibial) artery', 1300, ARTERY); add(f'tibial_{k}', f'calf_{k}', 'artery', 'Popliteal artery', f'{s} popliteal vein', 400, VEIN)
    add(f'foot_{k}', f'foot_{k}', 'bone', 'Foot bones', f'{s} (calcaneus|talus|(medial |lateral |intermediate )?cuneiform bone|cuboid bone|(first|second|third|fourth|fifth) metatarsal bone)|Navicular bone of {kk} foot', 2800, BONE)
    add(f'toes_{k}', f'toes_{k}', 'bone', 'Foot bones', f'(Proximal|Middle|Distal) phalanx of {kk} .*toe', 1300, BONE)

# --- Lungs from the HRA body, placed along the same vertebrae
def hra():
    f = open(HRA, 'rb'); f.read(12); n, _ = struct.unpack('<II', f.read(8)); j = json.loads(f.read(n)); f.read(8); base = f.tell()
    nodes, acc, views = j['nodes'], j['accessors'], j['bufferViews']
    def array(i, width, kinds={5125: np.uint32, 5123: np.uint16, 5126: np.float32}):
        a = acc[i]; v = views[a['bufferView']]; t = kinds[a['componentType']]
        f.seek(base + v.get('byteOffset', 0) + a.get('byteOffset', 0)); stride = v.get('byteStride', 0) or width * t().itemsize
        raw = np.frombuffer(f.read(stride * (a['count'] - 1) + width * t().itemsize), np.uint8)
        if stride == width * t().itemsize: return raw.view(t).reshape(-1, width)
        return np.lib.stride_tricks.as_strided(raw, (a['count'], width * t().itemsize), (stride, 1)).copy().view(t)
    def mesh(pattern):
        P, F, o = [], [], 0
        for x in nodes:
            if 'mesh' not in x or not re.fullmatch(pattern, x['name']): continue
            for pr in j['meshes'][x['mesh']]['primitives']:
                p = array(pr['attributes']['POSITION'], 3); t = array(pr['indices'], 1).reshape(-1, 3).astype(np.int64)
                P.append(np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)); F.append(t + o); o += len(p)
        return np.concatenate(P), np.concatenate(F)
    return mesh
mesh = hra()
WORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth']
def centre(p): return (p.min(0) + p.max(0)) / 2
ours = np.array([centre(verts(parts[f't{i}']['pieces'][0][0])) for i in range(1, 13)]); theirs = np.array([centre(mesh(f'VH_M_thoracic_vertebra_{i}')[0]) for i in range(1, 13)])
rise, lift = np.polyfit(theirs[:, 2], ours[:, 2], 1)
LUNG_WIDTH, LUNG_DEPTH, LUNG_FORWARD = (float(x) for x in os.environ.get('LUNG', '0.95,0.98,0.0').split(','))
for s, k in (('L', 'Left'), ('R', 'Right')):
    side = 'left' if s == 'L' else 'right'
    p, t = mesh(f'VH_M_{side}_.*bronchopulmonary_segment'); z = p[:, 2] * rise + lift
    spine = np.stack([np.interp(z, ours[::-1, 2], ours[::-1, c]) for c in (0, 1)], 1); old = np.stack([np.interp(p[:, 2], theirs[::-1, 2], theirs[::-1, c]) for c in (0, 1)], 1)
    q = np.stack([spine[:, 0] + (p[:, 0] - old[:, 0]) * LUNG_WIDTH, spine[:, 1] + (p[:, 1] - old[:, 1]) * LUNG_DEPTH - LUNG_FORWARD, z], 1)
    m = bpy.data.meshes.new('lung'); m.from_pydata(q.tolist(), [], t.tolist()); o = bpy.data.objects.new('lung', m); bpy.context.scene.collection.objects.link(o)
    print('## lung', k, q.min(0).round(3), q.max(0).round(3))
    parts[f'lung_{s}'] = dict(seg='torso', kind='lung', label=f'{k} lung', pieces=[(o, 0xc07a78, 5200, 0)])

# --- Joints, for laying the limbs along another skeleton
def one(node): return verts(parts[node]['pieces'][0][0])
def ball(p):
    a = np.c_[2 * p, np.ones(len(p))]; c = np.linalg.lstsq(a, (p ** 2).sum(1), rcond=None)[0]; return c[:3]
def ends(p, towards=None):
    c = p.mean(0); d = np.linalg.svd(p - c, full_matrices=False)[2][0]; t = (p - c) @ d
    if d[2] > 0: t, d = -t, -d
    lo, hi = t.min(), t.max(); w = (hi - lo) * 0.12
    return p[t < lo + w].mean(0), p[t > hi - w].mean(0)
joints = {}
for s, x in (('L', 1), ('R', -1)):
    h = one(f'humerus_{s}'); top = h[h[:, 2] > h[:, 2].max() - 0.035]; joints[f'shoulder_{s}'] = ball(top[top[:, 0] * x < np.median(top[:, 0] * x)])
    joints[f'elbow_{s}'] = h[h[:, 2] < h[:, 2].min() + 0.018].mean(0)
    r, u = one(f'radius_{s}'), one(f'ulna_{s}'); rd, ud = r[r[:, 2] < r[:, 2].min() + 0.012].mean(0), u[u[:, 2] < u[:, 2].min() + 0.012].mean(0)
    joints[f'wrist_{s}'] = (rd + ud) / 2; joints[f'radial_{s}'] = rd - ud
    for i in range(5):
        a = ends(one(f'finger{i}_{s}')); b = ends(one(f'finger{i}1_{s}')); c = ends(one(f'finger{i}2_{s}'))
        joints[f'finger{i}_{s}'], joints[f'finger{i}1_{s}'], joints[f'finger{i}2_{s}'], joints[f'finger{i}3_{s}'] = a[0], (a[1] + b[0]) / 2, (b[1] + c[0]) / 2, c[1]
    f = one(f'femur_{s}'); head = f[(f[:, 2] > f[:, 2].max() - 0.06)]; joints[f'hip_{s}'] = ball(head[head[:, 0] * x < (head[:, 0] * x).min() + 0.03])
    joints[f'knee_{s}'] = f[f[:, 2] < f[:, 2].min() + 0.03].mean(0); t = one(f'tibia_{s}'); joints[f'ankle_{s}'] = t[t[:, 2] < t[:, 2].min() + 0.03].mean(0)
    g = one(f'toes_{s}'); joints[f'ball_{s}'] = g[g[:, 1] > g[:, 1].max() - 0.02].mean(0); joints[f'toe_{s}'] = g[g[:, 1] < g[:, 1].min() + 0.02].mean(0)
    joints[f'eye_{s}'] = centre(one(f'eye_{s}'))
skull, jaw = one('skull'), one('jaw')
joints['crown'] = np.array([0, skull[:, 1].mean(), skull[:, 2].max()]); joints['chin'] = np.array([0, jaw[:, 1].min(), jaw[:, 2].min()])
joints['skull_min'], joints['skull_max'] = skull.min(0), skull.max(0)
for n in ('c1', 'c7', 't6', 't12', 'l4'): joints[n] = centre(one(n))
joints['sternum'] = one('sternum').mean(0)
# The outline of the trunk inside the arms: height, half width, back, front
skin = verts(load('FJ2810')) if 'FJ2810' in NAMES else None
outline = []
for z in np.arange(0.84, 1.40, 0.02):
    q = skin[abs(skin[:, 2] - z) < 0.008]; x = np.sort(abs(q[:, 0])); gap = np.nonzero((np.diff(x) > 0.006) & (x[1:] > 0.11))[0]
    if len(gap): q = q[abs(q[:, 0]) <= x[gap[0]]]
    mid = q[abs(q[:, 0]) < 0.05]; outline.append([round(float(v), 4) for v in (z, np.percentile(abs(q[:, 0]), 99), -mid[:, 1].max(), -mid[:, 1].min())])
for o in [o for o in bpy.context.scene.objects if len(o.data.vertices) == len(skin)]: bpy.data.objects.remove(o)

# --- Finish each part: thin out, colour, shade the folds
rng = np.random.default_rng(4); d = rng.normal(size=(40, 3)); DIRS = d / np.linalg.norm(d, axis=1)[:, None]
total = 0
for name, p in parts.items():
    objs = []
    for o, colour, tris, remesh in p['pieces']:
        if remesh:
            m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = remesh; modify(o, smooth=dict(factor=0.5, iterations=5))
            bm = bmesh.new(); bm.from_mesh(o.data); left, best = set(bm.verts), []
            while left:
                stack, got = [left.pop()], []
                while stack:
                    v = stack.pop(); got.append(v)
                    for e in v.link_edges:
                        w = e.other_vert(v)
                        if w in left: left.discard(w); stack.append(w)
                if len(got) > len(best): best = got
            keep = set(best); bmesh.ops.delete(bm, geom=[v for v in bm.verts if v not in keep], context='VERTS'); bm.to_mesh(o.data); bm.free()
        if 'temporal' in name and tris == 2400: modify(o, displace=dict(strength=0.0035, mid_level=0)) # fills the gyri that the atlas leaves out
        if name == 'cord': modify(o, displace=dict(strength=0.0035, mid_level=0))
        reduce(o, tris); a = o.data.color_attributes.new('Color', 'BYTE_COLOR', 'POINT')
        a.data.foreach_set('color', np.tile([*srgb(colour), 1], len(o.data.vertices)).astype(np.float32)); objs.append(o)
    o = join(objs); m = o.data; o.name = m.name = name; m.materials.clear()
    for q in m.polygons: q.use_smooth = True
    o['seg'], o['kind'], o['label'] = p['seg'], p['kind'], p['label']
    bvh = BVHTree.FromObject(o, bpy.context.evaluated_depsgraph_get()); reach = 0.02
    co, no = verts(o), np.empty(len(m.vertices) * 3, np.float32); m.vertices.foreach_get('normal', no); no = no.reshape(-1, 3)
    a = m.color_attributes['Color']; col = np.empty(len(co) * 4, np.float32); a.data.foreach_get('color', col); col = col.reshape(-1, 4)
    for i in range(len(co)):
        n = no[i]; dots = DIRS @ n; open_ = want = 0.0; start = Vector(co[i] + n * 0.0006)
        for dr, dt in zip(DIRS, dots):
            if dt <= 0.05: continue
            want += dt; hit = bvh.ray_cast(start, Vector(dr), reach)[3]
            open_ += dt * (1 if hit is None else 0.75 * (hit / reach) ** 0.7)
        col[i, 3] = open_ / want if want else 1
    a.data.foreach_set('color', col.ravel()); m.color_attributes.active_color = a; m.color_attributes.render_color_index = 0
    m.calc_loop_triangles(); total += len(m.loop_triangles); print(f'## {name:18s} {len(m.loop_triangles):6d}')
print('## total', total)
turn = lambda v: [round(float(v[0]), 4), round(float(v[2]), 4), round(float(-v[1]), 4)]
bpy.context.scene['joints'] = json.dumps({k: turn(v) for k, v in joints.items()}); bpy.context.scene['outline'] = json.dumps(outline)
print('## joints', bpy.context.scene['joints']); print('## outline', outline)
for o in bpy.context.scene.objects:
    if o.type == 'MESH' and o.name not in parts: print('## stray', o.name)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_extras=True, export_materials='NONE', export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_normals=True, export_apply=False)
bpy.ops.wm.save_as_mainfile(filepath=OUT.replace('.glb', '.blend'))
