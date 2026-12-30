"""Light box truck and heavy tipper truck: implicit cab, frame and body from bevelled solids."""
from kitlib import *
import cars
from cars import *
import build as B

def cab(S):
    """Shared cab-over cab through build_car without wheels handled there."""
    return S
def box_cab(kind):
    heavy = kind == 'tipper-truck'; S = B.van()
    W = 1.24 if heavy else 1.09; H = 3.0 if heavy else 2.42; y0 = .78 if heavy else .52; zf = 3.68 if heavy else 3.78; zb = zf - (2.05 if heavy else 1.85); belt = 1.98 if heavy else 1.42; axf = 2.60 if heavy else 2.75; axr = -1.75 if heavy else -1.65
    zt = zf - .16
    S.update(name=kind, dlotop=H - .30, lampwrap=.36, height=H, zf=zf, zr=zb, belt=belt, beltslope=0, zc=zf - .7, axles=(axf, axr), arch=.60 if heavy else .50, wheel=(.51, .315, .285) if heavy else (.42, .225, .222), track=1.02 if heavy else .90, tumble=.05, voxel=.03, gcurve=.0, kroof=.13, wscurve=.12, kfillet=.05, rcrown=.03,
        top=[(zf + .2, belt - .10), (zf, belt - .06), (zf - .3, belt + .02), (zb - 1, belt + .02)], roof=[(zf + .10, belt - .3), (zf - .02, belt + .05), (zf - .30, H - .10), (zf - .55, H - .01), (zb - 1, H)], roofblur=.05, cabrear=(zb + .01, .0),
        bottom=[(zf, y0 - .12 if heavy else y0 - .16), (zf - .3, y0 - .18), (zb - 1, y0 - .04)], plan=[(zf, W - .02), (zf - .5, W), (zb - 1, W)], gplan=[(zf, W - .05), (zf - .5, W - .03), (zb - 1, W - .03)], section=[(y0 - .2, .05), (y0 + .1, .012), (belt - .45, .0), (belt - .1, .008), (belt + .1, .03)], secblur=.05,
        nose=[(y0 - .2, .04), (y0 + .05, .0), (belt - .5, .005), (belt - .1, .03), (belt + .2, .09)], tail=[(0, 0), (3, 0)], nosecurve=(.16, 3.2), tailcurve=(.02, 4), kcorner=.10, kshoulder=.06, creases=[(belt - .22, belt - .22, zb - .6, zf + .4, .006, .02)], cavity=dict(floor=y0 + .42, z0=zb + .06, z1=zf - .38), dlo=(zb + .42, zf - .25), clad=y0 + .02, flare=.014, archdepth=.35,
        windows={'F': (zb + .52, zf - .32, .05)}, ws=dict(y0=belt - .02, y1=H - .30, x0=W - .13, x1=W - .17, sag=-.02), rw=None, hinge=(W - .06, zf - .22), at_head=(W - .24, y0 + .16, zf - .06), at_tail=(1.0, .82, -3.55))
    f = zf - .19; r = zb + .44; pts = [(r, y0 + .40 if heavy else y0 + .30), (r, H - .17)] + [(z, B.roofline(S)(z, .05)) for z in np.linspace(zf - .55, zf - .24, 6)] + [(f, belt - .05), (f, y0 + .62 if heavy else y0 + .52)] + [(axf + (S['arch'] + .03) * math.cos(t), S['wheel'][0] + (S['arch'] + .03) * math.sin(t)) for t in (np.linspace(.9, 1.9, 6) if not heavy else [.9])]
    if heavy: pts = pts[:-1] + [(f, y0 + .40)]
    S['door'] = dict(pts=pts, r=[.05, .08] + [0] * (len(pts) - 3) + [.03])
    S['grooves'] = [('z', rnd([(W - .16, y0 + .42), (W - .16, belt - .13), (-W + .16, belt - .13), (-W + .16, y0 + .42)], .05), dict(a=2, b=5, closed=True)), ('x', [(zf - .19, y0 + .30), (zf + .3, y0 + .30)], dict())]
    def details(c):
        hw = W - .10; y = y0 + .16; B.headlamp(c, [(hw - .40, y - .12), (hw + .02, y - .12), (hw + .04, y + .11), (hw - .40, y + .08)], [(hw - .30, y - .02), (hw - .15, y - .015)], [[(hw - .37, y + .055), (hw - .02, y + .085)]], turn=[[(hw - .04, y - .08), (hw - .03, y + .05)]], r=.05, depth=.11)
        if heavy: B.grille(c, [(.62, y0 + .36), (.80, y0 + .42), (.80, belt - .22), (.70, belt - .18)], 7, m='gloss', r=.022, frame='chrome', depth=.07); B.grille(c, [(.55, y0 - .06), (.60, y0 - .02), (.56, y0 + .16)], 3, m='black', r=.02, frame=None)
        else: B.grille(c, [(.50, y0 + .36), (.58, y0 + .40), (.56, y0 + .52), (.40, y0 + .54)], 3, m='black', r=.014, frame='black'); B.grille(c, [(.50, y0 - .08), (.55, y0 - .05), (.50, y0 + .06)], 3, m='black', r=.014, frame=None)
        c['det'] += B.plate(B.on(c, 'f', [(0, y0 + .24 if heavy else y0 + .16)], .016)[0], 1)
        for s, k in SIDES2:
            hy = belt - .28; P = [(s * (W + .03), hy, zb + .54), (s * (W + .035), hy, zb + .74)]; arm = lambda y, z: tuple(B.on(c, k, [(z, y)], -.015)[0]); c['cut'](prism('x', rnd([(zb + .53, hy - .04), (zb + .76, hy - .04), (zb + .76, hy + .04), (zb + .53, hy + .04)], .02), s * (W - .035), s * 1.5, 'black')); q = tube(P, .012, 'black', 10, .022); q['door'] = k; c['det'].append(q)
            mz = zf + .02; mx = W + .16; o = [rbox((s * mx, belt + .42, mz), (.24, .46, .12), .035, 'black', (0, s * .12, 0), 3), rbox((s * mx, belt + .47, mz - .064), (.19, .30, .008), .003, 'chrome', (0, s * .12, 0)), rbox((s * mx, belt + .25, mz - .064), (.19, .10, .008), .003, 'chrome', (0, s * .12, 0)), tube([arm(belt + .58, zf - .40), (s * (mx - .02), belt + .62, mz)], .016, 'black', 8), tube([arm(belt + .05, zf - .26), (s * (mx - .02), belt + .16, mz)], .016, 'black', 8)]
            for q in o: q['door'] = k; c['det'].append(q)
            for i in range(3 if heavy else 1): c['det'].append(rbox((s * (W - .07), y0 - .10 + i * .30 + (.02 if heavy else 0), axf + (.72 if heavy else -.70)), (.12, .035, .36), .01, 'black'))
        B.wipers(c, belt + .0, belt + .035, ((W - .25, .10), (.0, -W + .35))); 
        if heavy: c['det'].append(rbox((0, H - .24, zf + .02), (2.05, .03, .26), .012, 'gloss', (.35, 0, 0))); [c['det'].append(cyl((s * .85, H + .06, zf - .75), .07, .13, 'y', 'lampTurnL', 16, r2=.05)) for s in (1, -1)]
        for s in (1, -1): c['det'].append(rbox((s * .32, H - (.0 if heavy else .005), zf - .55), (.10, .03, .05), .01, 'lampDrl'))
    S['details'] = details
    def intr(S):
        yy = y0 + .66; o = B.interior(S, x=.62 if heavy else .52, y=yy, zs=zb + .82, dash=zf - .52, wheelz=zf - .90, ytop=belt - .04, console=False); o += seat(-.05, yy, zb + .80, .42) + [rbox((0, (belt + H) / 2 - .1, zb + .10), (2 * W - .25, H - belt + .5, .03), .008, 'headliner')]; return o
    S['interior'] = intr; return S
