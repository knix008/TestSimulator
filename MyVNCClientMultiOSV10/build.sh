#!/usr/bin/env sh
# Build the release for this system, copied to this folder.
#   ./build.sh       the installers: macOS .dmg, Linux .deb / .rpm / .AppImage
#   ./build.sh web   the web edition only -> MyVNCClient-Web_<version>.zip
#   ./build.sh all   both
# Needs Rust (cargo) and the Tauri CLI (cargo install tauri-cli --version "^2"). No Node.js.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
kind="$1"
if [ -z "$kind" ]; then
  if [ "$(uname -s)" = "Darwin" ]; then kind=mac; else kind=linux; fi
fi
if [ "$kind" != "web" ] && ! cargo tauri --version >/dev/null 2>&1; then
  echo 'Tauri CLI not found. Install it with:  cargo install tauri-cli --version "^2"' >&2
  exit 1
fi
exec cargo xtask build "$kind"
