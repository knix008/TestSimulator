// Marked as final (a note to the reader, kept in the file as other programs keep it) and a password
// for a presentation's file. text documents and workbooks have their own password commands.
import { H, core, typeOf } from '../extras/host.js';
import { formDialog } from '../ui/dialog.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

/** The formats that can say "final". */
export const HOLDS_FINAL = new Set(['docx', 'docm', 'dotx', 'xlsx', 'xlsm', 'xlsb', 'xltx', 'pptx', 'pptm', 'potx', 'ppsx', 'ppsm', 'potm']);
export const isFinal = (doc) => Boolean(doc?.final);

export async function opened(doc, name, data) {
  if (!doc || !data || !HOLDS_FINAL.has(String(name).split('.').pop().toLowerCase())) return;
  doc.final = Boolean(await core('pkg.final', { data }).catch(() => false));
  if (doc.final) { doc.finalOpen = false; bar(); }
}

/** The bytes a core wrote, with the mark when the document has it. */
export async function stamp(doc, data, ext) {
  if (doc?.final === undefined || !HOLDS_FINAL.has(ext)) return data;
  return core('pkg.final', { data, final: Boolean(doc.final) });
}

const locked = () => { const doc = H.state.showStart ? null : H.activeDoc(); return doc?.final && !doc.finalOpen ? doc : null; };

export function bar() {
  const center = H.root?.querySelector('#center');
  if (!center) return;
  let el = center.querySelector('#final-bar');
  const doc = locked();
  H.root.classList.toggle('doc-final', Boolean(doc));
  for (const id of ['formatbar', 'right-panel']) {
    // (The assistant's tab changes nothing by itself: it stays usable.)
    const part = H.root.querySelector(`#${id}`);
    const off = Boolean(doc) && !(id === 'right-panel' && H.assistOpen?.());
    if (part && part.inert !== off) part.inert = off;
  }
  if (!doc) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'final-bar';
    el.setAttribute('role', 'status');
    center.querySelector('#message-bar').after(el);
  }
  const html = `${icon('markFinal')}<span class="grow">${escapeHtml(t('final.bar'))}</span><button type="button" class="small-button" data-final="edit" title="${escapeHtml(t('final.editTip'))}">${icon('edit')}<span>${escapeHtml(t('final.edit'))}</span></button>`;
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

export function editAnyway() { const doc = H.activeDoc(); if (doc) doc.finalOpen = true; bar(); H.renderToolbarState(); H.focusDoc(doc); }

export function toggleFinal() {
  const doc = H.activeDoc();
  if (!doc) return;
  H.flushTyping();
  doc.final = !doc.final;
  doc.finalOpen = false;
  if (doc.editor) doc.editor.dirty = true; else doc.savedSerial = -1;
  H.renderAll();
  H.notify('info', t(doc.final ? 'final.on' : 'final.off'));
}

// What still works in a document marked as final: everything that does not change it.
const READS = /^(app\.|share\.|cloud\.|collab\.(panel|versions)|ai\.(panel|settings|pdf)|macro\.(editor|security|reference)|sl\.(show|play|present)|pdf\.|dia\.(to[A-Z]|tool\.(pointer|pan|zoom)$|copyPicture|present|select|pagePrev|pageNext|fitHeight|zoomSelection|rulers|grid|guides|pageBreaks|connectionPoints|minimap|snapGrid|smartGuides|autoConnect))/;
const READ_IDS = new Set(['new', 'newWord', 'newSheet', 'newSlide', 'newPdf', 'newDiagram', 'newDiagramExample', 'newMenu', 'pasteNew', 'open', 'save', 'saveAs', 'saveAll', 'print', 'exportPdf', 'exportDocx', 'exportDoc', 'exportOdt', 'exportHwpx', 'exportHwp', 'exportRtf', 'exportHtml', 'exportMd', 'exportTxt', 'exportEpub', 'copy', 'selectAll', 'find', 'findNext', 'findPrev', 'findAdvanced', 'goToPage', 'goTo', 'zoomIn', 'zoomOut', 'zoom100', 'zoomDialog', 'fitWidth', 'fitPage', 'viewPrint', 'viewWeb', 'focusMode', 'showRuler', 'showMarks', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'theme', 'themeMenu', 'language', 'settings', 'about', 'userGuide', 'tutorial', 'shortcuts', 'home', 'exit', 'closeTab', 'closeAll', 'wordCount', 'docInfo', 'readAloud', 'checkAccessibility', 'splitView', 'sideBySide', 'recoverDocs']);
export const reads = (id) => READS.test(id) || READ_IDS.has(id);
/** A command that would change a document marked as final: says so instead of running. */
export function refuses(id) {
  if (!locked() || reads(id)) return false;
  H.notify('info', t('final.refused'));
  return true;
}

/** Typing, pasting and dropping into the document do nothing until "Edit anyway". */
export function guard() {
  const block = (event) => {
    if (!locked() || !event.target.closest?.('#doc-host')) return;
    if (event.type === 'keydown') {
      const typing = !event.ctrlKey && !event.metaKey && !event.altKey && (event.key.length === 1 || ['Enter', 'Backspace', 'Delete', 'Tab', 'F2'].includes(event.key));
      const changing = (event.ctrlKey || event.metaKey) && ['v', 'x', 'd', 'r', 'z', 'y'].includes(event.key.toLowerCase());
      if (!typing && !changing) return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const type of ['beforeinput', 'keydown', 'paste', 'cut', 'drop', 'dblclick']) document.addEventListener(type, block, true);
  document.addEventListener('click', (event) => { if (event.target.closest?.('[data-final="edit"]')) editAnyway(); });
}

/** File → Password (a presentation): the file is written locked from the next save on. */
export async function password(values = null) {
  const doc = H.activeDoc();
  if (!doc || typeOf(doc) !== 'slide') return false;
  const v = values ?? await formDialog({ title: t('cmd.app.password'), icon: 'slideLock', width: 480, note: t('password.note'), fields: [
    { id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '', autofocus: true },
    { id: 'again', label: t('encrypt.confirm'), icon: 'fileLock', type: 'password', value: '' },
  ] });
  if (!v) return false;
  if (v.password !== v.again) { H.notify('warning', t('encrypt.mismatch')); return false; }
  doc.password = v.password;
  doc.editor.dirty = true;
  H.renderAll();
  H.notify('success', t(v.password ? 'encrypt.set' : 'encrypt.removed'));
  return true;
}
