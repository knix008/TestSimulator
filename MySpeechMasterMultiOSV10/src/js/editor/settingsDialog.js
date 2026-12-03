// Settings window: General · Theme · Editing · Slide Show · AI · Database.
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { DECK_THEMES } from '../core/deckThemes.js';
import { openDialog, confirmBox, toast } from './dialogs.js';
import { h, select, numField, check, ibtn } from './controls.js';
import { icon, flag } from './uiIcons.js';
import { ui } from './ui.js';
import { CUSTOM_ID, CUSTOM_DEFAULT, readCustom, customSwatch } from '../shared/customTheme.js';
import { sizeOptions } from './insertDialogs.js';
import { listFonts, isDesktop } from '../io/platform.js';
import { testConnection, listModels } from '../ai/ai.js';
import { proofSettingsRows } from '../proof/proofSettingsPane.js';   // package proof
import { autoCorrectSettingsRows } from '../textmore/autocorrectUi.js';   // package textmore
import { testDb, createDb, describeDb } from '../db/library.js';
import { startAutosave } from '../io/files.js';
import { showInkSettingsRows } from './showInkSettings.js';   // package show: pointer & ink tools
import { ttsSettingsRows } from '../tts/ttsSettings.js';   // package tts: Read Aloud (TTS)
import { remoteSettingsRows } from './remoteSettings.js';   // package remote: presenter remotes (USB pointers)

const TABS = [['general', 'settings', 'set.general'], ['start', 'startSettings', 'set.startTab'], ['theme', 'theme', 'set.theme'], ['editing', 'pen', 'set.editing'], ['show', 'play', 'set.show'], ['remote', 'remote', 'rmt.tab'], ['ai', 'ai', 'set.ai'], ['proofing', 'proofSpell', 'set.proofing'], ['tts', 'ttsNarrate', 'tts.tab'], ['db', 'db', 'set.db']];

const srow = (label, hint, ...ctl) => h('div', { class: 'settings-row', style: 'display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--border)' },
  h('div', {}, h('div', { style: 'font-weight:600', text: label }), hint ? h('div', { class: 'dlg-hint', text: hint }) : null),
  h('div', { style: 'display:flex;gap:6px;align-items:center;justify-self:end' }, ...ctl));
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const text = (v, on, type = 'text') => { const i = h('input', { type, value: v ?? '' }); i.addEventListener('change', () => on(i.value)); i.addEventListener('keydown', (e) => e.stopPropagation()); return i; };

