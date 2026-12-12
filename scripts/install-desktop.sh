#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -f dist/bot.html || { echo 'Run npm run build first'; exit 1; }
root="${AGUI_DATA_DIR:-$HOME/.agent-gui-terminal}/openbua"
mkdir -p "$root"
if [[ ! -x "$root/chrome-linux64/chrome" ]]; then
  url=$(curl -fsSL https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json | python3 -c 'import json,sys; print(next(d["url"] for d in json.load(sys.stdin)["channels"]["Stable"]["downloads"]["chrome"] if d["platform"]=="linux64"))')
  [[ "$url" == https://storage.googleapis.com/chrome-for-testing-public/* ]]
  if ! python3 -m zipfile -t "$root/chrome.zip" >/dev/null 2>&1; then
    curl -fsSL --retry 2 "$url" -o "$root/chrome.zip"
  fi
  (cd "$root" && python3 -m zipfile -e chrome.zip . && chmod +x chrome-linux64/{chrome,chrome_crashpad_handler,chrome_sandbox} && rm chrome.zip)
fi
node -e 'if (Number(process.versions.node.split(".")[0])<18) process.exit(1)'
cp -r dist "$root/"
cp mcp/{relay,config,desktop}.mjs "$root/"
"$root/chrome-linux64/chrome" --version
