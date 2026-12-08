#!/usr/bin/env sh
# Runs MyDesigner in your browser straight from the sources (cargo xtask serve --open).
# No installer and no full build: src/ is served as it is on a free port and the browser opens it. Ctrl+C stops.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask serve --open "$@"
