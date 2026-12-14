"""PLAN 13 (14 Dec 2026): SSD1327 FPC + 15 V boost -> 4-pin JST-SH (J6, 3V3/GND/I2C_SCL/I2C_SDA) for the
0.96in SSD1306 I2C OLED module on the shared I2C bus.

Incremental board update (the rest of the placement/routing is kept):
    python.exe tools/pcb_display.py prep     # drop old display parts + their copper, sync paths/nets
                                             # from out/bindu-watch.net, place J6/C34/C35, export DSN
    freerouting-cli -de out/route_tmp/bindu-watch-disp.dsn -do out/route_tmp/bindu-watch-disp.ses
    python.exe tools/pcb_display.py ses      # import SES, unlock, re-pour, fill, save
Every pre-existing track/via is exported *locked* so Freerouting only adds the missing links
(RF feeds, VBAT_MODEM pours and the USB pair are untouched).
"""
import os, sys, json
import pcbnew
from pcb_common import *
import pcb_route as R
import pcb_build as B

P = pcbnew.ToMM
KEEP = []
POURS = ("GND_L3_fill", "GND_L1_pour", "GND_L4_pour", "VBAT_MODEM_L4", "VBAT_MODEM_L3")
OLD = ["C36", "C37", "C38", "C39", "C40", "R28", "R29", "R30", "R31", "R32", "R33", "U7", "L3", "D11"]
NEW = ["J6", "C34", "C35"]
DSN = os.path.join(R.TMP, "bindu-watch-disp.dsn")
SES = os.path.join(R.TMP, "bindu-watch-disp.ses")
LOCKS = os.path.join(R.TMP, "disp-prelocked.json")
CHIN = (121.0, 137.5, 140.5, 145.0)   # cleared area (old FPC + boost), both sides

# J6: SM04B horizontal, rot 180 -> contacts towards the 6 o'clock edge, plug opening faces the
# battery (12 o'clock) so the 4-wire cable from the module header (6 o'clock edge of the module, above
# the 6 o'clock end of the cell) plugs straight in.
J6_POSE = (127.5, 141.1, 180, False)
C35_POSE = (132.2, 142.0, 90, False)    # 100 nF next to J6.1 (3V3) / J6.2 (GND)
C34_POSE = (133.9, 142.0, 90, False)    # 10 uF


def fp(b, ref):
    return next((f for f in b.GetFootprints() if f.GetReference() == ref), None)


def strip_pours(b):
    for z in list(b.Zones()):
        if z.GetZoneName() in POURS:
            b.Remove(z); KEEP.append(z)


def tkey(t):
    if t.GetClass() == "PCB_VIA":
        q = t.GetPosition(); return ("V", round(P(q.x), 3), round(P(q.y), 3), t.GetNetname())
    s, e = t.GetStart(), t.GetEnd()
    return ("T", round(P(s.x), 3), round(P(s.y), 3), round(P(e.x), 3), round(P(e.y), 3), t.GetNetname())


def connected_end(b, t, xy, layer):
    """Is the track end at xy touching a pad, via or another track of its net on its layer?"""
    pos = pt(*xy); net = t.GetNetCode()
    for f in b.GetFootprints():
        for p in f.Pads():
            if p.GetNetCode() == net and p.IsOnLayer(layer) and p.HitTest(pos, 0):
                return True
    for o in b.GetTracks():
        if o is t or o.GetNetCode() != net:
            continue
        if o.GetClass() == "PCB_VIA":
            if o.HitTest(pos, 0):
                return True
        elif o.GetLayer() == layer:
            for q in (o.GetStart(), o.GetEnd()):
                if abs(q.x - pos.x) < 2000 and abs(q.y - pos.y) < 2000:
                    return True
            if o.HitTest(pos, 0):
                return True
    return False


