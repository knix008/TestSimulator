#!/usr/bin/env sh
# Build the release for this system, copied to this folder:
#   macOS: .dmg    Linux: .deb / .rpm / .AppImage    plus the window-less server (mynetmeeting-headless_*)
#   ./build.sh       installers + window-less server
#   ./build.sh web   the page files only -> MyNetMeetingClient-Web_<version>.zip
# Needs Rust (cargo) and the Tauri CLI (cargo install tauri-cli --version "^2"). No Node.js.
# Linux also needs: libwebkit2gtk-4.1-dev libxtst-dev libxrandr-dev libxfixes-dev
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
kind="${1:-all}"
if [ "$kind" != "web" ] && ! cargo tauri --version >/dev/null 2>&1; then
  echo 'Tauri CLI not found. Install it with:  cargo install tauri-cli --version "^2"' >&2
  exit 1
fi
exec cargo xtask build "$kind"
