#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
out="${ARTEX_EDGE_OUTPUT_DIR:-dist/edge-runner}"
mkdir -p "$out"
export PATH="$PATH:/usr/local/go/bin"
for target in linux/amd64 linux/arm64 windows/amd64 windows/arm64 darwin/amd64 darwin/arm64; do
  goos="${target%%/*}"
  goarch="${target##*/}"
  ext=""
  [ "$goos" = "windows" ] && ext=".exe"
  GOOS="$goos" GOARCH="$goarch" CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$out/alkaid-node-${goos}-${goarch}${ext}" ./cmd/alkaid-node
  echo "built $out/alkaid-node-${goos}-${goarch}${ext}"
done
