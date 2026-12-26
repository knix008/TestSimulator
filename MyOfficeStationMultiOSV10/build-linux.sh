#!/usr/bin/env sh
# Both programs, each with an installer of its own (build-main-linux.sh and build-camera-linux.sh make one) -> .deb / .rpm / .AppImage (here and in release/). Run on Linux.
# Needs Rust (cargo); installers also need the Tauri CLI (cargo install tauri-cli). No Node.js.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask build linux "$@"
