#!/bin/sh
# Build the release on this system: the installer of MyNetMeetingServer (macOS: app and dmg;
# Linux: deb, rpm, AppImage) and the server without a window (mymeetserver), copied to this folder.
# Needs Rust (cargo) and the Tauri CLI (cargo install tauri-cli --version "^2"). No Node.js.
set -e
cd "$(dirname "$0")"
command -v cargo >/dev/null || { echo "cargo not found. Install Rust from https://rustup.rs"; exit 1; }
cargo tauri --version >/dev/null 2>&1 || { echo 'Tauri CLI not found. Install it with:  cargo install tauri-cli --version "^2"'; exit 1; }
exec cargo xtask build all
