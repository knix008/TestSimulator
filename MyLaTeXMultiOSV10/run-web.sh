#!/usr/bin/env sh
# Runs MyLaTeX in your browser straight from the sources, with its server, on a free port. Ctrl+C stops.
# Needs Rust (cargo) with the target wasm32-unknown-unknown. No Node.js.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask serve --open "$@"
