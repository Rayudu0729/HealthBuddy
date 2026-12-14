"""Generate the project-local library for the Bindu watch schematic.

Writes kicad/bindu.kicad_sym, kicad/bindu.pretty/*.kicad_mod, kicad/bindu.3dshapes/*
and the project sym-lib-table / fp-lib-table.

Sources:
  * A7672S symbol + LGA footprint: SIMCom "A7672S Hardware Design V1.00"
    (Figure 2 pin assignment, Table 7 pin description, Figure 6 footprint,
    Figure 8 stencil). Variant drawn: A7672S-MANS (130 pads).
  * SSD1327 25-pin FPC pinout: PLAN.md W15 (DM-OLED15-635 reference panel).
  * EasyEDA/LCSC footprints + 3D (easyeda2kicad, scratch import dir passed with --ee):
    TPS63802 VSON-10 (C2845237), nano-SIM TL6P (C7529385), 25P 0.5 mm FPC
    (C2911850), TS-1088R tact (C455280), MLT-5020 buzzer (C94598),
    DFN1610 TVS (C2939837).

Run with KiCad's python:  python gen_lib.py [--ee <easyeda2kicad output prefix dir>]
"""
import os, re, shutil, sys, uuid

HERE = os.path.dirname(os.path.abspath(__file__))
KDIR = os.path.normpath(os.path.join(HERE, "..", "kicad"))
PRETTY = os.path.join(KDIR, "bindu.pretty")
SHAPES = os.path.join(KDIR, "bindu.3dshapes")

def u():
    return str(uuid.uuid4())

def f(v):
    s = ("%.4f" % v).rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s

# ----------------------------------------------------------------------------
# Symbol builder
# ----------------------------------------------------------------------------
G = 2.54

def eff(hide=False, justify=None):
    j = " (justify %s)" % justify if justify else ""
    return "(effects (font (size 1.27 1.27))%s%s)" % (j, " hide" if hide else "")

def pin_s(ptype, x, y, ang, name, num, length=G, hide=False):
    return ('\t\t\t(pin %s line (at %s %s %d) (length %s)%s (name "%s" %s) (number "%s" %s))'
            % (ptype, f(x), f(y), ang, f(length), " hide" if hide else "", name, eff(), num, eff()))

