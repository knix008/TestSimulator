#!/usr/bin/env sh
# Web app -> dist/ and MyAppDesigner-Web-<version>.zip (here and in release/). Needs only Rust (cargo).
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask build web "$@"
