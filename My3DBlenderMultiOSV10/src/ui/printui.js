// Printing what is seen. The print window is a page of its own (src/print/main.js): it asks over a channel what there is to print,
// and then for the pictures of what was chosen. The guide and the tutorial course are printed by that window alone.
import { register } from '../core/ops.js';
import { invoke, isTauri } from '../platform/native.js';
import { showError } from './dialogs.js';
import { nameOf, t } from './i18n.js';
import { resultToPng } from './render.js';
import { pictureOf } from './screenshots.js';

/** The longer side of a 3D view drawn for the paper: about 250 dots per inch on A4. */
const LONG = 2800;
const toBlob = (canvas) => new Promise((resolve, reject) => { canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('empty picture'))), 'image/png'); });

export function connectPrinting(app, { appEl, editors, startOpen, inTurn }) {
  // Another copy of the program shares the channels of this one: the name keeps them apart.
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  let channel = null;
  let count = 0;

  /** What there is to print now: { id, kind, name, icon, take }, `take` making { blob, width, height }, the size as it is on the screen. */
  function sources() {
    const list = [{ id: 'window', kind: 'window', name: t('The whole window', '창 전체'), icon: 'split-v', take: () => shot(appEl) }];
    if (!startOpen()) {
      const seen = app.screens.mounted.filter((m) => { const r = m.root.getBoundingClientRect(); return r.width > 40 && r.height > 40; });
      const many = {};
      const rows = seen.map((m) => {
        const n = many[m.type] = (many[m.type] ?? 0) + 1;
        return { m, n, name: `${nameOf(editors[m.type])}${n > 1 ? ` ${n}` : ''}` };
      });
      for (const { m, n, name } of rows) {
        if (m.type === 'view3d' && m.instance.api?.shoot) list.push({ id: `view-${n}`, kind: 'view', name: t(`${name}: picture only (sharp)`, `${name}: 그림만 (선명하게)`), icon: 'ed-view3d', take: () => view(m) });
      }
      for (const { m, n, name } of rows) list.push({ id: `editor-${m.type}-${n}`, kind: 'editor', name, icon: editors[m.type].icon, take: () => shot(m.root) });
    }
    const result = app.renderResult;
    if (result?.display) list.push({ id: 'render', kind: 'render', name: t('Render result', '렌더 결과'), icon: 'render', take: async () => ({ blob: await resultToPng(result), width: result.width, height: result.height }) });
    return list;
  }
  async function shot(el) {
    const r = el.getBoundingClientRect();
    return { blob: await toBlob(await pictureOf(el)), width: r.width, height: r.height };
  }
  async function view(m) {
    const r = m.root.querySelector('canvas').getBoundingClientRect();
    const k = LONG / Math.max(r.width, r.height);
    const [width, height] = [Math.round(r.width * k), Math.round(r.height * k)];
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(await m.instance.api.shoot(width, height), width, height), 0, 0);
    return { blob: await toBlob(canvas), width: r.width, height: r.height };
  }

  // One picture at a time: the views draw them with their own renderers.
  let line = Promise.resolve();
  function answer({ data }) {
    if (data?.to !== 'program') return;
    const say = (message) => channel.postMessage({ to: 'print', ...message });
    if (data.type === 'hello') {
      const title = app.projectName?.replace(/\.my3d$/i, '') || t('Untitled', '제목 없음');
      say({ type: 'sources', title, sources: sources().map(({ take, ...rest }) => rest) });
    } else if (data.type === 'picture') {
      line = line.then(async () => {
        const source = sources().find((s) => s.id === data.id);
        if (!source) throw new Error(t('This is no longer shown', '이제 보이지 않는 내용입니다'));
        say({ type: 'picture', id: data.id, ...await source.take() });
      }).catch((error) => say({ type: 'failed', id: data.id, message: error?.message ?? String(error) }));
    }
  }

  const open = (query) => {
    const title = t('Print', '인쇄');
    if (isTauri) inTurn(() => invoke('open_print_window', { query, title })).catch((error) => showError(t('Could not open the print window', '인쇄 창을 열 수 없습니다'), error));
    else window.open(`./print.html?${query}`, 'my3d-print', 'popup,width=1240,height=860');
  };
  app.openPrint = () => {
    app.closeMenus?.();
    if (!channel) { channel = new BroadcastChannel(`my3d-print-${token}`); channel.onmessage = answer; }
    count++;
    open(`job=${token}&n=${count}`);
  };
  app.printSources = () => sources().map(({ take, ...rest }) => rest);
  register({ id: 'wm.print', en: 'Print...', ko: '인쇄...', icon: 'print', category: 'wm', undo: false, repeat: false, key: 'Ctrl+Alt+P', exec: () => { app.openPrint(); } });
}
