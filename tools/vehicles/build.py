"""blender -b -P tools/vehicles/build.py -- <kind> <out.glb>"""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kitlib import *
from cars import *
KIND, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
M2 = lambda pts: [(-u, v) for u, v in pts]
SIDES = ((1, 'L'), (-1, 'R'))

def roofline(S):
    Rf = curve(S['roof'], S.get('roofblur', .07)); zc = S['zc']; w = S.get('wscurve', .13) * .45
    cap = S.get('dlotop')
    if cap: return lambda z, m: min(cap + .083 - m, float(Rf(z + w * np.tanh((z - zc) / .4))) - m * math.sqrt(1 + float(slope(Rf, z)) ** 2))
    return lambda z, m: float(Rf(z + w * np.tanh((z - zc) / .4))) - m * math.sqrt(1 + float(slope(Rf, z)) ** 2)
def doorpoly(S, z0, z1, ylow, m=.043, rear=None, front=None):
    """Clockwise side outline: up the rear edge, along the roof to the front, down the front edge."""
    t = roofline(S); yb = S['belt']; zs = [z for z in np.linspace(z1, z0, 22)]; up = [(z, t(z, m)) for z in zs]; up = [p for p in up if p[1] > yb + .03]
    return (rear or [(z1, ylow)]) + up + (front or [(z0 + .03, yb - .02), (z0, yb - .10), (z0, ylow)])
def plate(c, facing, tilt=0, w=.52, h=.114):
    o = raw([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [(0, 1, 2, 3)], 'plate'); uv = o.data.uv_layers.new(name='UVMap')
    for i, q in enumerate(((0, 1), (1, 1), (1, 0), (0, 0))): uv.data[i].uv = q
    f = rbox((0, 0, -.008), (w + .02, h + .02, .012), .004, 'black'); R = Matrix.Translation(c) @ Euler((tilt, 0 if facing > 0 else math.pi, 0)).to_matrix().to_4x4()
    for q in (o, f): q.data.transform(R)
    return [o, f]
def on(c, side, pts, off):
    """Project 2D points onto the body: 'f' front, 'r' rear (x, y); 'L' / 'R' sides (z, y)."""
    r = c['ray']; out = []
    for u, v in pts:
        if side == 'f': out.append(r(2, (u, v, 0), 4.6, 0, off))
        elif side == 'r': out.append(r(2, (u, v, 0), -4.6, 0, off))
        else: s = 1 if side == 'L' else -1; out.append(r(0, (0, v, u), s * 1.4, 0, off))
    return out
def dense(pts, n=8):
    o = []
    for a, b in zip(pts, pts[1:]): o += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n)]
    return o + [pts[-1]]
def handle(c, z, y, w=.20, m='paint', door=True):
    for s, k in SIDES:
        c['recess']('x', rnd([(z - w * .42, y - .030), (z + w * .30, y - .030), (z + w * .30, y + .026), (z - w * .42, y + .026)], .026), s * .4, s * 1.4, .02, 'paint')
        P = on(c, k, [(z - w / 2 + w * i / 10, y + .002) for i in range(11)], .016); P[0] = P[0] - np.array([s * .016, 0, 0]); P[-1] = P[-1] - np.array([s * .016, 0, 0])
        o = tube(P, [.008] + [.010] * 9 + [.008], m, 10, [.012] + [.0155] * 9 + [.012]); o['door'] = k if door else ''; c['det'].append(o)
def mirrors(c, z, y, x, r=(.115, .078, .085), m='paint'):
    for s, k in SIDES:
        o = [ellipsoid((s * (x + r[0] * .9), y, z), r, m, 2.7, 28, 16, (0, s * .12, 0)), rbox((s * (x + r[0] * .92), y, z - r[2] * .80), (r[0] * 1.62, r[1] * 1.50, .03), .013, 'black', (0, s * .12, 0)), rbox((s * (x + r[0] * .92), y, z - r[2] * .985), (r[0] * 1.45, r[1] * 1.32, .006), .002, 'chrome', (0, s * .12, 0)), tube([(s * (x - .05), y - .075, z + .01), (s * (x + .02), y - .06, z), (s * (x + r[0] * .7), y - .03, z)], .02, 'black', 10, .028), tube([(s * (x + r[0] * 1.55), y + .005, z + r[2] * .62), (s * (x + r[0] * 1.9), y + .005, z + r[2] * .15)], .006, 'lampTurn' + k, 6)]
        for q in o: q['door'] = k; c['det'].append(q)
def wipers(c, y0, y1, xs=((.62, .02), (-.05, -.62)), off=-.004):
    for a, b in xs:
        P = on(c, 'f', [(a + (b - a) * i / 8, y0 + (y1 - y0) * (i / 8) ** 1.3) for i in range(9)], off + .018); c['det'].append(tube(P, .006, 'black', 6, .009)); Q = on(c, 'f', [(a - .03 + (b - a) * .55 * i / 5, y0 - .03 + (y1 - y0) * .6 * (i / 5) + .0) for i in range(6)], off + .032); c['det'].append(tube(Q, .007, 'black', 6))
