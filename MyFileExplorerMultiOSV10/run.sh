#!/usr/bin/env sh
# Builds the program from source and starts it, with your own settings.
# A copy that is already running ends first. To open a folder: ./run.sh <folder>
# Needs Rust (cargo) and no other language.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask run "$@"
