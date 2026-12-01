#!/usr/bin/env sh
# Remove build output (dist, release, test-results, src-tauri/gen, root installers). "./clean.sh all" also removes the Rust target folders.
# Needs Rust (cargo); installers also need the Tauri CLI (cargo install tauri-cli). No Node.js.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
if [ "${1:-}" = "all" ]; then exec cargo xtask clean --all; fi
exec cargo xtask clean
