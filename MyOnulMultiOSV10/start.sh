#!/bin/sh
# The desktop program from the sources.
# Needs Rust only (https://rustup.rs). The Tauri command line is installed the first time.
cd "$(dirname "$0")" || exit 1
exec cargo xtask start "$@"