def headlamp(c, p, proj, drl, depth=.10, r=.036, turn=None):
    z0 = c['S']['zf'] - c['S'].get('lampwrap', .52)
    for s, k in SIDES:
        q = p if s > 0 else mirror(p); c['recess']('z', rnd(q, .02), z0, 4.6, depth); c['det'].append(c['sheet'](prism('z', grow(rnd(q, .02), -.002), z0, 4.6), -.003, 'lens', 'lens'))
        for x, y in proj:
            a = on(c, 'f', [(s * x, y)], -.055)[0]; c['det'] += [ellipsoid(a, (r, r, r * .55), 'lampHead', 2, 24, 12), lathe([(-.03, r * 1.02), (.012, r * 1.08), (.016, r * 1.2), (.006, r * 1.32), (-.05, r * 1.32)], 'chrome', 32)]; c['det'][-1].data.transform(Matrix.Translation(a) @ Euler((0, -math.pi / 2, 0)).to_matrix().to_4x4())
        for d in drl: c['det'].append(tube(on(c, 'f', [(s * x, y) for x, y in dense(d)], -.022), .007, 'lampDrl', 8, up=(0, 0, 1)))
        for d in turn or []: c['det'].append(tube(on(c, 'f', [(s * x, y) for x, y in dense(d)], -.03), .006, 'lampTurn' + k, 6, up=(0, 0, 1)))
        c['det'].append(tube(on(c, 'f', [(s * x, y) for x, y in dense([(p[0][0] + .02, min(v for _, v in p) + .018), (p[1][0] - .04, p[1][1] + .02)])], -.075), .02, 'gloss', 6, up=(0, 0, 1)))
def taillamp(c, p, tail, brake, turn, rev, depth=.05, zmax=None):
    zmax = c['S']['zr'] + .34 if zmax is None else zmax
    for s, k in SIDES:
        q = p if s > 0 else mirror(p); c['recess']('z', rnd(q, .02), -3.6, zmax, depth, 'gloss'); c['det'].append(c['sheet'](prism('z', grow(rnd(q, .02), -.002), -3.6, zmax), -.003, 'lensRed', 'lens'))
        for lst, m, r in ((tail, 'lampTail', .007), (brake, 'lampBrake', .010), (turn, 'lampTurn' + k, .008), (rev, 'lampReverse', .009)):
            for d in lst: c['det'].append(tube(on(c, 'r', [(s * x, y) for x, y in dense(d)], -.022), r, m, 8, up=(0, 0, 1)))
def grille(c, p, slats, depth=.055, m='gloss', r=.006, verts=0, frame='chrome', rr=.03, side='f'):
    q = rnd(p + mirror(p), rr) if p[0][0] > 0 and min(u for u, _ in p) >= 0 else rnd(p, rr); a, b = (c['S']['zf'] - .8, 4.6) if side == 'f' else (-4.6, -.9); c['recess']('z', q, a, b, depth); ys = [v for _, v in q]; lo, hi = min(ys), max(ys)
    def span(y):
        xs = [u0 + (u1 - u0) * (y - v0) / (v1 - v0) for (u0, v0), (u1, v1) in zip(q, q[1:] + q[:1]) if (v0 - y) * (v1 - y) < 0]; return (min(xs), max(xs)) if xs else None
    for i in range(slats):
        y = lo + (hi - lo) * (i + 1) / (slats + 1); sp = span(y)
        if sp: c['det'].append(tube(on(c, side, [(sp[0] + (sp[1] - sp[0]) * j / 24, y) for j in range(25)], -.02), .004, m, 6, r, up=(0, 1, 0)))
    for i in range(verts):
        x = min(u for u, _ in q) + (max(u for u, _ in q) - min(u for u, _ in q)) * (i + 1) / (verts + 1); c['det'].append(tube(on(c, side, [(x, lo + (hi - lo) * j / 5) for j in range(6)], -.028), .004, m, 6))
    if frame: P = on(c, side, dense(q + q[:1], 2)[:-1], -.001); c['det'].append(tube(P, .0045, frame, 6, closed=True, up=(0, 0, 1)))
def ypath(c, pts, off, r, m, ry=None):
    """Rail along the roof: (x, z) seen from above."""
    c['det'].append(tube([c['ray'](1, (x, 0, z), 2.9, .4, off) for x, z in pts], r, m, 8, ry))
