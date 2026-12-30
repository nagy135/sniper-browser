"""Passenger cars, pickup and van from one parametric implicit body."""
import os
from kitlib import *

def wheel(R, W, rim, kind='alloy', dual=False, name='wheel', seg=72, spokes=5):
    """Wheel around the x axis, outer face towards +x. R tyre radius, W tyre width, rim = rim radius."""
    h = W / 2; s = R - rim
    prof = [(-h * .78, rim - .004), (-h * .86, rim + .006), (-h * .90, rim + s * .10), (-h * .985, rim + s * .38), (-h, rim + s * .55), (-h * .975, rim + s * .74), (-h * .93, rim + s * .86), (-h * .86, R - .014), (-h * .78, R - .005)]
    tread = []
    for a, b in ((-.78, -.50), (-.45, -.17), (-.12, .12), (.17, .45), (.50, .78)):
        crown = lambda q: R - .004 * (q / .78) ** 2
        tread += [(h * a, crown(a) - .008), (h * a, crown(a)), (h * b, crown(b)), (h * b, crown(b) - .008)] if a > -.78 else [(h * b, crown(b)), (h * b, crown(b) - .008)]
    tread = tread[:-1]; prof2 = [(-x, r) for x, r in prof][::-1]; full = prof + tread + prof2; nb = len(prof)
    def rad(k, i):
        shoulder = i in (nb - 2, nb - 1, nb, len(full) - nb, len(full) - nb + 1, len(full) - nb - 1); rib = nb < i < len(full) - nb
        return -.006 if (shoulder and k % 3 == 0) or (rib and (k + (i // 4)) % 6 == 0) else 0
    o = [shade(lathe(full, 'tyre', seg, radial=rad), angle=38)]
    if kind == 'alloy':
        lip = h * .80; o.append(lathe([(lip, rim + .002), (lip + .006, rim - .004), (lip + .004, rim - .014), (lip - .012, rim - .020), (lip - .03, rim - .026), (-h * .5, rim - .040), (-h * .8, rim - .012), (-h * .82, rim)], 'alloy', 72))
        o.append(cyl((-h * .1, 0, 0), rim * .70, .022, 'x', 'disc', 48, bevel=.003)); o.append(cyl((-h * .02, 0, 0), rim * .36, .05, 'x', 'disc', 32, bevel=.004)); o.append(cyl((-h * .55, 0, 0), rim - .035, .01, 'x', 'frame', 40))
        n = spokes
        for i in range(n):
            for e in (-1, 1):
                V, F = [], []; N = 9
                for j in range(N):
                    t = j / (N - 1); r = rim * .13 + (rim * .955 - rim * .13) * t; a = i / n * 2 * math.pi + e * (.10 + .13 * t + .05 * t * t); w = rim * (.085 - .025 * t) * (1 + .5 * max(0, t - .8) * 4); d = .034 - .012 * t; x = lip - .012 - .035 * (1 - t) ** 1.5 - .012 * math.sin(t * math.pi)
                    c, q = math.cos(a), math.sin(a)
                    for off, xx in ((-1, x - d), (-1, x - .006), (-.72, x), (.72, x), (1, x - .006), (1, x - d)): V.append((xx, c * r - q * off * w, q * r + c * off * w))
                for j in range(N - 1):
                    for k in range(6): b = (k + 1) % 6; F.append((j * 6 + k, j * 6 + b, j * 6 + 6 + b, j * 6 + 6 + k))
                F += [tuple(range(6)), tuple(range(N * 6 - 6, N * 6))]; q = raw(V, F, 'alloy'); bm = bmesh.new(); bm.from_mesh(q.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:]); bm.to_mesh(q.data); bm.free(); o.append(q)
        o.append(cyl((lip - .052, 0, 0), rim * .26, .04, 'x', 'alloy', 40, bevel=.008)); o.append(cyl((lip - .028, 0, 0), rim * .135, .014, 'x', 'gloss', 32, bevel=.004))
        for i in range(5): a = (i + .5) / 5 * 2 * math.pi; o.append(cyl((lip - .032, math.cos(a) * rim * .2, math.sin(a) * rim * .2), .011, .02, 'x', 'steel', 6))
    else:
        m = 'steelrim'; o.append(lathe([(h * .80, rim + .002), (h * .84, rim - .004), (h * .78, rim - .016), (h * .60, rim - .026), (h * .45, rim * .90), (h * .42, rim * .80), (h * .62, rim * .60), (h * .80, rim * .52), (h * .80, rim * .30), (h * .80, 0.001)] if not dual else [(h * .80, rim + .002), (h * .84, rim - .004), (h * .78, rim - .016), (h * .55, rim - .026), (-h * .5, rim * .92), (-h * .72, rim * .85), (-h * .9, rim * .55), (-h * .55, rim * .45), (-h * .55, .001)], m, 64)); o.append(lathe([(-h * .8, rim), (-h * .8, rim - .02), (h * .4, rim - .035)], m, 48))
        hx = h * .80 if not dual else -h * .55; dx = h * .5 if not dual else -h * .80
        for i in range(10): a = i / 10 * 2 * math.pi; o.append(cyl((dx, math.cos(a) * rim * .71, math.sin(a) * rim * .71), rim * .085, .03, 'x', 'frame', 14)); o.append(cyl((hx + .012, math.cos(a + .3) * rim * .40, math.sin(a + .3) * rim * .40), .015, .03, 'x', 'steel', 6, bevel=.002))
        o.append(cyl((hx + (.05 if not dual else .09), 0, 0), rim * .24, .12 if not dual else .2, 'x', m, 28, r2=rim * .20, bevel=.006))
    for x in o[1:]: shade(x, angle=40)
    r = join_shaded(o, name); return r

def join_shaded(objs, name):
    """Join objects that already carry custom normals (uses the operator, which keeps them)."""
    objs = [o for o in objs if len(o.data.polygons)]
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.join(); r = bpy.context.view_layer.objects.active; r.name = name; r.data.name = name
    # merge duplicate slots
    names = [s.name for s in r.data.materials]; uniq = list(dict.fromkeys(names))
    if len(uniq) < len(names):
        idx = np.empty(len(r.data.polygons), int); r.data.polygons.foreach_get('material_index', idx); idx = np.array([uniq.index(n) for n in names])[idx]
        while len(r.data.materials) > len(uniq): r.data.materials.pop()
        for i, n in enumerate(uniq): r.data.materials[i] = mat(n)
        r.data.polygons.foreach_set('material_index', idx)
    return r

def seat(x, y, z, w=.50, headrest=True, back=.62, lean=-.28):
    o = [rbox((x, y + .05, z), (w, .15, .52), .05, 'seat', (-.10, 0, 0), 3)]
    for s in (1, -1): o.append(rbox((x + s * w * .43, y + .09, z), (w * .17, .15, .48), .045, 'seat', (-.10, 0, 0), 3)); o.append(rbox((x + s * w * .42, y + .36, z - .30), (w * .17, back * .82, .15), .045, 'seat', (lean, 0, 0), 3))
    o.append(rbox((x, y + .40, z - .33), (w * .86, back, .13), .05, 'seat', (lean, 0, 0), 3)); o.append(rbox((x, y - .08, z), (w * .8, .16, .42), .02, 'interior'))
    if headrest: top = y + .40 + back / 2 * math.cos(lean); zz = z - .33 + back / 2 * math.sin(lean); o.append(rbox((x, top + .11, zz - .01), (.26, .17, .10), .04, 'seat', (lean * .6, 0, 0), 3)); [o.append(cyl((x + s * .06, top + .02, zz), .007, .12, 'y', 'chrome', 8)) for s in (1, -1)]
    return o
def steering(x, y, z, r=.185, tilt=.42):
    o = []; M = Matrix.Translation((x, y, z)) @ Euler((tilt, 0, 0)).to_matrix().to_4x4()
    p = [M @ Vector((math.cos(a) * r, math.sin(a) * r, 0)) for a in np.linspace(0, 2 * math.pi, 40, endpoint=False)]; o.append(tube([q[:] for q in p], .0145, 'interior', 8, closed=True, up=(0, .3, 1)))
    h = rbox((0, 0, 0), (.16, .13, .05), .03, 'interior', seg=3); h.data.transform(M); o.append(h)
    for a in (0, math.pi, -math.pi / 2): o.append(tube([(M @ Vector((math.cos(a) * .05, math.sin(a) * .05, 0)))[:], (M @ Vector((math.cos(a) * r, math.sin(a) * r, 0)))[:]], .017, 'interior', 8, .009))
    o.append(cyl((M @ Vector((0, 0, .16)))[:], .035, .3, 'z', 'interior', 14)); o[-1].data.transform(Matrix.Translation((0, 0, 0))); return o

import cProfile, time
def build_car(S):
    if os.environ.get('PROF'):
        p = cProfile.Profile(); p.enable(); _build_car(S); p.disable(); import pstats; pstats.Stats(p).sort_stats('cumulative').print_stats(28)
    else: _build_car(S)
def _build_car(S):
    """S: dict of dimensions, see build.py"""
    T, Rf, Bt, W = curve(S['top'], .07), curve(S['roof'], S.get('roofblur', .07)), curve(S['bottom'], .1), curve(S['plan'], .18); ins = curve(S['section'], S.get('secblur', .035)); Wg = curve(S['gplan'], .15); nf, nr = curve(S['nose'], .04), curve(S['tail'], .04)
    zf, zr, tum = S['zf'], S['zr'], S['tumble']; ybelt = S['belt']; pf, pr = S.get('nosecurve', (.30, 2.6)), S.get('tailcurve', (.20, 2.8)); wsc = S.get('wscurve', .13); zc = S['zc']; axf, axr = S['axles']; Ra = S['arch']; kf = S.get('kfillet', .035); yw = S['wheel'][0]
    crease = S.get('creases', [])
    def F(P):
        x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
        w = W(z) - ins(y)
        for (y0, y1, z0, z1, d, k) in crease:  # soft character lines: thin raised ridge
            yy = y0 + (y1 - y0) * (z - z0) / (z1 - z0); fade = np.clip((z - z0) / .5, 0, 1) * np.clip((z1 - z) / .5, 0, 1); q = (y - yy); w = w + d * fade * np.where(q > 0, np.exp(-(q / k) ** 2), np.exp(-(q / (k * 3.2)) ** 2))
        for a in (axf, axr): rr = np.hypot(y - yw, z - a); w = w + S.get('flare', .016) * np.exp(-((rr - Ra - .015) / .035) ** 2) * (y > .22)
        dx = x - w; tt = T(z); st = slope(T, z); dt = (y - (tt - S.get('crown', .05) * x * x)) / np.sqrt(1 + st * st); db = Bt(z) - y
        df = z - (zf - pf[0] * (x / .9) ** pf[1] - nf(y)); dr = (zr + pr[0] * (x / .9) ** pr[1] + nr(y)) - z
        L = smax(dx, dt, S.get('kshoulder', .10)); L = smax(L, smax(df, dr, .05), S.get('kcorner', .12)); L = smax(L, db, .06)
        if S.get('nocabin'): return L
        zz = z + wsc * x * x * np.tanh((z - zc) / .4); r = Rf(zz); sr = slope(Rf, zz); gt = (y - (r - S.get('rcrown', .045) * x * x)) / np.sqrt(1 + sr * sr)
        gx = (x - (Wg(z) - tum * (y - ybelt) - S.get('gcurve', .10) * np.maximum(y - ybelt, 0) ** 2)) / math.sqrt(1 + tum * tum); G = smax(gx, gt, S.get('kroof', .09)); G = smax(G, ybelt - .13 - y, .03)
        cr = S.get('cabrear', (zr + .14, 0)); G = smax(G, (cr[0] + cr[1] * (y - ybelt) + .05 * x * x) - z, .06)
        G = smax(G, z - (zf - .15), .06); G = smin(L, G, kf)
        if 'bed' in S: b = S['bed']; box = np.maximum(np.maximum(x - b['w'], np.maximum(b['z0'] - z, z - b['z1'])), b['y'] - y); G = smax(G, -box, .02)
        return G
    h = S.get('voxel', .024); lo, hi = (-1.15, .05, zr - .15), (1.15, S['height'] + .15, zf + .15); fld = Field(F, lo, hi, h)
    solid = fld.mesh(0, 'paint', S.get('keep', .42) * .7, 'solid'); print('solid', tris(solid))
    # ---- cabin cavity
    c = S['cavity']
    def C(P): y, z = P[:, 1], P[:, 2]; off = .034 + .055 * np.clip((ybelt - .02 - y) / .06, 0, 1); return np.maximum(np.maximum(F(P) + off, c['floor'] - y), np.maximum(z - c['z1'] - .0 * y, c['z0'] - z))
    cav = Field(C, lo, hi, .04).mesh(0, 'interior', .5, 'cavity'); remat(cav, lambda m, p, n: 'headliner' if p.y > S['height'] - .16 else None)
    gapfloor = fld.mesh(-.024, 'black', .3, 'gapfloor', 2); shell = cut(dup(solid), cav)
    sheet = {}
    def sheetcut(tool, off, m, name):
        if off not in sheet: sheet[off] = fld.mesh(off, 'sheet', .5, 'sheet')
        o = inter(dup(sheet[off]), tool); keep_faces(o, lambda k, p, n: k == 'sheet'); remat(o, lambda k, p, n: m); shade(o, F, (off,)); o.name = name; return o
    def groove(axis, pts, w=.0055, a=-2, b=2, closed=False):
        r = ribbon(axis, pts, w, a, b, closed); cut(r, dup(gapfloor)); cut(shell, r)
    stamp('shell')
    # ---- side glass outline from the roof profile
    def top(z, m): e = Rf(z + wsc * .45 * np.tanh((z - zc) / .4)); return min(float(e - m * math.sqrt(1 + float(slope(Rf, z)) ** 2)), S.get('dlotop', 99) + .083 - m)
    def dlo(z0, z1, m=.075, low=None, n=26):
        zs = np.linspace(z0, z1, n); low = low or (lambda z: ybelt + S.get('beltslope', 0) * z + .018); up = [(z, top(z, m)) for z in zs if top(z, m) > low(z) + .02]; return [(up[0][0], low(up[0][0]))] + up + [(up[-1][0], low(up[-1][0]))]
    glass = []; outline = grow(rnd(dlo(*S['dlo']), .03), .012); trim = inter(dup(shell), prism('x', outline, -2, 2, 'black'), False); remat(trim, lambda m, p, n: 'gloss' if m == 'paint' else None); cut(shell, prism('x', outline, -2, 2, 'black'))
    wins = {}
    for n, (z0, z1, r) in S['windows'].items():
        p = rnd(dlo(z0, z1, .083), r); wins[n] = p; cut(trim, prism('x', p, -2, 2, 'rubber'))
        for s, k in ((1, 'L'), (-1, 'R')): glass.append((n, k, sheetcut(prism('x', p, 0, 2 * s, 'cut'), -.012, 'glassDark' if S.get('privacy') and n != 'F' else 'glass', f'glass_{n}{k}')))
    for n, w in (('windshield', S['ws']), ('rearglass', S.get('rw'))):
        if not w: continue
        yb, yt, xb, xt = w['y0'], w['y1'], w['x0'], w['x1']; sag = w.get('sag', .03); lowr = [(x, yb - sag * (1 - (x / xb) ** 2) * -1 * 0 + sag * (x / xb) ** 2) for x in np.linspace(xb, -xb, 13)]; upr = [(x, yt - .02 * (x / xt) ** 2) for x in np.linspace(-xt, xt, 9)]; p = rnd(lowr + upr, [.04 if i in (0, 12, 13, 21) else 0 for i in range(22)]); a, b = (zc, 4) if n == 'windshield' else (zc - w.get('dz', 0), -4)
        band = inter(dup(shell), prism('z', grow(p, .022), a, b, 'black')); remat(band, lambda m, q, nn: 'gloss' if m == 'paint' else None); cut(shell, prism('z', grow(p, .022), a, b, 'black')); cut(band, prism('z', p, a, b, 'rubber')); trim = join([trim, band], 'trim'); glass.append((n, '', sheetcut(prism('z', p, a, b, 'cut'), -.010, 'glass', n)))
    stamp('windows')
    # ---- wheel arches
    for a in (axf, axr):
        for s in (1, -1): cut(shell, cylinder('x', a, yw, Ra, s * S.get('archdepth', .52), s * 1.3, 'black', 56))
    # ---- grooves
    for g in S['grooves']: groove(*g[:2], **g[2])
    stamp('grooves')
    # ---- recesses: lamps, grilles, plates, handles
    det = []
    def recess(axis, p, a, b, depth, m='black'):
        t = prism(axis, p, a, b, m); 
        if depth not in sheet.setdefault('solid', {}): sheet['solid'][depth] = fld.mesh(-depth, m, .3, 'rs', 1)
        cut(t, dup(sheet['solid'][depth])); cut(shell, t)
    S['details'](dict(F=F, recess=recess, sheet=sheetcut, det=det, shell=lambda: shell, ray=lambda ax, p, a, b, off=0: ray(F, ax, p, a, b, off), wins=wins, S=S, cut=lambda *t: cut(shell, *t), zc=zc))
    stamp('details')
    # ---- lower cladding
    if S.get('clad'): paint_below(shell, S['clad'], 'black')
    # ---- doors
    doors = {}; d = S['door']; dp = d['pts']; 
    for s, k in ((1, 'L'), (-1, 'R')):
        inner = prism('x', grow(rnd(dp, d['r']), -.0022), s * .3, s * 1.4, 'paint'); outer = prism('x', grow(rnd(dp, d['r']), .0022), s * .3, s * 1.4, 'paint'); parts = []
        for o in (shell, trim): q = inter(dup(o), inner, True); cut(o, dup(outer)); parts.append(q)
        rm(inner, outer); doors[k] = parts
    stamp('doors')
    # ---- shade everything, assign to nodes
    lod = []
    near = empty('near', (0, 0, 0)); offs = (0.0,)
    shade(shell, F, offs); shade(trim, F, offs); intr = S['interior'](S); [shade(o) for o in intr]; [shade(o) if not o.get('done') else None for o in det]
    doorset = {'L': [], 'R': []}; bodyset = [shell, trim] + intr
    for o in det:
        t = o.get('door'); (doorset[t] if t else bodyset).append(o)
    hinge = S['hinge']
    body = join_shaded(bodyset, 'body'); body.parent = near; lod.append(body)
    for s, k in ((1, 'L'), (-1, 'R')):
        for o in doors[k]: shade(o, F, offs)
        o = join_shaded(doors[k] + doorset[k], 'door_F' + k); p = (s * hinge[0], 0, hinge[1]); move_origin(o, p); o.parent = near; doors[k] = o; lod.append(o)
    for n, k, o in glass:
        if n == 'F': move_origin(o, (0, 0, 0)); o.data.transform(Matrix.Translation(-doors[k].location)); o.parent = doors[k]
        else: o.parent = near
        lod.append(o)
    # ---- wheels
    R, Wd, rim = S['wheel']; wm = wheel(R, Wd, rim, S.get('rimkind', 'alloy'), spokes=S.get('spokes', 5)); wr = wm
    if S.get('dualrear'):
        o1 = wheel(R, Wd, rim, 'steel', dual=True); o2 = obj('w2', o1.data.copy()); o2.data.transform(Matrix.Translation((-Wd * 1.08, 0, 0))); wr = join_shaded([o1, o2], 'wheel_dual')
    for n, x, z in (('FL', 1, axf), ('FR', -1, axf), ('RL', 1, axr), ('RR', -1, axr)):
        o = obj('wheel_' + n, (wr if n[0] == 'R' else wm).data); o.location = (x * S['track'], R, z); o.parent = near; o['radius'] = R
        if x < 0: o.rotation_mode = 'XYZ'; o.rotation_euler = (0, math.pi, 0)
    stamp('shaded')
    # ---- far level
    bpy.context.view_layer.update(); src = []
    for o in lod:
        q = obj('tmp', o.data.copy()); q.data.transform(o.matrix_world); src.append(q)
    far = join(src, 'far'); keep_faces(far, lambda m, p, n: m not in ('interior', 'seat', 'headliner', 'chrome', 'lens') ); dd_ = far.modifiers.new('d', 'DECIMATE'); dd_.ratio = min(1, 5200 / tris(far)); applymods(far); shade(far, F, (0.0,), 50); ws = [far]
    for x in (1, -1):
        for z in (axf, axr): ws += [shade(cyl((x * S['track'], R, z), R, Wd, 'x', 'tyre', 24, bevel=.02)), shade(cyl((x * (S['track'] + Wd * .43), R, z), rim * .92, .02, 'x', 'alloy' if S.get('rimkind', 'alloy') == 'alloy' else 'steelrim', 20))]
    far = join_shaded(ws, 'far'); hl, tl = S['at_head'], S['at_tail']; empty('at_head', hl, near); empty('at_tail', tl, near)
    rm(solid, gapfloor); [rm(v) for k, v in sheet.items() if k != 'solid']; [rm(v) for v in sheet.get('solid', {}).values()]; rm(wm); (rm(wr) if wr is not wm else None)
    tot = sum(tris(o) for o in near.children_recursive if o.type == 'MESH'); print(f"## {S['name']} near {tot} far {tris(far)}")
