"""Motor launch, rowing boat and sailing yacht. Waterline at y = 0, bow towards +z."""
from kitlib import *
from cars import join_shaded
from build import seat, steering

def hull(L, B, sheer, keel, stem=.9, flare=.35, transom=.86, t=.05, deckdrop=None, full=2.3, dead=.55, n=(72, 22), mats=('gelcoat', 'hull2', 'antifoul'), stripe=(.0, .12), chine=.0):
    """Open shell with thickness. sheer(u), keel(u): heights, u = 0 stern … 1 bow. Returns outer strip rows and an object."""
    nu, nv = n
    def half(u, v):
        ent = 1 - max(0, (u - .42) / .58) ** full; w = B / 2 * (transom + (1 - transom) * min(1, u / .4) ** .8 if u < .4 else 1) * max(0, ent) ** (.62 + .30 * (1 - v)); sec = (1 - (1 - v) ** (2.0 + dead)) ** (dead + .15 + .45 * max(0, u - .55)); return w * sec + 1e-4
    def pt(u, v, s, off=0): y = keel(u) + (sheer(u) - keel(u)) * v; z = (u - .5) * L + stem * max(0, (u - .72) / .28) ** 1.5 * (v - .3); return (s * max(0, half(u, v) - off), y, z)
    o = []
    for s in (1, -1):
        for off, inner in ((0, False), (t, True)):
            V = [pt(i / nu, j / nv, s, off if j > 0 else 0) for i in range(nu + 1) for j in range(nv + 1)]
            if inner: V = [(x, y + t * .6, z) for x, y, z in V]
            F = [(i * (nv + 1) + j, i * (nv + 1) + j + 1, (i + 1) * (nv + 1) + j + 1, (i + 1) * (nv + 1) + j) for i in range(nu) for j in range(nv)]
            if (s > 0) == inner: F = [f[::-1] for f in F]
            F = [f[::-1] for f in F]
            q = raw(V, F, mats[0]); remat(q, lambda m, p, nn: None if inner else (mats[2] if p.y < stripe[0] else mats[1] if p.y < stripe[1] else None)); o.append(q)
        rail = [pt(i / nu, 1, s, t / 2) for i in range(nu + 1)]; o.append(tube([(x, y + .012, z) for x, y, z in rail], t * .62, 'teak' if mats[0] != 'wood' else 'wood', 8, t * .42)); o.append(tube([(x + s * (t * .55), y - .07, z) for x, y, z in rail], .022, 'rubber', 8))
    T = [pt(0, j / nv, 1) for j in range(nv + 1)]; T2 = [pt(0, j / nv, -1) for j in range(nv, -1, -1)]; poly = T + T2[:-1]; m = len(poly); V = [(x, y, z - .0) for x, y, z in poly] + [(x * .97, y, z + t) for x, y, z in poly]; o.append(raw(V, [tuple(range(m)), tuple(range(2 * m - 1, m - 1, -1))], mats[0]))
    return o, half, pt
def flat(half, sheerf, u0, u1, y, L, m, inset=.05, n=40, v=.8, up=True):
    P = [(half(u0 + (u1 - u0) * i / n, v) - inset, (u0 + (u1 - u0) * i / n - .5) * L) for i in range(n + 1)]; P = [(max(.004, x), z) for x, z in P]; f = y if callable(y) else (lambda u: y)
    V = [(s * x, f(u0 + (u1 - u0) * i / n), z) for i, (x, z) in enumerate(P) for s in (1, -1)]; return raw(V, [(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)[::(1 if up else -1)] for i in range(n)], m)
def fixnormals(o):
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:]); bm.to_mesh(o.data); bm.free(); return o
def panel(pts, th, m):
    """Flat plate through 3D points with thickness along its normal."""
    P = [Vector(p) for p in pts]; n = (P[1] - P[0]).cross(P[2] - P[0]).normalized() * th / 2; k = len(P); V = [p + n for p in P] + [p - n for p in P]; F = [tuple(range(k)), tuple(range(2 * k - 1, k - 1, -1))] + [(i, k + i, k + (i + 1) % k, (i + 1) % k) for i in range(k)]; return fixnormals(raw(V, F, m))
