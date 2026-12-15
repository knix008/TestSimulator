#!/bin/sh
# Registers the .myvideo / .myvideot / .myvideoz document types and their icons.
update-mime-database /usr/share/mime >/dev/null 2>&1 || true
gtk-update-icon-cache -f -t /usr/share/icons/hicolor >/dev/null 2>&1 || true
update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
exit 0
