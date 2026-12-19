// The extras joined to the app: macros, real-time co-editing, the AI assistant, cloud drives,
// sharing and dictation. app.js calls initExtras(host) once (after the kinds exist) and then the small hooks below:
// commands for the command table, the Tools menu, File-menu entries, right-click entries for every
// editor, the start page's Cloud card, the message bar, the assistant panel, and what happens when a
// file is opened or saved.
import { H, typeOf, extrasOf, docBytes, extOf, withExtras, MACRO_ENABLED, HOLDS_VBA, PACKAGES, coreFormat } from './host.js';
import * as macros from './macros.js';
import * as vba from './vba.js';
import * as vbaforms from './vbaforms.js';
import * as vbaboxes from './vbaboxes.js';
import * as aiMod from './ai.js';
import * as collab from './collab.js';
import * as cloud from './cloud.js';
import * as versions from './versions.js';
import * as share from './share.js';
import * as dictation from './dictation.js';
import * as packs from './packs.js';
import { serveToolWindows, handle } from './bridge.js';
import { renderMacroEditor } from './macroeditor.js';
import { runInWindow, useWindows } from '../ui/winbridge.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { formDialog } from '../ui/dialog.js';

const has = () => Boolean(H.activeDoc()) && !H.state.showStart;
const on = (type) => () => typeOf(H.state.showStart ? null : H.activeDoc()) === type;
const onWord = on('word');

// ───────────────────────── the assistant panel (AI · people · versions)

const panel = { tab: null };
export const assistOpen = () => panel.tab;

export function openAssist(tab) {
  panel.tab = tab;
  renderAssist();
}
export function toggleAssist(tab) {
  panel.tab = panel.tab === tab ? null : tab;
  renderAssist();
}

const TABS = [['ai', 'aiPanel', 'assist.ai'], ['people', 'collabPeople', 'assist.people'], ['versions', 'versionList', 'assist.versions']];

export function renderAssist(part) {
  const el = H.root?.querySelector('#assist-panel');
  if (!el) return;
  const open = Boolean(panel.tab) && !H.state.showStart && Boolean(H.activeDoc());
  H.root.classList.toggle('assist-open', open);
  el.hidden = !open;
  if (!open) return;
  // While the answer streams only its box changes (the prompt keeps its focus and text).
  if (part === 'answer' && panel.tab === 'ai') {
    const box = el.querySelector('[data-assist-answer]');
    if (box) { box.innerHTML = typeOf(H.activeDoc()) === 'pdf' ? aiMod.answerHtml(aiMod.ai.answer) : escapeHtml(aiMod.ai.answer); box.scrollTop = box.scrollHeight; return; }
  }
  const tabs = TABS.map(([id, glyph, key]) => `<button type="button" class="panel-tab ${panel.tab === id ? 'active' : ''}" data-assist-tab="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}${id === 'people' && collab.S.session?.unread ? `<span class="tab-badge">${collab.S.session.unread}</span>` : ''}</button>`).join('');
  const body = panel.tab === 'ai' ? aiMod.aiTabHtml() : panel.tab === 'people' ? collab.peopleTabHtml() : versions.versionsTabHtml();
  const title = t(TABS.find(([id]) => id === panel.tab)?.[2] ?? 'assist.ai');
  const prompt = el.querySelector('[data-assist-prompt]');
  const focused = prompt && document.activeElement === prompt;
  const chatInput = el.querySelector('[data-chat-input]');
  const chatText = chatInput?.value ?? '';
  const chatFocused = chatInput && document.activeElement === chatInput;
  el.innerHTML = `<div class="panel-title">${icon(TABS.find(([id]) => id === panel.tab)?.[1] ?? 'aiPanel')}<span class="panel-name">${escapeHtml(title)}</span><span class="panel-tabs">${tabs}</span><button type="button" class="panel-tab" data-assist="close" title="${escapeHtml(t('action.close'))}" aria-label="${escapeHtml(t('action.close'))}">${icon('winClose')}</button></div><div class="panel-body assist-body">${body}</div>`;
  if (focused) { const p = el.querySelector('[data-assist-prompt]'); p?.focus(); p?.setSelectionRange(p.value.length, p.value.length); }
  const chat = el.querySelector('[data-chat-input]');
  if (chat) { chat.value = chatText; if (chatFocused) chat.focus(); }
  el.querySelector('.chat-list')?.scrollTo?.(0, 1e6);
}

