#!/usr/bin/env sh
# Clean the project back to its sources, main program and camera program alike: everything builds and test runs leave behind.
#   dist, dist-camera, release, test-results, src-tauri/gen, src-tauri/binaries, camera/app/gen, the installers and programs built into this folder,
#   the Rust build folders (src-tauri/target, xtask/target, target).
# Your data stays: the station-data and controller-data folders are never touched.
# The next build compiles everything again. Needs no Rust: it deletes the folders itself.
cd "$(dirname "$0")" || exit 1
fail=0
for p in dist dist-camera release test-results src-tauri/gen src-tauri/binaries src-tauri/target camera/app/gen camera/target xtask/target target \
         MyOfficeStation-*.exe MyOfficeStation-Web-*-linux MyOfficeStation-Web-*-mac MyOfficeStation-Server-*-linux MyOfficeStation-Server-*-mac MyOfficeStation-Camera-*-linux MyOfficeStation-Camera-*-mac MyOfficeStation-Controller-*-linux MyOfficeStation-Controller-*-mac MyOfficeStation-*.msi MyOfficeStation-*.dmg MyOfficeStation-*.deb MyOfficeStation-*.rpm \
         MyOfficeStation-*.AppImage MyOfficeStation-*.zip; do
  [ -e "$p" ] || continue
  if rm -rf "$p" 2>/dev/null && [ ! -e "$p" ]; then echo "[clean] removed $p"
  else echo "[clean] could not remove $p" >&2; fail=1; fi
done
[ "$fail" = 0 ] || { echo "Failed: some items could not be removed." >&2; exit 1; }
echo "[clean] done."
