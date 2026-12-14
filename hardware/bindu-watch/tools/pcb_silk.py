"""Clean the silkscreen: hide values and extra fields, small references (0.6 mm).

Run with KiCad's python:  python.exe tools/pcb_silk.py
"""
import pcbnew
from pcb_common import *

SILK = (pcbnew.F_SilkS, pcbnew.B_SilkS)

def main():
    b = pcbnew.LoadBoard(PCB)
    for f in b.GetFootprints():
        ref = f.Reference()
        for fld in f.GetFields():
            if fld is ref:
                continue
            if fld.GetLayer() in SILK:
                fld.SetVisible(False)
        f.Value().SetVisible(False)
        for item in f.GraphicalItems():
            if isinstance(item, pcbnew.PCB_TEXT) and item.GetLayer() in SILK:
                item.SetVisible(False)
        if ref.GetLayer() in SILK:
            ref.SetTextSize(pcbnew.VECTOR2I(pcbnew.FromMM(0.6), pcbnew.FromMM(0.6)))
            ref.SetTextThickness(pcbnew.FromMM(0.1))
    for d in b.GetDrawings():
        if isinstance(d, pcbnew.PCB_TEXT) and d.GetLayer() in SILK and len(d.GetText()) > 24:
            d.SetVisible(False) if hasattr(d, "SetVisible") else None
    b.Save(PCB)
    print("silk cleaned")

main()
