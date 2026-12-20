#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -f dist/bot.html || { echo 'Run npm run build first'; exit 1; }
root="${AGUI_DATA_DIR:-$HOME/.agent-gui-terminal}/openbua"
mkdir -p "$root"

uname_s="$(uname -s)"
uname_m="$(uname -m)"
if [[ "$uname_s" == "Darwin" ]]; then
  if [[ "$uname_m" == "arm64" ]]; then
    cft_platform="mac-arm64"
    chrome_bin="$root/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
  else
    cft_platform="mac-x64"
    chrome_bin="$root/chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
  fi
else
  cft_platform="linux64"
  chrome_bin="$root/chrome-linux64/chrome"
fi

if [[ ! -x "$chrome_bin" ]]; then
  url=$(curl -fsSL https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json | python3 -c "import json,sys; print(next(d['url'] for d in json.load(sys.stdin)['channels']['Stable']['downloads']['chrome'] if d['platform']=='$cft_platform'))")
  [[ "$url" == https://storage.googleapis.com/chrome-for-testing-public/* ]]
  curl -fsSL --retry 2 "$url" -o "$root/chrome.zip"
  if [[ "$uname_s" == "Darwin" ]] && command -v ditto >/dev/null 2>&1; then
    ditto -xk "$root/chrome.zip" "$root"
    xattr -dr com.apple.quarantine "$root/chrome-$cft_platform" >/dev/null 2>&1 || true
    rm -f "$root/chrome.zip"
  else
    (cd "$root" && python3 -m zipfile -e chrome.zip . && chmod +x chrome-linux64/{chrome,chrome_crashpad_handler,chrome_sandbox} && rm -f chrome.zip)
  fi
fi

node -e 'if (Number(process.versions.node.split(".")[0])<18) process.exit(1)'
rm -rf "$root/dist"
cp -r dist "$root/"
cp mcp/{relay,config,desktop}.mjs "$root/"
"$chrome_bin" --version
