#!/usr/bin/env bash
# Publish docs/bindu-pitch.html to https://bindu-pitch.rayududev.live
# Run from the repo root:  bash docs/pitch-deploy/deploy.sh
set -euo pipefail
P=pocket-k3s; NS=bindu; D=docs/pitch-deploy
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
# Flatten asset paths for the web root (brand/ and ui/ next to index.html).
sed -e 's#\.\./app/public/brand/#brand/#g' -e 's#\.\./app/public/favicon\.svg#favicon.svg#g' docs/bindu-pitch.html > "$tmp/index.html"
B=app/public/brand
kubectl --context $P -n $NS create configmap bindu-pitch-site --dry-run=client -o yaml \
  --from-file=index.html="$tmp/index.html" --from-file=favicon.svg=app/public/favicon.svg \
  --from-file=$B/logo-horizontal-dark.svg --from-file=$B/logo-stacked-dark.svg --from-file=$B/icon-reverse.svg \
  | kubectl --context $P apply -f -
for pair in list:devicelist-phone.png desk:device-alert-desktop-dark.png hi:device-alert-phone-hi.png; do
  kubectl --context $P -n $NS create configmap "bindu-pitch-img-${pair%%:*}" --dry-run=client -o yaml \
    --from-file="docs/ui/${pair#*:}" | kubectl --context $P apply --server-side -f -
done
kubectl --context $P apply -f $D/pocket-k3s.yaml
kubectl --context $P -n $NS rollout restart deploy/bindu-pitch
kubectl --context $P -n $NS rollout status deploy/bindu-pitch --timeout=120s
kubectl --context "k3s staging" apply -f $D/staging-route.yaml
