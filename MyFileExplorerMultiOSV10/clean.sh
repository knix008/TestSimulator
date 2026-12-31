#!/usr/bin/env sh
# Removes what builds made: installers and programs.
# ./clean.sh --all also removes the compiler's cache (target); the next build is then slow.
# Needs Rust (cargo) and no other language.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
exec cargo xtask clean "$@"
