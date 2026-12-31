// The context menu: strips of icons with only what can be done with the thing under the pointer.
import { showMenu, strips } from './ui/menu.js';
import { usable } from './commands.js';
import { mathAt } from './texeditor.js';

const EDIT = ['cut', 'copy', 'paste', 'selectAll'];
const LETTERS = ['i_bold', 'i_italic', 'i_emph', 'i_underline', 'i_mono', 'i_color', 'i_mark', 'i_link', 'i_footnote'];
const PUT = ['i_picture', 'i_table', 'i_itemize', 'i_enumerate', 'i_inline', 'i_equation', 'i_cite', 'i_ref', 'i_label'];
const MATHS = ['i_frac', 'i_sqrt', 'i_pow', 'i_low', 'i_sum', 'i_int', 'i_pmatrix', 'i_paren', 'i_mtext'];

export function contextMenu(app, event, preview = null) {
  const at = { left: event.clientX, top: event.clientY };
  /** Only what can be done, each once, no line twice. */
  const items = (...parts) => { const seen = new Set(); const out = []; for (const p of parts) { const l = app.menus.list(...p.filter((id) => app.commands[id] && usable(app, app.commands[id]) && !seen.has(id) && seen.add(id))); if (l.length) out.push(...(out.length ? ['sep'] : []), ...l); } return out; };
  if (preview || app.doc.kind === 'pdf') { showMenu(strips(items(['copy', 'areaSelect', 'areaSave', 'find'], ['zoomIn', 'zoomOut', 'zoomWidth', 'zoomPage', 'onePage', 'twoPages'], ['print', 'exportPdf', 'exportPs', 'exportEps', 'exportPng'], preview ? ['previewWindow', 'preview'] : [])), at); return; }
  if (app.doc.kind === 'image') { showMenu(strips(items(['copy', 'saveAs', 'print'], ['zoomIn', 'zoomOut', 'zoomPage'])), at); return; }
  const v = app.view; const list = app.items(); const special = [...new Set(list.slice(0, 2).flatMap((x) => x.tools))].filter((id) => app.commands[id]);
  if (app.mode !== 'tex') { showMenu(strips(items(EDIT, app.mode === 'bib' ? ['addSource', 'tidy'] : [], app.mode === 'md' ? ['toLatex'] : [], ['find', 'goTo'])), at); return; }
  const inMath = Boolean(mathAt(v.cm.state.doc, v.caret().pos));
  showMenu(strips(items(EDIT, special, inMath ? ['editFormula', ...MATHS] : v.hasSelection() ? [...LETTERS, 'i_inline', 'i_comment'] : PUT, ['syncForward', 'openTarget', 'i_comment', 'build'])), at);
}