SIDES2 = ((1, 'L'), (-1, 'R'))

def chassis(S, zr, y, w=.42, heavy=False):
    o = []; zf = S['zf'] - .5
    for s in (1, -1): o += [rbox((s * w, y, (zf + zr) / 2), (.03, .24, zf - zr), .004, 'frame'), rbox((s * (w - .03), y + .11, (zf + zr) / 2), (.08, .02, zf - zr), .004, 'frame'), rbox((s * (w - .03), y - .11, (zf + zr) / 2), (.08, .02, zf - zr), .004, 'frame')]
    for z in np.arange(zr + .1, zf, .95): o.append(rbox((0, y, z), (w * 2, .16, .07), .01, 'frame'))
    R = S['wheel'][0]
    for a in S['axles']:
        o.append(cyl((0, R, a), .07, S['track'] * 1.6, 'x', 'frame', 16))
        for s in (1, -1): o += [tube([(s * w, y - .06, a - .75), (s * w, R + .10, a - .2), (s * w, R + .10, a + .2), (s * w, y - .06, a + .75)], .035, 'frame', 8, .045), cyl((s * (w + .08), (R + y) / 2 + .1, a - .15), .035, .4, 'y', 'frame', 10)]
    o += [ellipsoid((0, R, S['axles'][1]), (.22, .22, .24), 'frame', 2.4), tube([(0, R + .02, S['axles'][1] + .2), (0, y - .02, S['axles'][0] - .9)], .05, 'frame', 12)]; return o