def prep():
    comps, nets = B.read_netlist()
    b = pcbnew.LoadBoard(PCB)
    strip_pours(b)
    # 1. old display footprints + the old J6/C34/C35
    for ref in OLD + NEW:
        f = fp(b, ref)
        if f:
            b.Remove(f); KEEP.append(f)
    # 4. new footprints
    netinfo = {}
    for name in nets:
        ni = b.FindNet(name)
        if ni is None or ni.GetNetCode() <= 0 and name:
            ni = pcbnew.NETINFO_ITEM(b, name); b.Add(ni)
        netinfo[name] = b.FindNet(name)
    padnet = {(r, p): n for n, nodes in nets.items() for r, p in nodes}
    for ref in NEW:
        c = comps[ref]
        lib, name = c["fp"].split(":")
        f = pcbnew.FootprintLoad(B.fp_dir(lib), name)
        f.SetFPID(pcbnew.LIB_ID(lib, name))
        f.SetReference(ref); f.SetValue(c["value"])
        b.Add(f)
    for ref, (x, y, rot, bottom) in (("J6", J6_POSE), ("C35", C35_POSE), ("C34", C34_POSE)):
        B.set_pose(fp(b, ref), x, y, rot, bottom)
    # 2b. copper of other nets under the new parts (courtyard + 0.25 mm): ripped and re-routed
    PROTECT = ("USB_DP", "USB_DN", "VBAT_MODEM", "/modem/RF_ANT", "/modem/RF_ANT_U", "/modem/GNSS_ANT", "/modem/GNSS_ANT_U")
    boxes = [B.crtyd(fp(b, r)) for r in NEW]
    for t in list(b.GetTracks()):
        if t.GetClass() != "PCB_VIA" and t.GetLayer() != pcbnew.F_Cu:
            continue
        bb = t.GetBoundingBox()
        x0, y0, x1, y1 = P(bb.GetX()), P(bb.GetY()), P(bb.GetRight()), P(bb.GetBottom())
        if any(x1 > c[0] - 0.25 and x0 < c[2] + 0.25 and y1 > c[1] - 0.25 and y0 < c[3] + 0.25 for c in boxes):
            assert t.GetNetname() not in PROTECT, ("protected net under new part", t.GetNetname())
            b.Remove(t); KEEP.append(t)
    # 2a. copper of nets that change or vanish
    gone = lambda n: n.startswith("/display/") or n.startswith("OLED_")
    for t in list(b.GetTracks()):
        if gone(t.GetNetname()):
            b.Remove(t); KEEP.append(t)
    # 3. dangling stubs/vias left behind (3V3, VSYS, VBUS, GND dog-bones...), repeat until stable
    def pad_at(net, q):
        return any(p.GetNetCode() == net and p.HitTest(q, 0) for f in b.GetFootprints() for p in f.Pads())
    while True:
        dead = []
        for t in b.GetTracks():
            if t.IsLocked() and t.GetNetname() != "GND":
                continue
            if t.GetClass() == "PCB_VIA":
                q = t.GetPosition(); x, y = P(q.x), P(q.y)
                n = sum(1 for o in b.GetTracks() if o is not t and o.GetClass() != "PCB_VIA"
                        and o.GetNetCode() == t.GetNetCode() and o.HitTest(q, 0))
                if pad_at(t.GetNetCode(), q):
                    continue
                if t.GetNetname() == "GND":
                    if n == 0 and CHIN[0] <= x <= CHIN[2] and CHIN[1] <= y <= CHIN[3]:
                        dead.append(t)
                elif n <= 1:
                    dead.append(t)
                continue
            s_, e_ = t.GetStart(), t.GetEnd()
            if not (connected_end(b, t, (P(s_.x), P(s_.y)), t.GetLayer()) and
                    connected_end(b, t, (P(e_.x), P(e_.y)), t.GetLayer())):
                dead.append(t)
        if not dead:
            break
        for t in dead:
            b.Remove(t); KEEP.append(t)
    # 5. sync every footprint with the regenerated schematic (paths, fields, pad nets)
    for f in b.GetFootprints():
        ref = f.GetReference(); c = comps.get(ref)
        assert c, "footprint %s not in netlist" % ref
        f.SetPath(pcbnew.KIID_PATH(c["sheetstamps"] + c["tstamp"]))
        f.SetValue(c["value"])
        f.SetSheetname(c["props"].get("Sheetname", "")); f.SetSheetfile(c["props"].get("Sheetfile", ""))
        for k, v in c["props"].items():
            if k not in B.SKIP_FIELDS:
                f.SetField(k, v)
        for k in ("Datasheet", "Description"):
            f.SetField(k, c["fields"].get(k, ""))
        f.SetDNP(c["dnp"]); f.SetExcludedFromBOM(c["exclude_bom"]); f.SetExcludedFromPosFiles(c["dnp"])
        for p in f.Pads():
            n = padnet.get((ref, p.GetNumber()))
            if n:
                if p.GetNetname() != n:
                    p.SetNet(netinfo[n])
            elif p.GetNetCode() > 0 and p.GetNumber() not in ("", "MP"):
                p.SetNetCode(0)
    assert set(comps) == {f.GetReference() for f in b.GetFootprints()}
    # 6. lock everything that exists, export DSN
    if not os.path.exists(LOCKS):   # first run only: a re-run would see everything locked
        json.dump([tkey(t) for t in b.GetTracks() if t.IsLocked()], open(LOCKS, "w"))
    for t in b.GetTracks():
        t.SetLocked(True)
    pcbnew.SaveBoard(PCB, b)
    assert pcbnew.ExportSpecctraDSN(b, DSN)
    txt = open(DSN, encoding="utf8", errors="replace").read().encode("ascii", "replace").decode("ascii").replace("?", "_")
    open(DSN, "w", encoding="utf8").write(txt)
    print("prep ok:", len(KEEP), "items removed; DSN", DSN)