async function assistClick(event) {
  const el = H.root.querySelector('#assist-panel');
  const tab = event.target.closest('[data-assist-tab]');
  if (tab) { openAssist(tab.dataset.assistTab); return; }
  const actionButton = event.target.closest('[data-ai-action]');
  if (actionButton) { aiMod.ai.prompt = el.querySelector('[data-assist-prompt]')?.value ?? ''; await aiMod.runAction(actionButton.dataset.aiAction); return; }
  const page = event.target.closest('[data-ai-page]');
  if (page) { H.activeEditorOf('pdf')?.scrollToPage(Number(page.dataset.aiPage)); return; }
  if (await versions.versionsClick(event)) return;
  const act = event.target.closest('[data-assist]')?.dataset.assist;
  if (!act) return;
  if (act === 'close') { panel.tab = null; renderAssist(); }
  if (act === 'ai-settings') H.openSettings('ai');
  if (act === 'ai-stop') aiMod.stopAction();
  if (act === 'ai-insert') await aiMod.insertAnswer();
  if (act === 'ai-discard') aiMod.discard();
  if (act === 'ai-copy') { await H.copyText(aiMod.ai.answer); H.notify('success', t('ai.copied')); }
  if (act === 'ai-again') { const choice = el.querySelector('[data-ai-choice]')?.value; await aiMod.runAction(aiMod.ai.action, { choice, prompt: el.querySelector('[data-assist-prompt]')?.value ?? '' }); }
  if (act === 'collab-start') await collab.startSession();
  if (act === 'collab-join') await collab.joinSession();
  if (act === 'collab-leave') await collab.leaveSession();
  if (act === 'collab-copy') { await H.copyText(collab.S.session?.link ?? ''); H.notify('success', t('share.linkCopied')); }
  if (act === 'version-save') await versions.saveVersionDialog();
}

// ───────────────────────── commands

function commandTable(C) {
  const aiCmd = (id, glyph, editor) => C(`cmd.${id}`, glyph, () => aiMod.runAction(id), { enabled: () => has() && (editor === 'any' || typeOf(H.activeDoc()) === editor) });
  return {
    // macros
    'macro.record': C('cmd.macro.record', 'macroRecord', () => (macros.isRecording() ? macros.stopRecording() : macros.startRecording()), { checked: () => macros.isRecording() }),
    'macro.run': C('cmd.macro.run', 'macroRun', () => runMacroDialog()),
    'macro.editor': C('cmd.macro.editor', 'macroEditor', () => openMacroEditor(), { key: 'Alt+F11' }),
    'macro.enable': C('cmd.macro.enable', 'macroEnable', () => macros.enableMacros(), { enabled: () => Boolean(H.activeDoc()?.macros?.length || H.activeDoc()?.vba) && H.activeDoc()?.macrosEnabled === false }),
    'macro.security': C('cmd.macro.security', 'macroTrust', () => H.openSettings('macros')),
    'macro.assign': C('cmd.macro.assign', 'macroAssign', () => assignDialog()),
    'macro.reference': C('cmd.macro.reference', 'macroReference', () => H.openGuide(['Macro reference', '매크로 참조'])),
    // co-editing
    'collab.start': C('cmd.collab.start', 'collabStart', () => collab.startSession(), { enabled: () => has() && !collab.S.session }),
    'collab.join': C('cmd.collab.join', 'collabJoin', () => collab.joinSession(), { enabled: () => !collab.S.session }),
    'collab.leave': C('cmd.collab.leave', 'collabLeave', () => collab.leaveSession(), { enabled: () => Boolean(collab.S.session) }),
    'collab.panel': C('cmd.collab.panel', 'collabPeople', () => toggleAssist('people'), { enabled: has, checked: () => panel.tab === 'people' }),
    'collab.saveVersion': C('cmd.collab.saveVersion', 'versionSave', () => versions.saveVersionDialog(), { enabled: has }),
    'collab.versions': C('cmd.collab.versions', 'versionList', () => toggleAssist('versions'), { enabled: has, checked: () => panel.tab === 'versions' }),
    // the AI assistant
    'ai.panel': C('cmd.ai.panel', 'aiPanel', () => toggleAssist('ai'), { enabled: has, checked: () => panel.tab === 'ai', key: 'Ctrl+Shift+A' }),
    'ai.settings': C('cmd.ai.settings', 'aiConnect', () => H.openSettings('ai')),
    'ai.write': aiCmd('ai.write', 'aiWrite', 'word'),
    'ai.rewrite': aiCmd('ai.rewrite', 'aiRewrite', 'word'),
    'ai.shorten': aiCmd('ai.shorten', 'aiShorten', 'word'),
    'ai.expand': aiCmd('ai.expand', 'aiExpand', 'word'),
    'ai.tone': aiCmd('ai.tone', 'aiTone', 'word'),
    'ai.fixGrammar': aiCmd('ai.fixGrammar', 'aiGrammar', 'word'),
    'ai.summarize': aiCmd('ai.summarize', 'aiSummarize', 'word'),
    'ai.translate': aiCmd('ai.translate', 'aiTranslate', 'word'),
    'ai.tableFromText': aiCmd('ai.tableFromText', 'aiTable', 'word'),
    'ai.generateDoc': aiCmd('ai.generateDoc', 'aiDocument', 'any'),
    'ai.explainFormula': aiCmd('ai.explainFormula', 'aiFormulaExplain', 'sheet'),
    'ai.writeFormula': aiCmd('ai.writeFormula', 'aiFormula', 'sheet'),
    'ai.analyzeRange': aiCmd('ai.analyzeRange', 'aiAnalyze', 'sheet'),
    'ai.fillByExample': aiCmd('ai.fillByExample', 'aiFill', 'sheet'),
    'ai.slidesFromTopic': aiCmd('ai.slidesFromTopic', 'aiSlides', 'slide'),
    'ai.slidesFromDoc': aiCmd('ai.slidesFromDoc', 'aiOutline', 'slide'),
    'ai.rewriteSlide': aiCmd('ai.rewriteSlide', 'aiSlideText', 'slide'),
    'ai.speakerNotes': aiCmd('ai.speakerNotes', 'aiNotes', 'slide'),
    'ai.pdfSummarize': aiCmd('ai.pdfSummarize', 'aiPdfSummary', 'pdf'),
    'ai.pdfAsk': aiCmd('ai.pdfAsk', 'aiAsk', 'pdf'),
    'ai.pdfTranslate': aiCmd('ai.pdfTranslate', 'aiPdfTranslate', 'pdf'),
    // cloud drives
    'cloud.open': C('cmd.cloud.open', 'cloudOpen', () => cloud.openFromCloud()),
    'cloud.save': C('cmd.cloud.save', 'cloudSave', () => cloud.saveToCloud(H.activeDoc(), { as: true }), { enabled: has }),
    'cloud.drives': C('cmd.cloud.drives', 'cloudSettings', () => H.openSettings('cloud')),
    ...dictation.commands(C),
    // sharing
    'share.link': C('cmd.share.link', 'shareLink', () => share.shareLink(), { enabled: has }),
    'share.email': C('cmd.share.email', 'shareEmail', () => share.shareEmail(), { enabled: has }),
    'share.pdf': C('cmd.share.pdf', 'sharePdf', () => share.sharePdf(), { enabled: has }),
  };
}

