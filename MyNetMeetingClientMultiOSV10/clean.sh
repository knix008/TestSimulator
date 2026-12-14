#!/usr/bin/env sh
# Clean the project back to its sources: everything builds and test runs leave behind.
#   target (all Rust builds), dist, test-results, src-tauri/gen, buildinfo.js,
#   and the installers, window-less servers and web zip copied to this folder.
# The next build compiles everything again. Needs no Rust: it deletes the files itself.
# Quit MyNetMeetingClient first.
cd "$(dirname "$0")" || exit 1
fail=0
for p in target dist release test-results src-tauri/gen src-tauri/target xtask/target buildinfo.js \
         MyNetMeetingClient_*.exe MyNetMeetingClient_*.msi MyNetMeetingClient*.dmg MyNetMeetingClient*.deb MyNetMeetingClient*.rpm \
         MyNetMeetingClient*.AppImage MyNetMeetingClient-Web_*.zip mynetmeeting-headless_*; do
  [ -e "$p" ] || continue
  if rm -rf "$p" 2>/dev/null && [ ! -e "$p" ]; then echo "[clean] removed $p"
  else echo "[clean] could not remove $p" >&2; fail=1; fi
done
[ "$fail" = 0 ] || { echo "Failed: some items could not be removed." >&2; exit 1; }
echo "[clean] done."