def cleat(x, y, z): return [tube([(x, y + .05, z - .10), (x, y + .055, z), (x, y + .05, z + .10)], .013, 'chrome', 8), cyl((x, y + .025, z - .03), .012, .05, 'y', 'chrome', 8), cyl((x, y + .025, z + .03), .012, .05, 'y', 'chrome', 8)]
def finishboat(o, name, glasses=(), marks=()):
    for q in o: shade(q, None, angle=44)
    r = join_shaded(o, 'hull')
    for i, g in enumerate(glasses): shade(g); g.name = f'glass_{i}'
    for n, p in marks: empty(n, p)
    print('##', name, 'tris', tris(r))

def launch():
    L, B = 8.4, 2.66; sheer = lambda u: .92 + .10 * (1 - u) ** 2 + .42 * max(0, u - .35) ** 1.6; keel = lambda u: -.42 + .02 * (1 - u) + .75 * max(0, (u - .74) / .26) ** 2.2
    o, half, pt = hull(L, B, sheer, keel, .75, dead=.48, stripe=(.03, .13)); Z = lambda u: (u - .5) * L; g = []
    o.append(flat(half, sheer, .01, .60, .42, L, 'teak', .06, v=.62)); o.append(flat(half, sheer, .60, .985, lambda u: sheer(u) - .01, L, 'gelcoat', .02, v=1)); 
    for s in (1, -1): # side decks along the cockpit, coamings
        V = [(s * (half(u, 1) - e), sheer(u) - .01, Z(u)) for u in np.linspace(.0, .61, 30) for e in (.02, .27)]; o.append(fixnormals(raw(V, [(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2) for i in range(29)], 'gelcoat'))); V = [(s * (half(u, 1) - .27), y, Z(u)) for u in np.linspace(.0, .61, 30) for y in (sheer(u) - .01, .42)]; o.append(raw(V, [(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)[::-s] for i in range(29)], 'gelcoat'))
    o.append(rbox((0, .70, Z(.605)), (B * .84, .60, .04), .01, 'gelcoat')); o.append(rbox((-.42, .74, Z(.605) - .03), (.62, .70, .03), .012, 'teak'))
    # raised trunk cabin forward and windscreen wheelhouse with hardtop
    trunk = prism('x', rnd([(Z(.60), .85), (Z(.60), 1.50), (Z(.70), 1.50), (Z(.88), 1.32), (Z(.90), 1.0)], .12), -.92, .92, 'gelcoat'); bm = bmesh.new(); bm.from_mesh(trunk.data)
    for v in bm.verts: k = max(0, (v.co.z - Z(.62)) / (Z(.90) - Z(.62))); v.co.x *= (1 - .38 * k * k) * (1 - .10 * max(0, v.co.y - 1.0) / .5)
    bmesh.ops.bevel(bm, geom=[e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > .8], offset=.05, segments=4, affect='EDGES', profile=.6); bm.to_mesh(trunk.data); bm.free(); o.append(trunk)
    for s in (1, -1):
        for z in (Z(.67), Z(.745)): o.append(rbox((s * (.905 - .04 * (z - Z(.62))), 1.22, z), (.02, .16, .42), .009, 'gloss', (0, s * .05, 0))); 
    z0, z1, yb, yt = Z(.60), Z(.48), 1.44, 2.32; xw = .98
    fr = [(z0 + .02, yb), (z0 - .40, yt)]; 
    for x in (-xw, -.02, xw): o.append(tube([(x, yb, z0 + .03), (x * .95, yt, z0 - .40)], .026, 'gelcoat', 8))
    for a, b in ((-xw, -.02), (-.02, xw)): g.append(panel([(a + .02, yb + .01, z0 + .03), (b - .02, yb + .01, z0 + .03), ((b - .02) * .95, yt, z0 - .40), ((a + .02) * .95, yt, z0 - .40)], .008, 'glass'))
    for s in (1, -1):
        o.append(tube([(s * xw, yb, z0 + .03), (s * (xw + .02), yb - .10, z1), (s * (xw + .02), yb - .22, Z(.40))], .024, 'gelcoat', 8)); o.append(tube([(s * (xw + .02), .92, Z(.36)), (s * xw * .96, yt, Z(.40))], .028, 'chrome', 10)); o.append(tube([(s * (xw + .02), yb - .10, z1), (s * xw * .95, yt, z1 - .1)], .024, 'gelcoat', 8)); g.append(panel([(s * xw, yb + .01, z0 + .0), (s * (xw + .015), yb - .09, z1), (s * xw * .955, yt, z1 - .1), (s * xw * .955, yt, z0 - .42)], .008, 'glass')); o.append(panel([(s * (xw + .01), yb, z0 + .02), (s * (xw + .02), yb - .22, Z(.40)), (s * (xw + .03), .95, Z(.40)), (s * (xw - .0), 1.1, z0 + .02)], .03, 'gelcoat'))
    o.append(rbox((0, yt + .045, (z0 - .28 + Z(.37)) / 2), (2 * xw + .16, .075, z0 - .20 - Z(.37)), .034, 'gelcoat', seg=4)); o.append(rbox((0, yt + .003, (z0 - .28 + Z(.37)) / 2), (2 * xw - .1, .02, z0 - .5 - Z(.37)), .008, 'headliner'))
    o.append(rbox((.0, 1.26, z0 - .18), (1.86, .30, .40), .06, 'hull2', (.25, 0, 0))); o += [rbox((.46, 1.38, z0 - .33), (.50, .20, .04), .012, 'gloss', (.35, 0, 0)), rbox((-.05, 1.40, z0 - .30), (.30, .20, .03), .01, 'gloss', (.35, 0, 0))]; o += steering(.46, 1.22, z0 - .50, .19, .55); o += [rbox((.08, 1.32, z0 - .42), (.10, .10, .14), .02, 'black'), tube([(.08, 1.34, z0 - .42), (.08, 1.46, z0 - .46)], .012, 'chrome', 8), ellipsoid((.08, 1.47, z0 - .46), (.02, .02, .02), 'gloss', u=12, v=8)]
    for s in (1, -1): o += [cyl((s * .52, .62, z0 - 1.25 - (s < 0) * .0), .05, .40, 'y', 'chrome', 14)] + seat(s * .52, .84, z0 - 1.22, .50, False, .46)
    o += [rbox((0, .62, Z(.045)), (1.86, .40, .55), .05, 'gelcoat'), rbox((0, .86, Z(.05)), (1.82, .11, .54), .045, 'seat', seg=3), rbox((0, 1.05, Z(.018)), (1.82, .34, .10), .04, 'seat', (-.15, 0, 0), 3), rbox((0, .60, Z(.20)), (.95, .36, .95), .05, 'gelcoat'), rbox((0, .795, Z(.20)), (.90, .04, .90), .015, 'teak')]
    # deck gear
    for s in (1, -1):
        P = [(s * (half(u, 1) - .06), sheer(u) + .46 + .06 * (u > .8), Z(u) + .5 * max(0, (u - .72) / .28) ** 1.5) for u in np.linspace(.60, .985, 16)]; P = [(P[0][0], sheer(.6), P[0][2] - .12)] + P + ([(0, sheer(1) + .52, P[-1][2] + .14)]); o.append(tube(P, .0145, 'chrome', 8))
        for i in (4, 8, 12, 16): o.append(tube([(P[i][0], sheer(.60 + .385 * (i - 1) / 15), P[i][2]), P[i]], .0115, 'chrome', 8))
        o += cleat(s * (half(.9, 1) - .14), sheer(.9), Z(.9)) + cleat(s * (half(.5, 1) - .14), sheer(.5), Z(.5)) + cleat(s * (half(.04, 1) - .13), sheer(.04), Z(.04))
        for u in (.16, .36): x = s * (half(u, 1) + .07); o += [ellipsoid((x, .52, Z(u)), (.095, .30, .095), 'sail' if s > 0 else 'hull2', 2.6, 16, 12), tube([(x, .80, Z(u)), (s * (half(u, 1) - .1), sheer(u) + .03, Z(u))], .006, 'black', 5)]
    o += [rbox((0, .15, Z(0) - .25), (1.9, .05, .55), .02, 'teak'), tube([(-.32, .20, Z(0) - .45), (-.32, .78, Z(0) - .02), (.0, .78, Z(0) - .02)][:2], .014, 'chrome', 8), tube([(-.62, .20, Z(0) - .45), (-.62, .78, Z(0) - .02)], .014, 'chrome', 8)] + [tube([(-.62, .30 + i * .2, Z(0) - .37 + i * .147), (-.32, .30 + i * .2, Z(0) - .37 + i * .147)], .012, 'chrome', 8) for i in range(3)]
    top = yt + .085; zm = Z(.42); o += [tube([(s * .55, top, zm - .1), (s * .42, top + .55, zm), (-s * .0, top + .60, zm)], .02, 'chrome', 10) for s in (1, -1)] + [cyl((0, top + .72, zm), .23, .16, 'y', 'gelcoat', 28, bevel=.05), cyl((0, top + .62, zm), .06, .08, 'y', 'black', 12), cyl((.30, top + .72, zm), .018, .28, 'y', 'chrome', 8), cyl((.30, top + .89, zm), .03, .07, 'y', 'navWhite', 12), tube([(-.42, top + .5, zm), (-.50, top + 1.9, zm - .3)], .006, 'black', 6), rbox((.7, top + .07, z0 - .45), (.13, .12, .16), .03, 'chrome'), cyl((.7, top + .07, z0 - .36), .05, .02, 'z', 'lampHead', 16)]
    for s, m in ((1, 'navRed'), (-1, 'navGreen')): o.append(rbox((s * (xw + .05), 1.62, Z(.60) + .02), (.05, .07, .09), .012, m))
    o += [rbox((0, sheer(.95) + .05, Z(.95)), (.20, .10, .26), .03, 'chrome'), rbox((0, sheer(.86) + .03, Z(.83)), (.5, .05, .5), .02, 'gloss')]
    finishboat(o, 'launch', g, [('at_navRed', (xw + .09, 1.62, Z(.60) + .06)), ('at_navGreen', (-xw - .09, 1.62, Z(.60) + .06)), ('at_navWhite', (.30, top + .89, zm))])

