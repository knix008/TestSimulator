// The File Browser editor: folders of this computer (or, in a browser, of folders the user picks) to look through and open from. A double click or
// Enter opens: a folder goes in, a project opens, a scene or mesh is imported, a picture becomes an image and a script a text (app.openBrowsedFile).
import { FILTERS, browseRows, createTrail, crumbsOf, joinPath, kindOf, sizeText } from '../../core/filebrowse.js';
import { canBrowse, folders } from '../../platform/folders.js';
import { h, replace } from '../dom.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { button, select, sidePanel } from '../widgets.js';

const KIND_ICON = { folder: 'folder', project: 'scene', blend: 'scene', scene: 'mesh', image: 'image', movie: 'image', sound: 'sound', text: 'ed-text', other: 'file' };
const PLACE_ICON = { home: 'home', drive: 'folder' };
const FILTER_NAMES = () => ({ ALL: t('All Files', '모든 파일'), OPENABLE: t('What Opens Here', '열 수 있는 파일'), SCENES: t('Projects and Scenes', '프로젝트와 장면'), IMAGES: t('Pictures and Films', '그림과 동영상'), SCRIPTS: t('Scripts and Texts', '스크립트와 텍스트') });
const SORT_NAMES = () => ({ NAME: t('Name', '이름'), DATE: t('Date', '날짜'), SIZE: t('Size', '크기'), KIND: t('Kind', '종류') });

