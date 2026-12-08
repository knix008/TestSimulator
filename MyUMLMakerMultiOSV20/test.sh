#!/usr/bin/env sh
# Runs every test with a coloured summary (cargo xtask test). Options pass through, e.g. ./test.sh --only js,rust
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask test "$@"
