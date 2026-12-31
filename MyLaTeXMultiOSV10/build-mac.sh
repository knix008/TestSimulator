#!/usr/bin/env sh
# macOS installer -> .dmg (here and in release/). Run on a Mac.
# Needs Rust (cargo) with the target wasm32-unknown-unknown and the Tauri CLI (cargo install tauri-cli). No Node.js.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask build mac "$@"
