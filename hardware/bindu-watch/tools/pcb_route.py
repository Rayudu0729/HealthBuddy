"""Task 2 routing (PLAN.md): critical routes by script, the rest by Freerouting.

Run after tools/pcb_build.py with KiCad's python:
    python.exe tools/pcb_route.py            # all stages
Stages:
 1. rule areas: WROOM antenna keep-out (all layers), In2 track/via keep-out under the RF feeds
    (In2 is the CPWG reference plane for the bottom-layer feeds), battery zone marker.
 2. RF feeds: 50 ohm CPWG (RF50 netclass, W/gap from tools/impedance.py) modem pad -> pi pads
    -> u.FL on B.Cu, no vias/bends, GND via fence every 1.5 mm both sides.
 3. GND: every SMD GND pad gets its own via to the In1 GND plane (dog-bone or via-in-pad for
    the big modem/WROOM GND pads); GND is then removed from the Freerouting job.
 4. Freerouting (DSN export -> freerouting-cli -> SES import) for all remaining nets.
 5. zones: In1 solid GND, In2/F/B GND fill, VBAT_MODEM pours (B.Cu + In2) at the modem; fill.
"""
import os, sys, math, re, subprocess, shutil
import pcbnew
from pcb_common import *

TMP = os.path.join(OUT, "route_tmp")

def P(v): return pcbnew.ToMM(v)

# ------------------------------------------------------------------------------------------
def add_zone(b, net, layers, poly, prio=0, name="", rule=None, clearance=0.2, min_w=0.18,
             connect=pcbnew.ZONE_CONNECTION_THERMAL):
    z = pcbnew.ZONE(b)
    ls = pcbnew.LSET()
    for l in layers:
        ls.AddLayer(l)
    z.SetLayerSet(ls)
    ol = z.Outline(); ol.NewOutline()
    for x, y in poly:
        ol.Append(mm(x), mm(y))
    if name:
        z.SetZoneName(name)
    if rule is not None:
        z.SetIsRuleArea(True)
        z.SetDoNotAllowTracks("tracks" in rule); z.SetDoNotAllowVias("vias" in rule)
        z.SetDoNotAllowPads("pads" in rule); z.SetDoNotAllowZoneFills("zones" in rule)
        z.SetDoNotAllowFootprints("footprints" in rule)
    else:
        z.SetNet(b.FindNet(net))
        z.SetAssignedPriority(prio)
        z.SetLocalClearance(mm(clearance))
        z.SetMinThickness(mm(min_w))
        z.SetPadConnection(connect)
        z.SetThermalReliefGap(mm(0.2)); z.SetThermalReliefSpokeWidth(mm(0.25))
        z.SetIslandRemovalMode(pcbnew.ISLAND_REMOVAL_MODE_ALWAYS)
    b.Add(z)
    return z

def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]

def track(b, net, layer, a, c, w):
    t = pcbnew.PCB_TRACK(b)
    t.SetStart(pt(*a)); t.SetEnd(pt(*c)); t.SetWidth(mm(w)); t.SetLayer(layer)
    t.SetNet(b.FindNet(net)); t.SetLocked(True)
    b.Add(t)
    return t

def via(b, net, x, y, d=0.45, h=0.25, locked=True):
    v = pcbnew.PCB_VIA(b)
    v.SetPosition(pt(x, y)); v.SetWidth(mm(d)); v.SetDrill(mm(h))
    v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu); v.SetViaType(pcbnew.VIATYPE_THROUGH)
    v.SetNet(b.FindNet(net)); v.SetLocked(locked)
    b.Add(v)
    return v

def fp(b, ref):
    return b.FindFootprintByReference(ref)

def padpos(b, ref, num):
    for p in fp(b, ref).Pads():
        if p.GetNumber() == str(num):
            q = p.GetPosition(); return P(q.x), P(q.y)
    raise KeyError((ref, num))

