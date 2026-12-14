"""Task 3 (PLAN.md): fab outputs into hardware/bindu-watch/out/.

Run with KiCad's python after DRC is clean:   python.exe tools/pcb_fab.py
Writes:
  out/gerbers/ + out/bindu-watch-gerbers.zip   (4 copper, mask, paste, silk, Edge.Cuts, PTH/NPTH drill)
  out/bindu-watch-bom-jlc-pcba.csv             (Comment, Designator, Footprint, LCSC; DNP + test pads excluded)
  out/bindu-watch-cpl-jlc.csv                  (Designator, Mid X, Mid Y, Layer, Rotation; DNP excluded)
  out/bindu-watch.step, out/bindu-watch-top.png, out/bindu-watch-bottom.png
  out/mech.json                                (case-relevant geometry for task 4)
"""
import os, sys, csv, json, re, subprocess, zipfile, math
from collections import OrderedDict, defaultdict
import pcbnew
from pcb_common import *

CLI = os.path.join(KBIN, "kicad-cli.exe")

def run(args):
    print(" ".join(args))
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode:
        print(r.stdout, r.stderr); raise SystemExit("failed: %s" % args[2])
    return r.stdout

def P(v): return round(pcbnew.ToMM(v), 4)

# JLC rotation offsets (KiCad IPC zero orientation -> JLC library orientation).  Source: the
# community table used by kicad-jlcpcb-tools; anything not listed: 0 (check in the JLC 3D preview).
JLC_ROT = [
    (r"^SOT-23", 180), (r"^TSSOP-", 270), (r"^QFN-|^TQFN-|InvenSense_QFN", 270),
    (r"^CP_EIA-3528", 180), (r"^D_SOD-123", 0), (r"TI_VSON-10", 270),
]

# Component heights (mm) for mech.json / stack checks (datasheet nominal max)
HEIGHT = {"U1": 3.1, "U2": 2.4, "J1": 3.26, "J2": 1.35, "J3": 1.25, "J4": 1.25, "J5": 2.95, "J6": 2.95,
          "U13": 1.56, "U17": 1.55, "U10": 1.0, "SW1": 2.0, "SW2": 2.0, "SW3": 2.0, "SW4": 2.0,
          "LED1": 0.8, "BZ1": 2.0, "C4": 2.1, "C17": 2.1, "C18": 2.1}

def gerbers(b):
    gdir = os.path.join(OUT, "gerbers"); os.makedirs(gdir, exist_ok=True)
    for f in os.listdir(gdir):
        os.remove(os.path.join(gdir, f))
    run([CLI, "pcb", "export", "gerbers", "-o", gdir + os.sep,
         "--layers", "F.Cu,In1.Cu,In2.Cu,B.Cu,F.Paste,B.Paste,F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,Edge.Cuts",
         "--subtract-soldermask", "--no-x2", PCB])
    run([CLI, "pcb", "export", "drill", "-o", gdir + os.sep, "--format", "excellon", "--excellon-units", "mm",
         "--excellon-separate-th", "--drill-origin", "absolute", "--generate-map", "--map-format", "gerberx2", PCB])
    z = os.path.join(OUT, "bindu-watch-gerbers.zip")
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in sorted(os.listdir(gdir)):
            zf.write(os.path.join(gdir, f), f)
    print("wrote", z, len(os.listdir(gdir)), "files")

def fpname(f):
    return str(f.GetFPID().GetLibItemName())