def underride(z, w, y):
    o = [rbox((0, y, z), (w, .12, .08), .012, 'frame')] + [rbox((s * .42, y + .18, z + .02), (.05, .36, .06), .008, 'frame') for s in (1, -1)]
    for s, k in SIDES2:
        x = s * (w / 2 - .26); o += [rbox((x, y + .17, z + .01), (.46, .15, .07), .012, 'black')]; 
        for i, (m, ww) in enumerate((('lampTail', .11), ('lampBrake', .11), ('lampTurn' + k, .09), ('lampReverse', .06))): o.append(rbox((x + s * (.16 - .115 * i), y + .17, z - .032), (ww - .012, .115, .016), .006, m))
    return o + B.plate((0, y + .13, z - .05), -1)
def fender(s, x, z, R, w, m='black'):
    P = [(z + (R + .09) * math.cos(t), R + (R + .09) * math.sin(t)) for t in np.linspace(.25, math.pi - .25, 18)]; V = [(s * (x + e * w / 2), v + dy, u) for u, v in P for e, dy in ((-1, 0), (1, 0), (1, .012), (-1, .012))]; n = len(P); F = [(i * 4 + k, i * 4 + (k + 1) % 4, i * 4 + 4 + (k + 1) % 4, i * 4 + 4 + k) for i in range(n - 1) for k in range(4)]; return raw(V, F, m)