# ------------------------------------------------------------------------------------------
# Obstacle model for via placement (axis-aligned boxes; all parts are at 0/90/180/270 deg)
# ------------------------------------------------------------------------------------------
class Obstacles:
    def __init__(self, b):
        self.items = []   # (x0,y0,x1,y1, net, layers:set or None=all)
        self.vias = []
        for f in b.GetFootprints():
            for p in f.Pads():
                bb = p.GetBoundingBox()
                lay = set()
                for l in (pcbnew.F_Cu, pcbnew.In1_Cu, pcbnew.In2_Cu, pcbnew.B_Cu):
                    if p.IsOnLayer(l):
                        lay.add(l)
                if p.GetAttribute() in (pcbnew.PAD_ATTRIB_PTH, pcbnew.PAD_ATTRIB_NPTH):
                    lay = None
                    self.vias.append((P(p.GetPosition().x), P(p.GetPosition().y)))
                self.items.append((P(bb.GetX()), P(bb.GetY()), P(bb.GetRight()), P(bb.GetBottom()), p.GetNetname(), lay))
        for t in b.GetTracks():
            self.add_track(t)
        self.areas = []   # (bbox, disallow_vias, disallow_tracks, layers)
        zones = list(b.Zones())
        for f in b.GetFootprints():
            zones += list(f.Zones())
        for z in zones:
            if z.GetIsRuleArea():
                bb = z.GetBoundingBox()
                self.areas.append(((P(bb.GetX()), P(bb.GetY()), P(bb.GetRight()), P(bb.GetBottom())),
                                   z.GetDoNotAllowVias(), z.GetDoNotAllowTracks(),
                                   {l for l in (pcbnew.F_Cu, pcbnew.In1_Cu, pcbnew.In2_Cu, pcbnew.B_Cu) if z.IsOnLayer(l)}))

    def in_area(self, x, y, r, is_via, layer=None):
        for (x0, y0, x1, y1), nv, nt, lays in self.areas:
            if x0 - r <= x <= x1 + r and y0 - r <= y <= y1 + r:
                if is_via and nv:
                    return True
                if not is_via and nt and (layer in lays):
                    return True
        return False

    def add_track(self, t):
        if t.GetClass() == "PCB_VIA":
            q = t.GetPosition(); r = P(t.GetWidth(pcbnew.F_Cu)) / 2
            self.vias.append((P(q.x), P(q.y)))
            self.items.append((P(q.x) - r, P(q.y) - r, P(q.x) + r, P(q.y) + r, t.GetNetname(), None))
        else:
            s, e, w = t.GetStart(), t.GetEnd(), P(t.GetWidth()) / 2
            n = max(2, int(math.hypot(P(e.x - s.x), P(e.y - s.y)) / 0.1) + 1)
            for i in range(n):
                x = P(s.x) + (P(e.x) - P(s.x)) * i / (n - 1); y = P(s.y) + (P(e.y) - P(s.y)) * i / (n - 1)
                self.items.append((x - w, y - w, x + w, y + w, t.GetNetname(), {t.GetLayer()}))

    def via_ok(self, x, y, mind=0.55):
        """hole-to-hole: via centres at least 0.25 mm drill + 0.25 mm apart (any net)."""
        for vx, vy in self.vias:
            if math.hypot(vx - x, vy - y) < mind:
                return False
        return True

    def clear(self, x, y, r, net, layer=None, cl=0.15):
        if layer is None and not self.via_ok(x, y):
            return False
        for x0, y0, x1, y1, n, lay in self.items:
            if n == net and n:
                continue
            if layer is not None and lay is not None and layer not in lay:
                continue
            dx = max(x0 - x, 0, x - x1); dy = max(y0 - y, 0, y - y1)
            if math.hypot(dx, dy) < r + cl:
                return False
        return True

