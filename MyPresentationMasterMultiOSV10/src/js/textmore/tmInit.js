// Package textmore — start-up wiring: AutoCorrect / paste / inline-equation hooks on the text
// editor, the Task Pane panes (Reuse Slides, Styles, SmartArt Text Pane), Format pane sections.
import { store } from '../core/store.js';
import { canvas } from '../editor/canvas.js';
import { initAutoCorrectCanvas } from './autocorrectUi.js';
import { initPaste, hasPasteOptions } from './paste.js';
import { initMath } from './mathUi.js';
import { initStylesPane } from './stylesUi.js';
import { initOutlineView, ol } from './outlineView.js';

export const TM_PANES = ['reuse', 'styles', 'saText'];

/** Task Pane tabs owned by this package (inspector.js asks here). */
export function mountPane(tab, el) {
  if (tab === 'reuse') return import('./reuseSlides.js').then((m) => m.mountReusePane(el));
  if (tab === 'styles') return import('./stylesUi.js').then((m) => m.mountStylesPane(el));
  if (tab === 'saText') return import('./smartArtEdit.js').then((m) => m.mountTextPane(el));
  return null;
}

let designSection = null;
import('./smartArtEdit.js').then((m) => { designSection = m.smartArtDesignSection; });
/** Format pane sections of this package for the selection. */
export function tmFormatSections() {
  const out = [];
  try { const s = designSection?.(); if (s) out.push(s); } catch (e) { console.error(e); }
  return out;
}

let done = false;
export function initTextmore() {
  if (done) return;
  done = true;
  initAutoCorrectCanvas(canvas);
  initPaste();
  initMath();
  initStylesPane();
  initOutlineView();
  // checked / enabled states the command table reads synchronously
  window.__msmOutlineFmt = () => ol.showFormatting;
  window.__msmPasteOpts = () => hasPasteOptions();
  import('./smartArtEdit.js').then((m) => { window.__msmSaRtl = () => !!m.target()?.g.smartArt?.rtl; window.__msmSaLayouts = () => m.layoutMenuItems(); });
  import('../editor/commands.js').then((m) => { window.__msmItem = (id) => m.item(id); });
  window.__msmTextmore = { store };
}
