// Everything around the editors, joined to the app: the command search, own shortcuts and buttons,
// conversion and printing of many files, comparing, translating, repairing, pictures from outside,
// the clipboard history, templates and folders of one's own, tabs and windows, the keyboard's way
// round the window, recovery and versions. app.js calls initSuite(C) after the extras exist, and
// the small hooks below.
import { H, desktop, typeOf } from '../extras/host.js';
import * as palette from './palette.js';
import * as customize from './customize.js';
import * as convert from './convert.js';
import * as compare from './compare.js';
import * as translate from './translate.js';
import * as capture from './capture.js';
import * as clips from './cliphistory.js';
import * as repair from './repair.js';
import * as start from './start.js';
import * as tabs from './tabs.js';
import * as a11y from './a11y.js';
import * as update from './update.js';
import * as session from './session.js';
import * as protect from './protect.js';
import * as webfiles from './webfiles.js';
import * as narrow from './narrow.js';
import * as arrange from './arrange.js';
import { t } from '../i18n.js';

const has = () => Boolean(H.activeDoc()) && !H.state.showStart;
const is = (type) => has() && typeOf(H.activeDoc()) === type;

function commandTable(C) {
  return {
    'app.search': C('cmd.app.search', 'commandSearch', () => palette.openSearch(), { key: 'Alt+Q' }),
    'app.keys': C('cmd.app.keys', 'keysEdit', () => customize.openKeys()),
    'app.bar': C('cmd.app.bar', 'barEdit', () => customize.openBar()),
    // files
    'app.convert': C('cmd.app.convert', 'convertKind', () => convert.convertDocument(), { enabled: has }),
    'app.batchConvert': C('cmd.app.batchConvert', 'batchConvert', () => convert.batchConvert()),
    'app.batchPrint': C('cmd.app.batchPrint', 'batchPrint', () => convert.batchPrint()),
    'app.repair': C('cmd.app.repair', 'repairFile', () => repair.repairFile()),
    'app.saveTemplate': C('cmd.app.saveTemplate', 'templateSave', () => start.saveTemplate(), { enabled: has }),
    'app.openFolder': C('cmd.app.openFolder', 'folderAdd', () => start.addFolder()),
    'app.markFinal': C('cmd.app.markFinal', 'markFinal', () => protect.toggleFinal(), { enabled: () => has() && !is('pdf'), checked: () => protect.isFinal(H.activeDoc()) }),
    'app.password': C('cmd.app.password', 'slideLock', () => protect.password(), { enabled: () => is('slide'), checked: () => is('slide') && Boolean(H.activeDoc().password) }),
    // the document as a whole
    'app.compare': C('cmd.app.compare', 'compareFiles', () => compare.compareFiles(), { enabled: has }),
    'app.translate': C('cmd.app.translate', 'translateDoc', () => translate.translateDocument(), { enabled: has, checked: () => translate.translating() }),
    // pictures from outside, the clipboard
    'app.screenshot': C('cmd.app.screenshot', 'screenshot', () => capture.screenshot()),
    'app.camera': C('cmd.app.camera', 'cameraInsert', () => capture.camera()),
    'app.scan': C('cmd.app.scan', 'scanner', () => capture.scan()),
    'app.clipboard': C('cmd.app.clipboard', 'clipHistory', () => clips.open(), { key: 'Ctrl+Shift+H', enabled: has }),
    // tabs and windows
    'app.closeOthers': C('cmd.app.closeOthers', 'tabsCloseOthers', () => tabs.closeOthers(), { enabled: () => has() && H.state.docs.length > 1 }),
    'app.closeRight': C('cmd.app.closeRight', 'tabsCloseRight', () => tabs.closeRight(), { enabled: () => has() && H.state.docs.indexOf(H.activeDoc()) < H.state.docs.length - 1 }),
    'app.reveal': C('cmd.app.reveal', 'fileReveal', () => tabs.reveal(), { enabled: () => has() && tabs.onDisk() }),
    'app.copyPath': C('cmd.app.copyPath', 'pathCopy', () => tabs.copyPath(), { enabled: () => has() && tabs.onDisk() }),
    'app.newWindow': C('cmd.app.newWindow', 'windowNew', () => tabs.newWindow()),
    'app.tabToWindow': C('cmd.app.tabToWindow', 'tabToWindow', () => tabs.newWindow(H.activeDoc()), { enabled: () => has() && tabs.onDisk() }),
    ...arrange.commandTable(C),
    // the keyboard's way round, updates
    'app.nextRegion': C('cmd.app.nextRegion', 'regionNext', () => a11y.nextRegion(1), { key: 'F6' }),
    'app.prevRegion': C('cmd.app.prevRegion', 'regionPrev', () => a11y.nextRegion(-1), { key: 'Shift+F6' }),
    'app.checkUpdate': C('cmd.app.checkUpdate', 'updateCheck', () => update.check()),
  };
}

