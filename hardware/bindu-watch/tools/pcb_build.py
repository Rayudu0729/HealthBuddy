"""Task 2 (PLAN.md): create bindu-watch.kicad_pcb from the schematic netlist and place it.

Run with KiCad's python:  python.exe tools/pcb_build.py
Steps: board setup (4-layer JLC stackup, rules, netclasses) -> outline -> footprints with
schematic paths/fields/nets (so --schematic-parity is clean) -> placement (fixed critical parts +
a greedy packer for the rest) -> rule areas -> save.  Routing is done by tools/pcb_route.py.
Placement follows PLAN section 12 (stack OLED -> battery -> PCB):
  TOP (battery side): WROOM (antenna in the 6 o'clock chin, left), USB-C (9 o'clock), ToF
      (12 o'clock edge), battery JST, OLED FPC ZIF (chin, right), LED; under the cell only
      flat test pads and <= 0603 passives (spacer BAT_SPACER).
  BOTTOM (skin side, <= 2.4 mm): A7672S (hand soldered), MAX30102, SIM, buttons, u.FLs, power.
"""
import os, sys, math, json
from collections import defaultdict
import pcbnew
from pcb_common import *
from sexp import parse, find, findall

FP_DIRS = {"bindu": os.path.join(KDIR, "bindu.pretty")}
def fp_dir(lib):
    return FP_DIRS.get(lib, os.path.join(KSHARE, "footprints", lib + ".pretty"))

# ------------------------------------------------------------------------------------------
# Netlist
# ------------------------------------------------------------------------------------------
def read_netlist():
    t = parse(open(NETLIST, encoding="utf8").read())
    comps = {}
    for c in findall(find(t, "components"), "comp"):
        ref = find(c, "ref")[1]
        props = {}
        for p in findall(c, "property"):
            v = find(p, "value")
            props[find(p, "name")[1]] = v[1] if v else ""
        fields = {}
        fl = find(c, "fields")
        if fl:
            for f in findall(fl, "field"):
                fields[find(f, "name")[1]] = f[2] if len(f) > 2 else ""
        sp = find(c, "sheetpath")
        comps[ref] = dict(ref=ref, value=find(c, "value")[1], fp=find(c, "footprint")[1],
                          props=props, fields=fields,
                          sheetnames=find(sp, "names")[1], sheetstamps=find(sp, "tstamps")[1],
                          tstamp=find(c, "tstamps")[1],
                          dnp="dnp" in props, exclude_bom="exclude_from_bom" in props)
    nets = {}
    for n in findall(find(t, "nets"), "net"):
        nets[find(n, "name")[1]] = [(find(x, "ref")[1], find(x, "pin")[1]) for x in findall(n, "node")]
    return comps, nets

# ------------------------------------------------------------------------------------------
# Board setup
# ------------------------------------------------------------------------------------------
NETCLASSES = {
    # name: (clearance, track, via_dia, via_drill, dp_width, dp_gap)
    "Default": (0.10, 0.127, 0.45, 0.25, None, None),
    "PWR":     (0.12, 0.25, 0.50, 0.25, None, None),
    "PWR_HI":  (0.15, 0.40, 0.60, 0.30, None, None),
    "RF50":    (RF_GAP, RF_W, 0.45, 0.25, None, None),
    "USB":     (USB_GAP, USB_W, 0.45, 0.25, USB_W, USB_GAP),
}
NET_PATTERNS = [
    ("3V3", "PWR"), ("VSYS", "PWR"), ("/sensors/1V8", "PWR"), ("/modem/VDD_EXT", "PWR"),
    ("/display/OLED_VCC", "PWR"), ("/modem/SIM_VDD", "PWR"),
    ("VBUS", "PWR_HI"), ("/power/VBAT", "PWR_HI"), ("/power/BAT_N", "PWR_HI"), ("/power/FS_D", "PWR_HI"),
    ("VBAT_MODEM", "PWR"), ("/power/SW*", "PWR"), ("/display/OLED_SW", "PWR"),
    ("/audio/SPK_*", "PWR"), ("/haptics/ERM_*", "PWR"),
    ("/modem/RF_ANT*", "RF50"), ("/modem/GNSS_ANT*", "RF50"),
    ("USB_DP", "USB"), ("USB_DN", "USB"),
]

