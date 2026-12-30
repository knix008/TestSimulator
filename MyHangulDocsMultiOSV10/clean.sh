#!/usr/bin/env sh
# Cleans the project back to its sources: everything that builds and test runs leave behind.
#   dist, release, test-results, src-tauri/gen, the installers and web zip in this folder,
#   the Rust build folders (target, src-tauri/target, xtask/target) and public/hangulcore.wasm.
# samples, assets and doc stay. The next build compiles everything again.
# To keep the Rust build folders (faster next build): cargo xtask clean
cd "$(dirname "$0")" || exit 1
fail=0
for p in dist release test-results src-tauri/gen src-tauri/target xtask/target target public/hangulcore.wasm MyHangulDocs-*.exe MyHangulDocs-*.msi MyHangulDocs-*.dmg MyHangulDocs-*.deb MyHangulDocs-*.rpm MyHangulDocs-*.AppImage MyHangulDocs-*.zip; do
  [ -e "$p" ] || continue
  if rm -rf -- "$p"; then
    echo "[clean] removed $p"
  else
    echo "[clean] could not remove $p" >&2
    fail=1
  fi
done
[ "$fail" = 0 ] || exit 1
echo "[clean] done."
