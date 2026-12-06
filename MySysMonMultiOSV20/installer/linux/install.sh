#!/usr/bin/env bash
# MySysMon installer for Linux. Language, full reinstall, and saved-data prompt
# are implemented in installer/cli.js (installer/plan.js).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
exec node "$ROOT/installer/cli.js" --dest "${MYSYSMON_DEST:-$HOME/.local/share/MySysMon}" "$@"
