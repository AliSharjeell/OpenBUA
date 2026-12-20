#!/usr/bin/env bash
# Install OpenBUA + Chrome for Testing inside native macOS (Apple Silicon or Intel) or a WSM macOS guest.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "[openbua] scripts/install-macos.sh is intended to run inside macOS (native Mac or WSM guest)." >&2
  echo "[openbua] From Windows with WSM, run this over SSH: ssh -p 2222 wsm@127.0.0.1 'bash -s' < scripts/install-macos.sh" >&2
  exit 1
fi

if [[ ! -f dist/bot.html ]]; then
  echo "[openbua] Building extension bundle..."
  npm ci --no-audit --no-fund
  npm run build
fi

bash scripts/install-desktop.sh
echo "[openbua] macOS desktop bundle installed at ${AGUI_DATA_DIR:-$HOME/.agent-gui-terminal}/openbua"