def rowboat():
    L, B = 3.8, 1.42; sheer = lambda u: .42 + .10 * (1 - u) ** 2 * .6 + .28 * max(0, u - .3) ** 1.8; keel = lambda u: -.13 + .05 * (1 - u) ** 3 + .42 * max(0, (u - .78) / .22) ** 2.2
    o, half, pt = hull(L, B, sheer, keel, .35, dead=.30, t=.022, transom=.74, mats=('gelcoat', 'gelcoat', 'hull2'), stripe=(-.02, -.02)); Z = lambda u: (u - .5) * L
    for u in (.12, .42, .70): w = half(u, .72) * 2 - .05; o.append(rbox((0, .29, Z(u)), (w, .028, .24), .008, 'wood'))
    for u in np.linspace(.08, .88, 13):
        for s in (1, -1): o.append(tube([pt(u, v, s, .03) for v in np.linspace(.12, .97, 9)], .011, 'wood', 6, .008))
    for x in np.linspace(-.34, .34, 6): o.append(rbox((x, .0, Z(.44)), (.10, .016, 2.3), .004, 'wood'))
    for v in (.45, .72): 
        for s in (1, -1): o.append(tube([(p[0] + s * .004, p[1], p[2]) for p in [pt(u, v, s) for u in np.linspace(0, .985, 40)]], .006, 'gelcoat', 6, .012))
    for s in (1, -1):
        z = Z(.50); x = half(.5, 1); y = sheer(.5); o += [cyl((s * x, y + .06, z), .012, .10, 'y', 'steel', 8), tube([(s * (x - .03), y + .14, z), (s * x, y + .10, z - .03), (s * (x + .03), y + .14, z)], .008, 'steel', 6), tube([(s * .30, .34, Z(.10)), (s * .42, .47, Z(.5)), (s * .46, .53, Z(.80))], .020, 'wood', 10), rbox((s * .285, .325, Z(.02)), (.13, .018, .52), .008, 'wood', (-.05, s * .06, 0))]
    o += [cyl((0, sheer(.97) - .06, Z(1) + .16), .025, .012, 'x', 'steel', 12)] + [tube([(math.cos(a) * (.10 + .012 * k), .02 + .012 * k, Z(.80) + math.sin(a) * (.10 + .012 * k)) for a in np.linspace(0, 6.28, 20, endpoint=False)], .009, 'sail', 6, closed=True) for k in range(5)]
    finishboat(o, 'rowboat')

