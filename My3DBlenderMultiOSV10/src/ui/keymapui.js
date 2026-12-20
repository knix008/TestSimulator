// The window of keys: the key of every operator, shortcuts of one's own with their settings, and configurations that are kept, chosen, written to files
// and read from them. The tables are in core/keyconfig.js.
import { comboFromEvent, defaultKey, keyConflicts, applyKeymap } from '../core/keymap.js';
import { activeConfig, addItem, dropConfig, groupOf, isPlainConfig, keepConfig, keyClashes, keyOf, ownProps, readConfig, removeItem, restoreKey, restoreKeys, useConfig, writeConfig } from '../core/keyconfig.js';
import { allOps, defaultsOf, getOp, register } from '../core/ops.js';
import { bool, given, text as words } from '../core/opprops.js';
import { isTauri, openTextFile, readTextFile, saveTextFile } from '../platform/native.js';
import { openDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { propsForm } from './opform.js';
import { button, row, select, textField } from './widgets.js';

const FILES = [{ name: 'JSON', extensions: ['json'] }];
const shows = (op) => !op.props.some((p) => p.hidden && p.def === '');
const tool = (name, title, testid, onClick, more = {}) => h('button', { type: 'button', className: 'icon-btn', title, dataset: { testid }, onClick, ...more }, icon(name, 14));
const label = (op) => (getOp(op) ? nameOf(getOp(op)) : op);

export function registerKeymapOps(app) {
  const { settings } = app;
  const apply = () => { applyKeymap(settings.keymap ?? {}); app.saveSettings(); app.keymapWindow?.refresh(); app.invalidate(); };
  const told = (kind, en, ko) => app.ctx.report(kind, en, ko);
  const op = (id, en, ko, name, exec, props = [], more = {}) => register({ id: `preferences.${id}`, en, ko, icon: name, undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  const wrong = (en, ko) => (error) => showError(t(en, ko), error?.message ?? error);

  op('keyconfig_activate', 'Activate Key Configuration', '단축키 모음 쓰기', 'check', (p) => {
    const name = p.name || p.filepath.split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
    if (!useConfig(settings, name)) { told('ERROR', `There is no key configuration "${name}"`, `"${name}" 단축키 모음이 없습니다`); return false; }
    apply();
    return true;
  }, [given('filepath', ''), words('name', 'Name', '이름')]);
  op('keyconfig_remove', 'Remove Key Configuration', '단축키 모음 삭제', 'delete', (p) => { if (!dropConfig(settings, p.name || activeConfig(settings))) return false; apply(); return true; }, [words('name', 'Name', '이름')], { poll: () => Object.keys(settings.keymaps ?? {}).length > 0 });
  op('keyconfig_export', 'Export Key Configuration...', '단축키 모음 내보내기...', 'export', (p) => {
    const name = activeConfig(settings) || 'Keymap';
    saveTextFile(`${name.replace(/[\\/:*?"<>|]/g, '_')}.json`, writeConfig(settings, name, p.all), FILES, p.filepath || null).then((path) => { if (path) app.say(t(`Saved ${path}`, `저장 완료: ${path}`)); }).catch(wrong('The key configuration could not be saved', '단축키 모음을 저장할 수 없습니다'));
  }, [bool('all', 'All Keys', '모든 단축키'), given('filepath', '')]);
  const take = (text, file) => {
    const made = readConfig(text, { name: String(file ?? '').split(/[\\/]/).pop().replace(/\.[^.]*$/, ''), places: Object.keys(app.screens.EDITORS) });
    const name = keepConfig(settings, made.name, made);
    useConfig(settings, name);
    apply();
    const n = Object.keys(made.keys).length + made.items.length;
    told(made.left.length ? 'WARNING' : 'INFO', `Key configuration "${name}": ${n} keys${made.left.length ? `, ${made.left.length} left out` : ''}`, `단축키 모음 "${name}": ${n}개${made.left.length ? `, ${made.left.length}개 제외` : ''}`);
    if (made.left.length) {
      for (const x of made.left) app.log(`${x.row}: ${t(x.en, x.ko)}`, 'warning');
      openDialog({ id: 'keymap-left', title: t('Rows That Were Left Out', '제외한 항목'), icon: 'key', width: 560, height: 320, body: h('div', { className: 'file-list', dataset: { testid: 'keymap-left' } }, made.left.map((x) => h('div', { className: 'file-row' }, icon('close', 13), h('strong', { title: x.row }, x.row), h('span', null, t(x.en, x.ko))))) });
    }
  };
  // The file always stays where it is: keep_original is taken for scripts and changes nothing.
  op('keyconfig_import', 'Import Key Configuration...', '단축키 모음 가져오기...', 'import', (p) => {
    const bad = wrong('The key configuration could not be read', '단축키 모음을 읽을 수 없습니다');
    if (p.text) { try { take(p.text, p.filepath); } catch (error) { bad(error); return false; } return true; }
    (p.filepath && isTauri ? readTextFile(p.filepath) : openTextFile(FILES)).then((file) => { if (file) take(file.text, file.name); }).catch(bad);
    return true;
  }, [given('filepath', ''), given('text', ''), given('keep_original', true)]);
  op('keyconfig_test', 'Check Keys for Clashes', '겹치는 단축키 찾기', 'search', () => {
    const list = keyClashes(settings);
    const named = (x) => `${label(x.op)}${x.where ? ` (${nameOf(app.screens.EDITORS[x.where] ?? { en: x.where, ko: x.where })})` : ''}`;
    told(list.length ? 'WARNING' : 'INFO', list.length ? `${list.length} keys do more than one thing` : 'No clashes among your keys', list.length ? `여러 작업에 쓰인 단축키 ${list.length}개` : '겹치는 단축키가 없습니다');
    app.keyClashes = list;
    openDialog({
      id: 'keymap-clashes', title: t('Keys That Clash', '겹치는 단축키'), icon: 'key', width: 620, height: 340,
      body: h('div', { className: 'file-list', dataset: { testid: 'keymap-clashes' } }, list.length ? list.map((x) => h('div', { className: 'file-row' }, icon('key', 13), h('kbd', null, x.key), h('strong', { title: x.wins.op }, named(x.wins)), h('span', { title: x.others.map((o) => o.op).join(', ') }, `${t('before', '먼저 실행:')} ${x.others.map(named).join(', ')}`)))
        : h('div', { className: 'empty-note' }, t('None of your keys does anything else. The program\'s own keys are shared between modes on purpose.', '내 단축키 중 겹치는 것이 없습니다. 프로그램의 기본 단축키는 모드마다 나누어 쓰도록 되어 있습니다.'))),
    });
  });

  op('keyitem_add', 'Add Shortcut...', '단축키 추가...', 'add', (p) => {
    if (!p.operator) { editItem(app, null, apply); return true; }
    const item = addItem(settings, { op: p.operator, key: p.key, props: p.properties ?? {}, where: Object.hasOwn(app.screens.EDITORS, p.where) ? p.where : '' });
    if (!item) { told('ERROR', 'A shortcut needs an operator and a key', '단축키에는 작업과 키가 필요합니다'); return false; }
    apply();
    return true;
  }, [given('operator', ''), given('key', ''), given('where', ''), given('properties', null, 'any')]);
  op('keyitem_remove', 'Remove Shortcut', '단축키 삭제', 'delete', (p) => { if (!removeItem(settings, p.item_id)) return false; apply(); return true; }, [given('item_id', 0)], { poll: () => Boolean(settings.keyItems?.length) });
  op('keyitem_restore', 'Restore Key', '단축키 되돌리기', 'undo', (p) => { if (!restoreKey(settings, p.operator)) return false; apply(); return true; }, [given('item_id', 0), given('operator', '')]);
  op('keymap_restore', 'Restore Keys', '단축키 모두 되돌리기', 'reset', (p) => {
    const group = p.all ? '' : p.group;
    if (!p.all && !group) return false;
    const n = restoreKeys(settings, group);
    apply();
    told('INFO', `${n} keys restored`, `단축키 ${n}개를 되돌렸습니다`);
    return true;
  }, [bool('all', 'All Keys', '모든 단축키'), given('group', '')]);
  app.editKeyItem = (id) => editItem(app, settings.keyItems?.find((x) => x.id === id) ?? null, apply);
}

/** The next key pressed in a window goes to `use(combo)`; Esc gives null, Backspace ''. Returns what ends it. */
function catchKey(win, use) {
  const take = (e) => {
    const combo = comboFromEvent(e);
    if (!combo) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    stop();
    use(combo === 'Esc' ? null : combo === 'Backspace' ? '' : combo);
  };
  const stop = () => win.removeEventListener('keydown', take, true);
  win.addEventListener('keydown', take, true);
  return stop;
}

/** A shortcut of one's own: what it runs, its key, where it works and with which settings. */
function editItem(app, item, apply) {
  const { settings } = app;
  const now = { op: item?.op ?? null, key: item?.key ?? '', where: item?.where ?? '', props: { ...item?.props } };
  const search = h('input', { className: 'search-input', placeholder: t('Search for an operator', '작업 검색'), spellcheck: false, dataset: { testid: 'keyitem-search' } });
  const list = h('div', { className: 'keyitem-list', dataset: { testid: 'keyitem-list' } });
  const side = h('div', { className: 'keyitem-side', dataset: { testid: 'keyitem-side' } });
  let stop = null;
  let opened = null;
  const close = () => opened.then((d) => d.close());
  const keep = () => {
    if (item) Object.assign(item, { op: now.op, key: keyOf(now.key), where: now.where, props: ownProps(getOp(now.op), now.props) });
    else addItem(settings, now);
    apply();
    close();
  };
  const save = button(t('Keep', '저장'), keep, { icon: 'check', className: 'primary', testid: 'keyitem-keep' });
  const fill = () => {
    const needle = search.value.trim().toLowerCase();
    list.replaceChildren(...allOps().filter((op) => shows(op) && (!needle || `${op.en} ${op.ko} ${op.id}`.toLowerCase().includes(needle))).slice(0, 60).map((op) => h('button', { type: 'button', className: `keyitem-op${op.id === now.op ? ' on' : ''}`, title: op.id, dataset: { testid: `keyitem-op-${op.id}` }, onClick: () => { if (now.op !== op.id) now.props = {}; now.op = op.id; fill(); build(); } }, icon(op.icon ?? 'tool', 14), h('span', null, nameOf(op)))));
  };
  const build = () => {
    const op = now.op && getOp(now.op);
    const key = h('button', { type: 'button', className: 'keymap-key', dataset: { testid: 'keyitem-key' }, onClick: () => { key.textContent = t('Press a key...', '키를 누르세요...'); key.classList.add('capturing'); stop?.(); stop = catchKey(key.ownerDocument.defaultView, (combo) => { if (combo !== null) now.key = combo; build(); }); } }, now.key || t('Press to choose', '눌러서 정하기'));
    const values = op ? { ...defaultsOf(op), ...now.props } : {};
    const form = op ? propsForm(op, values, (next) => { now.props = { ...now.props, ...next }; build(); }) : [];
    side.replaceChildren(
      h('h3', null, op ? nameOf(op) : t('Choose an operator on the left', '왼쪽에서 작업을 고르세요')),
      row(t('Key', '키'), key),
      row(t('Works In', '쓰는 곳'), select({ value: now.where, options: [['', t('Everywhere', '어디서나')], ...Object.entries(app.screens.EDITORS).map(([id, e]) => [id, nameOf(e)])], testid: 'keyitem-where', onChange: (v) => { now.where = v; } })),
      ...(form.length ? [h('h3', null, t('Settings', '설정')), h('div', { className: `keyitem-form${form.length > 11 ? ' two' : ''}` }, form)] : []));
    save.disabled = !op || !keyOf(now.key);
  };
  search.addEventListener('input', fill);
  fill();
  build();
  opened = openDialog({ id: 'keyitem', title: item ? t('Edit Shortcut', '단축키 편집') : t('Add Shortcut', '단축키 추가'), icon: 'key', width: 900, height: 600, onClose: () => stop?.(), body: h('div', { className: 'keyitem' }, h('div', { className: 'keyitem-pick' }, search, list), side), actions: [button(t('Cancel', '취소'), close, { icon: 'close', testid: 'keyitem-cancel' }), save] });
}

export function openKeymapWindow(app) {
  const { settings } = app;
  settings.keymap ??= {};
  const search = h('input', { className: 'search-input', placeholder: t('Search for an operator or a key', '연산자 또는 키로 검색'), dataset: { testid: 'keymap-search' }, spellcheck: false });
  const presets = h('div', { className: 'keymap-bar', dataset: { testid: 'keymap-presets' } });
  const groupBox = h('div', { className: 'keymap-bar' });
  const list = h('div', { className: 'keymap-list', dataset: { testid: 'keymap-list' } });
  let capturing = null;
  let stop = null;
  let group = '';
  const capture = (mark, use) => { stop?.(); capturing = mark; stop = catchKey(list.ownerDocument.defaultView, (combo) => { capturing = null; if (combo !== null) use(combo); refill(); }); refill(); };
  const apply = () => { applyKeymap(settings.keymap); app.saveSettings(); app.invalidate(); buildPresets(); refill(); };

  function buildPresets(typing = false) {
    const sets = Object.keys(settings.keymaps ?? {});
    const name = activeConfig(settings);
    if (typing) {
      const input = textField({ value: '', placeholder: t('Name of the key map', '단축키 모음 이름'), testid: 'keymap-preset-name', onChange: () => {} });
      const keep = () => { if (input.value.trim()) app.op('wm.keyconfig_preset_add', { name: input.value.trim() }); buildPresets(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') keep(); });
      presets.replaceChildren(input, tool('check', t('Keep', '저장'), 'keymap-preset-keep', keep), tool('close', t('Cancel', '취소'), 'keymap-preset-cancel', () => buildPresets()));
      input.focus();
      return;
    }
    const plain = isPlainConfig(settings);
    presets.replaceChildren(
      select({ value: plain ? '\u0001' : name, options: [['\u0001', t('Default Keys', '기본 단축키')], ...(!plain && !name ? [['', t('(changed)', '(바꿈)')]] : []), ...sets.map((n) => [n, n])], testid: 'keymap-preset', onChange: (v) => { if (v) { useConfig(settings, v === '\u0001' ? '' : v); apply(); } } }),
      tool('add', t('Keep These Keys', '지금 단축키 저장'), 'keymap-preset-add', () => buildPresets(true)),
      tool('delete', t('Remove This Key Map', '이 단축키 모음 삭제'), 'keymap-preset-remove', () => app.op('preferences.keyconfig_remove', { name }), { disabled: !name }),
      tool('import', t('Read Keys from a File', '파일에서 단축키 읽기'), 'keymap-import', () => app.op('preferences.keyconfig_import')),
      tool('export', t('Write These Keys to a File', '지금 단축키를 파일로'), 'keymap-export', () => app.op('preferences.keyconfig_export')),
      tool('search', t('Check Keys for Clashes', '겹치는 단축키 찾기'), 'keymap-test', () => app.op('preferences.keyconfig_test')));
  }
  const ownRow = (x) => {
    const op = getOp(x.op);
    const said = Object.entries(x.props ?? {}).map(([k, v]) => { const p = op?.props.find((q) => q.name === k); return `${p?.en ? nameOf(p) : k}: ${typeof v === 'string' ? enumName(v) : JSON.stringify(v)}`; }).join(', ');
    return h('div', { className: `keymap-row own${x.on === false ? ' off' : ''}`, dataset: { testid: `keyitem-${x.id}` } },
      h('input', { type: 'checkbox', checked: x.on !== false, title: t('In use', '사용'), dataset: { testid: `keyitem-on-${x.id}` }, onChange: (e) => { x.on = e.target.checked; apply(); } }),
      h('span', { className: 'keymap-name', title: `${x.op}${said ? ` (${said})` : ''}` }, label(x.op), said ? h('small', null, ` ${said}`) : null),
      x.where ? h('small', null, nameOf(app.screens.EDITORS[x.where] ?? { en: x.where, ko: x.where })) : null,
      tool('settings', t('Edit', '편집'), `keyitem-edit-${x.id}`, () => app.editKeyItem(x.id)),
      h('button', { type: 'button', className: `keymap-key${capturing === x ? ' capturing' : ''}`, dataset: { testid: `keyitem-set-${x.id}` }, onClick: () => capture(x, (combo) => { if (keyOf(combo)) { x.key = keyOf(combo); apply(); } }) }, capturing === x ? t('Press a key...', '키를 누르세요...') : x.key),
      tool('delete', t('Remove', '삭제'), `keyitem-remove-${x.id}`, () => app.op('preferences.keyitem_remove', { item_id: x.id })));
  };
  function refill() {
    const needle = search.value.trim().toLowerCase();
    const hit = (op, key) => (!group || groupOf(op.id) === group) && (!needle || `${op.en} ${op.ko} ${op.id} ${key ?? ''}`.toLowerCase().includes(needle));
    const mine = (settings.keyItems ?? []).filter((x) => hit(getOp(x.op) ?? { id: x.op, en: '', ko: '' }, x.key));
    const rows = allOps().filter((op) => shows(op) && hit(op, op.key)).slice(0, 200);
    list.replaceChildren(...mine.map(ownRow), ...rows.map((op) => {
      const changed = settings.keymap[op.id] !== undefined;
      const clash = changed ? keyConflicts(op.id, op.key ?? '') : [];
      return h('div', { className: `keymap-row${changed ? ' changed' : ''}` },
        icon(op.icon ?? 'tool', 14), h('span', { className: 'keymap-name', title: op.id }, nameOf(op)),
        clash.length ? h('span', { className: 'keymap-clash', title: clash.join(', ') }, t('also on another', '다른 작업과 겹침')) : null,
        h('button', { type: 'button', className: `keymap-key${capturing === op.id ? ' capturing' : ''}`, dataset: { testid: `keymap-${op.id}` }, onClick: () => capture(op.id, (combo) => { settings.keymap[op.id] = combo; apply(); }) }, capturing === op.id ? t('Press a key...', '키를 누르세요...') : op.key ?? t('(none)', '(없음)')),
        changed ? tool('undo', t(`Back to ${defaultKey(op.id) || 'none'}`, `${defaultKey(op.id) || '없음'}(으)로 되돌리기`), `keymap-reset-${op.id}`, () => app.op('preferences.keyitem_restore', { operator: op.id })) : h('i', { className: 'keymap-gap' }));
    }));
  }
  const buildGroup = () => groupBox.replaceChildren(search, select({ value: group, options: [['', t('All Operators', '모든 작업')], ...[...new Set(allOps().filter(shows).map((op) => groupOf(op.id)))].sort().map((g) => [g, g])], testid: 'keymap-group', onChange: (v) => { group = v; buildGroup(); refill(); } }), tool('reset', t('Restore the Keys of This Group', '이 묶음의 단축키 되돌리기'), 'keymap-restore-group', () => app.op('preferences.keymap_restore', { group }), { disabled: !group }));
  search.addEventListener('input', refill);
  buildPresets();
  buildGroup();
  refill();
  app.keymapWindow = { refresh: () => { buildPresets(); refill(); } };
  openDialog({
    id: 'keymap', title: t('Keymap', '단축키'), icon: 'key', width: 660, height: 600, onClose: () => { stop?.(); app.keymapWindow = null; },
    body: h('div', { className: 'keymap-window' }, presets, groupBox, list, h('div', { className: 'btn-row' }, button(t('Add Shortcut...', '단축키 추가...'), () => app.op('preferences.keyitem_add'), { icon: 'add', testid: 'keyitem-add' }), button(t('Reset All', '모두 되돌리기'), () => app.op('preferences.keymap_restore', { all: true }), { icon: 'reset', testid: 'keymap-reset-all' }))),
  });
}