def box_symbol(name, ref, value, footprint, left=(), right=(), top=(), bottom=(),
               width=None, desc="", datasheet="", extra_props=None, pin_names_offset=1.016):
    """Pins: list of (num, name, type) or None (gap) or list of tuples (stacked group).
    Stacked group: all pins at same position, first visible, rest hidden."""
    def n_slots(lst):
        return len(lst)
    rows = max(n_slots(left), n_slots(right), 1)
    cols = max(n_slots(top), n_slots(bottom), 1)
    if width is None:
        width = max(cols * G + 2 * G, 7 * G)
        # wide enough for names
        ln = max([len(p[1]) for p in _flat(left)] + [0]) + max([len(p[1]) for p in _flat(right)] + [0])
        width = max(width, (ln * 1.27 * 0.9) + 3 * G)
    width = G * round(width / G)
    if round(width / G) % 2:
        width += G
    height = G * (rows + 1)
    x0, x1 = -width / 2, width / 2
    ytop = G * ((rows + 1) // 2)
    ytop = G * round((height / 2) / G)
    ybot = ytop - height
    lines = []
    lines.append('\t(symbol "%s"' % name)
    lines.append('\t\t(pin_names (offset %s))' % f(pin_names_offset))
    lines.append('\t\t(exclude_from_sim no) (in_bom yes) (on_board yes)')
    lines.append('\t\t(property "Reference" "%s" (at %s %s 0) %s)' % (ref, f(x0), f(ytop + 1.27), eff(justify="left bottom")))
    lines.append('\t\t(property "Value" "%s" (at %s %s 0) %s)' % (value, f(x0), f(ybot - 1.27), eff(justify="left top")))
    lines.append('\t\t(property "Footprint" "%s" (at 0 %s 0) %s)' % (footprint, f(ybot - 3.81), eff(hide=True)))
    lines.append('\t\t(property "Datasheet" "%s" (at 0 0 0) %s)' % (datasheet, eff(hide=True)))
    lines.append('\t\t(property "Description" "%s" (at 0 0 0) %s)' % (desc, eff(hide=True)))
    for k, v in (extra_props or {}).items():
        lines.append('\t\t(property "%s" "%s" (at 0 0 0) %s)' % (k, v, eff(hide=True)))
    lines.append('\t\t(symbol "%s_0_1"' % name)
    lines.append('\t\t\t(rectangle (start %s %s) (end %s %s) (stroke (width 0.254) (type default)) (fill (type background)))'
                 % (f(x0), f(ytop), f(x1), f(ybot)))
    lines.append('\t\t)')
    lines.append('\t\t(symbol "%s_1_1"' % name)

    def emit(slot, x, y, ang):
        if slot is None:
            return
        grp = slot if isinstance(slot, list) else [slot]
        for i, (num, nm, typ) in enumerate(grp):
            lines.append(pin_s(typ, x, y, ang, nm, num, hide=(i > 0)))

    for i, s in enumerate(left):
        emit(s, x0 - G, ytop - G * (i + 1), 0)
    for i, s in enumerate(right):
        emit(s, x1 + G, ytop - G * (i + 1), 180)
    # top/bottom centred
    def hpos(n, i):
        return G * (i - (n - 1) / 2.0)
    for i, s in enumerate(top):
        x = G * (i - (len(top) - 1) // 2)
        emit(s, x, ytop + G, 270)
    for i, s in enumerate(bottom):
        x = G * (i - (len(bottom) - 1) // 2)
        emit(s, x, ybot - G, 90)
    lines.append('\t\t)')
    lines.append('\t)')
    return "\n".join(lines)

def _flat(lst):
    out = []
    for s in lst:
        if s is None:
            continue
        if isinstance(s, list):
            out.extend(s)
        else:
            out.append(s)
    return out

# ----------------------------------------------------------------------------
# A7672S-MANS pin table (DS Table 7 + Figure 2, MANS variant)
# ----------------------------------------------------------------------------
A7672S_PINS = {
    1: ("PWRKEY", "input"), 3: ("DTR", "input"), 4: ("RI", "output"), 5: ("DCD", "output"),
    6: ("USB_BOOT", "input"), 7: ("CTS", "output"), 8: ("RTS", "input"), 9: ("TXD", "output"),
    10: ("RXD", "input"), 11: ("SPI_CLK", "bidirectional"), 12: ("SPI_CS", "bidirectional"),
    13: ("SPI_MOSI", "output"), 14: ("SPI_MISO", "input"), 15: ("VDD_EXT", "power_out"),
    16: ("RESET", "input"), 19: ("GPIO_01", "bidirectional"), 20: ("MK_IN_3", "bidirectional"),
    21: ("MK_OUT_3", "output"), 22: ("DBG_RXD", "input"), 23: ("DBG_TXD", "output"),
    24: ("VBUS", "input"), 25: ("ADC1", "input"), 26: ("GPIO_02", "bidirectional"),
    27: ("USB_DP", "bidirectional"), 28: ("USB_DM", "bidirectional"),
    30: ("USIM1_VDD", "power_out"), 31: ("USIM1_DATA", "bidirectional"), 32: ("USIM1_CLK", "output"),
    33: ("USIM1_RST", "output"), 34: ("USIM1_DET", "input"), 35: ("MK_OUT_6", "output"),
    36: ("MK_IN_6", "input"), 37: ("CI2C_SDA", "bidirectional"), 38: ("CI2C_SCL", "output"),
    40: ("EAR_P", "passive"), 41: ("EAR_N", "passive"), 42: ("MIC_P", "passive"), 43: ("MIC_N", "passive"),
    44: ("MK_OUT_2", "output"), 47: ("MK_IN_2", "input"), 48: ("GPIO_03", "bidirectional"),
    49: ("UART3_RXD", "input"), 50: ("UART3_TXD", "output"), 51: ("ADC2", "input"),
    52: ("NETLIGHT", "output"), 53: ("GPIO_04", "bidirectional"),
    55: ("VBAT", "power_in"), 56: ("VBAT", "passive"), 57: ("VBAT", "passive"),
    60: ("RF_ANT", "passive"), 66: ("STATUS", "output"), 67: ("MK_OUT_5", "output"), 68: ("MK_IN_5", "input"),
    90: ("GNSS_ANT", "passive"), 93: ("NC/BT_ANT", "no_connect"),
    95: ("GNSS_TXD", "output"), 96: ("GNSS_RXD", "input"), 97: ("1V8_GNSS", "power_in"),
    98: ("GNSS_PWRCTL", "input"), 99: ("VDD_AUX", "power_out"), 100: ("1PPS", "output"),
    108: ("USIM2_DATA", "bidirectional"), 109: ("USIM2_CLK", "output"), 110: ("USIM2_VDD", "power_out"),
    111: ("USIM2_RST", "output"), 112: ("USIM2_DET", "input"), 113: ("MMC_DAT1", "bidirectional"),
    114: ("MMC_DAT2", "bidirectional"), 115: ("MMC_DAT3", "bidirectional"), 116: ("GNSS_VBKP", "power_in"),
    125: ("LDO7_SDIO", "power_out"), 128: ("MMC_CMD", "bidirectional"), 129: ("MMC_CLK", "output"),
    130: ("MMC_DAT0", "bidirectional"),
}
A7672S_GND = [2, 17, 18, 29, 39, 45, 46, 54, 58, 59, 61, 62, 63, 64, 65] + list(range(69, 89)) + [89, 91, 92, 94]
A7672S_NC = [101, 102, 103, 104, 105, 106, 107, 117, 118, 119, 120, 121, 122, 123, 124, 126, 127]
for n in A7672S_GND:
    A7672S_PINS[n] = ("GND", "passive")
for n in A7672S_NC:
    A7672S_PINS[n] = ("NC", "no_connect")
assert sorted(A7672S_PINS) == list(range(1, 131)), sorted(set(range(1, 131)) - set(A7672S_PINS))

def a7672s_symbol():
    P = lambda n: (str(n), A7672S_PINS[n][0], A7672S_PINS[n][1])
    left = [P(1), P(16), P(6), None, P(10), P(9), P(3), P(4), P(5), P(7), P(8), None,
            P(22), P(23), None, P(24), P(27), P(28), None,
            P(30), P(31), P(32), P(33), P(34), None,
            P(40), P(41), P(42), P(43), None, P(52), P(66), None,
            P(11), P(12), P(13), P(14), P(37), P(38)]
    right = [P(15), P(99), P(125), None, P(60), P(90), P(93), None,
             P(97), P(98), P(95), P(96), P(116), P(100), P(49), P(50), P(20), None,
             P(19), P(26), P(48), P(53), P(21), P(35), P(36), P(44), P(47), P(67), P(68), P(25), P(51), None,
             P(108), P(109), P(110), P(111), P(112), P(113), P(114), P(115), P(128), P(129), P(130)]
    top = [[P(55), P(56), P(57)]]
    bottom = [[P(n) for n in A7672S_GND], None, [P(n) for n in A7672S_NC]]
    used = set()
    for s in left + right + top + bottom:
        for p in (s if isinstance(s, list) else [s] if s else []):
            assert p[0] not in used, p
            used.add(p[0])
    assert used == set(str(i) for i in range(1, 131)), sorted(set(str(i) for i in range(1, 131)) - used)
    return box_symbol("A7672S", "U", "A7672S", "bindu:SIMCom_A7672S-MANS_LCC-LGA-130_24x24mm",
                      left, right, top, bottom, width=G * 16,
                      desc="SIMCom A7672S LTE Cat-1 module, -MANS 130-pad LCC+LGA (GNSS variant). Hand-soldered, DNP for JLC.",
                      datasheet="https://www.ktron.in/wp-content/uploads/2023/03/A7672S_Hardware_Design_V1.00-1.pdf")

def tps63802_symbol():
    return box_symbol("TPS63802", "U", "TPS63802DLAR", "bindu:TI_VSON-10_DLA_2x3mm_P0.5mm",
                      left=[("10", "VIN", "power_in"), ("1", "EN", "input"), ("2", "MODE", "input")],
                      right=[("6", "VOUT", "power_out"), ("4", "FB", "input"), ("5", "PG", "open_collector")],
                      top=[("9", "L1", "passive"), ("7", "L2", "passive")],
                      bottom=[("3", "AGND", "power_in"), ("8", "GND", "power_in")],
                      desc="2 A buck-boost converter, VFB 500 mV (TI SLVSEU9D Table 7-1 pinout)",
                      datasheet="https://www.ti.com/lit/ds/symlink/tps63802.pdf")

def fs8205_symbol():
    return box_symbol("FS8205", "Q", "FS8205", "Package_TO_SOT_SMD:SOT-23-6",
                      left=[("6", "G1", "input"), ("4", "G2", "input")],
                      right=[("1", "S1", "passive"), ("3", "S2", "passive"), None, [("2", "D12", "passive"), ("5", "D12", "passive")]],
                      desc="Dual N-MOSFET, common drain (LCSC C32254 SOT-23-6 pinout: 1 S1, 2 D, 3 S2, 4 G2, 5 D, 6 G1)")

def drv5032_symbol():
    return box_symbol("DRV5032", "U", "DRV5032FADBZR", "Package_TO_SOT_SMD:SOT-23",
                      left=[("1", "VCC", "power_in")], right=[("2", "OUT", "output")], bottom=[("3", "GND", "power_in")],
                      desc="Omnipolar low-power Hall switch, push-pull, active low (SOT-23: 1 VCC, 2 OUT, 3 GND)")

def nanosim_symbol():
    return box_symbol("NanoSIM_6P", "J", "NANO SIM TL6P H1.35", "bindu:SIM-SMD_NANO-SIM-TL6P-H1.35",
                      left=[("1", "VCC", "passive"), ("2", "RST", "passive"), ("3", "CLK", "passive"),
                            ("7", "I/O", "passive"), ("6", "VPP", "passive")],
                      bottom=[[("5", "GND", "passive"), ("8", "SHIELD", "passive"), ("9", "SHIELD", "passive")]],
                      desc="Nano-SIM push-pull holder 6P (LCSC C7529385)")

SSD1327_FPC = [
    (1, "VSS"), (2, "VCC"), (3, "VCOMH"), (4, "GPIO"), (5, "VCI"), (6, "VDD"), (7, "BS1"), (8, "BS2"),
    (9, "VSS"), (10, "IREF"), (11, "CS#"), (12, "RES#"), (13, "D/C#"), (14, "WR#"), (15, "RD#"),
    (16, "D0/SCLK"), (17, "D1/SDIN"), (18, "D2"), (19, "D3"), (20, "D4"), (21, "D5"), (22, "D6"), (23, "D7"),
    (24, "VCC"), (25, "VSS"),
]

def ssd1327_fpc_symbol():
    left = [(str(n), nm, "passive") for n, nm in SSD1327_FPC]
    return box_symbol("SSD1327_FPC25", "J", "OLED 1.5in SSD1327 FPC25", "bindu:FPC-SMD_HDGC_0.5K-DX-25PWB",
                      left=left, bottom=[[("26", "MP", "passive"), ("27", "MP", "passive")]], width=G * 8,
                      desc="25P 0.5 mm FPC for 1.5in 128x128 SSD1327 panel, pinout per DM-OLED15-635 (verify on bought panel)")

# ----------------------------------------------------------------------------
# A7672S-MANS footprint (Figure 6, Unit mm, top view). Origin = module centre.
# ----------------------------------------------------------------------------
def a7672s_footprint():
    pads = []  # (num, shape, x, y, w, h, layers)
    CU = '"F.Cu" "F.Paste" "F.Mask"'
    # Outer LCC ring: 0.60 x 2.00 obround, 1.00 pitch, centred on the 24.00 mm module edge.
    for i, n in enumerate(range(1, 18)):              # left column, pin1 top
        pads.append((n, "oval", -12.0, -8.0 + i, 2.0, 0.6, CU))
    bottom = [89, 90, 91] + list(range(18, 35)) + [92, 93, 94]
    for i, n in enumerate(bottom):                    # bottom row, left -> right
        pads.append((n, "oval", -11.0 + i, 12.0, 0.6, 2.0, CU))
    for i, n in enumerate(range(35, 52)):             # right column, bottom -> top
        pads.append((n, "oval", 12.0, 8.0 - i, 2.0, 0.6, CU))
    top = [100, 99, 98, 68, 67] + list(range(66, 51, -1)) + [97, 96, 95]
    for i, n in enumerate(top):                       # top row, left -> right
        pads.append((n, "oval", -11.0 + i, -12.0, 0.6, 2.0, CU))
    assert len(bottom) == 23 and len(top) == 23
    # Inner signal ring: 1.10 (radial) x 0.90, 1.40 pitch, at +/-9.80.
    for i, n in enumerate([124, 123, 122, 121, 120, 119]):
        pads.append((n, "rect", -3.5 + 1.4 * i, -9.8, 0.9, 1.1, CU))
    for i, n in enumerate([107, 108, 109, 110, 111, 112]):
        pads.append((n, "rect", -3.5 + 1.4 * i, 9.8, 0.9, 1.1, CU))
    for i, n in enumerate([101, 102, 103, 104, 105, 106, 125, 126, 127]):
        pads.append((n, "rect", -9.8, -3.5 + 1.4 * i, 1.1, 0.9, CU))
    for i, n in enumerate([118, 117, 116, 115, 114, 113, 130, 129, 128]):
        pads.append((n, "rect", 9.8, -3.5 + 1.4 * i, 1.1, 0.9, CU))
    # Centre GND array: 2.10 square, 3.80 pitch.
    grid = {
        -7.6: {-7.6: 69, -3.8: 84, 0.0: 83, 3.8: 82, 7.6: 81},
        -3.8: {-7.6: 70, 0.0: 88, 7.6: 80},
        0.0: {-7.6: 71, -3.8: 85, 3.8: 87, 7.6: 79},
        3.8: {-7.6: 72, 0.0: 86, 7.6: 78},
        7.6: {-7.6: 73, -3.8: 74, 0.0: 75, 3.8: 76, 7.6: 77},
    }
    gnd_centres = []
    for y, row in grid.items():
        for x, n in row.items():
            pads.append((n, "rect", x, y, 2.1, 2.1, '"F.Cu" "F.Mask"'))
            gnd_centres.append((x, y))
    nums = sorted(p[0] for p in pads)
    assert nums == list(range(1, 131)), "pad numbering error"
    # pad overlap sanity
    for i, a in enumerate(pads):
        for b in pads[i + 1:]:
            if abs(a[2] - b[2]) < (a[4] + b[4]) / 2 and abs(a[3] - b[3]) < (a[5] + b[5]) / 2:
                raise AssertionError("overlap %s %s" % (a[0], b[0]))

    name = "SIMCom_A7672S-MANS_LCC-LGA-130_24x24mm"
    L = []
    L.append('(footprint "%s"' % name)
    L.append('\t(version 20240108) (generator "bindu_gen_lib")')
    L.append('\t(layer "F.Cu")')
    L.append('\t(descr "SIMCom A7672S-MANS LCC+LGA 130 pads, 24x24 mm, per A7672S Hardware Design V1.00 Fig.6 (footprint) / Fig.8 (stencil). '
             'Hand reflow (hot air / hot plate): stencil 0.12-0.15 mm, GND pads windowpane 4x paste. Forbidden areas = F.Cu keepout.")')
    L.append('\t(tags "A7672S LTE Cat1 LCC LGA SIMCom")')
    L.append('\t(property "Reference" "REF**" (at 0 -15 0) (layer "F.SilkS") (uuid "%s") (effects (font (size 1 1) (thickness 0.15))))' % u())
    L.append('\t(property "Value" "A7672S" (at 0 15 0) (layer "F.Fab") (uuid "%s") (effects (font (size 1 1) (thickness 0.15))))' % u())
    L.append('\t(property "Footprint" "" (at 0 0 0) (layer "F.Fab") (hide yes) (uuid "%s") (effects (font (size 1.27 1.27))))' % u())
    L.append('\t(property "Datasheet" "" (at 0 0 0) (layer "F.Fab") (hide yes) (uuid "%s") (effects (font (size 1.27 1.27))))' % u())
    L.append('\t(property "Description" "" (at 0 0 0) (layer "F.Fab") (hide yes) (uuid "%s") (effects (font (size 1.27 1.27))))' % u())
    L.append('\t(attr smd)')

    def line(x1, y1, x2, y2, layer, w):
        L.append('\t(fp_line (start %s %s) (end %s %s) (stroke (width %s) (type solid)) (layer "%s") (uuid "%s"))'
                 % (f(x1), f(y1), f(x2), f(y2), f(w), layer, u()))

    def rect(x1, y1, x2, y2, layer, w):
        line(x1, y1, x2, y1, layer, w); line(x2, y1, x2, y2, layer, w)
        line(x2, y2, x1, y2, layer, w); line(x1, y2, x1, y1, layer, w)

    # Fab: module body 24x24, pin-1 chamfer
    line(-11, -12, 12, -12, "F.Fab", 0.1); line(12, -12, 12, 12, "F.Fab", 0.1)
    line(12, 12, -12, 12, "F.Fab", 0.1); line(-12, 12, -12, -11, "F.Fab", 0.1); line(-12, -11, -11, -12, "F.Fab", 0.1)
    # Silk: corner ticks outside the pads + pin-1 dot
    s = 13.25
    for sx in (-1, 1):
        for sy in (-1, 1):
            line(sx * s, sy * s, sx * (s - 1.0), sy * s, "F.SilkS", 0.12)
            line(sx * s, sy * s, sx * s, sy * (s - 1.0), "F.SilkS", 0.12)
    L.append('\t(fp_circle (center -13.9 -8) (end -13.7 -8) (stroke (width 0.2) (type solid)) (fill solid) (layer "F.SilkS") (uuid "%s"))' % u())
    # Courtyard just outside pads; recommended 28x28 keep-out drawn on Dwgs.User
    rect(-13.5, -13.5, 13.5, 13.5, "F.CrtYd", 0.05)
    rect(-14, -14, 14, 14, "Dwgs.User", 0.1)
    L.append('\t(fp_text user "28x28 keep-out (DS Fig.6)" (at 0 -14.5 0) (layer "Dwgs.User") (uuid "%s") (effects (font (size 0.6 0.6) (thickness 0.1))))' % u())
    L.append('\t(fp_text user "HAND REFLOW: paste windowpane on GND pads; inspect LGA ring" (at 0 0 0) (layer "Cmts.User") (uuid "%s") (effects (font (size 0.6 0.6) (thickness 0.1))))' % u())
    L.append('\t(fp_text user "${REFERENCE}" (at 0 -1.5 0) (layer "F.Fab") (uuid "%s") (effects (font (size 1 1) (thickness 0.15))))' % u())

    for (n, shape, x, y, w, h, layers) in pads:
        L.append('\t(pad "%d" smd %s (at %s %s) (size %s %s) (layers %s) (uuid "%s"))'
                 % (n, shape, f(x), f(y), f(w), f(h), layers, u()))
    # GND windowpane paste: 4 apertures per 2.10 pad, 0.15 web (DS Fig.8 detail)
    a = (2.1 - 0.15) / 2.0
    off = (a + 0.15) / 2.0
    for (x, y) in gnd_centres:
        for dx in (-off, off):
            for dy in (-off, off):
                L.append('\t(pad "" smd rect (at %s %s) (size %s %s) (layers "F.Paste") (uuid "%s"))'
                         % (f(x + dx), f(y + dy), f(a), f(a), u()))
    # Forbidden areas (DS Fig.6): F.Cu keepouts
    for (x1, y1, x2, y2) in [(-10.9, -9.2, -8.85, -6.8), (2.5 - 1.025, 3.1 - 1.025, 2.5 + 1.025, 3.1 + 1.025)]:
        L.append('\t(zone (net 0) (net_name "") (layers "F.Cu") (uuid "%s") (name "A7672S_forbidden") (hatch edge 0.5)'
                 ' (connect_pads (clearance 0)) (min_thickness 0.25) (filled_areas_thickness no)'
                 ' (keepout (tracks not_allowed) (vias not_allowed) (pads not_allowed) (copperpour not_allowed) (footprints allowed))'
                 ' (fill (thermal_gap 0.5) (thermal_bridge_width 0.5))'
                 ' (polygon (pts (xy %s %s) (xy %s %s) (xy %s %s) (xy %s %s))))'
                 % (u(), f(x1), f(y1), f(x2), f(y1), f(x2), f(y2), f(x1), f(y2)))
        rect(x1, y1, x2, y2, "F.Fab", 0.05)
    L.append(')')
    return name, "\n".join(L) + "\n"

def solderpads_footprint():
    name = "SolderPads_2P_1.5x2.0mm_P3.0mm"
    L = ['(footprint "%s"' % name, '\t(version 20240108) (generator "bindu_gen_lib")', '\t(layer "F.Cu")',
         '\t(descr "Two SMD solder pads for hand-wired parts (speaker, ERM motor, reed). Not JLC assembled.")',
         '\t(property "Reference" "REF**" (at 0 -2.2 0) (layer "F.SilkS") (uuid "%s") (effects (font (size 0.8 0.8) (thickness 0.12))))' % u(),
         '\t(property "Value" "pads" (at 0 2.2 0) (layer "F.Fab") (uuid "%s") (effects (font (size 0.8 0.8) (thickness 0.12))))' % u(),
         '\t(property "Footprint" "" (at 0 0 0) (layer "F.Fab") (hide yes) (uuid "%s") (effects (font (size 1.27 1.27))))' % u(),
         '\t(property "Datasheet" "" (at 0 0 0) (layer "F.Fab") (hide yes) (uuid "%s") (effects (font (size 1.27 1.27))))' % u(),
         '\t(property "Description" "" (at 0 0 0) (layer "F.Fab") (hide yes) (uuid "%s") (effects (font (size 1.27 1.27))))' % u(),
         '\t(attr smd exclude_from_pos_files exclude_from_bom)',
         '\t(fp_text user "+" (at -1.5 -1.6 0) (layer "F.SilkS") (uuid "%s") (effects (font (size 0.8 0.8) (thickness 0.12))))' % u(),
         '\t(fp_rect (start -2.5 -1.4) (end 2.5 1.4) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd") (uuid "%s"))' % u(),
         '\t(pad "1" smd roundrect (at -1.5 0) (size 1.5 2.0) (layers "F.Cu" "F.Mask") (roundrect_rratio 0.25) (uuid "%s"))' % u(),
         '\t(pad "2" smd roundrect (at 1.5 0) (size 1.5 2.0) (layers "F.Cu" "F.Mask") (roundrect_rratio 0.25) (uuid "%s"))' % u(),
         ')']
    return name, "\n".join(L) + "\n"

# EasyEDA imports: src footprint name -> (dst name, 3D base name)
EE_FOOTPRINTS = {
    "VSON-10_L3.0-W2.0-P0.50-TL": "TI_VSON-10_DLA_2x3mm_P0.5mm",
    "SIM-SMD_NANO-SIM-TL6P-H1.35": "SIM-SMD_NANO-SIM-TL6P-H1.35",
    "FPC-SMD_HDGC_0.5K-DX-25PWB": "FPC-SMD_HDGC_0.5K-DX-25PWB",
    "SW-SMD_L3.9-W3.0-P4.45": "SW-SMD_XKB_TS-1088R_4x3mm",
    "BUZ-SMD_L5.0-W5.5-P4.60": "Buzzer_SMD_MLT-5020_5x5mm",
    "DFN1610-2L_L1.6-W1.0-P1.10-RD": "D_DFN1610-2L",
}

def import_easyeda(ee_dir):
    src_pretty = os.path.join(ee_dir, "ee.pretty")
    src_3d = os.path.join(ee_dir, "ee.3dshapes")
    for src, dst in EE_FOOTPRINTS.items():
        with open(os.path.join(src_pretty, src + ".kicad_mod"), encoding="utf-8") as fh:
            txt = fh.read()
        txt = txt.replace('(footprint "%s"' % src, '(footprint "%s"' % dst, 1)
        txt = re.sub(r'\(module [^\s]+', '(module %s' % dst, txt, count=1)
        def fix(m):
            base = os.path.basename(m.group(1))
            shutil.copy(os.path.join(src_3d, base), os.path.join(SHAPES, base))
            step = os.path.splitext(base)[0] + ".step"
            if os.path.exists(os.path.join(src_3d, step)):
                shutil.copy(os.path.join(src_3d, step), os.path.join(SHAPES, step))
            return '(model "${KIPRJMOD}/bindu.3dshapes/%s"' % base
        txt = re.sub(r'\(model "([^"]+)"', fix, txt)
        with open(os.path.join(PRETTY, dst + ".kicad_mod"), "w", encoding="utf-8") as fh:
            fh.write(txt)

def main():
    ee = None
    if "--ee" in sys.argv:
        ee = sys.argv[sys.argv.index("--ee") + 1]
    os.makedirs(PRETTY, exist_ok=True)
    os.makedirs(SHAPES, exist_ok=True)
    syms = [a7672s_symbol(), tps63802_symbol(), fs8205_symbol(), drv5032_symbol(), nanosim_symbol(), ssd1327_fpc_symbol()]
    with open(os.path.join(KDIR, "bindu.kicad_sym"), "w", encoding="utf-8") as fh:
        fh.write('(kicad_symbol_lib\n\t(version 20231120)\n\t(generator "bindu_gen_lib")\n\t(generator_version "8.0")\n')
        fh.write("\n".join(syms))
        fh.write("\n)\n")
    for name, txt in (a7672s_footprint(), solderpads_footprint()):
        with open(os.path.join(PRETTY, name + ".kicad_mod"), "w", encoding="utf-8") as fh:
            fh.write(txt)
    if ee:
        import_easyeda(ee)
    with open(os.path.join(KDIR, "sym-lib-table"), "w") as fh:
        fh.write('(sym_lib_table\n\t(version 7)\n\t(lib (name "bindu") (type "KiCad") (uri "${KIPRJMOD}/bindu.kicad_sym") (options "") (descr "Bindu watch project symbols"))\n)\n')
    with open(os.path.join(KDIR, "fp-lib-table"), "w") as fh:
        fh.write('(fp_lib_table\n\t(version 7)\n\t(lib (name "bindu") (type "KiCad") (uri "${KIPRJMOD}/bindu.pretty") (options "") (descr "Bindu watch project footprints"))\n)\n')
    print("library written to", KDIR)

if __name__ == "__main__":
    main()
