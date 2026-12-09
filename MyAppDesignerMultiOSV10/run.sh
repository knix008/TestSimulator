#!/usr/bin/env sh
# Runs MyAppDesigner as a desktop app straight from the sources (cargo xtask start).
# No installer and no full build: the page is served from src/ (reload to see an edit); the first run compiles the desktop host once. Needs the Tauri CLI (cargo install tauri-cli).
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask start "$@"
