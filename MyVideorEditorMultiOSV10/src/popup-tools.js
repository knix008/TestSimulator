// Settings › Conversion engine: which FFmpeg converts (found on this computer, downloaded by the app,
// or the WebAssembly build in the browser), where results go, and the graphics card.
import { CORE_MB, engine } from './convert/engine.js';
import { t } from './i18n.js';
import { pickFolder } from './tools/kit.js';

const look = async (h) => {
  engine.custom = () => h.s().ffmpegPath;
  h.state.engine = await engine.info({ fresh: true }).catch((error) => ({ kind: 'none', error: String(error?.message ?? error) }));
  h.render();
};

export function engineSettingsHtml(h) {
  const info = h.state.engine;
  if (!info) look(h);
  const s = h.s();
  const desktop = h.native.isDesktop();
  const section = (glyph, title) => `<h3 class="settings-section">${h.icon(glyph)}<span>${h.escapeHtml(title)}</span></h3>`;
  const note = (text, glyph = 'info') => `<div class="row muted ai-note">${h.icon(glyph)}<span>${h.escapeHtml(text)}</span></div>`;
  const action = (what, label, glyph, { disabled = false, primary = false } = {}) => `<button class="button small ${primary ? 'primary' : ''}" data-video="${what}" title="${h.escapeHtml(label)}" ${disabled ? 'disabled' : ''}>${h.icon(glyph)}<span>${h.escapeHtml(label)}</span></button>`;
  const value = (text) => `<span class="path" title="${h.escapeHtml(text)}">${h.escapeHtml(text)}</span>`;
  const busy = h.state.engineBusy;
  const state = !info ? t('engine.looking') : info.kind === 'native' ? `FFmpeg ${info.version} — ${t(`engine.source.${info.source}`)}` : info.ready ? t('engine.wasmReady') : t('engine.wasmNot', { size: CORE_MB });
  const cards = (info?.encoders ?? []).filter((x) => /_(nvenc|qsv|amf|videotoolbox|vaapi)$/.test(x));
  return [
    section('engine', t('settings.engine')),
    h.row(info?.kind === 'native' ? 'check' : 'info', t('engine.state'), value(busy ? `${t('engine.loading')} ${Math.round((h.state.engineValue ?? 0) * 100)}%` : state)),
    info?.path ? h.row('file', t('engine.path'), value(info.path)) : '',
    h.state.engineError ? note(h.state.engineError, 'error') : '',
    desktop ? h.row('folderOpen', t('engine.choose'), `<span class="button-row">${action('engine-choose', t('engine.chooseFile'), 'folderOpen', { disabled: busy })}${action('engine-auto', t('engine.auto'), 'search', { disabled: busy || !s.ffmpegPath })}</span>`) : '',
    h.row('download', t('engine.getTitle'), `<span class="button-row">${action('engine-get', t('engine.get'), 'download', { primary: info?.kind !== 'native' && !info?.ready, disabled: busy || (info?.kind === 'wasm' && info.ready && !desktop) })}${action('engine-remove', t('engine.remove'), 'trash', { disabled: busy || !(info?.source === 'download' || (info?.kind === 'wasm' && info.ready)) })}</span>`),
    note(t(desktop ? 'engine.noteDesktop' : 'engine.noteWeb', { size: CORE_MB })),
    ...(desktop ? [
      section('speed', t('engine.card')),
      h.toggle('hardware', t('converter.hardware'), 'server'),
      note(cards.length ? t('engine.cards', { list: cards.join(', ') }) : t('engine.noCards')),
      section('folder', t('engine.results')),
      h.row('folder', t('engine.folder'), value(s.resultFolder || t('tools.defaultFolder'))),
      h.row('folderOpen', t('engine.choose'), `<span class="button-row">${action('engine-folder', t('tools.changeFolder'), 'folderOpen')}${action('engine-folder-default', t('engine.folderDefault'), 'refresh', { disabled: !s.resultFolder })}</span>`),
    ] : []),
  ].join('');
}

async function get(h) {
  h.state.engineBusy = true;
  h.state.engineError = '';
  h.render();
  const step = (value) => { h.state.engineValue = value; h.render(); };
  let last = 0;
  const report = (done, total) => { const v = total ? done / total : 0; if (v - last > 0.02 || v === 1) { last = v; step(v); } };
  try {
    if (h.native.isDesktop()) {
      const op = `engine-${Date.now()}`;
      const stop = await h.native.listen('io-progress', (p) => { if (p.op === op) report(p.done, p.total); });
      try { await h.native.invoke('ffmpeg_download', { op }); } finally { stop(); }
    } else await engine.wasm.load(report);
  } catch (error) { h.state.engineError = String(error?.message ?? error); }
  h.state.engineBusy = false;
  await look(h);
}

/** The engine tab's buttons; answers true when it took the click. */
export function engineClick(what, h) {
  if (!what?.startsWith('engine-')) return false;
  if (what === 'engine-get') get(h);
  if (what === 'engine-auto') { h.update({ ffmpegPath: '' }); look(h); }
  if (what === 'engine-folder-default') h.update({ resultFolder: '' });
  if (what === 'engine-folder') pickFolder(null, h.s().resultFolder).then((dir) => { if (dir) h.update({ resultFolder: dir }); });
  if (what === 'engine-choose') h.native.chooseFiles(h.s().ffmpegPath || null, [{ name: 'FFmpeg', extensions: ['exe', '*'] }], false).then(([path]) => { if (path) { h.update({ ffmpegPath: path }); look(h); } });
  if (what === 'engine-remove') {
    const done = h.native.isDesktop() ? h.native.invoke('ffmpeg_remove') : import('./ai/store.js').then(({ store }) => store.remove('https://cdn.jsdelivr.net/npm/@ffmpeg/'));
    done.catch((error) => { h.state.engineError = String(error?.message ?? error); }).then(() => look(h));
  }
  return true;
}