def yacht():
    L, B = 10.0, 3.05; sheer = lambda u: 1.0 + .06 * (1 - u) + .22 * max(0, u - .3) ** 1.5; keel = lambda u: -.42 + .34 * max(0, (.22 - u) / .22) ** 1.6 + .85 * max(0, (u - .74) / .26) ** 2
    o, half, pt = hull(L, B, sheer, keel, .85, dead=.42, transom=.80, stripe=(.05, .16)); Z = lambda u: (u - .5) * L
    o.append(flat(half, sheer, .36, .985, lambda u: sheer(u) - .01, L, 'gelcoat', .02, v=1)); o.append(flat(half, sheer, .01, .36, .55, L, 'teak', .3, v=.9))
    for s in (1, -1): V = [(s * (half(u, 1) - e), y, Z(u)) for u in np.linspace(0, .36, 20) for e, y in ((.02, sheer(u) - .01), (.42, sheer(u) - .01), (.42, .92), (.85, .92), (.85, .55))]; F = [(i * 5 + k, i * 5 + k + 1, i * 5 + 6 + k, i * 5 + 5 + k)[::s] for i in range(19) for k in range(4)]; o.append(raw(V, F, 'gelcoat')); o.append(rbox((s * (half(.18, 1) - .62), .935, Z(.18)), (.40, .03, 3.2), .01, 'teak'))
    o.append(rbox((0, .82, Z(.36)), (B * .86, .56, .05), .01, 'gelcoat')); c = prism('x', rnd([(Z(.36), .95), (Z(.36), 1.60), (Z(.52), 1.60), (Z(.76), 1.30), (Z(.78), 1.05)], .12), -.98, .98, 'gelcoat'); bm = bmesh.new(); bm.from_mesh(c.data)
    for v in bm.verts: k = max(0, (v.co.z - Z(.45)) / (Z(.78) - Z(.45))); v.co.x *= (1 - .42 * k * k) * (1 - .16 * max(0, v.co.y - 1.05) / .5)
    bmesh.ops.bevel(bm, geom=[e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > .8], offset=.06, segments=4, affect='EDGES', profile=.6); bm.to_mesh(c.data); bm.free(); o.append(c)
    for s in (1, -1): o += [rbox((s * (.915 - .035 * i * i), 1.34, Z(.43 + .10 * i)), (.02, .15, .62), .009, 'gloss', (0, s * .035 * i, 0)) for i in range(3)]
    o.append(rbox((0, 1.3, Z(.362) - .03), (.62, .66, .03), .01, 'teak')); zm = Z(.55); H = 13.2; o.append(tube([(0, 1.5, zm), (0, H * .6, zm), (0, H, zm - .02)], [.085, .08, .055], 'alloy', 14, [.06, .056, .04])); o.append(tube([(0, 2.35, zm - .08), (0, 2.30, zm - 3.9)], .06, 'alloy', 12, .085)); 
    sail = [(0, 2.52 + .05 * math.sin(i * 1.9), zm - .15 - i * .19) for i in range(20)]; o.append(tube(sail, [.05 + .11 * math.sin(math.pi * min(1, (19 - i) / 19 + .15)) ** .5 if i < 19 else .05 for i in range(20)], 'hull2', 14, [.09 + .10 * ((19 - i) / 19) for i in range(20)]))
    W = lambda a, b, r=.005: o.append(tube([a, b], r, 'steel', 5)); bow = (0, sheer(1) + .03, Z(1) + .55); W(bow, (0, H - .3, zm + .05)); o.append(tube([(0, sheer(1) + .4, Z(1) + .52), (0, H * .5, (Z(1) + .55 + zm) / 2), (0, H - .8, zm + .12)], [.03, .055, .025], 'sail', 10)); W((0, sheer(0) + .02, Z(0)), (0, H - .05, zm - .06))
    for s in (1, -1):
        x = half(.53, 1) - .08; sp = (s * .82, H * .55, zm - .05); o.append(tube([(0, H * .55, zm), sp], .022, 'alloy', 8)); W((s * x, 1.05, Z(.53)), sp); W(sp, (0, H - .2, zm)); W((s * x, 1.05, Z(.50)), (0, H * .55, zm - .03)); P = [(s * (half(u, 1) - .07), sheer(u) + .60, Z(u) + .6 * max(0, (u - .72) / .28) ** 1.5) for u in np.linspace(.02, .985, 13)]
        for q, r in ((1, .004), (.5, .004)): o.append(tube([(p[0], sheer(u) + .60 * q, p[2]) for p, u in zip(P, np.linspace(.02, .985, 13))], r, 'steel', 5))
        for p, u in zip(P, np.linspace(.02, .985, 13)): o.append(tube([(p[0], sheer(u), p[2]), p], .012, 'chrome', 7))
        o.append(tube([P[-3], P[-2], P[-1], (0, sheer(1) + .62, P[-1][2] + .2)], .014, 'chrome', 8)); o.append(cyl((s * .72, 1.72, Z(.34)), .07, .16, 'y', 'chrome', 18, r2=.055)); o += cleat(s * (half(.94, 1) - .12), sheer(.94), Z(.94))
    pts = [(math.cos(a) * .48, 1.30 + math.sin(a) * .48, Z(.10)) for a in np.linspace(0, 6.283, 40, endpoint=False)]; o.append(tube(pts, .014, 'chrome', 8, closed=True, up=(0, .1, 1))); o += [tube([(0, 1.30, Z(.10)), pts[i]], .007, 'chrome', 6) for i in range(0, 40, 7)] + [rbox((0, .95, Z(.12)), (.16, .75, .18), .05, 'gelcoat'), cyl((0, 1.40, Z(.12)), .09, .09, 'y', 'gloss', 18)]
    o.append(cyl((0, H + .08, zm), .035, .08, 'y', 'navWhite', 10)); o += [rbox((s * .3, sheer(.99) + .5, Z(.99) + .5), (.06, .06, .08), .015, m) for s, m in ((1, 'navRed'), (-1, 'navGreen'))]; o.append(tube([(0, -.4, Z(.05)), (0, .9, Z(.0) - .08)], .05, 'gelcoat', 8, .16))
    finishboat(o, 'yacht', (), [('at_navRed', (.35, sheer(.99) + .5, Z(.99) + .55)), ('at_navGreen', (-.35, sheer(.99) + .5, Z(.99) + .55)), ('at_navWhite', (0, H + .1, zm))])
def build(kind): {'launch': launch, 'rowboat': rowboat, 'yacht': yacht}[kind]()
