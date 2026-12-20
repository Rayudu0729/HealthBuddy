#!/usr/bin/env bash
# Builds the code zip, README.md, EVIDENCE.md and screenshots zip for the hackathon upload form in output/submission/.
# Run from anywhere after committing. The docs PDF, slides and demo video are placed there by hand.
# The code zip holds tracked and new files plus .git; git-ignored files (.env, sdkconfig, node_modules) are left out.
set -euo pipefail
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
id=HWA26-7DWY
out=output/submission
mkdir -p "$out"
[ -z "$(git status --porcelain)" ] || echo "Warning: uncommitted changes are in the zip but not in its Git history."
rm -f "$out/${id}_code.zip"
{ git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d '' f; do [ -e "$f" ] && printf '%s\n' "$f"; done
  find .git -type f ! -name '*.lock'; } | zip -q "$out/${id}_code.zip" -@
cp README.md EVIDENCE.md "$out/"
if [ -d "$out/screenshots" ]; then rm -f "$out/screenshots.zip"; (cd "$out" && zip -qr screenshots.zip screenshots); fi
ls -lh "$out"