def bom_cpl(b):
    rows = defaultdict(list); cpl = []; missing = []
    for f in sorted(b.GetFootprints(), key=lambda f: (re.sub(r"\d", "", f.GetReference()), int(re.sub(r"\D", "", f.GetReference()) or 0))):
        ref = f.GetReference()
        if f.IsDNP() or f.IsExcludedFromBOM():
            continue
        lcsc = f.GetFieldText("LCSC") if f.HasField("LCSC") else ""
        if not lcsc:
            missing.append(ref)
        key = (f.GetValue(), str(f.GetFPID().GetUniStringLibId()), lcsc)
        rows[key].append(ref)
        if f.IsExcludedFromPosFiles():
            continue
        q = f.GetPosition()
        rot = f.GetOrientationDegrees()
        bottom = f.IsFlipped()
        if bottom:
            rot = (180 - rot) % 360       # JLC views bottom parts from the bottom (mirrored about Y)
        for pat, off in JLC_ROT:
            if re.search(pat, fpname(f)):
                rot = (rot + off) % 360
                break
        cpl.append([ref, "%.4f" % (P(q.x) - X0), "%.4f" % (Y0 + BH - P(q.y)), "Bottom" if bottom else "Top", "%g" % (rot % 360)])
    with open(os.path.join(OUT, "bindu-watch-bom-jlc-pcba.csv"), "w", newline="", encoding="utf8") as fh:
        w = csv.writer(fh); w.writerow(["Comment", "Designator", "Footprint", "LCSC"])
        for (val, fpid, lcsc), refs in sorted(rows.items(), key=lambda kv: kv[1][0]):
            w.writerow([val, ",".join(refs), fpid.split(":")[-1], lcsc])
    with open(os.path.join(OUT, "bindu-watch-cpl-jlc.csv"), "w", newline="", encoding="utf8") as fh:
        w = csv.writer(fh); w.writerow(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
        w.writerows(cpl)
    print("BOM lines:", len(rows), "CPL parts:", len(cpl), "missing LCSC:", missing)
    return missing

def step_render():
    run([CLI, "pcb", "export", "step", "--subst-models", "--include-tracks", "--include-zones", "--no-dnp",
         "-f", "-o", os.path.join(OUT, "bindu-watch.step"), PCB])
    for side in ("top", "bottom"):
        run([CLI, "pcb", "render", "--side", side, "--quality", "high", "--width", "1600", "--height", "1600",
             "--background", "opaque", "-o", os.path.join(OUT, "bindu-watch-%s.png" % side), PCB])

# ------------------------------------------------------------------------------------------
def mech(b):
    def fpi(ref):
        f = b.FindFootprintByReference(ref)
        q = f.GetPosition()
        lay = pcbnew.B_CrtYd if f.IsFlipped() else pcbnew.F_CrtYd
        bb = f.GetCourtyard(lay).BBox()
        return f, (P(q.x) - X0, P(q.y) - Y0), (P(bb.GetX()) - X0, P(bb.GetY()) - Y0, P(bb.GetRight()) - X0, P(bb.GetBottom()) - Y0)
    def z_of(f, h, frac=0.5):
        # z = 0 at the PCB top copper surface, +z towards the battery/OLED, bottom surface z = -THICK
        return round(h * frac, 3) if not f.IsFlipped() else round(-THICK - h * frac, 3)
    def feat(ref, kind, direction, note="", h=None, extra=None):
        f, c, bb = fpi(ref)
        h = HEIGHT.get(ref, 1.0) if h is None else h
        d = OrderedDict(ref=ref, kind=kind, side="bottom" if f.IsFlipped() else "top",
                        xy_center_mm=[round(c[0], 3), round(c[1], 3)], z_center_mm=z_of(f, h),
                        body_bbox_xy_mm=[round(v, 3) for v in bb], height_mm=h, direction=direction)
        if note: d["note"] = note
        if extra: d.update(extra)
        return d
    def padxy(ref, num):
        f = b.FindFootprintByReference(ref)
        for p in f.Pads():
            if p.GetNumber() == str(num):
                q = p.GetPosition(); return [round(P(q.x) - X0, 3), round(P(q.y) - Y0, 3)]
    holes = []
    for f in b.GetFootprints():
        for p in f.Pads():
            if p.GetAttribute() == pcbnew.PAD_ATTRIB_NPTH:
                q = p.GetPosition()
                holes.append(OrderedDict(ref=f.GetReference(), xy_mm=[round(P(q.x) - X0, 3), round(P(q.y) - Y0, 3)],
                                         dia_mm=P(p.GetDrillSize().x)))
    mic_hole = [h for h in holes if h["ref"] == "U10"]
    m = OrderedDict()
    m["units"] = "mm"
    m["frame"] = ("x from the board's left (9 o'clock) edge towards 3 o'clock, y from the top (12 o'clock) edge "
                  "towards 6 o'clock, viewed from the display side; z = 0 at the PCB top surface (battery side), "
                  "+z towards the OLED, PCB bottom (skin side) at z = -%.1f" % THICK)
    m["stack_top_to_skin"] = ["lens/bezel", "SSD1306 0.96in I2C OLED module 27 x 27.5 mm (4-wire cable to J6)", "502535 LiPo 5.0 mm",
                              "foam spacer %.1f mm (parts <= 1.0 mm under the cell)" % BAT_SPACER,
                              "PCB %.1f mm" % THICK, "bottom parts <= 2.4 mm (A7672S), MAX30102 1.55 mm at the window", "case back"]
    m["board"] = OrderedDict(outline="rectangle with rounded corners", size_mm=[BW, BH], corner_radius_mm=CORNER_R,
                             thickness_mm=THICK, origin_kicad_mm=[X0, Y0],
                             outline_points_mm=[[0, 0], [BW, 0], [BW, BH], [0, BH]],
                             top_max_height_mm={"under_battery_zone": 1.0, "elsewhere": 3.26},
                             bottom_max_height_mm=2.4)
    m["mounting_holes"] = holes and [h for h in holes if h["ref"].startswith("H")] or []
    m["mounting_note"] = ("No screw holes: both board sides are fully populated. Retain the PCB by its edge: "
                          "the case back supports the bottom side on thin ribs placed only where the STEP shows no "
                          "parts (check against bindu-watch.step), and the battery + foam spacer press it down from "
                          "the top. Keep 0.3 mm clearance to the side buttons, USB-C, SIM and u.FL bodies.")
    bz = BATTERY_ZONE
    m["zones"] = OrderedDict(
        battery_502535=OrderedDict(side="top", xy_bbox_mm=[bz[0] - X0, bz[1] - Y0, bz[2] - X0, bz[3] - Y0],
                                   z_bottom_mm=BAT_SPACER, size_mm=[25, 35, 5.0],
                                   note="cell lies on a %.1f mm foam spacer; lead to J5" % BAT_SPACER),
        wroom_antenna_keepout=OrderedDict(side="all layers", xy_bbox_mm=[WROOM_ANT_KEEPOUT[0] - X0, WROOM_ANT_KEEPOUT[1] - Y0,
                                                                         WROOM_ANT_KEEPOUT[2] - X0, WROOM_ANT_KEEPOUT[3] - Y0],
                                          note="no metal, screws, magnets, paint or antenna cables above/below/around it; "
                                               "keep >= 5 mm plastic-only around in the case"),
    )
    f, c, bb = fpi("U1")
    m["zones"]["wroom_can_top"] = OrderedDict(side="top", xy_bbox_mm=[round(bb[0], 2), round(bb[1], 2), round(bb[2], 2), round(WROOM_ANT_KEEPOUT[1] - Y0, 2)],
                                              z_top_mm=3.1, note="speaker (1511, <= 2.5 mm thick) and 0827 ERM glue on the WROOM shield can here, "
                                                                 "inside the battery layer; NOT over the antenna keep-out")
    feats = [
        feat("SW3", "button PWR (side tact, recessed)", "+x (3 o'clock), actuator at the board edge"),
        feat("SW1", "button SOS (side tact, large cap + guard ring)", "+x (3 o'clock)"),
        feat("SW2", "button CALL (side tact)", "+x (3 o'clock)"),
        feat("SW4", "button CANCEL (side tact)", "-x (9 o'clock)"),
        feat("J1", "USB-C receptacle", "-x (9 o'clock): plug inserts along +x", extra={"case_opening_mm": [9.2 + 0.6, 3.4 + 0.6], "plug_overmold_clearance_mm": [12.4, 6.5]}),
        feat("J2", "nano-SIM push-push holder", "+x (3 o'clock): card inserts along -x", note="case slot 13 x 1.6 mm at the PCB bottom side; verify the holder's card direction on its drawing"),
        feat("U17", "MAX30102 PPG sensor window", "-z (skin)", note="optical window 8 x 6 mm, clear insert <= 0.6 mm, opaque rib between LED and PD; sensor face at z = -%.2f" % (THICK + 1.55)),
        feat("U13", "VL53L1X ToF", "+z as mounted", note="user wants it to look out of the 12 o'clock edge: needs a 45 deg prism/mirror in the case or a right-angle daughter board; window 5 x 3 mm"),
        feat("U10", "MEMS mic (bottom port)", "port opens on the PCB TOP side through the board", extra={"acoustic_hole_top_xy_mm": mic_hole[0]["xy_mm"] if mic_hole else None},
             note="gasket + 1.0 mm hole in the case chin (top frame) above this point"),
        feat("J3", "u.FL LTE (main)", "-z (mates from the skin side)", note="cable to LTE FPC antenna on the 9 o'clock inner wall (opposite the Wi-Fi antenna), >= 3 mm from the PCB GND edge"),
        feat("J4", "u.FL GNSS", "-z (mates from the skin side)", note="cable to passive GNSS FPC antenna on the 12 o'clock inner wall"),
        feat("J6", "OLED module cable, JST-SH 4P 1.0 mm right-angle (SM04B-SRSS-TB)",
             "-y: plug opening faces the battery (12 o'clock); cable plugs in along +y",
             note="4-wire cable from the module header (6 o'clock edge of the module) passes the 6 o'clock end "
                  "of the cell; leave >= 4 mm in front of the opening for the plug + cable bend",
             extra={"pin1_xy_mm": padxy("J6", 1), "pin4_xy_mm": padxy("J6", 4),
                    "pinout": ["3V3", "GND", "I2C_SCL", "I2C_SDA"]}),
        feat("J5", "battery JST-SH 2P", "+x (plug from the cell side)", note="lead length about 25 mm from the cell's PCM end"),
        feat("LED1", "charge LED (red)", "+z", note="light pipe / translucent spot in the top frame chin"),
        feat("U2", "A7672S LTE module (hand soldered)", "-z (bottom side)", note="hottest part when transmitting; keep a 0.5 mm air gap or thermal pad to the case back, not to the skin window"),
        feat("U1", "ESP32-S3-WROOM-1 (PCB antenna at the 6 o'clock chin)", "+z"),
        feat("LS1", "speaker wire pads", "+z", note="speaker body on the WROOM can (see zones.wroom_can_top); grille in the top-frame chin or side wall"),
        feat("M1", "ERM wire pads", "+z", note="0827 coin ERM on the WROOM can"),
    ]
    m["features"] = feats
    MOD_W, MOD_H = 27.0, 27.5
    bat_end = BATTERY_ZONE[3] - Y0
    m["display_module"] = OrderedDict(
        part="0.96in 128x64 SSD1306 I2C OLED module (own charge pump, 3.3 V, address 0x3C)",
        pcb_size_mm=[MOD_W, MOD_H], mounting_holes=4,
        header="4-pin 2.54 mm V1, V2, SCL, SDA -> J6 3V3, GND, I2C_SCL, I2C_SDA. V1/V2 = VCC/GND order differs "
               "between vendors: check with a multimeter before wiring (PLAN 13)",
        j6_xy_mm=[round(P(b.FindFootprintByReference("J6").GetPosition().x) - X0, 3),
                  round(P(b.FindFootprintByReference("J6").GetPosition().y) - Y0, 3)],
        suggested_xy_bbox_mm=[round(BW / 2 - MOD_W / 2, 2), round(bat_end - MOD_H, 2), round(BW / 2 + MOD_W / 2, 2), round(bat_end, 2)],
        header_edge="6 o'clock (+y), nearest J6; rotate the image 180 deg in firmware if needed (SSD1306 0xA1/0xC8)",
        z_bottom_mm=round(BAT_SPACER + 5.0 + 0.3, 2),
        note="stacked above the battery, header edge over the 6 o'clock end of the cell; keeps the chin (WROOM "
             "antenna, y > %.1f) uncovered. Measure the bought module (header offset, glass outline, hole "
             "positions, thickness incl. header pins) before freezing the case" % (WROOM_ANT_KEEPOUT[1] - Y0))
    m["antennas"] = OrderedDict(
        wifi_ble="WROOM-1 PCB antenna at the 6 o'clock chin, x %.1f-%.1f" % (WROOM_ANT_KEEPOUT[0] - X0, WROOM_ANT_KEEPOUT[2] - X0),
        lte="FPC antenna 698-2700 MHz on the 9 o'clock inner wall, IPEX-1 to J3",
        gnss="passive 1575 MHz FPC antenna on the 12 o'clock inner wall, IPEX-1 to J4")
    m["strap"] = OrderedDict(lug_width_mm=22, springbar_d_mm=1.8, lugs="12 and 6 o'clock, on the case")
    with open(os.path.join(OUT, "mech.json"), "w", encoding="utf8") as fh:
        json.dump(m, fh, indent=2)
    print("wrote mech.json")

def main(what=("gerbers", "bom", "step", "mech")):
    b = pcbnew.LoadBoard(PCB)
    if "gerbers" in what: gerbers(b)
    if "bom" in what: bom_cpl(b)
    if "mech" in what: mech(b)
    if "step" in what: step_render()

if __name__ == "__main__":
    main(sys.argv[1:] or ("gerbers", "bom", "mech", "step"))
