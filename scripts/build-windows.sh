#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
GO_BIN="${GO_BIN:-go}"
NODE_VERSION="v24.24.0"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/build" public/downloads
cp desktop-installer/native/main_windows.go "$tmp/build/"
# Build-time only: no npm calls on the user's Windows PC.
npm --prefix local-processor ci --omit=dev --ignore-scripts --no-audit --no-fund
archive="node-$NODE_VERSION-win-x64.zip"
if [[ -n "${PST_WINDOWS_NODE_ZIP:-}" ]]; then
  cp "$PST_WINDOWS_NODE_ZIP" "$tmp/$archive"
else
  curl -fsSL --retry 3 "https://nodejs.org/dist/$NODE_VERSION/$archive" -o "$tmp/$archive"
fi
curl -fsSL --retry 3 "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
python - "$tmp" "$NODE_VERSION" <<'PY'
import sys,zipfile,pathlib,hashlib,json
tmp=pathlib.Path(sys.argv[1]);version=sys.argv[2]
archive=f'node-{version}-win-x64.zip'
expected=next(x.split()[0] for x in (tmp/'SHASUMS256.txt').read_text().splitlines() if x.split()[-1]==archive)
assert hashlib.file_digest((tmp/archive).open('rb'),'sha256').hexdigest()==expected, 'Official Node.js archive checksum mismatch'
# Node.js official zip has npm, but the installer only needs the runtime and license.
with zipfile.ZipFile(tmp/archive) as src, zipfile.ZipFile(tmp/'runtime.zip','w',zipfile.ZIP_DEFLATED,compresslevel=6) as out:
 for f in ['node.exe','LICENSE']:
  out.writestr(f,src.read(f'node-{version}-win-x64/{f}'))
p=pathlib.Path('local-processor')
lock=json.loads((p/'package-lock.json').read_text())
# The locked production tree is platform independent: refuse unexpected native installs.
assert all(not (v.get('os') or v.get('cpu') or v.get('hasInstallScript')) for v in lock['packages'].values()), 'Review new platform-specific packages before packaging'
files=[p/f for f in ['server.js','package.json','package-lock.json','recipients.js','signature.js','mail-message.js','verify-install.mjs']]
files += [x for x in (p/'node_modules').rglob('*') if x.is_file() and not x.is_symlink() and '.bin' not in x.parts]
with zipfile.ZipFile(tmp/'processor.zip','w',zipfile.ZIP_DEFLATED,compresslevel=6) as out:
 for f in sorted(files):
  assert f.suffix!='.node',f'Unexpected native module: {f}'
  out.write(f,f.relative_to(p).as_posix())
with zipfile.ZipFile(tmp/'build/payload.zip','w',zipfile.ZIP_DEFLATED) as out:
 for f in ['desktop-installer/Setup.ps1','desktop-installer/pst-pulse.ico']:
  out.write(f,f)
 for f in ['runtime.zip','processor.zip']:
  out.write(tmp/f,f'packages/{f}',compress_type=zipfile.ZIP_STORED)
print('Bundled verified runtime and',len(files),'processor files')
PY
out="${PST_SETUP_OUTPUT:-$PWD/public/downloads/PST-Pulse-Setup-Offline.exe}"
mkdir -p "$(dirname "$out")"
out="$(cd "$(dirname "$out")" && pwd)/$(basename "$out")"
(cd "$tmp/build"; GOOS=windows GOARCH=amd64 CGO_ENABLED=0 "$GO_BIN" build -trimpath -ldflags="-H=windowsgui -s -w -buildid=" -o "$out" main_windows.go)
( cd "$(dirname "$out")"; sha256sum "$(basename "$out")" > "$(basename "$out").sha256"; cat "$(basename "$out").sha256" )
