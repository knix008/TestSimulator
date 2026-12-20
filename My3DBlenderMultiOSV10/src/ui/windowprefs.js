// Themes and key maps of the user's own: kept in the settings as `themes` [{ id, name, mode, colors }] and `keymaps` { [name]: { [operator]: key } }.
import { register } from '../core/ops.js';
import { bool, given, text as words } from '../core/opprops.js';
import { activeConfig, dropConfig, keepConfig } from '../core/keyconfig.js';
import { readTheme, writeTheme } from '../core/themefile.js';
import { isTauri, openTextFile, readTextFile, saveTextFile } from '../platform/native.js';
import { showError } from './dialogs.js';
import { THEMES } from '../core/themes.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { button, row, select, textField } from './widgets.js';

const COLORS = [['bg', 'Window', '창 바탕'], ['panel', 'Panels', '패널'], ['panelAlt', 'Panel Headings', '패널 머리'], ['line', 'Lines', '경계선'], ['text', 'Text', '글자'], ['muted', 'Quiet Text', '흐린 글자'], ['accent', 'Highlight', '강조'], ['button', 'Buttons', '단추'], ['danger', 'Errors', '오류'], ['viewportA', 'View, Top', '뷰 위쪽'], ['viewportB', 'View, Bottom', '뷰 아래쪽'], ['gridMajor', 'Grid, Main Lines', '격자 굵은 선'], ['gridMinor', 'Grid, Fine Lines', '격자 가는 선']];
const own = (app) => (app.settings.themes ??= []);
const current = (app) => own(app).find((x) => x.id === app.settings.theme) ?? null;

/** Preferences › Themes: one's own themes are copies of another whose colours can be changed. */
export function themePage(app) {
  const page = h('div', { className: 'theme-page', dataset: { testid: 'theme-page' } });
  const build = () => {
    const theme = app.themeOf(app.settings.theme);
    const mine = current(app);
    const nameOf = (x) => (app.ctx.korean() ? x.name.ko : x.name.en);
    const name = textField({ value: mine?.name ?? '', placeholder: `${nameOf(theme)} 2`, testid: 'theme-name', onChange: (v) => { if (mine && v.trim()) { mine.name = v.trim(); app.saveSettings(); app.applyTheme(); } } });
    const set = (key) => (e) => { mine.colors[key] = e.target.value; app.applyTheme(); if (e.type === 'change') app.saveSettings(); };
    page.replaceChildren(
      row(t('Theme', '테마'), select({ value: theme.id, options: [...THEMES.map((x) => [x.id, nameOf(x)]), ...own(app).map((x) => [x.id, x.name])], testid: 'theme-pick', onChange: (v) => { app.settings.theme = v; app.saveSettings(); app.applyTheme(); build(); } })),
      row(t('Name', '이름'), name),
      h('div', { className: 'btn-row pref-buttons' },
        button(mine ? t('Save as Another', '다른 이름으로 저장') : t('Make It My Own', '내 테마로 만들기'), () => { app.op('wm.interface_theme_preset_add', { name: mine && name.value.trim() === mine.name ? `${mine.name} 2` : name.value.trim() || name.placeholder }); build(); }, { icon: 'add', testid: 'theme-add' }),
        ...(mine ? [button(t('Remove', '삭제'), () => { app.op('wm.interface_theme_preset_remove', { name: mine.name }); build(); }, { icon: 'delete', testid: 'theme-remove' })] : [])),
      h('div', { className: 'btn-row pref-buttons' },
        button(t('From File...', '파일에서...'), () => app.op('preferences.theme_install'), { icon: 'import', testid: 'theme-install' }),
        button(t('To File...', '파일로...'), () => app.op('preferences.theme_export'), { icon: 'export', testid: 'theme-export' }),
        button(t('Standard Theme', '표준 테마로'), () => app.op('preferences.reset_default_theme'), { icon: 'reset', testid: 'theme-reset' })),
      h('div', { className: 'note-line' }, mine ? t('Every color is used at once.', '색을 바꾸면 바로 적용됩니다.') : t('The themes that come with the program stay as they are: make a copy to change colors.', '프로그램의 기본 테마는 바꾸지 않습니다. 복사본을 만들어 색을 바꾸세요.')),
      h('div', { className: 'theme-colors' }, COLORS.map(([key, en, ko]) => row(t(en, ko), h('input', { type: 'color', className: 'color-field', value: theme.colors[key], disabled: !mine, dataset: { testid: `theme-color-${key}` }, onInput: set(key), onChange: set(key) })))));
  };
  build();
  app.themePageSync = () => { if (page.isConnected) build(); };
  return page;
}