def inside_board(x, y, r):
    m = 0.3 + r
    if not (X0 + m <= x <= X0 + BW - m and Y0 + m <= y <= Y0 + BH - m):
        return False
    for cx, cy in ((X0 + CORNER_R, Y0 + CORNER_R), (X0 + BW - CORNER_R, Y0 + CORNER_R),
                   (X0 + CORNER_R, Y0 + BH - CORNER_R), (X0 + BW - CORNER_R, Y0 + BH - CORNER_R)):
        if abs(x - cx) <= CORNER_R and abs(y - cy) <= CORNER_R:
            if ((x < cx) == (cx < X0 + BW / 2)) and ((y < cy) == (cy < Y0 + BH / 2)):
                if math.hypot(x - cx, y - cy) > CORNER_R - m:
                    return False
    k = WROOM_ANT_KEEPOUT
    if k[0] - r - 0.1 <= x <= k[2] + r + 0.1 and k[1] - r - 0.1 <= y <= k[3] + r + 0.1:
        return False
    return True

# ------------------------------------------------------------------------------------------
def stage_rules(b):
    k = WROOM_ANT_KEEPOUT
    add_zone(b, None, [pcbnew.F_Cu, pcbnew.In1_Cu, pcbnew.In2_Cu, pcbnew.B_Cu],
             rect(k[0] - 1, k[1], k[2], k[3] + 1), name="WROOM_ANTENNA_KEEPOUT",
             rule={"tracks", "vias", "pads", "zones"})

def cpwg(b, net_pairs, fence_side_pts, ykey):
    pass

def stage_rf(b):
    """50 ohm CPWG feeds on B.Cu, straight lines, via fences, In2 reference keep-out."""
    obst = Obstacles(b)
    feeds = []
    # LTE: U2.60 -> R27.1 ; R27.2 -> J3.1
    a = padpos(b, "U2", 60); r1 = padpos(b, "R27", 1); r2 = padpos(b, "R27", 2); j = padpos(b, "J3", 1)
    feeds.append(("/modem/RF_ANT", a, r1)); feeds.append(("/modem/RF_ANT_U", r2, j))
    lte = (min(j[0], a[0]), a[1], max(j[0], a[0]), a[1])
    # GNSS: U2.90 -> C32.1 ; C32.2 -> J4.1
    a2 = padpos(b, "U2", 90); c1 = padpos(b, "C32", 1); c2 = padpos(b, "C32", 2); j2 = padpos(b, "J4", 1)
    feeds.append(("/modem/GNSS_ANT", a2, c1)); feeds.append(("/modem/GNSS_ANT_U", c2, j2))
    gn = (min(j2[0], a2[0]), a2[1], max(j2[0], a2[0]), a2[1])
    for net, s, e in feeds:
        assert abs(s[1] - e[1]) < 1e-3, (net, s, e)
        t = track(b, net, pcbnew.B_Cu, s, e, RF_W)
        obst.add_track(t)
    # In2 = reference plane of the bottom-layer CPWG: no tracks/vias under the feeds (GND fill only)
    for (x0, y, x1, _) in (lte, gn):
        add_zone(b, None, [pcbnew.In2_Cu], rect(x0 - 2.2, y - 1.6, x1 + 0.6, y + 1.6),
                 name="RF_REF_KEEPOUT", rule={"tracks"})
    # via fence: 1.5 mm pitch, centre 0.75 mm from the line (gap edge + 0.2), both sides
    n = 0
    for (x0, y, x1, _), modem_end in ((lte, lte[2]), (gn, gn[0])):
        x = x0 - 0.8
        while x <= x1 + 0.6:
            for side in (-1, 1):
                for off in (0.78, 0.95, 1.15):
                    vy = y + side * off
                    if inside_board(x, vy, 0.225) and obst.clear(x, vy, 0.225, "GND", cl=0.21) \
                            and not obst.in_area(x, vy, 0.225, True):
                        v = via(b, "GND", x, vy); obst.add_track(v); n += 1
                        break
            x += 0.75 if abs(x - modem_end) < 3 else 1.5
    print("RF: feeds routed, fence vias", n)
    return obst

