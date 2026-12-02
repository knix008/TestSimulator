// package designfile — start-up wiring in the main window: the colour-view bar, the Notes Page view,
// the guide colour, embedded fonts of opened documents, Swap Displays from a web presenter window,
// and File › Presentation Options (Embed fonts in the file).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, check } from '../editor/controls.js';
import { listenEvent } from '../io/platform.js';
import { renderColorBar, renderNotesPageView } from './viewUi.js';

export async function initDesignfile() {
  const { ui } = await import('../editor/ui.js');
  ui.renderNotesPage = () => renderNotesPageView();   // the finished Notes Page view (notes master, zoom, paging)
  document.documentElement.style.setProperty('--df-guide-color', settings.get('guideColor') || '#22d3ee');
  renderColorBar();
  store.on('selection', () => { if (store.colorMode) renderColorBar(); });
  store.on('doc', () => {
    store.colorMode = null; renderColorBar();
    if (store.doc?.embeddedFonts?.length) import('./exportsMore.js').then((m) => m.registerEmbeddedFonts()).catch(() => {});
  });
  listenEvent('df-swap', () => import('./setupExtras.js').then((m) => m.swapDisplays())).catch(() => {});
}

/** File › Presentation Options: embed the fonts the deck uses in the file (.spch / PPTX). */
export function docOptionsDialog() {
  const s = store.doc.settings;
  const st = { embed: !!s.embedFonts };
  const box = check(t('df.embedFonts'), st.embed, (v) => { st.embed = v; });
  box.classList.add('df-embed');
  const list = h('div', { class: 'df-fontlist dlg-hint' });
  const body = h('div', { class: 'dlg-form' }, box, h('div', { class: 'dlg-hint', text: t('df.embedHint') }), list);
  import('./fontEmbed.js').then((m) => { const fams = m.fontsUsed(store.doc); list.innerHTML = `${escapeHtml(t('df.fontsUsed'))}: ${fams.map((f) => `<b>${escapeHtml(f)}</b>`).join(', ') || '—'}`; });
  return openDialog({ id: 'df-docopts', title: t('cmd.dfDocOptions'), icon: 'dfDocOptions', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: async () => {
    store.change(t('cmd.dfDocOptions'), (d) => { d.settings.embedFonts = st.embed; if (!st.embed) d.embeddedFonts = []; });
    if (st.embed) {
      const { collectFonts } = await import('./exportsMore.js');
      const r = await collectFonts();
      toast(t('df.embedReport', { n: r.found.length, skipped: r.skipped.length }), { kind: r.found.length ? 'ok' : 'warn' });
    }
    return true;
  } }] }).result;
}