export function registerPresetOps(app) {
  const { settings } = app;
  const THEME_FILES = [{ name: 'Theme', extensions: ['json', 'xml'] }];
  const wrong = (error) => showError(t('The theme could not be used', '테마를 쓸 수 없습니다'), error?.message ?? error);
  const done = () => { app.saveSettings(); app.applyTheme(); app.themePageSync?.(); };
  const pref = (id, en, ko, name, exec, props = []) => register({ id: `preferences.${id}`, en, ko, icon: name, undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined) });
  const take = (text, file, overwrite) => {
    const { name, mode, colors, taken } = readTheme(text, file);
    const old = own(app).find((x) => x.name === name);
    if (old && !overwrite) { app.ctx.report('ERROR', `There is a theme "${name}" already`, `"${name}" 테마가 이미 있습니다`); return false; }
    const made = { id: old?.id ?? `own-${Date.now().toString(36)}`, name, mode, colors };
    settings.themes = [...own(app).filter((x) => x !== old), made];
    settings.theme = made.id;
    done();
    app.ctx.report(`Theme "${name}": ${taken.length} colors from the file`, `"${name}" 테마: 파일에서 색 ${taken.length}개를 가져왔습니다`);
    return true;
  };
  pref('theme_install', 'Install Theme...', '테마 파일 가져오기...', 'import', (p) => {
    if (p.text) { try { return take(p.text, p.filepath, p.overwrite); } catch (error) { wrong(error); return false; } }
    (p.filepath && isTauri ? readTextFile(p.filepath) : openTextFile(THEME_FILES)).then((file) => { if (file) take(file.text, file.name, p.overwrite); }).catch(wrong);
    return true;
  }, [bool('overwrite', 'Overwrite', '같은 이름 덮어쓰기', true), given('filepath', ''), given('text', '')]);
  pref('theme_export', 'Save Theme to File...', '테마를 파일로...', 'export', (p) => {
    const theme = app.themeOf(settings.theme);
    const name = current(app)?.name ?? theme.name.en;
    saveTextFile(`${name.replace(/[\\/:*?"<>|]/g, '_')}.json`, writeTheme({ ...theme, name }), [{ name: 'Theme', extensions: ['json'] }], p.filepath || null).catch(wrong);
  }, [given('filepath', '')]);
  pref('reset_default_theme', 'Standard Theme', '표준 테마로', 'reset', () => { settings.theme = THEMES[0].id; done(); });
  const quiet = { undo: false };
  const HIDDEN = [given('remove_name', false), given('remove_active', false)];
  const op = (id, en, ko, name, exec, props = [words('name', 'Name', '이름'), ...HIDDEN], more = {}) => register({ id: `wm.${id}`, en, ko, icon: name, props, ...quiet, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  const removeTheme = (name) => {
    const x = own(app).find((y) => y.name === name) ?? (name ? null : current(app));
    if (!x) return false;
    settings.themes = own(app).filter((y) => y !== x);
    if (settings.theme === x.id) settings.theme = THEMES.find((y) => y.mode === x.mode)?.id ?? THEMES[0].id;
    app.saveSettings(); app.applyTheme();
    return true;
  };
  op('interface_theme_preset_add', 'Add Theme', '테마 추가', 'add', (p) => {
    if (p.remove_active || p.remove_name) return removeTheme(p.name);
    const name = p.name.trim();
    if (!name) return false;
    const from = app.themeOf(settings.theme);
    const old = own(app).find((x) => x.name === name);
    const made = { id: old?.id ?? `own-${Date.now().toString(36)}`, name, mode: from.mode, colors: { ...from.colors } };
    settings.themes = [...own(app).filter((x) => x !== old), made];
    settings.theme = made.id;
    app.saveSettings(); app.applyTheme();
    return true;
  });
  op('interface_theme_preset_remove', 'Remove Theme', '테마 삭제', 'delete', (p) => removeTheme(p.name), undefined, { poll: () => own(app).length > 0 });
  // The colours in use are the theme's own: what is left to save is the settings they are in.
  op('interface_theme_preset_save', 'Save Theme', '테마 저장', 'save', () => { if (!current(app)) return false; app.saveSettings(); return true; }, undefined, { poll: () => Boolean(current(app)) });
  op('keyconfig_preset_add', 'Add Custom Keymap Configuration', '단축키 모음 추가', 'add', (p) => {
    if (!(p.remove_active || p.remove_name ? dropConfig(settings, p.name || activeConfig(settings)) : keepConfig(settings, p.name))) return false;
    app.saveSettings();
    return true;
  });
  op('keyconfig_preset_remove', 'Remove Keymap Configuration', '단축키 모음 삭제', 'delete', (p) => {
    if (!dropConfig(settings, p.name || activeConfig(settings))) return false;
    app.saveSettings();
    return true;
  }, undefined, { poll: () => Object.keys(settings.keymaps ?? {}).length > 0 });
}
