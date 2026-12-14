// User settings (localStorage 'msm.settings').
import { Emitter } from './util.js';
import { migrateLegacySettings } from './legacyNames.js';

export const DEFAULTS = {
  lang: (typeof navigator !== 'undefined' && !(navigator.language || 'ko').startsWith('ko')) ? 'en' : 'ko',
  uiTheme: 'dark',
  customTheme: { bg: '#1f2430', text: '#d8dee9', accent: '#e07a5f' },   // the user theme (uiTheme 'custom')
  showStart: true,
  startAnim: true,
  // start screen (package start): moving background and card board — see startSettings.js
  startBgKind: 'stage',
  startBgMotion: 'animated',
  startBgSpeed: 100,
  startBgTransparency: 0,
  startCardTransparency: 15,
  startBgShuffle: 0,
  autosaveMin: 2,          // recovery copies (AutoRecover) every n minutes, 0 = off
  autoSave: true,          // AutoSave: write open documents to their own file every autoSaveMin minutes
  autoSaveMin: 10,         // (user rule: default 10 minutes, changeable in Settings › General)
  author: '',
  gridSize: 20,
  snap: false,
  smartGuides: true,
  showGrid: false,
  showRulers: true,
  rulerUnit: 'px',         // ruler units: px · cm · in · pt (the Task Pane's positions are px)
  rulerOrigin: 'topLeft',  // 0 at the slide's top left or at its centre
  showGuides: true,
  nudge: 1,
  defaultFont: '',
  defaultSize: '16:9',
  defaultTheme: 'basic-white',
  spell: true,
  presenter: true,
  laserColor: '#ff2a2a',
  penColor: '#ff3b30',
  endBlack: true,
  autoHidePointer: true,
  showMonitor: -1,
  presenterMonitor: -1,
  panels: { left: true, right: true, bottom: true, leftW: 265, rightW: 265, bottomH: 150 },   // left and right the same width (user rule 2026-12-03); together as wide as the old 230 + 300, so the slide area keeps its size
  recent: [],
  favorites: [],
  welcomeSeen: false,
  startLayout: null,
  ai: { provider: 'localAi', localAiUrl: 'http://localhost:11434', localAiModel: '', openaiUrl: 'https://api.openai.com/v1', openaiKey: '', openaiModel: 'gpt-4o-mini', claudeKey: '', claudeModel: 'claude-opus-5-5', temperature: 0.7 },
  db: { kind: 'sqlite', host: 'localhost', port: null, database: 'myspeech', user: '', password: '', file: '', owner: '' },
  guides: [],
  saveAlsoToDb: false,   // package collab: Save also stores the deck in the library (Settings › Database)
  restoreTabs: true,      // package tabs: open the last session's documents again
  dndMaxMB: 200,          // package dnd: dropped files larger than this ask first
  openTabs: [],           // package tabs: [{ title, path, db, recoveryId, dirty, active }]
  helpFontScale: 100,     // user's guide / tutorial window: text size in % (toolbar A- / 100 % / A+)
};

class Settings extends Emitter {
  constructor() {
    super();
    let saved = {};
    try { saved = migrateLegacySettings(JSON.parse(localStorage.getItem('msm.settings') || '{}') || {}); } catch { /* */ }
    this.v = { ...structuredClone(DEFAULTS), ...saved };
    this.v.ai = { ...DEFAULTS.ai, ...(saved.ai || {}) };
    this.v.db = { ...DEFAULTS.db, ...(saved.db || {}) };
    this.v.panels = { ...DEFAULTS.panels, ...(saved.panels || {}) };
    // the old default widths (230 | 300, never dragged) follow the new ones: both panels the same width
    if (saved.panels?.leftW === 230) this.v.panels.leftW = DEFAULTS.panels.leftW;
    if (saved.panels?.rightW === 300) this.v.panels.rightW = DEFAULTS.panels.rightW;
  }
  get(k) { return this.v[k]; }
  set(k, val) { this.v[k] = val; this.save(); this.emit('change', k, val); }
  patch(k, obj) { this.v[k] = { ...this.v[k], ...obj }; this.save(); this.emit('change', k, this.v[k]); }
  save() { try { localStorage.setItem('msm.settings', JSON.stringify(this.v)); } catch { /* */ } }
  // The common settings (theme, language: MyOfficeWorks' start screen) stay as they are.
  reset() { const keep = { recent: this.v.recent, uiTheme: this.v.uiTheme, customTheme: this.v.customTheme, lang: this.v.lang }; this.v = { ...structuredClone(DEFAULTS), ...keep }; this.save(); this.emit('change', '*'); }
  addRecent(entry) {
    const old = (this.v.recent || []).find((r) => r.path === entry.path);
    const list = (this.v.recent || []).filter((r) => r.path !== entry.path);
    list.unshift({ ...entry, ...(old?.pinned ? { pinned: true } : {}), time: Date.now() });
    let unpinned = 0;
    this.set('recent', list.filter((r) => r.pinned || unpinned++ < 20));   // pinned files are kept: package designfile
  }
}

export const settings = new Settings();
