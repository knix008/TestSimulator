#!/usr/bin/env sh
# Clean the project back to its sources: everything builds and test runs leave behind.
#   dist, release, test-results, src-tauri/gen, the installers and web zip in this folder,
#   the Rust build folders (target, src-tauri/target, xtask/target).
# The next build compiles everything again. Needs no Rust: it deletes the folders itself.
cd "$(dirname "$0")"
fail=0
for d in dist release test-results src-tauri/gen src-tauri/target xtask/target target node_modules; do
  if [ -d "$d" ]; then
    rm -rf "$d" 2>/dev/null
    if [ -d "$d" ]; then echo "[clean] could not remove $d (is the app or a build still running?)"; fail=1; else echo "[clean] removed $d"; fi
  fi
done
for f in MyAppDesigner-*.exe MyAppDesigner-*.msi MyAppDesigner-*.dmg MyAppDesigner-*.deb MyAppDesigner-*.rpm MyAppDesigner-*.AppImage MyAppDesigner-*.zip; do
  if [ -e "$f" ]; then
    rm -f "$f" 2>/dev/null
    if [ -e "$f" ]; then echo "[clean] could not remove $f"; fail=1; else echo "[clean] removed $f"; fi
  fi
done
if [ "$fail" = 1 ]; then echo; echo "Failed: some items could not be removed."; exit 1; fi
echo "[clean] done."
