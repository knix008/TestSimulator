// A window of the system that holds one X window (Linux and macOS): the system draws its frame and moves
// and sizes it (src-tauri/src/xwin.rs); here is only the inside.
import { ratio, XContent } from './content.js';
import { hear, open } from './link.js';

const q = new URLSearchParams(location.search);
// What no program paints: the theme's surface.
if (q.get('c')) document.documentElement.style.setProperty('--surface', `#${q.get('c')}`);
let content = null;
let at = [0, 0, 1, 1];

hear((m) => {
  if (m.t === 'show') {
    content?.close();
    at = m.at;
    content = new XContent(m, () => [at[0], at[1]]);
    content.popup = m.popup;
    document.body.append(content.canvas);
    document.title = m.info.title;
    if (!m.popup) content.focus();
  } else if (m.t === 'blank') { content?.close(); content = null; } else if (!content) return;
  else if (m.t === 'picture') content.draw(m);
  else if (m.t === 'place') { at = m.at; content.resize(at[2], at[3]); }
  else if (m.t === 'moved') { at = [m.x, m.y, at[2], at[3]]; }
  else if (m.t === 'cursor' && m.d === content.d) content.cursor(m.cursor);
  else if (m.t === 'shape') content.shape(m.shape);
});
addEventListener('focus', () => { if (content && !content.popup) content.focus(); });
addEventListener('resize', () => { if (content) content.resize(Math.round(innerWidth * ratio()), Math.round(innerHeight * ratio())); });
open(`?s=${q.get('s')}`);