export async function openSettings(tab = 'general') {
  const fonts = await listFonts();
  const startPage = await import('./startPage.js');   // Start Screen tab (package start)
  const tabsEl = h('div', { class: 'dlg-tabs dlg-tabs-wrap', role: 'tablist' });
  const panes = h('div', { style: 'height:470px;overflow:hidden;position:relative' });
  const make = {
    general() {
      const langRow = h('div', { class: 'settings-lang-row' });
      for (const [code, label] of [['ko', '한국어'], ['en', 'English']]) {
        const b = h('button', { type: 'button', class: `settings-lang-btn${getLang() === code ? ' active' : ''}`, html: `${flag(code)}<span>${label}</span>` });
        b.addEventListener('click', async () => { await ui.setLanguage(code); ctx.close(); openSettings('general'); });
        langRow.appendChild(b);
      }
      return [
        srow(t('set.language'), '', langRow),
        srow(t('set.startScreen'), '', check('', settings.get('showStart'), (v) => settings.set('showStart', v))),
        srow(t('tabs.restore'), t('tabs.restoreHint'), check('', settings.get('restoreTabs') !== false, (v) => settings.set('restoreTabs', v))),   // package tabs
        srow(t('set.autoSave'), t('set.autoSaveTip'), check('', settings.get('autoSave') !== false, (v) => { settings.set('autoSave', v); startAutosave(); })),
        srow(t('set.autoSaveMin'), '', numField(Number(settings.get('autoSaveMin')) || 10, { min: 1, max: 120, unit: t('set.minutes'), width: 150, onChange: (v) => { settings.set('autoSaveMin', v); startAutosave(); } })),
        srow(t('set.autosave'), '', numField(settings.get('autosaveMin'), { min: 0, max: 60, unit: t('set.minutes'), width: 150, onChange: (v) => { settings.set('autosaveMin', v); startAutosave(); } })),
        srow(t('dnd.maxMB'), '', numField(settings.get('dndMaxMB') ?? 200, { min: 1, max: 4096, unit: 'MB', width: 150, onChange: (v) => settings.set('dndMaxMB', v) })),   // package dnd
        srow(t('set.author'), '', text(settings.get('author'), (v) => settings.set('author', v))),
        srow(t('set.recent'), `${(settings.get('recent') || []).length}`, ibtn('trash', t('set.clearRecent'), () => { settings.set('recent', []); toast(t('set.clearRecent')); })),
      ];
    },
    start() {
      startPage.setBg.onChange = () => { if (panes.isConnected && tabBtns.start?.classList.contains('active')) redraw('start'); };
      return [
        srow(t('set.startScreen'), '', check('', settings.get('showStart'), (v) => settings.set('showStart', v))),
        srow(t('tut.showOnStart'), '', Object.assign(check('', !settings.get('welcomeSeen'), (v) => settings.set('welcomeSeen', !v)), { title: t('tut.showAtStartTip') })),   // the tutorial welcome window (start screen only)
        h('div', { class: 'gallery-head', text: t('bg.card') }),
        startPage.backgroundBody(),
        srow(t('set.startLayout'), t('set.startLayoutHint'), ibtn('resetLayout', t('sp.resetLayout'), () => import('./commands.js').then((m) => m.run('resetStartLayout')))),
      ];
    },
    theme() {
      const out = [];
      // the user theme: three colours, applied at once (MyImageViewer's Theme tab)
      const cur = readCustom(settings.get('customTheme'));
      out.push(h('div', { class: 'gallery-head', text: t('theme.custom') }));
      const sw = h('span', { class: 'custom-theme-swatch', html: customSwatch(cur).replace('<svg ', '<svg width="40" height="40" ') });
      const inputs = {};
      const apply = () => {
        const c = { bg: inputs.bg.value, text: inputs.text.value, accent: inputs.accent.value };
        ui.setCustomTheme(c);
        sw.innerHTML = customSwatch(c).replace('<svg ', '<svg width="40" height="40" ');
        box.parentNode?.querySelectorAll('.settings-lang-btn').forEach((x) => x.classList.toggle('active', x.dataset.theme === CUSTOM_ID));
      };
      const colorRow = (key) => {
        const inp = h('input', { type: 'color', value: cur[key], class: 'custom-theme-color', 'data-custom': key });
        inp.addEventListener('input', apply);
        inputs[key] = inp;
        return h('label', { class: 'custom-theme-field' }, h('span', { text: t(`theme.custom${key === 'bg' ? 'Bg' : key === 'text' ? 'Text' : 'Accent'}`) }), inp);
      };
      const setInputs = (c) => { for (const k of ['bg', 'text', 'accent']) inputs[k].value = c[k]; apply(); };
      const readVar = (name) => {
        const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        const m = /^#([0-9a-f]{6})$/i.exec(v) || /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
        if (!m) return null;
        return m.length === 2 ? `#${m[1]}` : `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`;
      };
      const box = h('div', { class: 'custom-theme-box' },
        sw,
        h('div', { class: 'custom-theme-fields' }, colorRow('bg'), colorRow('text'), colorRow('accent')),
        h('div', { class: 'custom-theme-btns' },
          ibtn('check', t('theme.customUse'), () => apply(), { cls: settings.get('uiTheme') === CUSTOM_ID ? 'on' : '' }),
          ibtn('theme', t('theme.customFrom'), () => setInputs({ bg: readVar('--t-bg0') || cur.bg, text: readVar('--t-text') || cur.text, accent: readVar('--t-accent') || cur.accent })),
          ibtn('refresh', t('theme.customReset'), () => setInputs({ ...CUSTOM_DEFAULT }))));
      out.push(h('div', { class: 'set-hint', text: t('theme.customHint') }), box);
      for (const kind of ['dark', 'light']) {
        out.push(h('div', { class: 'gallery-head', text: t(kind === 'dark' ? 'set.darkThemes' : 'set.lightThemes') }));
        const grid = h('div', { style: 'display:grid;grid-template-columns:repeat(5,1fr);gap:6px' });
        for (const th of window.Themes.ofKind(kind)) {
          const b = h('button', { type: 'button', 'data-theme': th.id, class: `settings-lang-btn${settings.get('uiTheme') === th.id ? ' active' : ''}`, title: window.Themes.label(th.id, t), style: 'min-width:0;justify-content:flex-start', html: `${window.Themes.swatchSvg(th.id).replace('<svg ', '<svg width="20" height="20" ')}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(window.Themes.label(th.id, t))}</span>` });
          b.addEventListener('click', () => { ui.setUiTheme(th.id); grid.parentNode.querySelectorAll('.settings-lang-btn').forEach((x) => x.classList.remove('active')); b.classList.add('active'); });
          grid.appendChild(b);
        }
        out.push(grid);
      }
      return out;
    },
    editing() {
      return [
        srow(t('set.defaultSize'), '', select(sizeOptions().filter((o) => o.value !== 'custom'), settings.get('defaultSize'), (v) => settings.set('defaultSize', v))),
        srow(t('set.defaultTheme'), '', select(DECK_THEMES.map((d) => ({ value: d.id, label: getLang() === 'ko' ? d.ko : d.en })), settings.get('defaultTheme'), (v) => settings.set('defaultTheme', v))),
        srow(t('set.gridSize'), '', numField(settings.get('gridSize'), { min: 4, max: 200, unit: 'px', width: 140, onChange: (v) => settings.set('gridSize', v) })),
        srow(t('set.snap'), '', check('', settings.get('snap'), (v) => settings.set('snap', v))),
        srow(t('set.smartGuides'), '', check('', settings.get('smartGuides'), (v) => settings.set('smartGuides', v))),
        srow(t('set.nudge'), '', numField(settings.get('nudge'), { min: 1, max: 50, unit: 'px', width: 140, onChange: (v) => settings.set('nudge', v) })),
        srow(t('set.spell'), '', check('', settings.get('spell'), (v) => settings.set('spell', v))),
      ];
    },
    show() {
      return [
        srow(t('set.showPresenter'), '', check('', settings.get('presenter'), (v) => settings.set('presenter', v))),
        srow(t('set.endBlack'), '', check('', settings.get('endBlack'), (v) => settings.set('endBlack', v))),
        srow(t('cmd.setupShow'), '', ibtn('monitor', t('cmd.setupShow'), () => import('./insertDialogs.js').then((m) => m.setupShowDialog()))),
        ...showInkSettingsRows(srow),   // package show
      ];
    },
    ai() {
      const ai = settings.get('ai');
      const set = (k) => (v) => settings.patch('ai', { [k]: v });
      const result = h('div', { class: 'dlg-hint', style: 'min-height:18px' });
      const modelSel = h('select', { style: 'flex:1' });
      const fillModels = async () => {
        result.textContent = '…';
        try {
          const list = await listModels();
          const cur = settings.get('ai')[`${settings.get('ai').provider}Model`] || '';
          modelSel.innerHTML = '';
          for (const m of [...new Set([cur, ...list].filter(Boolean))]) modelSel.appendChild(h('option', { value: m, text: m }));
          modelSel.value = cur || list[0] || '';
          if (!cur && list[0]) set(`${settings.get('ai').provider}Model`)(list[0]);
          result.textContent = t('set.aiOk', { info: `${list.length}` });
        } catch (e) { result.textContent = String(e.message || e); }
      };
      modelSel.addEventListener('change', () => set(`${settings.get('ai').provider}Model`)(modelSel.value));
      const prov = ai.provider;
      const cur = ai[`${prov}Model`] || '';
      if (cur) modelSel.appendChild(h('option', { value: cur, text: cur }));
      const fields = h('div', { class: 'dlg-form', style: 'margin-top:10px' });
      if (prov === 'localAi') fields.append(frow(t('set.aiUrl'), text(ai.localAiUrl, set('localAiUrl'))));
      if (prov === 'openai') fields.append(frow(t('set.aiUrl'), text(ai.openaiUrl, set('openaiUrl'))), frow(t('set.aiKey'), text(ai.openaiKey, set('openaiKey'), 'password')));
      if (prov === 'claude') fields.append(frow(t('set.aiKey'), text(ai.claudeKey, set('claudeKey'), 'password')));
      fields.append(frow(t('set.aiModel'), modelSel, ibtn('refresh', t('set.aiLoadModels'), fillModels)));
      if (prov !== 'claude') fields.append(frow(t('set.aiTemp'), numField(ai.temperature ?? 0.7, { min: 0, max: 2, step: 0.1, decimals: 1, onChange: set('temperature') })));
      fields.append(frow('', ibtn('plug', t('btn.test'), async () => { const r = await testConnection(); result.textContent = r.ok ? t('set.aiOk', { info: r.info }) : r.info; ui.setAiStatus(r.ok ? 'ok' : 'bad', r.info); })), result);
      return [
        frow(t('set.aiProvider'), select([{ value: 'localAi', label: t('set.aiLocalAi') }, { value: 'openai', label: t('set.aiOpenAI') }, { value: 'claude', label: t('set.aiClaude') }], prov, (v) => { set('provider')(v); redraw('ai'); })),
        fields,
        h('div', { class: 'dlg-hint', style: 'margin-top:10px', text: t('set.aiHint') }),
      ];
    },
    tts() { return ttsSettingsRows({ srow, frow, redraw }); },   // package tts
    remote() { return remoteSettingsRows({ srow, redraw }); },   // package remote
    proofing() { return [...proofSettingsRows({ srow, frow, redraw }), ...autoCorrectSettingsRows({ srow, frow, redraw })]; },   // package proof; AutoCorrect: package textmore
    db() {
      // package collab: Save writes the file; this box makes it also store the deck in the library
      const also = check(t('set.saveAlsoToDb'), settings.get('saveAlsoToDb'), (v) => settings.set('saveAlsoToDb', v));
      also.classList.add('set-save-also-db');
      const alsoInput = also.querySelector('input');
      also.title = t('set.saveAlsoToDbHint');
      const lock = (why) => { alsoInput.disabled = true; also.style.opacity = '.55'; also.title = why; };
      import('../db/library.js').then(async (m) => {
        if (!m.isDbConfigured()) { lock(t('set.saveAlsoToDbOff')); return; }
        const r = await m.testDb(settings.get('db'));
        if (!r.ok) lock(`${t('set.saveAlsoToDbOff')} — ${r.info}`);
      });
      const alsoRow = srow(t('set.saveAlsoToDbTitle'), t('set.saveAlsoToDbHint'), also);
      if (!isDesktop) return [alsoRow, h('div', { class: 'dlg-msg', html: `${icon('db')} ${escapeHtml(t('set.dbWebOnly'))}` })];
      const db = settings.get('db');
      const set = (k) => (v) => settings.patch('db', { [k]: k === 'port' ? (v ? Number(v) : null) : v });
      const result = h('div', { class: 'dlg-hint', style: 'min-height:18px' });
      const kinds = [{ value: 'sqlite', label: 'SQLite3 (default)' }, { value: 'mysql', label: 'MySQL' }, { value: 'mariadb', label: 'MariaDB' }, { value: 'postgres', label: 'PostgreSQL' }, { value: 'mssql', label: 'MS-SQL' }];
      const defPort = { mysql: 3306, mariadb: 3306, postgres: 5432, mssql: 1433 };
      const form = h('div', { class: 'dlg-form' }, frow(t('set.dbKind'), select(kinds, db.kind, (v) => { settings.patch('db', { kind: v, port: defPort[v] || null }); redraw('db'); })));
      if (db.kind === 'sqlite') form.append(frow(t('set.dbFile'), text(db.file, set('file')), ibtn('folder', t('btn.browse'), async () => {
        const p = await (await import('../io/platform.js')).nativeDialog.save({ defaultPath: 'library.db', filters: [{ name: 'SQLite', extensions: ['db', 'sqlite', 'sqlite3'] }] });
        if (p) { set('file')(p); redraw('db'); }
      })), h('div', { class: 'dlg-hint', text: t('set.dbFileDefault') }));
      else form.append(frow(t('set.dbHost'), text(db.host, set('host'))), frow(t('set.dbPort'), text(db.port || defPort[db.kind], set('port'), 'number')), frow(t('set.dbName'), text(db.database, set('database'))), frow(t('set.dbUser'), text(db.user, set('user'))), frow(t('set.dbPassword'), text(db.password, set('password'), 'password')));
      form.append(frow(t('set.dbOwner'), text(db.owner || settings.get('author'), set('owner'))));
      form.append(frow('', ibtn('plug', t('btn.test'), async () => { result.textContent = '…'; const r = await testDb(settings.get('db')); result.textContent = r.ok ? t('set.dbOk', { info: r.info }) : r.info; }),
        db.kind !== 'sqlite' ? ibtn('plus', t('set.dbCreate'), async () => { try { await createDb(settings.get('db')); result.textContent = t('set.dbOk', { info: db.database }); } catch (e) { result.textContent = String(e.message || e); } }) : null), result);
      form.append(h('div', { class: 'dlg-hint', text: `${t('set.dbHint')}  (${describeDb()})` }));
      return [alsoRow, form];
    },
  };
  const tabBtns = {};
  const redraw = (name) => {
    panes.innerHTML = '';
    const pane = h('div', { style: 'position:absolute;inset:0;overflow:auto;padding:4px 18px' }, ...make[name]());
    panes.appendChild(pane);
    for (const [k, b] of Object.entries(tabBtns)) { b.classList.toggle('active', k === name); b.setAttribute('aria-selected', String(k === name)); }
  };
  for (const [id, ic, label] of TABS) {
    const b = h('button', { type: 'button', class: 'dlg-tab', role: 'tab', html: `${icon(ic)}<span>${escapeHtml(t(label))}</span>` });
    b.addEventListener('click', () => redraw(id));
    tabBtns[id] = b;
    tabsEl.appendChild(b);
  }
  const body = h('div', {}, tabsEl, panes);
  const ctx = openDialog({ id: 'settings', title: t('set.title'), icon: 'settings', size: 'xl', bodyClass: 'no-pad', body, buttons: [
    { label: t('set.resetAll'), icon: 'refresh', left: true, action: async () => { if (await confirmBox(t('set.resetAll'))) { settings.reset(); ui.setUiTheme(settings.get('uiTheme')); redraw('general'); } return false; } },
    { label: t('btn.close'), primary: true, icon: 'close', value: null },
  ] });
  ctx.body.style.padding = '0';
  // (no TabStrip scroll arrows: the Settings tabs wrap so every tab stays visible)
  redraw(tab);
}
