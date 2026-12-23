#!/bin/sh
# Every test: the Rust parts, the pages, and the real program. ./test.sh logic,gui runs some parts.
# Needs Rust; the tests of the pages and the program also need Node.js.
cd "$(dirname "$0")" || exit 1
exec cargo xtask test "$@"
