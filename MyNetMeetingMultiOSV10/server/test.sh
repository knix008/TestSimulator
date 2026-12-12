#!/bin/sh
# Every test of the server (see test.cmd): cargo xtask test [--only a,b] [--skip a,b] [--filter text] [--quick]
cd "$(dirname "$0")" && exec cargo xtask test "$@"
