#!/bin/sh
# Clean the project back to its sources: everything builds and test runs leave behind.
# The next build compiles everything again. --dry-run only lists what would go.
cd "$(dirname "$0")" || exit 1
for item in web-dist src-tauri/gen src-tauri/target src-tauri/target-test xtask/target test/node_modules MyOnul_*.exe MyOnul_*.msi MyOnul_*.dmg MyOnul_*.deb MyOnul_*.AppImage myonul-web myonul-web.exe; do
  [ -e "$item" ] || continue
  if [ "$1" = "--dry-run" ]; then echo "[clean] would remove $item"; else rm -rf "$item" && echo "[clean] removed $item"; fi
done
echo "[clean] done."