def setup_board(b):
    ds = b.GetDesignSettings()
    b.SetCopperLayerCount(4)
    ds.SetCopperLayerCount(4)
    ds.SetBoardThickness(mm(THICK))
    b.SetLayerType(pcbnew.In1_Cu, pcbnew.LT_POWER)   # solid GND plane (Freerouting: no routing)
    b.SetLayerType(pcbnew.In2_Cu, pcbnew.LT_MIXED)   # signals + GND fill
    b.SetLayerName(pcbnew.In1_Cu, "In1.Cu")
    b.SetLayerName(pcbnew.In2_Cu, "In2.Cu")
    # JLC 4-layer capabilities (see out/README or report): used as board minimums
    ds.m_MinClearance = mm(0.09)
    ds.m_TrackMinWidth = mm(0.09)
    ds.m_ViasMinSize = mm(0.40)
    ds.m_ViasMinAnnularWidth = mm(0.075)
    ds.m_MinThroughDrill = mm(0.20)
    ds.m_HoleToHoleMin = mm(0.25)
    ds.m_HoleClearance = mm(0.20)
    ds.m_CopperEdgeClearance = mm(0.30)
    ds.m_SolderMaskExpansion = mm(0.05)
    ds.m_SolderMaskMinWidth = mm(0.10)
    ds.m_MinSilkTextHeight = mm(0.6)
    ds.m_MinSilkTextThickness = mm(0.1)
    ds.m_SilkClearance = mm(0.0)
    ds.m_AllowSoldermaskBridgesInFPs = True   # u.FL footprints have a mask window spanning their pads
    ds.m_MicroViasMinSize = mm(0.2)
    ds.m_MicroViasMinDrill = mm(0.1)
    ns = ds.m_NetSettings
    for name, (cl, tw, vd, vh, dpw, dpg) in NETCLASSES.items():
        nc = ns.GetDefaultNetclass() if name == "Default" else pcbnew.NETCLASS(name)
        nc.SetClearance(mm(cl)); nc.SetTrackWidth(mm(tw)); nc.SetViaDiameter(mm(vd)); nc.SetViaDrill(mm(vh))
        if dpw:
            nc.SetDiffPairWidth(mm(dpw)); nc.SetDiffPairGap(mm(dpg))
        if name != "Default":
            ns.SetNetclass(name, nc)
    for pat, cls in NET_PATTERNS:
        ns.SetNetclassPatternAssignment(pat, cls)

def outline(b):
    x0, y0, x1, y1, r = X0, Y0, X0 + BW, Y0 + BH, CORNER_R
    def seg(a, c):
        s = pcbnew.PCB_SHAPE(b, pcbnew.SHAPE_T_SEGMENT); s.SetLayer(pcbnew.Edge_Cuts)
        s.SetStart(pt(*a)); s.SetEnd(pt(*c)); s.SetWidth(mm(0.05)); b.Add(s)
    def arc(cx, cy, sx, sy, ang):
        s = pcbnew.PCB_SHAPE(b, pcbnew.SHAPE_T_ARC); s.SetLayer(pcbnew.Edge_Cuts)
        s.SetCenter(pt(cx, cy)); s.SetStart(pt(sx, sy)); s.SetArcAngleAndEnd(pcbnew.EDA_ANGLE(ang, pcbnew.DEGREES_T), True)
        s.SetWidth(mm(0.05)); b.Add(s)
    seg((x0 + r, y0), (x1 - r, y0)); seg((x1, y0 + r), (x1, y1 - r))
    seg((x1 - r, y1), (x0 + r, y1)); seg((x0, y1 - r), (x0, y0 + r))
    arc(x1 - r, y0 + r, x1 - r, y0, 90); arc(x1 - r, y1 - r, x1, y1 - r, 90)
    arc(x0 + r, y1 - r, x0 + r, y1, 90); arc(x0 + r, y0 + r, x0, y0 + r, 90)

