"""Import the Freerouting SES into the board, then pours + fill (pcb_route.py stages 4b-5).

    python.exe tools/pcb_finish.py
"""
import os
import pcbnew
from pcb_common import *
import pcb_route as R

b = pcbnew.LoadBoard(PCB)
ses = os.path.join(R.TMP, "bindu-watch.ses")
assert pcbnew.ImportSpecctraSES(b, ses), "SES import failed"
R.stage_zones(b)
R.stage_vbat_pour(b)
R.fill(b)
pcbnew.SaveBoard(PCB, b)
print("saved", sum(1 for t in b.GetTracks()), "track items")