def stage_gnd_vias(b, obst):
    """One via per SMD GND pad (dog-bone; via-in-pad for pads >= 1.8 mm)."""
    n = 0; miss = []
    for f in b.GetFootprints():
        for p in f.Pads():
            if p.GetNetname() != "GND" or p.GetAttribute() != pcbnew.PAD_ATTRIB_SMD:
                continue
            if not (p.IsOnLayer(pcbnew.F_Cu) or p.IsOnLayer(pcbnew.B_Cu)):
                continue
            lay = pcbnew.F_Cu if p.IsOnLayer(pcbnew.F_Cu) else pcbnew.B_Cu
            q = p.GetPosition(); px, py = P(q.x), P(q.y)
            bb = p.GetBoundingBox(); hw, hh = P(bb.GetWidth()) / 2, P(bb.GetHeight()) / 2
            if f.GetReference() in ("J3", "J4") or p.GetNumber() == "" :
                pass
            if min(hw, hh) * 2 >= 1.8 and f.GetReference() == "U1":
                continue                         # WROOM EP: the footprint already has thermal vias
            if min(hw, hh) * 2 >= 1.8:          # big thermal pad: via in pad
                for dx, dy in ((0, 0), (-0.6, -0.6), (0.6, 0.6)):
                    if obst.clear(px + dx, py + dy, 0.225, "GND") and not obst.in_area(px + dx, py + dy, 0.225, True):
                        v = via(b, "GND", px + dx, py + dy, locked=True); obst.add_track(v); n += 1
                continue
            # already a GND via close by (fence) or on the pad?
            done = False
            fc = f.GetPosition(); fx, fy = P(fc.x), P(fc.y)
            dirs = []
            for ang in range(0, 360, 30):
                ux, uy = math.cos(math.radians(ang)), math.sin(math.radians(ang))
                # prefer directions away from the footprint centre
                score = -((px - fx) * ux + (py - fy) * uy)
                dirs.append((score, ux, uy))
            dirs.sort()
            for d in (0.0, 0.15, 0.3, 0.5, 0.75, 1.0):
                for _, ux, uy in dirs:
                    ex = abs(ux) * hw + abs(uy) * hh   # distance from centre to pad edge along dir (box approx)
                    dist = ex + 0.225 + 0.08 + d
                    vx, vy = px + ux * dist, py + uy * dist
                    if not inside_board(vx, vy, 0.225):
                        continue
                    if not obst.clear(vx, vy, 0.225, "GND", cl=0.16) or obst.in_area(vx, vy, 0.225, True):
                        continue
                    # connecting track (pad edge -> via) must clear other nets on that layer
                    ok = True
                    for k in range(1, 6):
                        tx, ty = px + ux * dist * k / 6, py + uy * dist * k / 6
                        if not obst.clear(tx, ty, 0.125, "GND", layer=lay, cl=0.11) or obst.in_area(tx, ty, 0.125, False, lay):
                            ok = False; break
                    if not ok:
                        continue
                    v = via(b, "GND", vx, vy); obst.add_track(v)
                    t = track(b, "GND", lay, (px, py), (vx, vy), 0.25); obst.add_track(t)
                    n += 1; done = True
                    break
                if done:
                    break
            if not done:
                miss.append("%s.%s" % (f.GetReference(), p.GetNumber()))
    print("GND vias:", n, "pads without via (rely on pour):", len(miss), " ".join(miss))

def stage_zones(b):
    full = rect(X0 - 1, Y0 - 1, X0 + BW + 1, Y0 + BH + 1)
    if not any(z.GetZoneName() == "GND_L2" for z in b.Zones()):
        add_zone(b, "GND", [pcbnew.In1_Cu], full, prio=0, name="GND_L2")
    add_zone(b, "GND", [pcbnew.In2_Cu], full, prio=0, name="GND_L3_fill")
    add_zone(b, "GND", [pcbnew.F_Cu], full, prio=0, name="GND_L1_pour")
    add_zone(b, "GND", [pcbnew.B_Cu], full, prio=0, name="GND_L4_pour")

