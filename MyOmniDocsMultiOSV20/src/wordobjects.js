// The word processor's table, picture and review tools, put together for app.js: the commands, the
// menus' command ids, the rows of the right panel, the items of the context menu and what a document
// needs when it is opened (tabletools.js, picturetools.js, reviewtools.js).
import * as fmt from './editor/format.js';
import { tableTools } from './tabletools.js';
import { pictureTools } from './picturetools.js';
import { reviewTools } from './reviewtools.js';
import { objectTools } from './objecttools.js';
import { filmTools } from './filmtools.js';
import { pictureMore } from './picturemore.js';
import { pasteTools } from './pastetools.js';
import { wordCharts } from './wordcharts.js';
import { formObjects } from './formobjects.js';
import { wordEquations } from './wordequations.js';

export function wordObjects(base) {
  /** A dialog, with the text's selection as it was when the dialog closes. */
  async function keeping(open) {
    base.rememberRange();
    const range = base.lastRange()?.cloneRange() ?? null;
    const result = await open();
    const view = base.view();
    const root = range?.startContainer.isConnected && view?.el.contains(range.startContainer) ? fmt.editableRoot(range.startContainer) ?? view.body : null;
    if (root) {
      fmt.focusAt(range.startContainer, root);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      base.rememberRange();
    }
    return result;
  }
  const ctx = { ...base, keeping, objectCommands: {} };
  const table = tableTools(ctx);
  const picture = pictureTools(ctx);
  const review = reviewTools(ctx);
  const object = objectTools(ctx);
  const film = filmTools(ctx);
  const pictureMoreTools = pictureMore(ctx);
  const paste = pasteTools(ctx);
  const chart = wordCharts(ctx);
  const form = formObjects(ctx);
  const equation = wordEquations(ctx);
  Object.assign(ctx.objectCommands, object.commands);
  const parts = [table, picture, film, chart, object, review, pictureMoreTools, paste, form, equation];

  return {
    commands: Object.assign({}, ...parts.map((p) => p.commands)),
    menus: { table: table.menus, picture: { ...picture.menus, ...object.menus, picture: [...object.menus.object, ...film.menus.film, 'sep', ...picture.menus.picture, 'sep', ...pictureMoreTools.menus.picture] }, insert: [...film.menus.insert, ...chart.menus.insert], chart: chart.menus, review: review.menus, paste: paste.menus.paste, form: form.menus.form, equation: equation.menus.equation },
    api: {
      ...Object.assign({}, ...parts.map((p) => p.api)),
      // A chart's own rows follow a picture's.
      objectRows: (el, kit) => picture.api.objectRows(el, kit) + chart.panelRows(el, kit),
      // (A box that stands for a picture the document does not have is not printed.)
      paperCss: () => `${review.api.paperCss()}\nimg[data-ix*='"missing":true'], img[data-ix*='"link":'][src^="data:image/svg+xml"] { visibility: hidden !important; }`,
      prepare: (root, doc) => { for (const p of parts) p.prepare?.(root, doc); },
      wireView: (view) => { for (const p of parts) p.wireView?.(view); },
      doubleClick: (target) => parts.some((p) => p.doubleClick?.(target)),
      contextItems: (target) => parts.flatMap((p) => p.contextItems?.(target) ?? []),
      reviewRows: (kit) => review.reviewRows(kit),
      reviewClick: (target) => review.reviewClick(target),
      tableRows: (at, kit) => table.panelRows(at, kit),
      panelClick: (key, value, object) => parts.some((p) => p.panelClick?.(key, value, object)),
      panelChange: (key, value, object, event) => parts.some((p) => p.panelChange?.(key, value, object, event)),
    },
  };
}