# ------------------------------------------------------------------------------------------
# Footprints
# ------------------------------------------------------------------------------------------
SKIP_FIELDS = {"Footprint", "Sheetname", "Sheetfile", "dnp",
               "exclude_from_bom", "ki_keywords", "ki_fp_filters", ""}

def load_fps(b, comps, nets):
    netinfo = {}
    for name in nets:
        ni = pcbnew.NETINFO_ITEM(b, name); b.Add(ni); netinfo[name] = ni
    padnet = {}
    for name, nodes in nets.items():
        for ref, pin in nodes:
            padnet[(ref, pin)] = name
    fps = {}
    for ref, c in comps.items():
        lib, name = c["fp"].split(":")
        f = pcbnew.FootprintLoad(fp_dir(lib), name)
        assert f, c["fp"]
        f.SetFPID(pcbnew.LIB_ID(lib, name))
        f.SetReference(ref); f.SetValue(c["value"])
        path = pcbnew.KIID_PATH(c["sheetstamps"] + c["tstamp"])
        f.SetPath(path)
        f.SetSheetname(c["props"].get("Sheetname", "")); f.SetSheetfile(c["props"].get("Sheetfile", ""))
        for k, v in c["props"].items():
            if k in SKIP_FIELDS:
                continue
            f.SetField(k, v)
        for k in ("Datasheet", "Description"):
            f.SetField(k, c["fields"].get(k, ""))
        f.SetDNP(c["dnp"]); f.SetExcludedFromBOM(c["exclude_bom"]); f.SetExcludedFromPosFiles(c["dnp"])
        b.Add(f)
        for p in f.Pads():
            n = padnet.get((ref, p.GetNumber()))
            if n:
                p.SetNet(netinfo[n])
        f.Reference().SetVisible(False) if ref.startswith("TP") else None
        fps[ref] = f
    return fps, netinfo

# ------------------------------------------------------------------------------------------
# Placement helpers
# ------------------------------------------------------------------------------------------
def set_pose(f, x, y, rot, bottom):
    if f.IsFlipped() != bottom:
        f.Flip(f.GetPosition(), pcbnew.FLIP_DIRECTION_LEFT_RIGHT)
    f.SetOrientationDegrees(rot)
    f.SetPosition(pt(x, y))

def pad_xy(f, num):
    for p in f.Pads():
        if p.GetNumber() == str(num):
            q = p.GetPosition(); return pcbnew.ToMM(q.x), pcbnew.ToMM(q.y)
    raise KeyError((f.GetReference(), num))

def place_pad_at(f, num, x, y, rot, bottom):
    set_pose(f, x, y, rot, bottom)
    px, py = pad_xy(f, num)
    set_pose(f, x + (x - px), y + (y - py), rot, bottom)

def crtyd(f):
    """Footprint extent: courtyard united with every pad (some library pads poke out of the courtyard)."""
    lay = pcbnew.B_CrtYd if f.IsFlipped() else pcbnew.F_CrtYd
    poly = f.GetCourtyard(lay)
    bb = poly.BBox() if poly.OutlineCount() else f.GetBoundingBox(False)
    x0, y0 = pcbnew.ToMM(bb.GetX()), pcbnew.ToMM(bb.GetY())
    x1, y1 = x0 + pcbnew.ToMM(bb.GetWidth()), y0 + pcbnew.ToMM(bb.GetHeight())
    for p in f.Pads():
        pb = p.GetBoundingBox()
        x0 = min(x0, pcbnew.ToMM(pb.GetX()) - 0.1); y0 = min(y0, pcbnew.ToMM(pb.GetY()) - 0.1)
        x1 = max(x1, pcbnew.ToMM(pb.GetRight()) + 0.1); y1 = max(y1, pcbnew.ToMM(pb.GetBottom()) + 0.1)
    return (x0, y0, x1, y1)

