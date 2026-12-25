#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
GO_BIN="${GO_BIN:-go}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/build" public/downloads
cp desktop-installer/native/main_windows.go "$tmp/build/"
python - "$tmp/build/payload.zip" <<'PY'
import sys,zipfile,pathlib
paths=[pathlib.Path("desktop-installer/Setup.ps1"),pathlib.Path("desktop-installer/pst-pulse.ico")]
paths += [p for p in pathlib.Path("local-processor").glob("*") if p.is_file() and p.name in {"server.js","package.json","package-lock.json","recipients.js","signature.js","mail-message.js"}]
assert len(paths)==8, paths
with zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED) as z:
 for p in sorted(paths): z.write(p,p.as_posix())
PY
out="$PWD/public/downloads/PST-Pulse-Setup.exe"
(cd "$tmp/build"; GOOS=windows GOARCH=amd64 CGO_ENABLED=0 "$GO_BIN" build -trimpath -ldflags="-H=windowsgui -s -w -buildid=" -o "$out" main_windows.go)
sha256sum "$out"
