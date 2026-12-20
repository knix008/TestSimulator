// Operators of objects, scenes and the Outliner that need the screen: menus at the pointer, files to be picked, and the window of unused data.
import { CONSTRAINTS, activeObject } from '../core/doc.js';
import { MODIFIERS, MODIFIER_GROUPS } from '../core/modifiers.js';
import { getOp } from '../core/ops.js';
import { bool, given } from '../core/opprops.js';
import { modifierGroupMenu } from './assetui.js';
import { openDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { createOutliner } from './editors/outliner.js';
import { addEnumNames, nameOf, t } from './i18n.js';
import { openMenu } from './menus.js';
import { pickFiles } from './stripuiops.js';
import { button } from './widgets.js';

export function registerObjectUiOps(app, register) {
  addEnumNames(Object.fromEntries([...Object.entries(MODIFIERS), ...Object.entries(CONSTRAINTS)].map(([key, x]) => [key, [x.en, x.ko]])));
  const { ctx } = app;
  const pointer = { x: 200, y: 200 };
  window.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true, capture: true });
  const failed = (error) => showError(t('Could not read the file', '파일을 읽을 수 없습니다'), error?.message ?? error);

  // ── The Outliner
  /** The Outliner last used, or the first there is. */
  const here = () => { const all = [...app.editorsOf('outliner'), ...dialogs]; return all.find((e) => e.api.state === ctx.outliner) ?? all[0] ?? null; };
  const dialogs = new Set();
  const op = (id, en, ko, icon, props, exec, more = {}) => register({ id: `outliner.${id}`, en, ko, icon, undo: false, poll: () => Boolean(here()), props, exec: (_, p) => { const e = here(); e.api.use(); return exec(e, p); }, ...more });
  op('operation', 'Context Menu', '상황 메뉴', 'ed-outliner', [], (e) => { e.api.menu(); });
  op('scroll_page', 'Scroll Page', '한 쪽 넘기기', 'ed-outliner', [bool('up', 'Up', '위로')], (e, p) => { e.api.page(p.up); }, { key: 'PageDown' });
  op('start_filter', 'Filter', '이름으로 거르기', 'search', [], (e) => { e.api.focusSearch(); }, { key: 'Ctrl+F' });
  register({
    id: 'outliner.orphans_manage', en: 'Manage Unused Data...', ko: '안 쓰는 데이터 관리...', icon: 'unlink', undo: false,
    exec: () => {
      const area = { mode: 'ORPHAN_DATA' };
      const body = h('div', { className: 'outliner-window' });
      const editor = createOutliner(app, body, area);
      dialogs.add(editor);
      editor.api.use();
      const refresh = () => editor.update();
      app.watchers.add(refresh);
      let opened = null;
      const purge = button(nameOf(getOp('outliner.orphans_purge')), () => { editor.api.use(); if (app.op('outliner.orphans_purge')) app.status(t(`Removed ${ctx.purged} unused data-blocks`, `안 쓰는 데이터 ${ctx.purged}개를 지웠습니다`)); }, { icon: 'delete', testid: 'orphans-purge' });
      opened = openDialog({
        id: 'orphans', title: t('Unused Data', '안 쓰는 데이터'), icon: 'unlink', width: 460, height: 420, modal: false, body,
        actions: [purge, button(t('Close', '닫기'), () => opened.then((d) => d?.close()), { className: 'primary', testid: 'orphans-close' })],
        onClose: () => { app.watchers.delete(refresh); dialogs.delete(editor); editor.dispose(); },
      });
    },
  });

  // ── Objects
  register({
    id: 'object.add_modifier_menu', en: 'Add Modifier Menu', ko: '모디파이어 추가 메뉴', icon: 'modifier', key: 'Shift+A', undo: false, poll: () => app.canRun('object.modifier_add'),
    exec: () => {
      const { type } = activeObject(app.doc);
      const fits = (id, m) => id === 'NODES' || (type !== 'GPENCIL' && (m.on === 'VOLUME') === (type === 'VOLUME'));
      openMenu([{ heading: t('Add Modifier', '모디파이어 추가') }, ...MODIFIER_GROUPS.map(([key, en, ko]) => {
        const items = Object.entries(MODIFIERS).filter(([id, m]) => m.group === key && fits(id, m)).map(([id, m]) => ({ label: nameOf(m), icon: m.icon, testid: `add-mod-${id}`, onClick: () => app.op('object.modifier_add', { type: id }) }));
        return { label: t(en, ko), icon: items[0]?.icon ?? 'modifier', items, disabled: !items.length };
      }).filter((g) => !g.disabled), ...modifierGroupMenu(app)], pointer.x, pointer.y);
    },
  });
  register({
    id: 'object.bake_image', en: 'Bake from Multires', ko: '멀티레졸루션에서 베이크', icon: 'render', undo: false, props: getOp('object.bake').props.filter((p) => p.name !== 'fromMultires'),
    poll: () => app.canRun('object.bake') && activeObject(app.doc).modifiers.some((m) => m.type === 'MULTIRES'), exec: (c, p) => getOp('object.bake').exec(c, { ...p, fromMultires: true }),
  });
  app.openSpeakerSound = (speaker) => {
    pickFiles(['mp3', 'wav', 'ogg', 'flac', 'm4a'], false).then(async ([file]) => {
      if (!file) return;
      const clip = await app.stripSources.soundClip(file);
      speaker.sound = clip.id;
      app.commit(t('Open Sound', '소리 열기'));
    }).catch(failed);
  };

  // ── Files a document takes in
  const cached = { undo: false, poll: () => app.doc.caches?.length > 0 };
  const cacheOp = (id, en, ko, icon, into) => register({
    id: `cachefile.${id}`, en, ko, icon, ...cached, props: [given('cache')],
    exec: (_, p) => { pickFiles(['abc'], false).then(([file]) => { if (file) app.op(`cachefile.${into}`, { cache: p.cache, name: file.name, bytes: file.bytes }); }).catch(failed); },
  });
  cacheOp('layer_add', 'Add Layer...', '레이어 추가...', 'add', 'layer_add_data');
  cacheOp('reload', 'Refresh Archive...', '캐시 파일 새로 읽기...', 'refresh', 'reload_data');
  register({
    id: 'scene.freestyle_module_open', en: 'Open Style Module...', ko: '스타일 모듈 파일 열기...', icon: 'open', undo: false, props: [{ name: 'body', type: 'string', def: '', hidden: true }, given('filepath'), bool('make_internal', 'Make Internal', '문서 안에 두기', true)],
    exec: (_, p) => {
      const add = (name, body) => {
        const text = { id: `txt_${Date.now().toString(36)}`, name, body };
        (app.doc.texts ??= []).push(text);
        app.op('scene.freestyle_module_add', { text: text.id });
      };
      if (p.body) { add(p.filepath.split(/[\\/]/).pop() || 'style.py', p.body); return; }
      pickFiles(['py'], false).then(([file]) => { if (file) add(file.name, new TextDecoder().decode(file.bytes)); }).catch(failed);
    },
  });
}
