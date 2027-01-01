// Macros on drawn things of a sheet: a shape, a picture, a chart or a control runs its macro when it is
// clicked (Ctrl+click, the right button and dragging still select it), and the command that gives one.
import { bodyDialog, formRow, formRows } from '../office/common.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

/** How the link of a shape or picture begins when a click runs a macro (sheetcore/shapes.rs). */
const MARK = '#macro=';

/** The macro of a shape's or picture's element, or of a chart or control; '' without one. */
export function macroOf(obj) {
  if (typeof obj?.link === 'string' && obj.link.startsWith(MARK)) return obj.link.slice(MARK.length);
  return typeof obj?.macro === 'string' ? obj.macro : '';
}
/** Whether the object is not to be seen (Shape.Visible in a macro, hidden in the file). */
export const isHidden = (obj) => obj?.invisible === true;

/** Runs `go` when the press that just began ends as a click. */
export function onClick(event, go) {
  const { clientX: x, clientY: y } = event;
  const done = (e) => {
    removeEventListener('pointerup', done);
    removeEventListener('pointercancel', done);
    if (e.type === 'pointerup' && Math.hypot(e.clientX - x, e.clientY - y) < 5) go();
  };
  addEventListener('pointerup', done);
  addEventListener('pointercancel', done);
}

/** A press on an object with a macro; true when it is the macro's. */
export function pressed(e, event, obj) {
  const name = macroOf(obj);
  if (!name || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  event.preventDefault();
  onClick(event, () => e.ctx.runMacro?.(name, { sheet: e.sheetIndex, object: obj.id }));
  return true;
}

/** The part sheetui.js plugs in. */
export function objectMacrosPart({ app, ed, S, C }) {
  const layer = () => ed()?.shapes;
  const onShape = () => Boolean(layer()?.selection?.length);
  const other = () => { const o = ed()?.selectedObject; return ['chart', 'control'].includes(o?.kind) ? (ed().sheet[`${o.kind}s`] ?? []).find((x) => x.id === o.id) : null; };
  const chosen = () => (onShape() ? layer().selected : [other()].filter(Boolean));

  async function assign(arg) {
    const e = ed();
    const list = chosen();
    if (!list.length) return;
    const now = macroOf(list[0]);
    let name = typeof arg === 'object' && arg && 'macro' in arg ? arg.macro : undefined;
    if (name === undefined) {
      const names = app.macroNames?.() ?? [];
      const options = [...new Set([...names, ...(now ? [now] : [])])];
      name = await bodyDialog({
        title: t('sheet.misc.assignMacro'), glyph: 'shAssignMacro', width: 460,
        body: formRows([
          formRow('macroRun', t('sheet.misc.ctl.macro'), `<input type="text" data-mf="macro" list="sheet-macro-names" value="${escapeHtml(now)}" placeholder="${escapeHtml(t('sheet.misc.ctl.macroHint'))}"/><datalist id="sheet-macro-names">${options.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>`),
          `<div class="insp-note muted">${escapeHtml(t('sheet.misc.assignMacroHelp'))}</div>`,
        ]),
        read: (box) => ({ macro: box.querySelector('[data-mf="macro"]').value.trim() }),
      }).then((v) => v?.macro);
      if (name === undefined) return;
    }
    if (onShape()) {
      layer().change('assignMacro', () => { for (const el of list) { if (name) el.link = `${MARK}${name}`; else if (macroOf(el)) delete el.link; } });
      return;
    }
    const { kind } = e.selectedObject;
    const { categories: _c, series: _s, computed: _v, ...next } = JSON.parse(JSON.stringify(list[0]));
    if (name) next.macro = name; else delete next.macro;
    await e.apply('assignMacro', [{ op: kind, sheet: S(), id: next.id, [kind]: next }]);
  }

  return {
    commands: { 'sh.assignMacro': C('sheet.misc.assignMacro', 'shAssignMacro', (arg) => assign(arg), { enabled: () => chosen().length > 0, checked: () => chosen().some((o) => macroOf(o)) }) },
  };
}