export const AI_BY_EDITOR = {
  word: ['ai.write', 'ai.rewrite', 'ai.shorten', 'ai.expand', 'ai.tone', 'ai.fixGrammar', 'ai.summarize', 'ai.translate', 'ai.tableFromText', 'ai.generateDoc'],
  sheet: ['ai.explainFormula', 'ai.writeFormula', 'ai.analyzeRange', 'ai.fillByExample', 'ai.generateDoc'],
  slide: ['ai.slidesFromTopic', 'ai.slidesFromDoc', 'ai.rewriteSlide', 'ai.speakerNotes', 'ai.generateDoc'],
  pdf: ['ai.pdfSummarize', 'ai.pdfAsk', 'ai.pdfTranslate', 'ai.generateDoc'],
};

/** Tools menu (every editor). */
export function toolsMenu() {
  const type = typeOf(H.state.showStart ? null : H.activeDoc()) ?? 'word';
  const qat = macros.allMacros().filter((m) => !m.disabled);
  return [
    { label: t('submenu.ai'), icon: 'aiPanel', items: H.menuItems(['ai.panel', 'sep', ...AI_BY_EDITOR[type], 'sep', 'ai.settings']) },
    'sep',
    ...(type === 'pdf' ? [] : [{ label: t('submenu.dictation'), icon: 'dictation', items: H.menuItems(['dictation', 'dictation.file', 'sep', 'dictation.settings']) }]),
    { label: t('submenu.macros'), icon: 'macroRun', items: [
      ...H.menuItems(['macro.record', 'macro.run', 'macro.editor', 'sep', 'macro.assign', 'macro.enable', 'macro.security', 'sep', 'macro.reference']),
      ...(qat.length ? ['sep', ...qat.slice(0, 12).map((m) => ({ label: m.name, icon: m.vba ? 'macroVba' : m.scope === 'document' ? 'macroDocument' : 'macroEditor', key: m.key || undefined, run: () => macros.runMacro(m) }))] : []),
    ] },
    { label: t('submenu.collab'), icon: 'collabPeople', items: H.menuItems(['collab.start', 'collab.join', 'collab.leave', 'sep', 'collab.panel', 'sep', 'collab.saveVersion', 'collab.versions']) },
    { label: t('submenu.share'), icon: 'shareLink', items: H.menuItems(['share.link', 'share.email', 'share.pdf']) },
  ];
}