def build(kind):
    heavy = kind == 'tipper-truck'; S = box_cab(kind); base = S['interior']; R, Wd, rim = S['wheel']; axr = S['axles'][1]
    extra = []
    if not heavy:
        zr = -3.72; zf = 1.78; y0 = 1.02; y1 = 3.35; w = 2.40; L = zf - zr; zc = (zf + zr) / 2; e = extra; fy = .82
        e += chassis(S, zr + .1, fy); e.append(rbox((0, (y0 + y1) / 2, zc), (w, y1 - y0, L), .012, 'cargo', seg=2)); e.append(rbox((0, y0 - .03, zc), (w + .02, .10, L + .02), .012, 'steel'))
        for s in (1, -1):
            for y in (y0 + .02, y1 - .01): e.append(rbox((s * (w / 2 - .012), y, zc), (.06, .075, L + .03), .014, 'steel'))
            for z in (zr, zf): e.append(rbox((s * (w / 2 - .012), (y0 + y1) / 2, z), (.06, y1 - y0 + .03, .06), .016, 'steel'))
            for i in range(1, 5): e.append(rbox((s * (w / 2 + .002), (y0 + y1) / 2, zr + L * i / 5), (.006, y1 - y0 - .10, .035), .002, 'cargo'))
            for i in range(26): e.append(cyl((s * (w / 2 + .012), y0 + .02, zr + .1 + i * (L - .2) / 25), .008, .012, 'x', 'steel', 8))
            for i in range(4): e.append(rbox((s * (w / 2 + .008), y0 - .03, zr + .5 + i * 1.5), (.012, .045, .10), .004, 'lampTurnL'))
            # side guards, boxes, rails
            for y in (.52, .74): e.append(rbox((s * 1.14, y, .38), (.03, .09, 1.95), .008, 'steel'))
            for z in (-.4, 1.15): e.append(rbox((s * 1.10, .72, z), (.04, .5, .05), .008, 'frame'))
            e.append(fender(s, .93, axr, R, .52)); e.append(rbox((s * .93, .42, axr - R - .16), (.50, .5, .012), .004, 'rubber'))
        # rear doors
        for x in (0, .002): pass
        e.append(rbox((0, (y0 + y1) / 2, zr - .004), (.02, y1 - y0 - .08, .02), .004, 'black'))
        for s in (1, -1):
            e.append(rbox((s * (w / 4), (y0 + y1) / 2, zr - .008), (w / 2 - .08, y1 - y0 - .12, .022), .008, 'cargo'))
            for f in (.16, .42): e.append(cyl((s * (.06 + f), (y0 + y1) / 2, zr - .045), .013, y1 - y0 - .02, 'y', 'steel', 12)); [e.append(rbox((s * (.06 + f), y, zr - .035), (.075, .05, .03), .005, 'steel')) for y in (y0 + .05, y0 + .7, y0 + 1.5, y1 - .06)]; e.append(rbox((s * (.06 + f + .15), y0 + .55, zr - .055), (.32, .03, .012), .004, 'steel'))
            for i in range(4): e.append(rbox((s * (w / 2 - .06), y0 + .2 + i * .62, zr - .016), (.14, .06, .02), .005, 'steel'))
            e.append(rbox((s * (w / 2 - .12), y1 - .035, zr - .025), (.10, .04, .02), .006, 'lampTail'))
        e.append(rbox((0, .78, .62), (.5, .42, .9), .06, 'frame')); e.append(cyl((-.86, .66, .9), .24, .8, 'z', 'alloy', 32, bevel=.03)); e.append(rbox((.84, .68, .9), (.42, .40, .62), .03, 'black')); e += underride(zr + .12, 2.2, .50)
    else:
        zr = -3.60; e = extra; fy = 1.02; e += chassis(S, zr + .35, fy, .43, True)
        # tub: open trapezoid with 5 mm look thickness, ribs, top rail, canopy over the cab
        a, b = 1.42, zr; yb, yt = 1.36, 2.72; wb, wt = 1.06, 1.24; t = .035
        outer = [(-wb, yb), (wb, yb), (wt, yt), (-wt, yt)]; tub = prism('z', outer, a, b, 'tipper'); innerp = prism('z', [(-wb + t, yb + t), (wb - t, yb + t), (wt - t, yt + .1), (-wt + t, yt + .1)], a - t, b + t, 'tipper'); cut(tub, innerp); e.append(tub)
        for s in (1, -1):
            for i in range(9):
                z = a - .10 - i * (a - b - .20) / 8; e.append(tube([(s * (wb + .035), yb + .02, z), (s * (wt + .035), yt - .02, z)], .05, 'tipper', 4, .055))
            e.append(rbox((s * (wt + .01), yt, (a + b) / 2), (.13, .12, a - b + .04), .02, 'tipper')); e.append(rbox((s * (wb - .02), yb - .03, (a + b) / 2), (.12, .10, a - b), .012, 'tipper')); e.append(rbox((s * .40, yb - .10, (a + b) / 2 - .1), (.09, .16, a - b - .3), .01, 'frame'))
            e.append(fender(s, .93, axr, R, .66)); e.append(rbox((s * .93, .55, axr - R - .20), (.60, .62, .014), .004, 'rubber')); e.append(rbox((s * 1.0, 2.85, a - .02), (.10, .30, .08), .012, 'tipper'))
            for y in (.62, .88): e.append(rbox((s * 1.17, y, .42), (.03, .11, 1.55), .01, 'steel'))
        for i in range(5): e.append(rbox((-.92 + i * .46, (yb + yt) / 2, b - .03), (.09, yt - yb - .04, .07), .012, 'tipper'))
        for y in (yb + .08, yt - .06): e.append(rbox((0, y, b - .035), (2.36, .11, .08), .014, 'tipper'))
        for s in (1, -1): e.append(cyl((s * .95, yt + .05, b - .02), .045, .16, 'x', 'steel', 16)); e.append(tube([(s * 1.12, yb + .02, b - .02), (s * 1.12, yb - .16, b + .06)], .03, 'steel', 8))
        e.append(rbox((0, 2.94, a - .02), (2.42, .42, .05), .012, 'tipper')); e.append(rbox((0, 3.13, a + .62), (2.42, .05, 1.35), .014, 'tipper', (-.03, 0, 0))); [e.append(rbox((x, 3.08, a + .60), (.06, .09, 1.25), .01, 'tipper', (-.03, 0, 0))) for x in (-1.12, -.5, .5, 1.12)]
        e.append(cyl((0, 1.75, a + .16), .13, 1.5, 'y', 'frame', 20)); e.append(cyl((0, 2.55, a + .16), .09, .3, 'y', 'steel', 18))
        # lumpy load of gravel
        n = 46; V = [((i / n * 2 - 1) * (wt - t - .02), yt - .30 + .34 * (1 - (i / n * 2 - 1) ** 2) * (1 - (j / 60 * 2 - 1) ** 4) + .05 * math.sin(i * 2.1 + j * 1.3) * math.cos(j * 1.7 - i) + .03 * math.sin(i * 5.3 + j * 7.7), b + t + (a - b - 2 * t) * j / 60) for i in range(n + 1) for j in range(61)]; e.append(raw(V, [(i * 61 + j, i * 61 + j + 1, i * 61 + 62 + j, i * 61 + 61 + j) for i in range(n) for j in range(60)], 'gravel'))
        e.append(rbox((-.98, .86, .55), (.55, .56, 1.15), .10, 'alloy', seg=4)); [e.append(rbox((-.98, .86, z), (.575, .585, .05), .10, 'steel', seg=4)) for z in (.2, .9)]; e.append(rbox((.98, .84, .75), (.50, .50, .62), .04, 'black')); e.append(cyl((.95, .72, .12), .15, .6, 'z', 'frame', 24)); e.append(cyl((1.02, 1.9, 1.50), .07, 2.2, 'y', 'chrome', 18)); e.append(cyl((1.02, 1.8, 1.50), .10, 1.2, 'y', 'steel', 18)); e += underride(zr + .10, 2.3, .62)
    S['interior'] = lambda S: base(S) + extra
    S['dualrear'] = True; build_car(S)
