"""Shared constants/helpers for the Bindu watch PCB scripts (task 2/3, PLAN.md).

Coordinate system: KiCad board coordinates in mm, board origin (top-left corner of the outline) at
(X0, Y0) = (100, 100); +x = 3 o'clock, +y = 6 o'clock, viewed from the TOP (display/battery side).
Stack (PLAN section 12): OLED -> battery -> PCB (bottom layer of the watch).  PCB top (F.Cu) faces
the battery, PCB bottom (B.Cu) faces the skin.
"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, ".."))
KDIR = os.path.join(ROOT, "kicad")
OUT = os.path.join(ROOT, "out")
PCB = os.path.join(KDIR, "bindu-watch.kicad_pcb")
NETLIST = os.path.join(OUT, "bindu-watch.net")
KBIN = r"C:\Users\Rayudu.Rambabu\AppData\Local\Programs\KiCad\10.0\bin"
KSHARE = r"C:\Users\Rayudu.Rambabu\AppData\Local\Programs\KiCad\10.0\share\kicad"
FREEROUTING = r"C:\Users\Rayudu.Rambabu\AppData\Local\Programs\freerouting\cli\freerouting-cli.exe"

sys.path.insert(0, HERE)

# Board ---------------------------------------------------------------------------------
X0, Y0 = 100.0, 100.0
BW, BH = 45.0, 45.0          # 3-9 o'clock x 12-6 o'clock
CORNER_R = 3.0
THICK = 1.0

# Mechanical zones (top side) ----------------------------------------------------------
BATTERY_ZONE = (119.4, 100.3, 145.0, 135.6)   # 502535 cell footprint on the top side (x0,y0,x1,y1)
BAT_SPACER = 1.3                               # foam spacer under the cell (only parts <= 1.2 mm tall below)
WROOM_ANT_KEEPOUT = (100.0, 138.5, 121.0, 145.0)  # WROOM PCB antenna, no copper on any layer

# Stackup (JLC 4-layer impedance stackup, 1.0 mm; confirm code in the JLC calculator)
STACKUP = [  # (name, kind, thickness_mm, er)
    ("F.Cu", "copper", 0.035, None),
    ("PP1 7628", "prepreg", 0.2104, 4.4),
    ("In1.Cu", "copper", 0.0152, None),
    ("Core", "core", 0.4, 4.6),
    ("In2.Cu", "copper", 0.0152, None),
    ("PP2 7628", "prepreg", 0.2104, 4.4),
    ("B.Cu", "copper", 0.035, None),
]

# Impedance-controlled geometry (tools/impedance.py; H = 0.2104 mm, er = 4.4)
RF_W, RF_GAP = 0.36, 0.20      # 50 ohm CPWG on an outer layer over the adjacent GND plane
USB_W, USB_GAP = 0.20, 0.13    # ~90 ohm edge-coupled microstrip

def mm(v):
    import pcbnew
    return pcbnew.FromMM(v)

def pt(x, y):
    import pcbnew
    return pcbnew.VECTOR2I(pcbnew.FromMM(x), pcbnew.FromMM(y))
