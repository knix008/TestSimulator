#!/usr/bin/env sh
# Run MyVNCClient from the sources (debug build; the first run compiles everything).
#   ./run.sh                  the desktop app
#   ./run.sh web [--port N]   the web edition on http://localhost:5810/ with a test VNC server
#                             to connect to (password secret12); needs Node.js
# Needs Rust (cargo).
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
if [ "$1" = "web" ]; then
  shift
  if ! command -v node >/dev/null 2>&1; then
    echo "node not found. The web edition's file server needs Node.js 18+." >&2
    exit 1
  fi
  exec cargo xtask serve "$@"
fi
exec cargo xtask start