def holes(f):
    """Bounding boxes of plated/non-plated holes (they block the other side too)."""
    out = []
    for p in f.Pads():
        if p.GetAttribute() in (pcbnew.PAD_ATTRIB_PTH, pcbnew.PAD_ATTRIB_NPTH) and p.GetDrillSize().x > 0:
            pb = p.GetBoundingBox()
            out.append((pcbnew.ToMM(pb.GetX()) - 0.25, pcbnew.ToMM(pb.GetY()) - 0.25,
                        pcbnew.ToMM(pb.GetRight()) + 0.25, pcbnew.ToMM(pb.GetBottom()) + 0.25))
    return out

def replace_courtyard(f, x0, y0, x1, y1):
    """Replace a library courtyard (local coords, rot 0, front) by a rectangle."""
    for item in list(f.GraphicalItems()):
        if item.GetLayer() in (pcbnew.F_CrtYd, pcbnew.B_CrtYd):
            f.Remove(item)
    s = pcbnew.PCB_SHAPE(f, pcbnew.SHAPE_T_RECT)
    s.SetLayer(pcbnew.F_CrtYd); s.SetStart(pt(x0, y0)); s.SetEnd(pt(x1, y1)); s.SetWidth(mm(0.05))
    f.Add(s)

# ------------------------------------------------------------------------------------------
# Packer (greedy, grid occupancy per side)
# ------------------------------------------------------------------------------------------
import numpy as np
G = 0.1
NX, NY = int(BW / G) + 1, int(BH / G) + 1

class Packer:
    def __init__(self):
        self.occ = {False: np.zeros((NX, NY), np.uint8), True: np.zeros((NX, NY), np.uint8)}
        self.allow = {}

    def idx(self, x0, y0, x1, y1):
        i0 = max(0, int(math.floor((x0 - X0) / G))); j0 = max(0, int(math.floor((y0 - Y0) / G)))
        i1 = min(NX, int(math.ceil((x1 - X0) / G))); j1 = min(NY, int(math.ceil((y1 - Y0) / G)))
        return i0, j0, i1, j1

    def mark(self, bottom, r, val=1, pad=0.0):
        i0, j0, i1, j1 = self.idx(r[0] - pad, r[1] - pad, r[2] + pad, r[3] + pad)
        self.occ[bottom][i0:i1, j0:j1] = val

    def free(self, bottom, r, grid=None):
        if r[0] < X0 + 0.15 or r[1] < Y0 + 0.15 or r[2] > X0 + BW - 0.15 or r[3] > Y0 + BH - 0.15:
            return False
        # rounded corners
        for cx, cy in ((X0 + CORNER_R, Y0 + CORNER_R), (X0 + BW - CORNER_R, Y0 + CORNER_R),
                       (X0 + CORNER_R, Y0 + BH - CORNER_R), (X0 + BW - CORNER_R, Y0 + BH - CORNER_R)):
            for (px, py) in ((r[0], r[1]), (r[2], r[1]), (r[0], r[3]), (r[2], r[3])):
                if ((px < cx and cx < X0 + 10) or (px > cx and cx > X0 + 10)) and \
                   ((py < cy and cy < Y0 + 10) or (py > cy and cy > Y0 + 10)):
                    if math.hypot(px - cx, py - cy) > CORNER_R - 0.2:
                        return False
        i0, j0, i1, j1 = self.idx(*r)
        g = grid if grid is not None else self.occ[bottom]
        return not g[i0:i1, j0:j1].any()

SPACING = 0.12