/** The File menu gets Open from cloud / Save to cloud and Share. */
export function fileMenuItems() {
  return [
    { label: t('submenu.cloud'), icon: 'cloudDrive', items: H.menuItems(['cloud.open', 'cloud.save', 'sep', 'cloud.drives']) },
    { label: t('submenu.share'), icon: 'shareLink', items: H.menuItems(['share.link', 'share.email', 'share.pdf']) },
  ];
}

/** The right-click menu of an editor gets the AI actions of that editor. */
export function contextItems(type) {
  if (!AI_BY_EDITOR[type]) return [];
  return ['sep', { label: t('submenu.ai'), icon: 'aiPanel', inline: false, items: H.menuItems(['ai.panel', 'sep', ...AI_BY_EDITOR[type].filter((id) => id !== 'ai.generateDoc')]) }, ...(type === 'pdf' ? [] : H.menuItems(['dictation']))];
}

// ───────────────────────── dialogs

export function openMacroEditor(select) {
  if (useWindows()) return runInWindow('macroEditor', { select }, { title: t('cmd.macro.editor'), width: 980, height: 640, resizable: true, fixed: true, modeless: true });
  return renderMacroEditor({ select });
}

async function runMacroDialog() {
  const list = macros.allMacros();
  if (!list.length) { H.notify('info', t('macro.none')); return openMacroEditor(); }
  const v = await formDialog({ title: t('cmd.macro.run'), icon: 'macroRun', ok: t('macro.runIt'), fields: [{ id: 'id', label: t('macro.macro'), icon: 'macroEditor', type: 'select', value: list[0].id, options: list.map((m) => [m.id, `${m.name}${m.scope === 'document' ? ` (${t('macro.scope.document')})` : ''}`]) }] });
  if (!v) return null;
  return macros.runMacro(macros.findMacro(v.id));
}

async function assignDialog() {
  const list = macros.allMacros();
  if (!list.length) { H.notify('info', t('macro.none')); return null; }
  const v = await formDialog({ title: t('cmd.macro.assign'), icon: 'macroAssign', width: 520, labelWidth: 170, fields: [
    { id: 'id', label: t('macro.macro'), icon: 'macroEditor', type: 'select', value: list[0].id, options: list.map((m) => [m.id, m.name]) },
    { id: 'key', label: t('macro.key'), icon: 'keyboard', value: list[0].key ?? '', placeholder: t('macro.keyPlaceholder') },
    { id: 'qat', label: t('macro.qat'), icon: 'macroButton', type: 'checkbox', value: Boolean(list[0].qat) },
  ], note: t('macro.assignNote') });
  if (!v) return null;
  const macro = macros.findMacro(v.id);
  const { normalizeKey } = await import('./macroeditor.js');
  const key = normalizeKey(v.key);
  if (key && H.commandForKey(key)) { H.notify('warning', t('macro.keyTaken', { key })); return null; }
  return macros.saveMacro({ ...macro, key, qat: v.qat });
}

// ───────────────────────── hooks app.js calls

/** The quick-access macro buttons (on the right of the tool bar). */
export function quickAccessHtml() {
  const list = macros.qatMacros();
  if (!list.length) return '';
  return `<div class="tool-group qat-group" role="group" aria-label="${escapeHtml(t('macro.qat'))}">${list.map((m) => `<button class="tool-button qat-button" data-macro-run="${escapeHtml(m.id)}" title="${escapeHtml(`${t('macro.runIt')}: ${m.name}${m.key ? ` (${m.key})` : ''}`)}" aria-label="${escapeHtml(m.name)}">${icon('macroButton')}</button>`).join('')}</div><span class="tool-sep" aria-hidden="true"></span>`;
}

/** A key a macro took for itself (Application.OnKey): before the app's own commands. */
export const keyFirst = (key) => vba.keyFirst(H.activeDoc(), key);

/** A key the app did not take: a macro with that shortcut runs. */
export function handleKey(key) {
  const macro = macros.macroForKey(key);
  if (!macro) return false;
  macros.runMacro(macro);
  return true;
}

