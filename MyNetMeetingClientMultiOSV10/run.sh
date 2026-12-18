#!/usr/bin/env sh
# Run MyNetMeetingClient from the sources (debug build; the first run compiles everything).
#   ./run.sh                         the desktop app (any number can run at once)
#   ./run.sh --test-pattern          ... sharing a test picture instead of the screen
#   ./run.sh server [--test-pattern] the window-less server; opens the admin console in the browser
# The desktop app keeps its settings in ~/.config/MyNetMeeting-dev (MYMEET_CONFIG_DIR to change), apart from
# an installed copy. Each further copy started at once takes its own folder (MyNetMeeting-dev-2, -3, ...).
# Needs Rust (cargo). No Node.js.
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust from https://rustup.rs and open a new terminal." >&2
  exit 1
fi
if [ "$1" = "server" ]; then
  shift
  exec cargo xtask serve "$@"
fi
exec cargo xtask start "$@"