def main():
    comps, nets = read_netlist()
    if os.path.exists(PCB):
        os.remove(PCB)
    b = pcbnew.NewBoard(PCB)
    setup_board(b)
    outline(b)
    fps, netinfo = load_fps(b, comps, nets)

    # WROOM: the library courtyard includes the 48x21 mm antenna clearance in front of the module;
    # replace by the module body (the antenna clearance is a rule area instead).
    replace_courtyard(fps["U1"], -9.25, -12.95, 9.25, 13.45)
    # SIM holder locating pegs come as PTH pads without a ring -> make them NPTH
    for p in fps["J2"].Pads():
        if p.GetAttribute() == pcbnew.PAD_ATTRIB_PTH and p.GetNumber() == "":
            p.SetAttribute(pcbnew.PAD_ATTRIB_NPTH); p.SetSize(pcbnew.F_Cu, p.GetDrillSize())
            p.SetLayerSet(pcbnew.LSET.AllCuMask())
    for z in list(fps["U1"].Zones()):      # its 48 mm wide antenna keep-out would cover the chin connector
        fps["U1"].Remove(z)

    P = Packer()
    placed = set()
    def fix(ref, x, y, rot, bottom):
        f = fps[ref]; set_pose(f, x, y, rot, bottom); placed.add(ref)
        P.mark(bottom, crtyd(f), pad=SPACING / 2)
        for h in holes(f): P.mark(not bottom, h)
    def fixpad(ref, pad, x, y, rot, bottom):
        f = fps[ref]; place_pad_at(f, pad, x, y, rot, bottom); placed.add(ref)
        P.mark(bottom, crtyd(f), pad=SPACING / 2)

    TOP, BOT = False, True
    # ---------------- TOP ---------------------------------------------------------------
    fix("U1", 110.0, Y0 + BH - 12.75, 180, TOP)            # antenna (body end) flush with 6 o'clock edge
    # USB-C, opening towards 9 o'clock: find rotation where the shell's front faces -x
    f = fps["J1"]
    for rot in (90, 270):
        set_pose(f, 110, 110, rot, TOP)
        ax, _ = pad_xy(f, "A1")
        if ax > 110:   # signal pads at the rear (+x) -> opening at -x
            break
    set_pose(f, 110, 106.9, rot, TOP)
    c = crtyd(f); set_pose(f, 110 + (X0 - 0.35 - c[0]), 106.9, rot, TOP)
    placed.add("J1"); P.mark(TOP, crtyd(f), pad=SPACING / 2)
    for h in holes(f): P.mark(BOT, h)
    fix("U13", 112.4, 101.95, 0, TOP)                       # ToF at the 12 o'clock edge
    fix("J5", 115.85, 115.8, 90, TOP)                        # battery JST-SH, plug from +x (cell side)
    fix("J6", 130.6, 142.6, 180, TOP)                       # OLED FPC ZIF, FPC enters from the battery side
    fix("LED1", 142.6, 138.2, 0, TOP)
    fix("LED2", 142.6, 136.6, 0, TOP)
    fix("LS1", 122.2, 131.0, 90, TOP)                       # speaker wire pads (speaker sits on the WROOM can)
    fix("M1", 122.2, 125.5, 90, TOP)                        # ERM wire pads (ERM sits on the WROOM can)

    # ---------------- BOTTOM --------------------------------------------------------------
    MX, MY = 122.5, 114.6
    f = fps["U2"]
    for rot in (0, 90, 180, 270):
        set_pose(f, MX, MY, rot, BOT)
        p60 = pad_xy(f, 60); p90 = pad_xy(f, 90)
        if abs(p60[0] - (MX - 12)) < 0.01 and abs(p60[1] - MY) < 0.01 and p90[0] > MX + 11 and p90[1] < MY:
            break
    else:
        raise SystemExit("modem orientation not found")
    placed.add("U2"); P.mark(BOT, crtyd(f), pad=SPACING / 2)
    MROT = rot
    p60 = pad_xy(f, 60); p90 = pad_xy(f, 90)

    # RF pi networks: parts in a row along the feed, each courtyard tight to its pads (deliberately
    # dense RF layout), placed outward from the modem courtyard edge.
    def tight_courtyard(ref):
        f = fps[ref]; set_pose(f, 0, 0, 0, False)
        xs, ys = [], []
        for p in f.Pads():
            q = p.GetPosition(); sz = p.GetSize(pcbnew.F_Cu)
            xs += [pcbnew.ToMM(q.x) - pcbnew.ToMM(sz.x) / 2, pcbnew.ToMM(q.x) + pcbnew.ToMM(sz.x) / 2]
            ys += [pcbnew.ToMM(q.y) - pcbnew.ToMM(sz.y) / 2, pcbnew.ToMM(q.y) + pcbnew.ToMM(sz.y) / 2]
        replace_courtyard(f, min(xs) - 0.05, min(ys) - 0.05, max(xs) + 0.05, max(ys) + 0.05)

    def chain(edge, d, ly, items, end):
        """items: (ref, line_pad, kind) kind = 'series' (line_pad faces the modem), 'up'/'down' shunt."""
        cur = edge
        for ref, lpad, kind in items:
            tight_courtyard(ref)
            f = fps[ref]
            for rot in (0, 90, 180, 270):
                place_pad_at(f, lpad, 0.0, ly, rot, BOT)
                other = [pad_xy(f, p.GetNumber()) for p in f.Pads() if p.GetNumber() != str(lpad)][0]
                if kind == "series" and abs(other[1] - ly) < 0.01 and (other[0] - 0.0) * d > 0:
                    break
                if kind in ("up", "down") and abs(other[0]) < 0.01 and ((other[1] < ly) == (kind == "up")):
                    break
            c = crtyd(f)
            near = c[0] if d > 0 else c[2]
            dx = cur + 0.02 * d - near
            px, py = pad_xy(f, lpad)
            place_pad_at(f, lpad, px + dx, ly, rot, BOT)
            c = crtyd(f); cur = c[2] if d > 0 else c[0]
            placed.add(ref); P.mark(BOT, c)
        f = fps[end]
        for rot in (0, 180):
            place_pad_at(f, 1, 0.0, ly, rot, BOT)
            if (f.GetPosition().x - pcbnew.FromMM(0.0)) * d > 0: break
        c = crtyd(f); near = c[0] if d > 0 else c[2]
        place_pad_at(f, 1, cur + 0.02 * d - near, ly, rot, BOT)
        placed.add(end); P.mark(BOT, crtyd(f), pad=SPACING / 2)
        print("RF chain to", end, "crtyd", [round(v, 2) for v in crtyd(f)])

    um = crtyd(fps["U2"])
    chain(um[0], -1, p60[1], [("C29", 1, "down"), ("R27", 1, "series"), ("C30", 1, "down"), ("D5", 2, "up")], "J3")
    chain(um[2], +1, p90[1], [("C31", 1, "down"), ("C32", 1, "series"), ("C33", 1, "down"), ("D6", 2, "up")], "J4")

    # side buttons (side-actuated, on the skin side of the board, flush with the edge)
    for ref, x, y in (("SW4", X0 + 1.6, 131.2), ("SW3", X0 + BW - 1.6, 110.8),
                      ("SW1", X0 + BW - 1.6, 118.3), ("SW2", X0 + BW - 1.6, 124.9)):
        fix(ref, x, y, 90, BOT)
    fix("J2", 138.1, 133.4, 90, BOT)          # nano-SIM, card slot towards 3 o'clock
    fix("U17", 122.5, 131.1, 90, BOT)         # MAX30102, as close to the watch centre as the modem allows
    fix("U10", 142.6, 142.2, 0, BOT)          # mic, port hole opens into the top-side chin
    # modem VBAT bulk: two tantalums in the left strip beside VBAT pads 55-57
    vb = [pad_xy(fps["U2"], n) for n in (55, 56, 57)]
    vy = sum(p[1] for p in vb) / 3
    fixpad("C17", 1, 106.3, vy + 0.4, 0, BOT)
    if pad_xy(fps["C17"], 2)[0] > 106.3: fixpad("C17", 1, 106.3, vy + 0.4, 180, BOT)
    fixpad("C18", 1, 106.3, vy + 4.0, 0, BOT)
    if pad_xy(fps["C18"], 2)[0] > 106.3: fixpad("C18", 1, 106.3, vy + 4.0, 180, BOT)

    # ---------------- forbidden areas --------------------------------------------------------
    for side in (TOP, BOT):
        P.mark(side, WROOM_ANT_KEEPOUT, pad=0.0)
    bat_mask = np.zeros((NX, NY), np.uint8)
    i0, j0, i1, j1 = P.idx(*BATTERY_ZONE); bat_mask[i0:i1, j0:j1] = 1
    LOW_FP = ("R_0402", "C_0402", "L_0402", "D_0402", "R_0603", "C_0603", "LED_0603", "TestPoint", "SolderPads", "D_SOD-882",
              "DFN1610", "QFN-24", "TQFN-16", "SOT-23", "TSSOP", "VSON", "C_0805")   # <= 1.2 mm tall: allowed under the cell (spacer BAT_SPACER)

    # ---------------- packer -------------------------------------------------------------------
    rails = {"GND", "3V3", "VSYS", "VBUS", "/power/VBAT", "VBAT_MODEM", "/sensors/1V8", "/modem/VDD_EXT"}
    ref_nets = defaultdict(set)
    for n, nodes in nets.items():
        for r, p in nodes:
            ref_nets[r].add(n)
    # explicit anchors for rail-only parts (decoupling) and preferred seed points for ICs
    anchor = {
        "C2": "U5", "C3": "U5", "R4": "Q2", "C4": "Q2", "C5": "U3", "C6": "U3", "C7": "U3", "C8": "U3",
        "C9": "U4", "C10": "U4", "C11": "U4", "C12": "U4", "C15": "U1", "C16": "U1",
        "C19": "U2", "C20": "U2", "C21": "U2", "C22": "U2", "C23": "U2", "D4": "U2",
        "C25": "U14", "C36": "J6", "C38": "U7", "C41": "U10", "C42": "U9", "C43": "U9", "C46": "U12",
        "C47": "U13", "C48": "U13", "C49": "U15", "C50": "U8", "C53": "U17", "C55": "U11", "C56": "U11",
        "C24": "U2", "C27": "U14", "TP3": "U1", "TP5": "U1", "TP1": "J5", "TP2": "Q2", "TP4": "C17",
        "TP9": "U2", "SW5": "U15", "C51": "U8", "C52": "U17", "C28": "J2",
    }
    anchor_pins = {"C19": [55, 56, 57], "C20": [55, 56, 57], "C21": [55, 56, 57], "C22": [55, 56, 57],
                   "C23": [55, 56, 57], "D4": [55, 56, 57], "C24": [15], "C15": [2], "C16": [2], "TP9": [15],
                   "TP3": [2], "TP5": [1]}
    # (seed x, y, side) for ICs / big parts
    seeds = {
        "U4": (104.6, 130.6, BOT), "L2": (104.6, 134.3, BOT), "U3": (111.0, 130.6, BOT), "L1": (111.0, 134.3, BOT),
        "Q7": (101.8, 128.0, BOT), "Q8": (101.8, 128.0, BOT),
        "U5": (125.5, 110.0, TOP), "Q2": (125.5, 118.0, TOP), "D1": (116.0, 137.0, BOT), "C4": (113.5, 137.4, BOT),
        "U6": (121.6, 111.5, TOP), "Q1": (121.6, 116.0, TOP),
        "D2": (129.0, 124.0, TOP), "D3": (132.5, 124.0, TOP), "Q5": (136.0, 124.0, TOP),
        "U14": (114.0, 108.0, TOP), "Q4": (117.0, 104.5, TOP), "U16": (112.5, 113.0, TOP),
        "U7": (124.5, 141.0, BOT), "L3": (127.5, 142.0, BOT), "D11": (124.5, 137.5, BOT),
        "U9": (128.0, 120.0, TOP), "BZ1": (136.0, 142.5, BOT), "Q3": (136.0, 130.0, TOP), "D10": (136.0, 140.0, BOT),
        "U11": (130.0, 104.0, TOP), "U12": (127.0, 128.0, TOP), "U15": (140.0, 124.0, TOP), "U8": (118.5, 132.5, BOT),
    }
    order = list(seeds) + sorted([r for r in fps if r not in seeds and r not in placed],
                                 key=lambda r: (0 if r in anchor else 1, r))

    # precompute per (ref, rot, side): courtyard rect relative to origin, pads relative
    def geom(f, rot, bottom):
        set_pose(f, 0, 0, rot, bottom)
        c = crtyd(f)
        pads = {p.GetNumber(): (pcbnew.ToMM(p.GetPosition().x), pcbnew.ToMM(p.GetPosition().y)) for p in f.Pads()}
        return c, pads

    offsets = []
    R = 26.0
    n = int(R / 0.2)
    for i in range(-n, n + 1):
        for j in range(-n, n + 1):
            d = math.hypot(i * 0.2, j * 0.2)
            if d <= R:
                offsets.append((d, i * 0.2, j * 0.2))
    offsets.sort()

    def target_of(ref):
        """Return (tx, ty, keypad) for the part: average of placed pads on shared non-rail nets."""
        f = fps[ref]
        pts = []; key = None
        mynets = {p.GetNumber(): p.GetNetname() for p in f.Pads()}
        anc = anchor.get(ref)
        for pnum, net in mynets.items():
            if not net or net in rails and not anc:
                continue
            if net in rails and anc:
                continue
            for r2, p2 in nets.get(net, []):
                if r2 != ref and r2 in placed:
                    pts.append(pad_xy(fps[r2], p2)); key = key or pnum
        if anc and anc in placed:
            fa = fps[anc]
            pins = anchor_pins.get(ref)
            if pins:
                pts += [pad_xy(fa, p) for p in pins]
            else:
                # anchor pads sharing a rail net with this part
                for pnum, net in mynets.items():
                    if net in rails and net != "GND":
                        for p in fa.Pads():
                            if p.GetNetname() == net:
                                q = p.GetPosition(); pts.append((pcbnew.ToMM(q.x), pcbnew.ToMM(q.y))); key = key or pnum
                if not pts:
                    q = fa.GetPosition(); pts.append((pcbnew.ToMM(q.x), pcbnew.ToMM(q.y)))
            if key is None:
                key = next((pn for pn, nt in mynets.items() if nt and nt != "GND"), None)
        if not pts:
            return None
        return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts), key)

    failed = []
    for ref in order:
        if ref in placed:
            continue
        f = fps[ref]
        fpname = f.GetFPID().GetLibItemName().wx_str() if hasattr(f.GetFPID().GetLibItemName(), "wx_str") else str(f.GetFPID().GetLibItemName())
        low = any(k in fpname for k in LOW_FP)
        if ref in seeds:
            tx, ty, side = seeds[ref]; key = None
            sides = [side, not side]
        else:
            t = target_of(ref)
            if t is None:
                t = (122.5, 122.5, None)
            tx, ty, key = t
            anc = anchor.get(ref)
            if ref.startswith("TP"):
                sides = [TOP]
            elif anc and anc in placed:
                s0 = fps[anc].IsFlipped()
                sides = [s0, not s0] if low else [s0]
            else:
                sides = [BOT, TOP] if low else [BOT, TOP]
        best = None
        for si, bottom in enumerate(sides):
            grid = P.occ[bottom]
            if bottom == TOP and not low:
                grid = grid | bat_mask
            for rot in (0, 90, 180, 270):
                c, pads = geom(f, rot, bottom)
                kx, ky = pads.get(key, (0.0, 0.0)) if key else ((c[0] + c[2]) / 2, (c[1] + c[3]) / 2)
                for d, dx, dy in offsets:
                    if best and d + (3.0 if si else 0.0) >= best[0]:
                        break
                    ox, oy = tx + dx - kx, ty + dy - ky
                    r = (c[0] + ox - SPACING / 2, c[1] + oy - SPACING / 2, c[2] + ox + SPACING / 2, c[3] + oy + SPACING / 2)
                    if P.free(bottom, r, grid):
                        sc = d + (3.0 if si else 0.0) + (0.05 * rot / 90)
                        if not best or sc < best[0]:
                            best = (sc, ox, oy, rot, bottom)
                        break
        if not best:
            failed.append(ref); continue
        _, ox, oy, rot, bottom = best
        set_pose(f, ox, oy, rot, bottom)
        placed.add(ref)
        P.mark(bottom, crtyd(f), pad=SPACING / 2)
    if failed:
        print("PLACEMENT FAILED:", failed)

    save(b, fps)
    return b

def save(b, fps):
    pcbnew.SaveBoard(PCB, b)
    print("saved", PCB, "footprints:", len(fps))

if __name__ == "__main__":
    main()
