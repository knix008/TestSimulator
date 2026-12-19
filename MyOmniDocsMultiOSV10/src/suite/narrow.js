// On a narrow screen the side panels lie over the document (suite.css): at first both are closed,
// and opening one closes the other, so that the document is never covered from both sides.
import { H } from '../extras/host.js';

export function watch() {
  const narrow = matchMedia('(max-width: 900px)');
  let was = null; // { left, right } at the last look
  let wide = null; // what was open before the window became narrow
  const look = () => {
    if (!H.root.querySelector('#menubar')) return; // (the window is not drawn yet: again when it is)
    const s = H.settings();
    if (!narrow.matches) {
      const back = was && wide;
      was = null;
      if (back) H.updateSettings(back, { quiet: true });
      wide = null;
      return;
    }
    wide ??= { leftOpen: Boolean(s.leftOpen), rightOpen: Boolean(s.rightOpen) };
    const now = { left: Boolean(s.leftOpen), right: Boolean(s.rightOpen) };
    if (now.left && now.right) {
      if (!was) Object.assign(now, { left: false, right: false }); else if (was.left) now.left = false; else now.right = false;
      was = now;
      H.updateSettings({ leftOpen: now.left, rightOpen: now.right }, { quiet: true });
    } else was = now;
  };
  new MutationObserver(look).observe(H.root, { attributes: true, attributeFilter: ['class'], childList: true });
  narrow.addEventListener('change', look);
  look();
}
