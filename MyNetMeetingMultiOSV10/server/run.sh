#!/bin/sh
# Run MyNetMeetingServer from the sources (debug build).
#   ./run.sh                    the server with its window (and tray icon)
#   ./run.sh headless [args]    the server without a window; args: see mymeetserver --help
cd "$(dirname "$0")"
if [ "$1" = "headless" ]; then shift; exec cargo xtask serve "$@"; fi
exec cargo xtask start
