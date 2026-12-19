// The Settings tabs of the extras: AI connection, Macros (trust), Cloud drives, Co-editing, Dictation, PDF. Drawn by
// ui/appdialogs.js (in the settings window on the desktop, over the page in the browser); simple
// values are `data-setting` controls the dialog applies itself, the buttons are handled here.
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';
import { listModels, setKey, hasKey } from './ai.js';
import { packsOf, packsHtml, packsClick } from './packs.js';
import { drives, addDrive, removeDrive, testDrive } from './cloud.js';

export const EXTRA_TABS = [['ai', 'aiConnect'], ['macros', 'macroTrust'], ['cloud', 'cloudDrive'], ['collab', 'collabPeople'], ['dictation', 'dictation'], ['pdf', 'pdfSigCheck']];

const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
const select = (key, value, options) => `<select data-setting="${key}">${options.map(([v, label]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const button = (attr, glyph, label, tip = label) => `<button type="button" class="small-button" ${attr} title="${escapeHtml(tip)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;

const ui = { models: null, status: '', statusKind: '', keySaved: null };

export function extraPane(tab, s) {
  if (tab === 'ai') {
    if (ui.keySaved === null) { ui.keySaved = false; hasKey().then((v) => { ui.keySaved = Boolean(v); refresh?.(); }).catch(() => {}); }
    const models = [...new Set([...(ui.models ?? []), s.aiModel].filter(Boolean))];
    return [
      row('aiConnect', t('ai.kind'), select('aiKind', s.aiKind, [['local', t('ai.kind.local')], ['compatible', t('ai.kind.compatible')]]), t('ai.kindTip')),
      row('link', t('ai.url'), `<input type="text" data-setting="aiUrl" value="${escapeHtml(s.aiUrl)}" placeholder="http://localhost:11434"/>`, t('ai.urlTip')),
      row('lock', t('ai.key'), `<span class="settings-inline"><input type="password" data-ai-key value="" placeholder="${escapeHtml(ui.keySaved ? t('ai.keySaved') : t('ai.keyNone'))}" autocomplete="off"/>${button('data-ai="key"', 'save', t('ai.saveKey'))}</span>`, t('ai.keyTip')),
      row('aiPanel', t('ai.model'), `<span class="settings-inline"><select data-setting="aiModel">${models.length ? models.map((m) => `<option value="${escapeHtml(m)}" ${m === s.aiModel ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('') : `<option value="">${escapeHtml(t('ai.noModels'))}</option>`}</select>${button('data-ai="models"', 'refresh', t('ai.loadModels'))}</span>`),
      row('aiTest', t('ai.test'), `<span class="settings-inline">${button('data-ai="test"', 'aiTest', t('ai.testButton'))}<span class="settings-status ${ui.statusKind}" data-ai-status>${escapeHtml(ui.status)}</span></span>`),
      `<p class="settings-note">${icon('info')}<span>${escapeHtml(t('ai.settingsNote'))}</span></p>`,
    ].join('');
  }
  if (tab === 'macros') {
    return [
      row('macroTrust', t('macro.trust'), select('macroTrust', s.macroTrust, [['disable', t('macro.trust.disable')], ['ask', t('macro.trust.ask')], ['trusted', t('macro.trust.trusted')]]), t('macro.trustTip')),
      row('folderOpen', t('macro.trustedFolders'), `<textarea data-setting="macroTrustedFolders" rows="3" spellcheck="false" placeholder="${escapeHtml(t('macro.trustedFoldersHint'))}">${escapeHtml(s.macroTrustedFolders)}</textarea>`),
      row('macroEditor', t('cmd.macro.editor'), `<span class="settings-inline">${button('data-macro-act="editor"', 'macroEditor', t('macro.openEditor'))}${native.desktop ? button('data-macro-act="folder"', 'folderOpen', t('macro.addFolder')) : ''}</span>`),
      `<p class="settings-note">${icon('info')}<span>${escapeHtml(t('macro.settingsNote'))}</span></p>`,
    ].join('');
  }
  if (tab === 'cloud') {
    const list = drives(s);
    return [
      `<div class="cloud-settings-list">${list.length ? list.map((d) => `<div class="row cloud-settings-row"><span class="row-label">${icon(d.kind === 'local' ? 'cloudLocal' : 'cloudDrive')}<span>${escapeHtml(d.name)}</span></span><span class="row-control"><span class="cloud-settings-url" title="${escapeHtml(d.kind === 'local' ? d.path : `${d.url} (${d.user})`)}">${escapeHtml(d.kind === 'local' ? d.path : d.url)}</span>${button(`data-cloud-test="${escapeHtml(d.id)}"`, 'cloudTest', t('cloud.test'))}${button(`data-cloud-remove="${escapeHtml(d.id)}"`, 'cloudRemove', t('cloud.remove'))}</span></div>`).join('') : `<p class="muted cloud-settings-empty">${escapeHtml(t('cloud.noDrives'))}</p>`}</div>`,
      row('cloudAdd', t('cloud.add'), `<span class="settings-inline">${button('data-cloud-add="webdav"', 'cloudDrive', t('cloud.addWebdav'))}${native.desktop ? button('data-cloud-add="local"', 'cloudLocal', t('cloud.addLocal')) : ''}</span>`),
      `<p class="settings-note">${icon('info')}<span>${escapeHtml(t(native.desktop ? 'cloud.settingsNote' : 'cloud.settingsNoteWeb'))}</span></p>`,
    ].join('');
  }
  if (tab === 'collab') {
    return [
      row('user', t('collab.yourName'), `<input type="text" data-setting="collabName" value="${escapeHtml(s.collabName)}" placeholder="${escapeHtml(s.author || t('collab.defaultName'))}"/>`),
      row('collabNetwork', t('collab.interface'), select('collabInterface', s.collabInterface, [['local', t('collab.iface.local')], ['lan', t('collab.iface.lan')]]), t('collab.interfaceTip')),
      row('collabNetwork', t('collab.port'), `<input type="number" data-setting="collabPort" value="${Number(s.collabPort) || 0}" min="0" max="65535" step="1"/>`, t('collab.portTip')),
      `<p class="settings-note">${icon('lock')}<span>${escapeHtml(t('collab.securityNote'))}</span></p>`,
    ].join('');
  }
  const toggle = (key) => `<label class="switch-wrap"><input type="checkbox" data-setting="${key}" ${s[key] ? 'checked' : ''}/><span class="switch"></span></label>`;
  if (tab === 'pdf') {
    return [
      row('globe', t('pdf.set.revocation'), toggle('pdfRevocation'), t('pdf.set.revocationTip')),
      row('pdfKeepValidation', t('pdf.set.keep'), toggle('pdfKeepValidation'), t('pdf.set.keepTip')),
      `<p class="settings-note">${icon('info')}<span>${escapeHtml(t(native.desktop ? 'pdf.set.note' : 'pdf.set.noteWeb'))}</span></p>`,
    ].join('');
  }
  if (tab === 'dictation') {
    return [
      row('dictationLanguage', t('dictation.language'), select('dictationLanguage', s.dictationLanguage, [['auto', t('dictation.auto')], ['ko', t('dictation.korean')], ['en', t('dictation.english')]])),
      row('packSpeechBase', t('dictation.model'), select('dictationModel', s.dictationModel, [['', t('dictation.modelAuto')], ...packsOf('speech').map((p) => [p.id, t(p.name)])]), t('dictation.modelTip')),
      row('symbol', t('dictation.marks'), toggle('dictationMarks'), t('dictation.marksTip')),
      row('eye', t('dictation.live'), toggle('dictationLive'), t('dictation.liveTip')),
      row('recent', t('dictation.pause'), select('dictationPause', s.dictationPause, [[500, t('dictation.pause.short')], [700, t('dictation.pause.normal')], [1200, t('dictation.pause.long')]])),
      packsHtml('speech'),
      `<p class="settings-note">${icon('lock')}<span>${escapeHtml(t('dictation.settingsNote'))}</span></p>`,
    ].join('');
  }
  return '';
}

export const EXTRA_NUMERIC = ['collabPort', 'dictationPause'];

let refresh = null;

/** A click in one of these tabs: true when it was theirs. `redraw` draws the tab again. */
export async function extraClick(event, box, app, redraw) {
  refresh = redraw;
  if (await packsClick(event, (kind, text) => app.notify?.(kind, text))) return true;
  const status = (text, kind = '') => { ui.status = text; ui.statusKind = kind; const el = box.querySelector('[data-ai-status]'); if (el) { el.textContent = text; el.className = `settings-status ${kind}`; } };
  const provider = () => ({ kind: app.settings().aiKind, url: app.settings().aiUrl, model: app.settings().aiModel });
  const ai = event.target.closest('[data-ai]')?.dataset.ai;
  if (ai === 'key') {
    const input = box.querySelector('[data-ai-key]');
    await setKey(input.value);
    ui.keySaved = Boolean(input.value);
    input.value = '';
    status(t(ui.keySaved ? 'ai.keyStored' : 'ai.keyRemoved'), 'ok');
    redraw();
    return true;
  }
  if (ai === 'models' || ai === 'test') {
    status(t('ai.testing'));
    try {
      const list = await listModels(provider());
      ui.models = list;
      if (list.length && !list.includes(app.settings().aiModel)) app.updateSettings({ aiModel: list[0] }, { quiet: true });
      status(t('ai.testOk', { n: list.length }), 'ok');
    } catch (error) {
      status(String(error?.message ?? error), 'error');
    }
    redraw();
    return true;
  }
  const macro = event.target.closest('[data-macro-act]')?.dataset.macroAct;
  if (macro === 'editor') { (app.run ?? app.extrasRun)?.('macro.editor'); return true; }
  if (macro === 'folder') {
    const folder = await native.chooseFolder();
    if (folder) app.updateSettings({ macroTrustedFolders: [String(app.settings().macroTrustedFolders ?? '').trim(), folder].filter(Boolean).join('\n') }, { quiet: true });
    redraw();
    return true;
  }
  const add = event.target.closest('[data-cloud-add]')?.dataset.cloudAdd;
  if (add) { await addDrive(add, app); redraw(); return true; }
  const remove = event.target.closest('[data-cloud-remove]')?.dataset.cloudRemove;
  if (remove) { await removeDrive(remove, app); redraw(); return true; }
  const test = event.target.closest('[data-cloud-test]')?.dataset.cloudTest;
  if (test) { await testDrive(test, app); return true; }
  return false;
}