/** A file was opened: its macros and VBA project (from the package), the message bar. */
export async function afterOpen(doc, name, data) {
  if (!doc) return;
  const extras = await extrasOf(name, data);
  macros.adoptExtras(doc, extras);
  const ext = name.split('.').pop().toLowerCase();
  if (MACRO_ENABLED.has(ext)) doc.format = ext;
  if (doc.vba) { await vba.opened(doc); macros.changed(); }
}

/** The bytes a core wrote, with the document's macros added (Save of an office document). */
export const embedExtras = (doc, data, ext) => {
  // The other formats have no place for a VBA project: said at the save, the open document keeps it.
  if (vba.hasVba(doc) && !HOLDS_VBA.has(ext) && ext !== 'pdf') H.notify('warning', t('macro.vba.notKept', { ext }));
  return withExtras(doc, data, ext);
};
export { vba };
export const needsEmbedding = (doc) => Boolean(doc?.macros?.length || doc?.vba || doc?.hadExtras);

/** Save on a document that came from a cloud drive goes back there. */
export const savesToCloud = (doc) => Boolean(doc?.cloud);
export const saveToCloud = (doc) => cloud.saveToCloud(doc);

/** A command ran (the recorder writes it down). */
export const commandRan = (id) => macros.recordCommand(id);
/** Text typed in the word processor. */
export function typed(doc, text) { macros.recordTyping(text); collab.wordChanged(doc); }
/** The word processor's text changed (an undo step, a command). */
export function wordCommitted(doc) { collab.wordChanged(doc); }

/** Wraps a new office editor so the recorder sees the spreadsheet's changes. */
export function editorCreated(doc) {
  const e = doc.editor;
  if (doc.type === 'sheet' && !e.recorded) {
    const apply = e.apply;
    e.apply = function recordedApply(label, ops) { macros.recordSheetOps(label, ops); return apply.call(this, label, ops); };
    e.recorded = true;
    vba.watchSheet(doc);
  }
}

/** Drawn with the chrome: the message bar and the panel. */
export function render() {
  vba.noticeDocuments();
  macros.updateBar();
  macros.follow();
  renderAssist();
  dictation.render();
}

/** The start page's Cloud card body. */
export const cloudCardHtml = () => cloud.cloudCardHtml();

/** The start page's extra cards: Cloud drives. */
export const startCards = (card) => [card('cloud', 'cloudDrive', t('start.cloudCard'), cloud.cloudCardHtml())];

/** Formats that are packages (macros can be kept in them) and the core's format for a macro-enabled one. */
export const PACKAGE_EXTS = new Set([...PACKAGES, ...HOLDS_VBA]);
export { coreFormat };

/** A macro run by its name (a spreadsheet's form button). */
export const macroNames = () => macros.allMacros().map((m) => m.name);
export function runMacroByName(name) {
  const macro = macros.allMacros().find((m) => m.name === name) ?? vba.findByName(H.activeDoc(), name);
  if (!macro) { H.notify('warning', t('macro.notFound', { name })); return null; }
  return macros.runMacro(macro);
}

/** Clicks the app does not handle itself (message bar, assistant panel, quick access, Cloud card). */
export async function click(event) {
  if (macros.messageBarClick(event)) return true;
  const qat = event.target.closest('[data-macro-run]');
  if (qat) { macros.runMacro(macros.findMacro(qat.dataset.macroRun)); return true; }
  if (event.target.closest('#assist-panel')) { await assistClick(event); return true; }
  if (event.target.closest('.cloud-card')) return cloud.cloudCardClick(event);
  return false;
}

export function submit(event) {
  const form = event.target.closest('[data-chat-form]');
  if (!form) return false;
  event.preventDefault();
  const input = form.querySelector('[data-chat-input]');
  if (collab.sendChat(input.value)) input.value = '';
  return true;
}

export function input(event) {
  const prompt = event.target.closest?.('[data-assist-prompt]');
  if (prompt) aiMod.ai.prompt = prompt.value;
}

/** For the tests and the tool windows. */
export const api = { macros, vba, vbaforms, vbaboxes, ai: aiMod, collab, cloud, versions, share, dictation, packs, openAssist, assistOpen, renderAssist, docBytes, extOf, openBytes: (name, data) => H.openBytesAs(name, data), renderToolbar: () => H.renderToolbar() };

export function initExtras(host, C) {
  Object.assign(H, host, { openAssist, renderAssist, assistOpen });
  Object.assign(host.commands, commandTable(C));
  macros.serveMacroCalls();
  handle('extrasRun', (id) => H.run(id));
  // A shape of a slide show whose click runs a macro.
  document.addEventListener('show-macro', (event) => runMacroByName(event.detail));
  serveToolWindows();
  collab.joinFromLink();
  return api;
}

export { renderMacroEditor };