const after = (list, id, items) => { const at = list.findIndex((i) => i?.id === id); list.splice(at < 0 ? list.length : at + 1, 0, ...items); };
const inside = (list, glyph) => list.find((i) => i?.icon === glyph && i.items);

/** The menus of the editor in front, with what the suite adds to them. */
export function menus(all) {
  const m = H.menuItems;
  const more = { label: t('submenu.moreFile'), icon: 'fileTools', items: m(['app.convert', 'app.batchConvert', 'app.batchPrint', 'sep', 'app.repair', 'recoverDocs', 'sep', 'app.saveTemplate', 'app.openFolder', 'sep', 'app.reveal', 'app.copyPath']) };
  const guard = { label: t('submenu.final'), icon: 'markFinal', items: m(['app.markFinal', 'app.password']) };
  after(all.file, 'saveAll', [more, guard]);
  const close = inside(all.file, 'close');
  if (close) after(close.items, 'closeAll', m(['app.closeOthers', 'app.closeRight']));
  after(all.file, 'open', m(['app.newWindow']));
  if (all.edit) all.edit.push('sep', ...m(['app.clipboard']));
  if (all.insert) all.insert.push('sep', { label: t('submenu.capture'), icon: 'cameraInsert', items: m(['app.screenshot', 'app.camera', 'app.scan']) });
  else all.tools.push(...m(['app.screenshot', 'app.camera', 'app.scan']));
  all.tools.push('sep', ...m(['app.compare', 'app.translate']), 'sep', ...m(['app.search', 'app.keys', 'app.bar']));
  if (!all.edit) all.tools.push(...m(['app.clipboard']));
  arrange.addToMenus(all);
  if (all.view) all.view.push('sep', ...m(['app.nextRegion', 'app.prevRegion']));
  after(all.help, 'shortcuts', m(['app.keys', 'app.checkUpdate']));
  return all;
}

/** The tiles the start page's first card gets. */
export const startTiles = () => [
  ['command', 'batchConvert', t('cmd.app.batchConvert').replace('…', ''), t('start.tipBatchConvert'), { value: 'app.batchConvert' }],
  ['command', 'batchPrint', t('cmd.app.batchPrint').replace('…', ''), t('start.tipBatchPrint'), { value: 'app.batchPrint' }],
  ['command', 'repairFile', t('cmd.app.repair').replace('…', ''), t('start.tipRepair'), { value: 'app.repair' }],
  ['command', 'keysEdit', t('cmd.app.keys').replace('…', ''), t('start.tipKeys'), { value: 'app.keys' }],
  ['command', 'commandSearch', t('cmd.app.search').replace('…', ''), t('start.tipSearchCommands'), { value: 'app.search' }],
];

/** A click on the start page. → true when it was the suite's */
export async function startAction(name, value) {
  if (name === 'command') { H.run(value); return true; }
  const type = { new: 'word', 'new-sheet': 'sheet', 'new-slide': 'slide', 'new-diagram': 'diagram', 'new-markdown': 'markdown', 'new-latex': 'latex' }[name];
  if (type) return Boolean(await start.usual(type));
  return start.action(name, value);
}

/** New document commands start from the user's own template when there is one. */
function wrapNew() {
  for (const [ids, type] of [[['new', 'newWord'], 'word'], [['newSheet'], 'sheet'], [['newSlide'], 'slide'], [['newDiagram'], 'diagram'], [['newMarkdown'], 'markdown'], [['newLatex'], 'latex']]) {
    for (const id of ids) {
      const command = H.commands[id];
      if (!command) continue;
      const run = command.run;
      command.run = async (anchor) => (await start.usual(type)) ?? run(anchor);
    }
  }
}

export function initSuite(C) {
  Object.assign(H.commands, commandTable(C));
  H.commands.recoverDocs.run = () => session.recover().then((opened) => { session.recoverCount().then(start.setRecoverable); return opened; });
  wrapNew();
  customize.learnPlaces();
  customize.applyShortcuts();
  customize.serve();
  clips.watch();
  tabs.watch();
  a11y.watch();
  narrow.watch();
  arrange.init();
  protect.guard();
  session.startKeeping();
  H.root.addEventListener('input', (event) => { if (event.target.matches?.('[data-start-search]')) start.filter(event.target.value); });
  start.loadTemplates().then(() => { if (H.state.showStart && start.ownTemplates().length) H.renderStartPage(); });
  session.recoverCount().then(start.setRecoverable).catch(() => {});
  webfiles.offline();
  return api;
}

/** Drawn with the chrome. */
export function render() { protect.bar(); arrange.apply(); }

/** A file was opened. */
export const opened = (doc, name, data) => protect.opened(doc, name, data);

export const { touched, forget, keepVersion, autoSave } = session;
export const { quickAccessHtml } = customize;
export { newPdf } from './newpdf.js';
export { start, tabs, protect, repair, webfiles, arrange };
export const refuses = (id) => protect.refuses(id);
export const api = { palette, customize, convert, compare, translate, capture, clips, repair, start, tabs, a11y, update, session, protect, webfiles, arrange, desktop };
