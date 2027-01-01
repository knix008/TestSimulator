// The context menu: strips of icons with only what can be done with the thing under the pointer.
import { usable } from './commands.js';
import { mathAt } from './texeditor.js';

const EDIT = ['cut', 'copy', 'paste', 'selectAll'];
const LETTERS = ['i_bold', 'i_italic', 'i_emph', 'i_underline', 'i_mono', 'i_color', 'i_mark', 'i_link', 'i_footnote'];
const PUT = ['i_picture', 'i_table', 'i_itemize', 'i_enumerate', 'i_inline', 'i_equation', 'i_cite', 'i_ref', 'i_label'];
const MATHS = ['i_frac', 'i_sqrt', 'i_pow', 'i_low', 'i_sum', 'i_int', 'i_pmatrix', 'i_paren', 'i_mtext'];

export function contextMenu(app, event, preview = false) {
  event.preventDefault(); event.stopPropagation();
  const at = { left: event.clientX, top: event.clientY };
  /** Only what can be done, each once, no strip twice. */
  const items = (...parts) => {
    const seen = new Set(); const out = [];
    for (const part of parts) {
      const list = part.filter((id) => !seen.has(id) && seen.add(id)).filter((id) => !app.commands[id] || usable(app, app.commands[id])).map((id) => app.menus.item(id)).filter((x) => x?.label && !x.disabled);
      if (list.length) out.push(...(out.length ? ['sep'] : []), ...list);
    }
    return out;
  };
  const show = (list) => app.office.contextMenu(list, at);
  if (preview) { show(items(['copy', 'areaSelect', 'areaSave'], ['zoomIn', 'zoomOut', 'fitWidth', 'fitPage', 'onePage', 'twoPages'], ['print', 'exportPdf', 'exportPs', 'exportEps', 'exportPng'], ['previewFull', 'previewWindow', 'preview'])); return; }
  const more = app.office.extraMenu('latex');
  if (app.mode !== 'tex') { show([...items(EDIT, app.mode === 'bib' ? ['addSource', 'tidy'] : [], ['find', 'goTo']), ...more]); return; }
  const v = app.view; const special = [...new Set(app.items().slice(0, 2).flatMap((x) => x.tools))].filter((id) => app.commands[id]);
  const inMath = Boolean(mathAt(v.cm.state.doc, v.caret().pos));
  show([...items(EDIT, special, inMath ? ['editFormula', ...MATHS] : v.hasSelection() ? [...LETTERS, 'i_inline', 'i_comment'] : PUT, ['syncForward', 'openTarget', 'i_comment', 'build']), ...more]);
}