export function createFileBrowser(app, el, area) {
  const state = area.state ??= {};
  for (const [key, v] of Object.entries({ path: null, filter: 'OPENABLE', search: '', sort: 'NAME', reverse: false, hidden: false, selected: null })) state[key] ??= v;
  const trail = createTrail();
  const placesEl = h('div', { className: 'fb-places', dataset: { testid: 'fb-places' } });
  const crumbsEl = h('div', { className: 'fb-crumbs', dataset: { testid: 'fb-crumbs' } });
  const list = h('div', { className: 'fb-list scroll-y', tabIndex: -1, dataset: { testid: 'fb-list' } });
  const note = h('div', { className: 'fb-note', dataset: { testid: 'fb-note' } });
  const root = h('div', { className: 'file-browser', dataset: { testid: 'file-browser' } },
    sidePanel({ id: 'fb-side', side: 'left', icon: 'folder', title: () => t('Places', '위치'), body: placesEl, store: state, onChange: () => app.invalidate() }),
    h('div', { className: 'fb-main' }, crumbsEl, list, note));
  el.append(root);

  let folder = null;
  let busy = null;
  let syncHeader = () => {};
  const rows = () => (folder ? browseRows(folder.entries, state) : []);
  const pathOf = (entry) => joinPath(folder.path, entry.name);

  async function go(path, { remember = true } = {}) {
    const asked = path;
    busy = asked;
    try {
      const got = await folders().list(path);
      if (busy !== asked) return false;
      folder = got;
      state.path = got.path;
      if (remember) trail.go(got.path);
      state.selected = null;
      draw();
      drawPlaces();
      return true;
    } catch (error) {
      app.status(String(error?.message ?? error), true);
      return false;
    } finally { if (busy === asked) busy = null; }
  }
  async function open(entry) {
    if (!entry) return false;
    if (entry.dir) return go(pathOf(entry));
    return app.openBrowsedFile(folders().read(pathOf(entry)));
  }
  const up = () => folder?.parent && go(folder.parent);

  function drawPlaces() {
    Promise.resolve(folders().places()).then((places) => {
      replace(placesEl,
        ...places.map((p) => h('button', { type: 'button', className: `fb-place${folder?.path === p.path ? ' on' : ''}`, title: p.path, dataset: { testid: `fb-place-${p.name}` }, onClick: () => go(p.path) }, icon(PLACE_ICON[p.kind] ?? 'folder', 14), h('span', null, p.name))),
        folders().kind === 'web' ? button(t('Choose a Folder...', '폴더 고르기...'), async () => { const at = await folders().pick(); if (at) { await go(at); drawPlaces(); } }, { icon: 'open', testid: 'fb-pick' }) : null);
    }, () => {});
  }

  function draw() {
    syncHeader();
    if (!canBrowse()) { replace(list); replace(crumbsEl); note.textContent = t('This browser cannot look into folders. Use File › Open, or the desktop program.', '이 브라우저는 폴더를 볼 수 없습니다. 파일 › 열기나 데스크톱 프로그램을 쓰세요.'); return; }
    replace(crumbsEl, ...crumbsOf(folder?.path ?? '').flatMap((c, i) => [i ? icon('right', 10) : null, h('button', { type: 'button', className: 'fb-crumb', dataset: { testid: `fb-crumb-${i}` }, onClick: () => go(c.path) }, c.name)]));
    const shown = rows();
    replace(list, ...shown.map((e) => {
      const kind = kindOf(e);
      const row = h('div', {
        className: `fb-row${state.selected === e.name ? ' on' : ''}${kind === 'other' ? ' dim' : ''}`, role: 'option', title: e.name, dataset: { testid: `fb-row-${e.name}`, kind },
        onClick: () => { state.selected = e.name; list.focus(); for (const x of list.children) x.classList.toggle('on', x === row); syncHeader(); },
        onDblclick: () => open(e),
      }, icon(KIND_ICON[kind], 14), h('span', { className: 'fb-name' }, e.name), h('span', { className: 'fb-size' }, e.dir ? '' : sizeText(e.size)), h('span', { className: 'fb-date' }, e.modified ? new Date(e.modified).toLocaleString() : ''));
      return row;
    }));
    const files = shown.filter((e) => !e.dir).length;
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    note.textContent = folder ? t(`${count(shown.length - files, 'folder', 'folders')}, ${count(files, 'file', 'files')}${folder.entries.length > shown.length ? `; ${folder.entries.length - shown.length} hidden by the filter` : ''}`, `폴더 ${shown.length - files}개, 파일 ${files}개${folder.entries.length > shown.length ? `, 필터로 ${folder.entries.length - shown.length}개 숨김` : ''}`) : '';
  }

  const chosen = () => rows().find((e) => e.name === state.selected) ?? null;
  const step = (by) => { const all = rows(); if (!all.length) return; const i = all.findIndex((e) => e.name === state.selected); state.selected = all[Math.max(0, Math.min(all.length - 1, i < 0 ? 0 : i + by))].name; draw(); list.querySelector('.fb-row.on')?.scrollIntoView({ block: 'nearest' }); };

  drawPlaces();
  if (canBrowse()) go(state.path); else draw();

  return {
    update() {},
    onKey(e) {
      if (e.target?.tagName === 'INPUT') return false;
      if (e.key === 'Enter') { open(chosen()); return true; }
      if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowUp')) { up(); return true; }
      if (e.altKey && e.key === 'ArrowLeft') { const p = trail.back(); if (p) go(p, { remember: false }); return true; }
      if (e.altKey && e.key === 'ArrowRight') { const p = trail.forward(); if (p) go(p, { remember: false }); return true; }
      if (e.key === 'ArrowDown') { step(1); return true; }
      if (e.key === 'ArrowUp') { step(-1); return true; }
      if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) { go(state.path, { remember: false }); return true; }
      return false;
    },
    header(hdr) {
      const small = (testid, name, title, onClick) => h('button', { type: 'button', className: 'hdr-btn', title, dataset: { testid }, onClick }, icon(name, 14));
      const back = small('fb-back', 'prev', t('Back (Alt+Left)', '뒤로 (Alt+←)'), () => { const p = trail.back(); if (p) go(p, { remember: false }); });
      const forward = small('fb-forward', 'next', t('Forward (Alt+Right)', '앞으로 (Alt+→)'), () => { const p = trail.forward(); if (p) go(p, { remember: false }); });
      const parent = small('fb-up', 'up', t('Parent Folder (Backspace)', '상위 폴더 (Backspace)'), up);
      const refresh = small('fb-refresh', 'refresh', t('Refresh (F5)', '새로 고침 (F5)'), () => go(state.path, { remember: false }));
      const hidden = small('fb-hidden', 'eye', t('Show Hidden Files', '숨긴 파일 보기'), () => { state.hidden = !state.hidden; draw(); });
      const reverse = small('fb-reverse', 'sort', t('Reverse Order', '역순'), () => { state.reverse = !state.reverse; draw(); });
      const openButton = button(t('Open', '열기'), () => open(chosen()), { icon: 'open', className: 'primary', testid: 'fb-open' });
      hdr.append(back, forward, parent, refresh,
        select({ value: state.filter, options: Object.keys(FILTERS).map((k) => [k, FILTER_NAMES()[k]]), testid: 'fb-filter', onChange: (v) => { state.filter = v; draw(); } }),
        h('input', { className: 'hdr-search', placeholder: t('Search', '검색'), value: state.search, dataset: { testid: 'fb-search' }, onInput: (e) => { state.search = e.target.value; draw(); }, onKeydown: (e) => e.stopPropagation() }),
        select({ value: state.sort, options: Object.entries(SORT_NAMES()), testid: 'fb-sort', onChange: (v) => { state.sort = v; draw(); } }),
        reverse, hidden, openButton);
      syncHeader = () => {
        back.disabled = !trail.canBack; forward.disabled = !trail.canForward; parent.disabled = !folder?.parent;
        hidden.classList.toggle('on', Boolean(state.hidden)); reverse.classList.toggle('on', Boolean(state.reverse));
        openButton.disabled = !chosen();
      };
      syncHeader();
    },
    dispose() { root.remove(); },
    api: { state, go, open, rows, folder: () => folder },
  };
}
