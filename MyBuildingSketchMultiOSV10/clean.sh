#!/usr/bin/env sh
# Clean the project back to its sources: everything builds and test runs leave behind.
#   dist, release, test-results, src-tauri/gen, the installers and web programs in this folder,
#   the Rust build folders (src-tauri/target, xtask/target, target).
# The next build compiles everything again. Needs no Rust: it deletes the folders itself.
cd "$(dirname "$0")" || exit 1
fail=0
for p in dist release test-results src-tauri/gen src-tauri/target xtask/target target \
         MyBuildingSketch-*.exe MyBuildingSketch-Web-*-linux MyBuildingSketch-Web-*-mac MyBuildingSketch-*.msi MyBuildingSketch-*.dmg MyBuildingSketch-*.deb MyBuildingSketch-*.rpm \
         MyBuildingSketch-*.AppImage MyBuildingSketch-*.zip; do
  [ -e "$p" ] || continue
  if rm -rf "$p" 2>/dev/null && [ ! -e "$p" ]; then echo "[clean] removed $p"
  else echo "[clean] could not remove $p" >&2; fail=1; fi
done
[ "$fail" = 0 ] || { echo "Failed: some items could not be removed." >&2; exit 1; }
echo "[clean] done."
