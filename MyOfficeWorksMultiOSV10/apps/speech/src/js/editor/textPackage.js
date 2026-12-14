// Text package: wiring (commands call into here; app.js calls initTextPackage once).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { canvas } from './canvas.js';
import * as ops from './ops.js';
import { toast } from './dialogs.js';
import { ui } from './ui.js';
import { openEquationEditor, openInkEquation, insertEquation } from './equationEditor.js';
import { fontDialog, paragraphDialog, tabsDialog, bulletsDialog, textOptionsDialog, replaceFontsDialog, changeCase, setCharSpacing, sizePositionDialog, altTextDialog, CASES, SPACING_PRESETS } from './textDialogs.js';
import { mergeShapes, canMerge, toFreeformSel, breakApart, startEditPoints, stopEditPoints, editingPoints, drawPointOverlay, deletePoint, pointEdit } from './shapeTools.js';
import { eyedropper, startPainter, stopPainter, painterActive, initColorTools } from './colorTools.js';
import { renderSelectionPane, initSelectionPane } from './selectionPane.js';
import { initRulerText, drawRulerText } from './rulerText.js';
import { icon } from './uiIcons.js';
import { alignTabStops } from '../render/textfx.js';

export { openEquationEditor, openInkEquation, insertEquation, fontDialog, paragraphDialog, tabsDialog, bulletsDialog, textOptionsDialog, replaceFontsDialog, changeCase, setCharSpacing,
  sizePositionDialog, altTextDialog, mergeShapes, canMerge, toFreeformSel, breakApart, startEditPoints, stopEditPoints, editingPoints, eyedropper, startPainter, stopPainter, painterActive };

export const alignMode = { toSlide: false };
export function setAlignToSlide(v) { alignMode.toSlide = v; ops.alignOpts.toSlide = v; }

export function showSelectionPane() { ui.setLeftTab(ui.leftTab === 'selection' ? 'slides' : 'selection'); }
export function showTextEffects() {
  ui.showInspector('format');
  setTimeout(() => { const s = document.querySelector('#inspector .tx-effects-anchor'); s?.scrollIntoView({ block: 'start' }); }, 80);
}
export function unlockSelected() { ops.updateSel(t('cmd.unlock'), (e) => { e.locked = false; }); }
export const hasTextSel = () => !!store.doc && !ui.homeOpen && (!!canvas.editing || store.selected().some((e) => e.text || e.type === 'table'));
export const canEditPoints = () => !!store.doc && store.selected().length === 1 && ['shape', 'freeform'].includes(store.selected()[0].type) && !store.selected()[0].locked;

/** Sub-menus (Format › Text, Change Case, Character Spacing, Merge Shapes, Eyedropper). */
export function caseMenu() { return CASES.map((c) => ({ label: t(`tx.case_${c}`), icon: icon('changeCase'), disabled: !hasTextSel(), action: () => changeCase(c) })); }
export function spacingMenu() { return [...SPACING_PRESETS.map(([k, v]) => ({ label: t(`tx.sp_${k}`), icon: icon('charSpacing'), disabled: !hasTextSel(), action: () => setCharSpacing(v) })), { separator: true }, { label: t('tx.moreSpacing'), icon: icon('fontDlg'), disabled: !hasTextSel(), action: () => fontDialog() }]; }

export function initTextPackage() {
  globalThis.__msmMediaUrl = (id) => store.mediaUrl(id);
  // the canvas overlay / ruler redraw also draws the point editor and the indent markers
  const drawOverlay = canvas.drawOverlay.bind(canvas);
  canvas.drawOverlay = function patched() { drawOverlay(); try { drawPointOverlay(); } catch (e) { console.error(e); } };
  const drawRulers = canvas.drawRulers.bind(canvas);
  canvas.drawRulers = function patched() { drawRulers(); try { drawRulerText(); } catch (e) { console.error(e); } };
  // tab stops trued up on the laid-out slide (exact decimal / right / center alignment)
  const render = canvas.render.bind(canvas);
  canvas.render = function patched() { render(); try { if (this.slideEl) alignTabStops(this.slideEl); } catch (e) { console.error(e); } };
  const commit = canvas.commitEdit.bind(canvas);
  canvas.commitEdit = function patched(close) { const node = this.editing?.node; commit(close); try { if (node?.isConnected) alignTabStops(node); } catch (e) { console.error(e); } };
  canvas.on('editEquation', (el) => openEquationEditor(el));
  initColorTools();
  initSelectionPane();
  initRulerText();
  // Esc / Delete while editing points
  document.addEventListener('keydown', (e) => {
    if (!editingPoints()) return;
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); stopEditPoints(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && pointEdit.sel) { e.preventDefault(); e.stopImmediatePropagation(); deletePoint(); }
  }, true);
  store.on('slide', () => { stopEditPoints(); });
  // inline bullets (explicit indents / pictures) follow paragraphs added with Enter
  canvas.on('textInput', () => fixInlineBullets());
  if (document.getElementById('selection-pane') && ui.leftTab === 'selection') renderSelectionPane();
}

function fixInlineBullets() {
  const ed = canvas.editing;
  if (!ed) return;
  for (const p of ed.el.children) {
    let props = {};
    try { props = JSON.parse(p.dataset?.p || '{}'); } catch { continue; }
    const inline = props.bullet && (props.marL != null || props.indent != null || props.bullet.type === 'pic');
    const b = p.querySelector(':scope > .tp-bullet');
    if (inline && !b && p.textContent.length) {
      // the browser split the paragraph: copy the previous paragraph's bullet box
      const prev = p.previousElementSibling?.querySelector(':scope > .tp-bullet');
      if (prev) p.insertBefore(prev.cloneNode(true), p.firstChild);
    }
    if (b && p.firstChild !== b) p.insertBefore(b, p.firstChild);
  }
}

export function mergeCmd(op) { if (!canMerge()) { toast(t('tx.mergeNeedTwo')); return; } mergeShapes(op); }
