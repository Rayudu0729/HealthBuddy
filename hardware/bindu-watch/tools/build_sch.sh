#!/usr/bin/env bash
# Regenerate the Bindu watch schematic and run the task-1 gate.
# Usage: tools/build_sch.sh [easyeda2kicad scratch dir containing ee.pretty/ee.3dshapes]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
KBIN="${KICAD_BIN:-/c/Users/Rayudu.Rambabu/AppData/Local/Programs/KiCad/10.0/bin}"
PY="$KBIN/python.exe"; CLI="$KBIN/kicad-cli.exe"
K="$HERE/../kicad"; OUT="$HERE/../out"
mkdir -p "$OUT"
cd "$HERE"
if [ $# -ge 1 ]; then "$PY" gen_lib.py --ee "$1"; else "$PY" gen_lib.py; fi
"$CLI" sym upgrade --force "$K/bindu.kicad_sym"
"$CLI" fp upgrade --force "$K/bindu.pretty"
"$PY" gen_sch.py
for f in "$K"/*.kicad_sch; do "$CLI" sch upgrade --force "$f" >/dev/null; done
cd "$K"
"$CLI" sch erc --severity-all -o "$OUT/erc-all.rpt" bindu-watch.kicad_sch || true
"$CLI" sch erc --severity-error --exit-code-violations -o "$OUT/erc.rpt" bindu-watch.kicad_sch
"$CLI" sch export pdf -o "$OUT/bindu-watch-schematic.pdf" bindu-watch.kicad_sch
"$CLI" sch export netlist -o "$OUT/bindu-watch.net" bindu-watch.kicad_sch
"$CLI" sch export bom --exclude-dnp --fields 'Reference,Value,Footprint,LCSC,${QUANTITY}' \
    --labels 'Designator,Comment,Footprint,LCSC,Qty' --group-by 'Value,Footprint,LCSC' \
    -o "$OUT/bindu-watch-bom-jlc.csv" bindu-watch.kicad_sch
"$PY" "$HERE/check_gpio.py" "$OUT/bindu-watch.net"
