"""Hand fixes after the Freerouting SES import (edge clearance nudges, last unrouted links).

    python.exe tools/pcb_fix.py fix          # apply fixes to the board, refill, save
    python.exe tools/pcb_fix.py dsn          # export a DSN of the fixed board (pours removed) for a re-route
    python.exe tools/pcb_fix.py ses          # import out/route_tmp/bindu-watch-fix.ses, redo pours, save
"""
import os, sys, math
import pcbnew
from pcb_common import *
import pcb_route as R

P = pcbnew.ToMM

def _fp(b, ref):   # FindFootprintByReference returns an untyped SwigPyObject on this KiCad 10 build
    return next(f for f in b.GetFootprints() if f.GetReference() == ref)
R.fp = _fp
KEEP = []   # removed items stay referenced (SWIG type table breaks if they are freed)
POURS = ("GND_L3_fill", "GND_L1_pour", "GND_L4_pour", "VBAT_MODEM_L4", "VBAT_MODEM_L3")

def near(a, b, tol=0.003):
    return abs(a[0] - b[0]) < tol and abs(a[1] - b[1]) < tol

def move_point(b, net, old, new):
    """Move every track end / via of `net` sitting at `old` to `new`."""
    n = 0
    for t in b.GetTracks():
        if t.GetNetname() != net:
            continue
        if t.GetClass() == "PCB_VIA":
            q = t.GetPosition()
            if near((P(q.x), P(q.y)), old):
                t.SetPosition(pt(*new)); n += 1
        else:
            for get, put in ((t.GetStart, t.SetStart), (t.GetEnd, t.SetEnd)):
                q = get()
                if near((P(q.x), P(q.y)), old):
                    put(pt(*new)); n += 1
    assert n, (net, old)

def delete_at(b, net, xy, kind="any"):
    """Delete the via of `net` at xy and every track of that net ending there."""
    dead = []
    for t in b.GetTracks():
        if t.GetNetname() != net:
            continue
        if t.GetClass() == "PCB_VIA":
            q = t.GetPosition()
            if near((P(q.x), P(q.y)), xy):
                dead.append(t)
        elif kind == "any":
            if any(near((P(q.x), P(q.y)), xy) for q in (t.GetStart(), t.GetEnd())):
                dead.append(t)
    assert dead, (net, xy)
    for t in dead:
        b.Remove(t)

def fix(b):
    # 1. copper-to-edge: project rule set to 0.25 mm (JLC min 0.2 mm); Freerouting left >= 0.26 mm.
    # J1 shield: solid zone connection (thermal spokes were starved by the USB-C pads)
    for p in R.fp(b, "J1").Pads():
        if p.GetNetname() == "GND":
            p.SetLocalZoneConnection(pcbnew.ZONE_CONNECTION_FULL)
    # U12.8 (3V3) is boxed in: rip the local signal routes so Freerouting can redo the area
    for t in list(b.GetTracks()):
        if t.GetNetname() in ("IMU_INT", "BUZZER", "/sensors/PPG_INT", "/sensors/IMU_REGOUT") and not t.IsLocked():
            bb = t.GetBoundingBox()
            if P(bb.GetRight()) > 123.5 and P(bb.GetX()) < 130.0 and P(bb.GetBottom()) > 130.0 and P(bb.GetY()) < 133.5:
                b.Remove(t); KEEP.append(t)
    # 2. R31.1 (B.Cu) -> via -> F.Cu -> J6.24 OLED_VCC track
    vcc = "/display/OLED_VCC"
    r = R.padpos(b, "R31", 1)
    R.track(b, vcc, pcbnew.B_Cu, r, (r[0], 142.90), 0.25)
    R.via(b, vcc, r[0], 142.90)
    R.track(b, vcc, pcbnew.F_Cu, (r[0], 142.90), (125.10, 142.90), 0.2)
    # 3. J6.2 -> F.Cu up/left -> via -> B.Cu -> C39.1 (needs C36.2's GND dog-bone via removed;
    #    C36.2 still reaches GND through the B.Cu pour)
    delete_at(b, "GND", (136.167, 142.809))
    j = R.padpos(b, "J6", 2)
    for a, c in (((j[0], j[1]), (j[0], 141.60)), ((j[0], 141.60), (134.10, 139.60)), ((134.10, 139.60), (131.75, 139.60))):
        R.track(b, vcc, pcbnew.F_Cu, a, c, 0.2)
    R.via(b, vcc, 131.75, 139.60)
    R.track(b, vcc, pcbnew.B_Cu, (131.75, 139.60), (R.padpos(b, "C39", 1)[0], 139.60), 0.25)