def ses():
    b = pcbnew.LoadBoard(PCB)
    strip_pours(b)
    assert pcbnew.ImportSpecctraSES(b, SES), "SES import failed"
    pre = {tuple(k) for k in json.load(open(LOCKS))}
    for t in b.GetTracks():
        t.SetLocked(tkey(t) in pre)
    R.stage_zones(b); R.stage_vbat_pour(b); R.fill(b)
    pcbnew.SaveBoard(PCB, b)
    print("ses ok, tracks:", sum(1 for _ in b.GetTracks()))



SILK_LINES = [("J6 OLED (I2C)", 139.3), ("1=3V3  2=GND", 140.3), ("3=SCL  4=SDA", 141.3)]
SILK_X = 138.0


def silk():
    """Pin labels for J6 on F.SilkS (the module marks its power pins only "V1/V2": PLAN 13). Idempotent."""
    b = pcbnew.LoadBoard(PCB)
    have = {}
    for d in b.GetDrawings():
        if d.GetClass() == "PCB_TEXT":
            have.setdefault(d.Cast().GetText(), d.Cast())
    j = fp(b, "J6"); p1 = next(p for p in j.Pads() if p.GetNumber() == "1").GetPosition()
    for txt, x, y in [(t, SILK_X, y) for t, y in SILK_LINES] + [("3V3", P(p1.x) + 0.4, 144.4)]:
        t = have.get(txt)
        if t is None:
            t = pcbnew.PCB_TEXT(b); t.SetText(txt); b.Add(t)
        t.SetLayer(pcbnew.F_SilkS); t.SetPosition(pt(x, y))
        t.SetTextSize(pcbnew.VECTOR2I(pcbnew.FromMM(0.6), pcbnew.FromMM(0.6)))
        t.SetTextThickness(pcbnew.FromMM(0.1))
    pcbnew.SaveBoard(PCB, b)
    print("J6 silk labels set")


if __name__ == "__main__":
    {"prep": prep, "ses": ses, "silk": silk}[sys.argv[1]]()