def stage_vbat_pour(b):
    """VBAT_MODEM pours (B.Cu + In2) from the TPS63802 #2 output to modem pads 55-57 (PLAN: >= 2 mm)."""
    pads = [padpos(b, "U2", n) for n in (55, 56, 57)]
    xs = [padpos(b, r, 1)[0] for r in ("C17", "C18")]
    ys = [padpos(b, r, 1)[1] for r in ("C17", "C18")]
    u4 = fp(b, "U4").GetPosition()
    x0 = X0 + 0.4; x1 = pads[0][0] - 0.95 + 0.6
    y0 = min(p[1] for p in pads) - 1.3; y1 = max(ys) + 2.0
    poly = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    add_zone(b, "VBAT_MODEM", [pcbnew.B_Cu], poly, prio=2, name="VBAT_MODEM_L4", clearance=0.2,
             connect=pcbnew.ZONE_CONNECTION_FULL)
    add_zone(b, "VBAT_MODEM", [pcbnew.In2_Cu], rect(x0, y0, x1 + 3.0, P(u4.y) + 2.5), prio=2,
             name="VBAT_MODEM_L3", clearance=0.2, connect=pcbnew.ZONE_CONNECTION_FULL)

def fill(b):
    filler = pcbnew.ZONE_FILLER(b)
    filler.Fill(b.Zones())

# ------------------------------------------------------------------------------------------
def freeroute(b, passes=30):
    os.makedirs(TMP, exist_ok=True)
    dsn = os.path.join(TMP, "bindu-watch.dsn"); ses = os.path.join(TMP, "bindu-watch.ses")
    ok = pcbnew.ExportSpecctraDSN(b, dsn)
    assert ok, "DSN export failed"
    txt = open(dsn, encoding="utf8", errors="replace").read()
    # In1 is the GND plane (exported as a plane): GND pads already have their own via to it,
    # Freerouting only has to connect the few GND pads without one. Non-ASCII text -> '_'.
    txt = txt.encode("ascii", "replace").decode("ascii").replace("?", "_")
    open(dsn, "w", encoding="utf8").write(txt)
    if os.path.exists(ses):
        os.remove(ses)
    cmd = [FREEROUTING, "-de", dsn, "-do", ses, "--router.autorouter.max_passes=%d" % passes,
           "--router.max_threads=8", "--router.optimizer.enabled=false"]
    print(" ".join(cmd))
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
    log = r.stdout + r.stderr
    open(os.path.join(TMP, "freerouting.log"), "w").write(log)
    print(log[-1500:])
    assert os.path.exists(ses), "no SES produced"
    ok = pcbnew.ImportSpecctraSES(b, ses)
    assert ok, "SES import failed"

def main(stages=("rules", "rf", "gnd", "route", "zones", "vbat", "fill")):
    b = pcbnew.LoadBoard(PCB)
    if "rules" in stages:
        stage_rules(b)
    obst = None
    if "rf" in stages:
        obst = stage_rf(b)
    if "gnd" in stages:
        stage_gnd_vias(b, obst or Obstacles(b))
    if "route" in stages and not any(z.GetZoneName() == "GND_L2" for z in b.Zones()):
        add_zone(b, "GND", [pcbnew.In1_Cu], rect(X0 - 1, Y0 - 1, X0 + BW + 1, Y0 + BH + 1), prio=0, name="GND_L2")
        fill(b)
    pcbnew.SaveBoard(PCB, b)
    if "route" in stages:
        freeroute(b)
        pcbnew.SaveBoard(PCB, b)
    if "zones" in stages:
        stage_zones(b)
    if "vbat" in stages:
        stage_vbat_pour(b)
    if "fill" in stages:
        fill(b)
    pcbnew.SaveBoard(PCB, b)
    print("saved")

if __name__ == "__main__":
    st = sys.argv[1:] or ("rules", "rf", "gnd", "route", "zones", "vbat", "fill")
    main(st)
