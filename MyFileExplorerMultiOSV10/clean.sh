#!/usr/bin/env sh
# Removes everything that builds and tests made: the folder target and the installers here.
# Only the sources stay, so the next build compiles all of it again.
# To keep the compiler's cache for a quick next build: cargo xtask clean
cd "$(dirname "$0")" || exit 1
any=
fail=0
for path in target MyFileExplorer_*.exe MyFileExplorer_*.dmg MyFileExplorer_*.deb MyFileExplorer_*.tar.gz; do
  [ -e "$path" ] || continue
  any=1
  if rm -rf -- "$path"; then
    echo "removed  $path"
  else
    echo "in use   $path" >&2
    fail=1
  fi
done
[ -n "$any" ] || echo "Nothing to clean."
exit "$fail"