def interior(S, x=.37, zs=.10, y=.42, rear=None, dash=.78, wheelz=.42, console=True, ytop=None):
    o = []; yb = S['belt']
    for s in (1, -1): o += seat(s * x, y, zs)
    if rear is not None:
        for s in (1, -1): o += seat(s * .34, y - .03, rear, .60, True, .50)
        o.append(rbox((0, y + .00, rear), (.20, .14, .50), .04, 'seat')); o.append(rbox((0, y + .30, rear - .33), (.2, .46, .12), .04, 'seat', (-.28, 0, 0)))
    w = S['plan'][len(S['plan']) // 2][1] * 2 - .26; top = ytop or yb - .02
    o += [rbox((0, top - .10, dash), (w, .20, .42), .07, 'interior', (.12, 0, 0), 4), rbox((0, top - .30, dash + .02), (w, .34, .30), .05, 'interior'), rbox((x, top + .015, dash - .10), (.36, .10, .22), .045, 'interior', (.1, 0, 0), 4), rbox((x, top + .015, dash - .205), (.27, .072, .012), .004, 'gloss', (.2, 0, 0)), rbox((0, top + .015, dash - .20), (.27, .15, .016), .006, 'gloss', (.18, 0, 0))]
    for s in (1, -1): o.append(rbox((s * (w / 2 - .12), top - .07, dash - .20), (.13, .07, .02), .008, 'black'))
    if console: o += [rbox((0, y - .02, zs + .15), (.20, .26, .95), .04, 'interior'), rbox((0, y + .13, zs - .10), (.17, .07, .34), .025, 'seat'), cyl((0, y + .16, zs + .32), .022, .10, 'y', 'interior', 12)]
    o += steering(x, top - .06, wheelz + .02); t = roofline(S); zq = next(z for z in np.linspace(S['zf'], S['zc'], 300) if t(z, 0) > S['ws']['y1']) - .10; o.append(rbox((0, t(zq, .13), zq + .02), (.23, .062, .025), .012, 'interior', (.15, 0, 0)))
    for s in (1, -1): o.append(rbox((s * .37, t(zq - .04, .075), zq - .04), (.40, .012, .15), .005, 'headliner', (.25, 0, 0)))
    return o
def under(S):
    zf, zr = S['zf'], S['zr']; bt = curve(S['bottom'], .1); o = [tube([(.42, float(bt(zr + .6)) + .03, S['axles'][1] - .2), (.45, float(bt(zr + .35)) - .005, zr + .35), (.45, float(bt(zr + .12)) - .02, zr + .07)], .030, 'steel', 14)]
    for a in S['axles']: o.append(cyl((0, S['wheel'][0], a), .035, S['track'] * 2 - .1, 'x', 'frame', 12))
    return o

# ================================================================= sedan
def sedan():
    S = dict(name='sedan', height=1.45, zf=2.37, zr=-2.38, belt=.985, beltslope=-.012, zc=-.25, axles=(1.42, -1.41), arch=.372, wheel=(.335, .225, .235), track=.795, tumble=.40, spokes=5, voxel=.024,
        top=[(2.4, .66), (2.3, .735), (2.1, .80), (1.8, .855), (1.4, .915), (1.0, .965), (.5, .985), (-.6, .995), (-1.4, 1.03), (-1.9, 1.075), (-2.25, 1.085), (-2.38, 1.075)],
        roof=[(1.22, .86), (.42, 1.335), (.15, 1.415), (-.30, 1.448), (-.75, 1.425), (-1.12, 1.345), (-1.80, 1.075), (-2.2, .93)], roofblur=.085,
        bottom=[(2.4, .30), (2.1, .20), (1.9, .18), (-1.9, .19), (-2.1, .23), (-2.4, .34)], plan=[(2.4, .845), (1.9, .885), (1.4, .910), (.4, .920), (-.6, .920), (-1.4, .915), (-2.0, .885), (-2.4, .845)], gplan=[(1.0, .775), (.3, .815), (-.5, .815), (-1.2, .770), (-1.9, .70)],
        section=[(.15, .085), (.28, .040), (.42, .024), (.60, .004), (.78, .000), (.90, .012), (1.0, .045), (1.12, .11)], nose=[(.15, .10), (.28, .015), (.45, .0), (.60, .012), (.72, .055), (.85, .16)], tail=[(.15, .16), (.30, .03), (.50, .0), (.75, .022), (.90, .045), (1.05, .03), (1.15, .06)],
        nosecurve=(.36, 2.5), tailcurve=(.24, 2.7), creases=[(.80, .885, -2.3, 1.75, .011, .018), (.40, .47, -1.0, 1.0, .009, .02)], cavity=dict(floor=.27, z0=-1.25, z1=.98), dlo=(-1.52, .80), clad=.255, flare=.012,
        windows={'F': (-.135, .74, .02), 'R': (-1.06, -.215, .02), 'Q': (-1.46, -1.10, .015)}, ws=dict(y0=.985, y1=1.352, x0=.70, x1=.555, sag=-.02), rw=dict(y0=1.11, y1=1.345, x0=.60, x1=.53, sag=-.015, dz=.4), hinge=(.86, .93), at_head=(.70, .70, 2.17), at_tail=(.70, .90, -2.27))
    S['door'] = dict(pts=doorpoly(S, .94, -.175, .325), r=[.05] + [0] * 60); S['door']['r'] = [.04] + [0] * (len(S['door']['pts']) - 2) + [.06]
    rd = doorpoly(S, -.175, -1.33, .325, rear=[(-.93, .325), (-.985, .42), (-1.02, .56), (-1.10, .70), (-1.24, .82), (-1.32, .95)], front=[(-.175, .325)])
    S['grooves'] = [('x', rd, dict(closed=True)), ('y', rnd([(.735, .99), (.755, 1.35), (.735, 1.8), (.62, 2.13), (.35, 2.235), (-.35, 2.235), (-.62, 2.13), (-.735, 1.8), (-.755, 1.35), (-.735, .99)], .10), dict(a=.70, b=1.5)),
        ('y', [(.665, -1.80), (.665, -2.6)], dict(a=.95, b=1.4)), ('y', [(-.665, -1.80), (-.665, -2.6)], dict(a=.95, b=1.4)), ('z', rnd([(.665, 1.3), (.665, .80), (.55, .735), (-.55, .735), (-.665, .80), (-.665, 1.3)], .05), dict(a=-3, b=-1.8)),
        ('x', [(1.79, .60), (2.02, .655), (2.6, .665)], dict(a=.66, b=1.5)), ('x', [(1.79, .60), (2.02, .655), (2.6, .665)], dict(a=-1.5, b=-.66)), ('x', [(-1.78, .60), (-2.0, .70), (-2.6, .70)], dict(a=.66, b=1.5)), ('x', [(-1.78, .60), (-2.0, .70), (-2.6, .70)], dict(a=-1.5, b=-.66)), ('x', [(-1.55 + .075 * math.cos(a), .86 + .075 * math.sin(a)) for a in np.linspace(0, 6.283, 24, endpoint=False)], dict(a=-1.5, b=-.5, closed=True))]
    def details(c):
        headlamp(c, [(.475, .655), (.90, .705), (.92, .795), (.66, .765), (.475, .715)], [(.60, .708), (.71, .722)], [[(.50, .705), (.66, .752), (.86, .772)]], turn=[[(.80, .725), (.87, .735)]])
        grille(c, [(.0, .52), (.36, .52), (.43, .60), (.41, .705), (.0, .705)][1:4], 7); grille(c, [(.42, .245), (.52, .275), (.46, .385), (.40, .40)][:3], 3, frame=None)
        for s in (1, -1): c['recess']('z', rnd([(s * .60, .29), (s * .80, .32), (s * .80, .43), (s * .66, .40)], .02), 1.5, 4.6, .04); c['det'].append(tube(on(c, 'f', [(s * (.64 + .02 * i), .355 + .003 * i) for i in range(7)], -.02), .009, 'lampDrl', 8))
        taillamp(c, [(.44, .845), (.93, .835), (.93, .955), (.44, .925)], [[(.46, .865), (.86, .858), (.87, .935), (.46, .905)]], [[(.50, .886), (.68, .894)]], [[(.72, .893), (.84, .897)]], [[(.46, .885), (.48, .885)]]); c['det'].append(tube(on(c, 'r', [(x, .905) for x in np.linspace(-.43, .43, 24)], .002), .006, 'gloss', 6, .012))
        c['recess']('z', rnd([(-.30, .505), (.30, .505), (.27, .665), (-.27, .665)], .03), -3.6, -.9, .035, 'paint'); q = on(c, 'r', [(0, .585)], -.022)[0]; c['det'] += plate(q, -1, .05); q = on(c, 'f', [(0, .455)], .014)[0]; c['det'] += plate(q, 1, -.02)
        c['recess']('z', rnd([(-.62, .20), (.62, .20), (.56, .325), (-.56, .325)], .03), -3.6, -1.2, .03); [c['det'].append(tube([(s * .52, .275, -2.1), (s * .52, .275, on(c, 'r', [(s * .52, .275)], .004)[0][2])], .04, 'chrome', 20, .028)) for s in (1, -1)]
        for s in (1, -1): c['det'].append(tube(on(c, 'r', [(s * (.60 + .02 * i), .43) for i in range(9)], .001), .004, 'lensRed', 6, .014))
        handle(c, -.03, .83); handle(c, -1.10, .845, door=False); mirrors(c, .66, 1.045, .84); wipers(c, .975, 1.0)
        for s, k in SIDES: c['det'].append(tube(on(c, k, [(z, S['belt'] - .012 * z + .004) for z in np.linspace(.80, -1.50, 40)], .002), .005, 'chrome', 6)); c['det'].append(tube(on(c, k, [(z, .295) for z in np.linspace(.98, -.95, 24)], .003), .012, 'black', 8, .022))
        ypath(c, [(0, z) for z in np.linspace(-1.02, -1.20, 7)], .02, [.004, .012, .014, .016, .017, .015, .012], 'gloss', [.004, .015, .028, .04, .048, .05, .046]); c['det'].append(ellipsoid(on(c, 'f', [(0, .615)], .002)[0], (.05, .032, .008), 'chrome')); c['det'].append(ellipsoid(on(c, 'r', [(0, .985)], .002)[0], (.045, .028, .008), 'chrome'))
        c['det'] += under(S)
    S['details'] = details; S['interior'] = lambda S: interior(S, rear=-.72); return S

# ================================================================= suv
def suv():
    S = sedan(); S.update(name='suv', height=1.72, zf=2.35, zr=-2.36, belt=1.115, beltslope=-.03, zc=-.2, axles=(1.40, -1.38), arch=.412, wheel=(.370, .245, .255), track=.815, tumble=.34, spokes=6, archdepth=.52,
        top=[(2.4, .84), (2.3, .925), (2.1, .985), (1.8, 1.03), (1.4, 1.075), (1.0, 1.105), (.4, 1.12), (-1.4, 1.14), (-2.0, 1.15), (-2.4, 1.13)], roof=[(1.32, .98), (.62, 1.50), (.35, 1.635), (-.2, 1.700), (-1.1, 1.690), (-1.75, 1.64), (-2.02, 1.58), (-2.36, 1.08), (-2.5, .86)], roofblur=.06,
        bottom=[(2.4, .40), (2.1, .27), (1.9, .24), (-1.9, .25), (-2.1, .31), (-2.4, .42)], plan=[(2.4, .885), (1.9, .925), (1.4, .945), (.4, .955), (-.6, .955), (-1.4, .955), (-2.0, .93), (-2.4, .90)], gplan=[(1.0, .82), (.3, .855), (-.5, .86), (-1.4, .84), (-2.2, .80)],
        section=[(.2, .08), (.34, .035), (.50, .022), (.70, .004), (.90, .000), (1.03, .010), (1.12, .040), (1.25, .10)], nose=[(.2, .12), (.36, .02), (.55, .0), (.85, .012), (.93, .05), (1.05, .14)], tail=[(.2, .16), (.38, .02), (.60, .0), (.95, .03), (1.15, .06), (1.3, .10)],
        nosecurve=(.30, 2.7), tailcurve=(.18, 3.0), creases=[(.945, 1.0, -2.2, 1.7, .010, .020), (.52, .58, -.95, .95, .012, .025)], cavity=dict(floor=.40, z0=-2.05, z1=1.0), dlo=(-1.98, .95), clad=.44, flare=.026, privacy=True,
        windows={'F': (-.12, .86, .02), 'R': (-1.02, -.20, .02), 'Q': (-1.88, -1.13, .04)}, ws=dict(y0=1.12, y1=1.585, x0=.745, x1=.60, sag=-.02), rw=dict(y0=1.20, y1=1.575, x0=.66, x1=.58, sag=-.02, dz=1.4), hinge=(.90, .92), at_head=(.72, .86, 2.2), at_tail=(.78, 1.0, -2.25))
    pts = doorpoly(S, .93, -.16, .42); S['door'] = dict(pts=pts, r=[.04] + [0] * (len(pts) - 2) + [.06]); rd = doorpoly(S, -.16, -1.10, .42, rear=[(-.86, .42), (-.94, .52), (-.97, .66), (-1.05, .82), (-1.10, .95)], front=[(-.16, .42)])
    S['grooves'] = [('x', rd, dict(closed=True)), ('y', rnd([(.775, 1.02), (.80, 1.4), (.785, 1.9), (.70, 2.12), (.35, 2.25), (-.35, 2.25), (-.70, 2.12), (-.785, 1.9), (-.80, 1.4), (-.775, 1.02)], .10), dict(a=.88, b=1.6)), ('z', rnd([(.70, 1.62), (.745, 1.18), (.745, .80), (.62, .62), (-.62, .62), (-.745, .80), (-.745, 1.18), (-.70, 1.62)], .06), dict(a=-3, b=-1.8)),
        ('x', [(1.80, .74), (2.05, .80), (2.6, .81)], dict(a=.66, b=1.5)), ('x', [(1.80, .74), (2.05, .80), (2.6, .81)], dict(a=-1.5, b=-.66)), ('x', [(-1.78, .74), (-2.0, .78), (-2.6, .78)], dict(a=.72, b=1.5)), ('x', [(-1.78, .74), (-2.0, .78), (-2.6, .78)], dict(a=-1.5, b=-.72)), ('x', rnd([(-1.62, .93), (-1.44, .93), (-1.44, 1.06), (-1.62, 1.06)], .03), dict(a=-1.5, b=-.5, closed=True))]
    def details(c):
        headlamp(c, [(.50, .80), (.94, .845), (.95, .945), (.70, .925), (.50, .90)], [(.62, .862), (.74, .878)], [[(.53, .888), (.70, .912), (.90, .925)], [(.53, .822), (.60, .826)]], turn=[[(.82, .872), (.90, .88)]], r=.034)
        grille(c, [(.36, .56), (.46, .66), (.45, .89), (.30, .90)][:4], 6, m='gloss', r=.012, frame='chrome'); grille(c, [(.50, .33), (.58, .36), (.52, .48)], 2, frame=None, verts=9)
        for s in (1, -1): c['recess']('z', rnd([(s * .62, .47), (s * .86, .50), (s * .86, .64), (s * .68, .62)], .02), 1.5, 4.6, .04); q = on(c, 'f', [(s * .74, .555)], -.018)[0]; c['det'].append(cyl(q, .036, .02, 'z', 'lampDrl', 24))
        taillamp(c, [(.60, .985), (.96, .965), (.96, 1.10), (.60, 1.08)], [[(.63, 1.004), (.90, .99), (.90, 1.078), (.63, 1.062)]], [[(.66, 1.034), (.76, 1.034)]], [[(.79, 1.034), (.87, 1.034)]], [[(.63, 1.034), (.645, 1.034)]]); c['det'].append(tube(on(c, 'r', [(x, 1.03) for x in np.linspace(-.58, .58, 24)], .002), .006, 'gloss', 6, .014))
        c['recess']('z', rnd([(-.32, .78), (.32, .78), (.30, .93), (-.30, .93)], .03), -3.6, -.9, .03, 'paint'); c['det'] += plate(on(c, 'r', [(0, .852)], -.018)[0], -1, .06) + plate(on(c, 'f', [(0, .50)], .014)[0], 1, -.02)
        for s in (1, -1): c['det'].append(tube(on(c, 'r', [(s * (.58 + .025 * i), .56) for i in range(9)], .001), .004, 'lensRed', 6, .016)); ypath(c, [(s * .60, z) for z in np.linspace(.18, -1.85, 24)], [0] and .035, .011, 'alloy', .014); [ypath(c, [(s * .60, z), (s * .60, z - .10)], .012, .014, 'black', .03) for z in (.16, -.85, -1.75)]
        handle(c, -.02, .945); handle(c, -.98, .96, door=False); mirrors(c, .74, 1.19, .875, (.125, .092, .09)); wipers(c, 1.115, 1.145)
        for s, k in SIDES:
            for a in S['axles']: c['det'].append(tube(on(c, k, [(a + (S['arch'] + .028) * math.cos(t), S['wheel'][0] + (S['arch'] + .028) * math.sin(t)) for t in np.linspace(-.15, math.pi + .15, 32)], .003), .012, 'black', 6, .030, up=(1, 0, 0)))
            c['det'].append(tube(on(c, k, [(z, .43) for z in np.linspace(.96, -.94, 24)], .008), .016, 'black', 8, .045))
        c['det'] += under(S); q = c['ray'](1, (0, 0, -1.94), 2.5, .5); ys = float(c['ray'](1, (0, 0, -1.93), 2.5, .5)[1]); c['det'].append(rbox((0, ys - .004, -2.03), (1.14, .034, .24), .014, 'paint', (-.16, 0, 0))); c['det'].append(tube([(x, ys - .03, -2.152) for x in np.linspace(-.16, .16, 5)], .005, 'lampBrake', 6)); c['det'].append(tube(on(c, 'r', [(.02 + .05 * i, 1.215 + .004 * i) for i in range(9)], .014), .006, 'black', 6))
        ypath(c, [(0, z) for z in np.linspace(-1.50, -1.70, 7)], .02, [.004, .012, .014, .016, .017, .015, .012], 'gloss', [.004, .015, .028, .04, .048, .05, .046])
    S['details'] = details; S['interior'] = lambda S: interior(S, y=.60, zs=.12, rear=-.78, dash=.80, wheelz=.44, ytop=1.10); return S

# ================================================================= pickup
def pickup():
    S = suv(); S.update(name='pickup', height=1.82, zf=2.68, zr=-2.67, belt=1.185, beltslope=-.0, zc=.35, axles=(1.72, -1.50), arch=.432, wheel=(.390, .255, .23), rimkind='steel', track=.81, tumble=.30, privacy=False,
        top=[(2.7, .98), (2.6, 1.045), (2.3, 1.085), (1.8, 1.12), (1.4, 1.145), (.9, 1.165), (0, 1.17), (-2.0, 1.17), (-2.7, 1.17)], roof=[(1.62, 1.02), (.98, 1.57), (.72, 1.725), (.2, 1.795), (-.6, 1.785), (-2.8, 1.70)], roofblur=.06, cabrear=(-.86, .10),
        bottom=[(2.7, .46), (2.4, .33), (2.2, .31), (-2.2, .34), (-2.7, .42)], plan=[(2.7, .885), (2.2, .925), (1.7, .945), (.8, .945), (-.4, .945), (-1.5, .945), (-2.7, .925)], gplan=[(1.3, .82), (.6, .85), (0, .855), (-.9, .84)],
        section=[(.25, .07), (.40, .030), (.60, .015), (.80, .002), (1.0, .000), (1.10, .012), (1.18, .035), (1.3, .08)], nose=[(.3, .10), (.46, .02), (.65, .0), (.98, .012), (1.06, .05), (1.15, .12)], tail=[(.3, .06), (.50, .0), (1.2, .0), (1.3, .0)],
        nosecurve=(.27, 2.9), tailcurve=(.05, 4.0), kcorner=.07, creases=[(1.01, 1.03, -2.6, 2.0, .010, .02), (.56, .58, -.95, 1.2, .012, .03)], cavity=dict(floor=.48, z0=-.80, z1=1.32), dlo=(-.80, 1.30), clad=.0, flare=.030, bed=dict(w=.74, z0=-2.60, z1=-1.00, y=.66),
        windows={'F': (.22, 1.20, .02), 'R': (-.74, .14, .035)}, ws=dict(y0=1.185, y1=1.665, x0=.745, x1=.61, sag=-.02), rw=dict(y0=1.27, y1=1.63, x0=.60, x1=.56, sag=0, dz=.6), hinge=(.90, 1.25), at_head=(.74, .95, 2.52), at_tail=(.86, 1.0, -2.68))
    pts = doorpoly(S, 1.26, .18, .47); S['door'] = dict(pts=pts, r=[.04] + [0] * (len(pts) - 2) + [.06]); rd = doorpoly(S, .18, -.82, .47, rear=[(-.80, .47), (-.82, 1.12)], front=[(.18, .47)])
    S['grooves'] = [('x', rd, dict(closed=True)), ('y', rnd([(.785, 1.30), (.81, 1.7), (.80, 2.2), (.74, 2.45), (.35, 2.56), (-.35, 2.56), (-.74, 2.45), (-.80, 2.2), (-.81, 1.7), (-.785, 1.30)], .10), dict(a=.98, b=1.6)), ('x', [(-.945, .2), (-.945, 1.5)], dict(w=.022)), ('z', [(.775, .60), (.775, 1.4)], dict(a=-3, b=-2.3)), ('z', [(-.775, .60), (-.775, 1.4)], dict(a=-3, b=-2.3)), ('z', [(-.775, .60), (.775, .60)], dict(a=-3, b=-2.3, w=.012)),
        ('x', [(2.14, .80), (2.36, .87), (2.9, .88)], dict(a=.68, b=1.5)), ('x', [(2.14, .80), (2.36, .87), (2.9, .88)], dict(a=-1.5, b=-.68)), ('x', rnd([(-1.30, .99), (-1.12, .99), (-1.12, 1.12), (-1.30, 1.12)], .03), dict(a=.5, b=1.5, closed=True))]
    def details(c):
        headlamp(c, [(.53, .865), (.95, .885), (.95, 1.04), (.72, 1.035), (.53, 1.02)], [(.63, .95), (.75, .955)], [[(.55, .885), (.55, 1.0), (.90, 1.02)]], turn=[[(.85, .92), (.90, .925), (.90, .98)]], r=.042)
        grille(c, [(.38, .66), (.49, .74), (.49, 1.01), (.36, 1.035)], 4, m='black', r=.022, frame='black'); grille(c, [(.44, .42), (.50, .44), (.47, .57)], 3, frame=None)
        for s in (1, -1): c['recess']('z', rnd([(s * .64, .53), (s * .86, .55), (s * .86, .69), (s * .67, .68)], .02), 1.5, 4.6, .04); c['det'].append(cyl(on(c, 'f', [(s * .755, .612)], -.018)[0], .042, .02, 'z', 'lampDrl', 24))
        taillamp(c, [(.80, .80), (.98, .80), (.98, 1.12), (.80, 1.12)], [[(.825, .99), (.90, .99), (.90, 1.095), (.825, 1.095), (.825, .99)]], [[(.85, 1.02), (.88, 1.02), (.88, 1.07)]], [[(.83, .945), (.90, .945)]], [[(.83, .87), (.90, .87)]], zmax=-2.3)
        c['recess']('z', rnd([(-.17, .98), (.17, .98), (.17, 1.07), (-.17, 1.07)], .02), -3.6, -2.4, .03, 'black'); c['det'].append(rbox((0, 1.035, -2.665), (.26, .03, .03), .008, 'black'))
        c['det'] += [rbox((0, .52, -2.74), (1.72, .16, .17), .03, 'steelrim'), rbox((0, .604, -2.74), (1.30, .008, .13), .002, 'black')] + plate((0, .515, -2.832), -1) + plate(on(c, 'f', [(0, .60)], .016)[0], 1, -.02)
        for s, k in SIDES:
            c['det'].append(rbox((s * .845, 1.178, -1.80), (.13, .024, 1.62), .010, 'black')); c['det'].append(tube([(s * .82, .40, -.86), (s * .85, .40, -.6), (s * .85, .40, .95), (s * .82, .40, 1.2)], .04, 'black', 12, .028))
            for z in (-.5, .8): c['det'].append(tube([(s * .84, .40, z), (s * .6, .46, z)], .02, 'frame', 8))
            for a in S['axles']: c['det'].append(tube(on(c, k, [(a + (S['arch'] + .028) * math.cos(t), S['wheel'][0] + (S['arch'] + .028) * math.sin(t)) for t in np.linspace(-.05, math.pi + .05, 32)], .004), .012, 'black', 6, .032, up=(1, 0, 0)))
            c['det'].append(rbox((s * .63, .86, -1.50), (.20, .38, .92), .05, 'paint')); c['det'].append(tube([(s * .56, 1.17, -.98), (s * .54, 1.62, -1.03), (0, 1.70, -1.04)] if s > 0 else [(s * .56, 1.17, -.98), (s * .54, 1.62, -1.03), (0, 1.70, -1.04)], .028, 'black', 12))
            c['det'].append(tube([(s * .56, 1.55, -1.04), (s * .60, 1.18, -1.75)], .024, 'black', 12)); c['det'].append(rbox((s * .84, .42, -2.02), (.24, .36, .012), .004, 'rubber'))
        for i in range(9): c['det'].append(rbox((-.6 + i * .15, .672, -1.80), (.06, .02, 1.56), .006, 'paint'))
        handle(c, .34, 1.01, m='black'); handle(c, -.66, 1.01, m='black', door=False); mirrors(c, 1.02, 1.27, .87, (.13, .105, .085), 'black'); wipers(c, 1.185, 1.215); c['det'] += under(S)
        for s in (1, -1): c['det'].append(rbox((s * .42, .45, -.1), (.08, .13, 4.6), .01, 'frame'))
        c['det'].append(tube([(.62, 1.13, 1.52), (.66, 1.75, 1.36)], .003, 'black', 5))
    S['details'] = details; S['interior'] = lambda S: interior(S, y=.68, zs=.46, rear=-.36, dash=1.14, wheelz=.78, ytop=1.175); return S

# ================================================================= van
def van():
    S = suv(); S.update(name='van', dlotop=2.06, height=2.5, zf=2.96, zr=-2.94, belt=1.26, beltslope=0, zc=1.55, axles=(1.95, -1.70), arch=.395, wheel=(.350, .235, .215), rimkind='steel', track=.86, tumble=.095, voxel=.028, privacy=False, gcurve=.04, kroof=.16, wscurve=.16,
        top=[(3.0, .90), (2.9, 1.00), (2.7, 1.10), (2.4, 1.20), (2.1, 1.26), (1.5, 1.27), (-3.0, 1.27)], roof=[(2.75, .98), (2.38, 1.30), (1.75, 2.10), (1.45, 2.36), (.9, 2.46), (0, 2.49), (-2.5, 2.48), (-3.1, 2.45)], roofblur=.09, cabrear=(-2.90, .035),
        bottom=[(3.0, .36), (2.7, .25), (2.4, .23), (-2.4, .28), (-3.0, .36)], plan=[(3.0, .92), (2.5, .985), (2.0, 1.005), (1.0, 1.01), (-1.7, 1.01), (-3.0, .995)], gplan=[(2.3, .90), (1.6, .955), (1.0, .975), (-1.7, .98), (-3.0, .965)],
        section=[(.2, .07), (.34, .030), (.55, .012), (.80, .0), (1.05, .004), (1.2, .02), (1.35, .045)], nose=[(.25, .08), (.40, .0), (.62, .0), (.80, .045), (1.0, .14)], tail=[(.25, .05), (.45, .0), (1.4, .0)], nosecurve=(.36, 2.6), tailcurve=(.07, 4.0), kcorner=.09,
        creases=[(.62, .62, -2.8, 1.4, .010, .03), (1.12, 1.12, -2.8, 1.9, .007, .03)], cavity=dict(floor=.46, z0=-2.84, z1=2.05), dlo=(1.02, 2.12), clad=.36, flare=.020, windows={'F': (1.08, 2.02, .05)}, ws=dict(y0=1.32, y1=2.14, x0=.84, x1=.76, sag=-.05), rw=dict(y0=1.38, y1=2.05, x0=.74, x1=.70, sag=0, dz=3.5), hinge=(.95, 2.02), at_head=(.80, .92, 2.72), at_tail=(.93, 1.05, -2.93))
    pts = [(.98, .42), (.98, 2.18)] + [(z, roofline(S)(z, .05)) for z in np.linspace(1.55, 2.16, 8)] + [(2.20, 1.22), (2.10, 1.12)] + [(1.95 + .425 * math.cos(t), .35 + .425 * math.sin(t)) for t in np.linspace(1.45, 2.55, 8)] + [(1.52, .42)]; S['door'] = dict(pts=pts, r=[.05, .08] + [0] * (len(pts) - 3) + [.03])
    def slide(s): return [('x', rnd([(.90, .42), (.90, 2.22), (-.42, 2.22), (-.42, .42)], .08), dict(a=s * .5, b=s * 1.5, closed=True))]
    S['grooves'] = slide(1) + slide(-1) + [('x', [(-.42, 1.21), (-2.55, 1.21)], dict(w=.03)), ('y', rnd([(.80, 2.2), (.80, 2.5), (.62, 2.74), (-.62, 2.74), (-.80, 2.5), (-.80, 2.2)], .08), dict(a=.95, b=1.32)), ('z', [(0, .52), (0, 2.6)], dict(a=-4, b=-2.6)), ('z', rnd([(.84, .52), (.80, 2.28), (-.80, 2.28), (-.84, .52)], .08), dict(a=-4, b=-2.6, closed=True)),
        ('x', [(2.36, .60), (2.55, .70), (3.2, .72)], dict(a=.62, b=1.5)), ('x', [(2.36, .60), (2.55, .70), (3.2, .72)], dict(a=-1.5, b=-.62)), ('x', rnd([(-1.95, 1.42), (-.62, 1.42), (-.62, 2.12), (-1.95, 2.12)], .08), dict(w=.02, closed=True)), ('x', rnd([(-2.72, 1.42), (-2.08, 1.42), (-2.08, 2.12), (-2.72, 2.12)], .08), dict(w=.02, closed=True)), ('x', rnd([(.80, 1.42), (-.32, 1.42), (-.32, 2.12), (.80, 2.12)], .08), dict(w=.02, closed=True)), ('x', rnd([(.93, .50), (.77, .50), (.77, .64), (.93, .64)], .03), dict(a=.5, b=1.5, closed=True))]
    def details(c):
        headlamp(c, [(.56, .82), (.96, .84), (.97, 1.05), (.86, 1.03), (.58, .92)], [(.68, .885), (.80, .915)], [[(.60, .91), (.84, 1.005), (.92, 1.02)]], turn=[[(.90, .87), (.915, .96)]], r=.044)
        grille(c, [(.48, .66), (.52, .72), (.48, .90), (.30, .915)], 4, m='black', r=.015, frame=None); grille(c, [(.60, .32), (.66, .35), (.60, .50)], 4, frame=None, m='black')
        taillamp(c, [(.88, .82), (1.03, .82), (1.03, 1.42), (.88, 1.42)], [[(.92, 1.20), (.92, 1.38)]], [[(.94, 1.06), (.94, 1.16)]], [[(.94, .94), (.94, 1.02)]], [[(.94, .85), (.94, .90)]], zmax=-2.6)
        c['det'] += plate(on(c, 'r', [(-.42, .78)], .014)[0], -1) + plate(on(c, 'f', [(0, .575)], .014)[0], 1, .0) + [rbox((0, .42, -2.96), (1.7, .16, .14), .03, 'black'), rbox((-.12, 1.05, -2.965), (.04, .22, .03), .01, 'black')]
        for s, k in SIDES:
            for y in (.75, 1.65, 2.1): c['det'].append(cyl(tuple(on(c, 'r', [(s * .855, y)], .006)[0]), .016, .09, 'y', 'paint', 12))
            c['det'].append(tube(on(c, k, [(z, .60) for z in np.linspace(-1.20, 1.50, 24)], .004), .008, 'black', 8, .05)); c['det'].append(tube(on(c, k, [(z, .60) for z in np.linspace(-2.12, -2.85, 8)], .004), .008, 'black', 8, .05))
        handle(c, 1.10, 1.13, m='black'); 
        for s, k in SIDES:
            o = [rbox((s * 1.14, 1.50, 1.98), (.19, .30, .10), .035, 'black', (0, s * .15, 0), 3), rbox((s * 1.14, 1.53, 1.925), (.155, .20, .008), .003, 'chrome', (0, s * .15, 0)), rbox((s * 1.14, 1.395, 1.925), (.155, .055, .008), .003, 'chrome', (0, s * .15, 0)), tube([(s * .92, 1.36, 2.0), (s * 1.10, 1.36, 1.99)], .025, 'black', 10)]
            for q in o: q['door'] = k; c['det'].append(q)
        wipers(c, 1.30, 1.335, ((.80, .06), (-.02, -.76))); c['det'] += under(S)
    S['details'] = details
    def intr(S):
        o = interior(S, x=.46, y=.92, zs=1.30, dash=1.98, wheelz=1.63, ytop=1.28, console=False); o += seat(-.02, .92, 1.30, .40) + [rbox((0, 1.35, .86), (1.84, 1.75, .03), .008, 'headliner')]; return o
    S['interior'] = intr; return S

if __name__ == '__main__':
    if KIND in ('sedan', 'suv', 'pickup', 'van'): build_car(globals()[KIND]())
    elif KIND.endswith('truck'): import trucks; trucks.build(KIND)
    else: import boats; boats.build(KIND)
    export(OUT)