def u12(b):
    """U12.8 (3V3) -> via -> B.Cu between the GND vias -> BZ1.1 (3V3); locked. BUZZER / IMU_INT /
    PPG_INT near U12 are ripped so Freerouting re-routes them around the new via."""
    for t in list(b.GetTracks()):
        if t.GetNetname() in ("IMU_INT", "BUZZER", "/sensors/PPG_INT") and not t.IsLocked():
            bb = t.GetBoundingBox()
            if P(bb.GetRight()) > 122.0 and P(bb.GetX()) < 131.5 and P(bb.GetBottom()) > 128.5 and P(bb.GetY()) < 135.0:
                b.Remove(t); KEEP.append(t)
    n = "3V3"
    move_point(b, "STRAP_HALL", (126.199, 132.985), (125.85, 133.0))   # make room for the 3V3 B.Cu track
    R.track(b, n, pcbnew.F_Cu, (126.25, 130.75), (126.25, 131.30), 0.2)
    R.track(b, n, pcbnew.F_Cu, (126.25, 131.30), (126.15, 131.60), 0.2)
    R.via(b, n, 126.15, 131.60)
    pts = [(126.15, 131.60), (126.15, 132.40), (126.37, 132.96), (126.95, 133.69), (126.95, 134.60)]
    for a, c in zip(pts, pts[1:]):
        R.track(b, n, pcbnew.B_Cu, a, c, 0.2)
    # STRAP_HALL on In2: re-run between the GND vias instead of past (126.31,133.65)
    for t in list(b.GetTracks()):
        if t.GetNetname() == "STRAP_HALL" and t.GetLayer() == pcbnew.In2_Cu:
            ends = [(P(q.x), P(q.y)) for q in (t.GetStart(), t.GetEnd())]
            if any(near(e, k, 0.01) for e in ends for k in ((125.85, 133.0), (127.337, 133.446))):
                b.Remove(t); KEEP.append(t)
    sp = [(125.85, 133.0), (126.6, 132.6), (128.183, 132.6), (128.427, 132.356)]
    for a, c in zip(sp, sp[1:]):
        R.track(b, "STRAP_HALL", pcbnew.In2_Cu, a, c, 0.13)

def strip_pours(b):
    for z in list(b.Zones()):
        if z.GetZoneName() in POURS:
            b.Remove(z); KEEP.append(z)

if __name__ == "__main__":
    cmd = sys.argv[1]
    b = pcbnew.LoadBoard(PCB)
    if cmd == "fix":
        fix(b); R.fill(b); pcbnew.SaveBoard(PCB, b)
    elif cmd == "rip":   # rip all unlocked non-GND routing inside a box: rip x0 y0 x1 y1
        x0, y0, x1, y1 = map(float, sys.argv[2:6]); k = 0
        for t in list(b.GetTracks()):
            if t.IsLocked() or t.GetNetname() == "GND":
                continue
            bb = t.GetBoundingBox()
            if P(bb.GetRight()) > x0 and P(bb.GetX()) < x1 and P(bb.GetBottom()) > y0 and P(bb.GetY()) < y1:
                b.Remove(t); KEEP.append(t); k += 1
        print("ripped", k); pcbnew.SaveBoard(PCB, b)
    elif cmd == "u12":
        u12(b); R.fill(b); pcbnew.SaveBoard(PCB, b)
    elif cmd == "dsn":
        strip_pours(b)
        dsn = os.path.join(R.TMP, "bindu-watch-fix.dsn")
        assert pcbnew.ExportSpecctraDSN(b, dsn)
        txt = open(dsn, encoding="utf8", errors="replace").read().encode("ascii", "replace").decode("ascii").replace("?", "_")
        open(dsn, "w", encoding="utf8").write(txt)
    elif cmd == "ses":
        strip_pours(b)
        assert pcbnew.ImportSpecctraSES(b, os.path.join(R.TMP, "bindu-watch-fix.ses"))
        R.stage_zones(b); R.stage_vbat_pour(b); R.fill(b); pcbnew.SaveBoard(PCB, b)
    print("ok", cmd)
