// Protect Presentation (File › Info): Encrypt with Password (.myspeech, AES-256-GCM — crypto.js),
// Password to Modify, Mark as Final, Always Open Read-Only, and the read-only mode they lead to
// (a banner with "Edit Anyway"; store.change refuses edits while store.readOnly).
//
// The open password is never stored in the document: it stays in memory (store.encryptPassword)
// and every .myspeech save of that document is encrypted with it.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import * as P from '../io/platform.js';
import { bundleToDoc } from '../io/document.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import { isEncrypted, encryptBytes, decryptBytes, hashPassword, verifyPassword } from './crypto.js';

let nextPassword = null;   // the password of the file being opened (attached on the 'doc' event)
let lastPassword = null;   // the password the last decryptIfNeeded accepted
export const lastAcceptedPassword = () => lastPassword;
let modifyUnlocked = false;

function passwordField(placeholder) {
  const inp = document.createElement('input');
  inp.type = 'password';
  inp.autocomplete = 'off';
  inp.placeholder = placeholder || '';
  inp.addEventListener('keydown', (e) => e.stopPropagation());
  return inp;
}
function form(rows, hint) {
  const wrap = document.createElement('div');
  wrap.className = 'dlg-form';
  for (const [label, ctl] of rows) {
    const row = document.createElement('div');
    row.className = 'dlg-row';
    row.innerHTML = `<label class="dlg-label">${escapeHtml(label)}</label><div class="dlg-ctl"></div>`;
    row.querySelector('.dlg-ctl').appendChild(ctl);
    wrap.appendChild(row);
  }
  const msg = document.createElement('div');
  msg.className = 'dlg-hint prot-msg';
  msg.innerHTML = hint ? `${icon('info')} ${escapeHtml(hint)}` : '';
  wrap.appendChild(msg);
  wrap.msg = (text, bad = true) => { msg.innerHTML = `${icon(bad ? 'warning' : 'info')} ${escapeHtml(text)}`; msg.classList.toggle('bad', bad); };
  return wrap;
}

/** Asks for the password of an encrypted file until it opens; plain bytes, or null when cancelled. */
export async function decryptIfNeeded(bytes, name = '', { remember = true } = {}) {
  if (!isEncrypted(bytes)) return bytes;
  const pw = passwordField();
  pw.className = 'prot-open-pw';
  const body = form([[t('prot.password'), pw]], t('prot.openHint', { name }));
  let plain = null;
  const ctx = openDialog({ id: 'prot-open', title: t('prot.openTitle'), icon: 'lock', size: 'm', body, focus: 'input', closeValue: null, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, icon: 'unlock', action: async () => {
      try { plain = await decryptBytes(bytes, pw.value); if (remember) nextPassword = pw.value; lastPassword = pw.value; return true; } catch (e) { body.msg(e.code === 'badPassword' ? t('prot.wrong') : String(e.message || e)); pw.select(); return false; }
    } },
  ] });
  const ok = await ctx.result;
  return ok ? plain : null;
}

/** files.js openPath fallback: an encrypted .myspeech (Rust cannot read it). true = handled. */
export async function openEncryptedPath(path) {
  let bytes;
  try { bytes = await P.readFile(path); } catch { return false; }
  if (!isEncrypted(bytes)) return false;
  const plain = await decryptIfNeeded(bytes, path.split(/[\\/]/).pop());
  if (!plain) return true;
  const { doc, media } = bundleToDoc(await P.unpackBytes(plain));
  for (const m of media.values()) m.url = URL.createObjectURL(new Blob([m.data], { type: m.mime }));
  if (!doc.title) doc.title = path.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  await (await import('../io/files.js')).loadIntoTab(doc, { origin: 'file', path, format: 'myspeech', media });
  settings.addRecent({ path, name: path.split(/[\\/]/).pop() });
  return true;
}

/** files.js writeTo: a .myspeech save of an encrypted document. */
export async function saveEncrypted(target, bundle) {
  const bytes = await encryptBytes(await P.packBundle(bundle), store.encryptPassword);
  return P.writeFile(target, bytes, 'application/x-myspeech');
}

// ── commands ──
export function encryptDialog() {
  if (!store.doc) return;
  const a = passwordField(), b = passwordField();
  a.className = 'prot-pw1'; b.className = 'prot-pw2';
  const body = form([[t('prot.password'), a], [t('prot.confirm'), b]], t('prot.encryptHint'));
  openDialog({ id: 'prot-encrypt', title: t('prot.encryptTitle'), icon: 'lock', size: 'm', body, buttons: [
    ...(store.encryptPassword ? [{ label: t('prot.removePw'), icon: 'unlock', left: true, action: () => { store.encryptPassword = null; store.setDirty(true); toast(t('prot.encryptOff')); updateBanner(); return true; } }] : []),
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      if (!a.value) { body.msg(t('prot.empty')); return false; }
      if (a.value !== b.value) { body.msg(t('prot.mismatch')); b.select(); return false; }
      store.encryptPassword = a.value;
      store.setDirty(true);
      toast(t('prot.encryptOn'), { kind: 'ok' });
      updateBanner();
      return true;
    } },
  ] });
}

export function modifyPasswordDialog() {
  if (!store.doc) return;
  const a = passwordField(), b = passwordField();
  a.className = 'prot-mpw1'; b.className = 'prot-mpw2';
  const body = form([[t('prot.modifyPw'), a], [t('prot.confirm'), b]], t('prot.modifyHint'));
  openDialog({ id: 'prot-modify', title: t('prot.modifyTitle'), icon: 'lock', size: 'm', body, buttons: [
    ...(store.doc.protection?.modify ? [{ label: t('prot.removePw'), icon: 'unlock', left: true, action: () => { store.change(t('prot.modifyTitle'), (d) => { d.protection.modify = null; }); toast(t('prot.modifyOff')); return true; } }] : []),
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: async () => {
      if (!a.value) { body.msg(t('prot.empty')); return false; }
      if (a.value !== b.value) { body.msg(t('prot.mismatch')); return false; }
      const rec = await hashPassword(a.value);
      store.change(t('prot.modifyTitle'), (d) => { d.protection.modify = rec; });
      modifyUnlocked = true;
      toast(t('prot.modifyOn'), { kind: 'ok' });
      return true;
    } },
  ] });
}

export function toggleFinal() {
  if (!store.doc) return;
  if (store.doc.protection?.final) { editAnyway(); return; }
  store.change(t('prot.final'), (d) => { d.protection.final = true; });
  setReadOnly(true, 'final');
  toast(t('prot.finalOn'), { kind: 'ok' });
}
export function toggleAlwaysReadOnly() {
  if (!store.doc) return;
  const on = !store.doc.protection?.readOnlyRecommended;
  store.change(t('prot.alwaysRo'), (d) => { d.protection.readOnlyRecommended = on; }, { force: true });
  toast(on ? t('prot.alwaysRoOn') : t('prot.alwaysRoOff'), { kind: 'ok' });
}
export const isFinal = () => !!store.doc?.protection?.final;
export const isAlwaysReadOnly = () => !!store.doc?.protection?.readOnlyRecommended;
export const isEncryptedDoc = () => !!store.encryptPassword;

// ── read-only mode ──
let reason = null;
export function setReadOnly(on, why = null) {
  store.readOnly = !!on;
  reason = on ? why : null;
  store.protReason = reason;
  document.body.classList.toggle('doc-readonly', !!on);
  updateBanner();
  store.emit('readOnly', !!on);
}
export function editAnyway() {
  if (reason === 'modify') { askModifyPassword(); return; }
  const wasFinal = isFinal();
  setReadOnly(false);
  if (wasFinal) store.change(t('prot.final'), (d) => { d.protection.final = false; });
}

function updateBanner() {
  let bar = document.querySelector('#prot-banner');
  const center = document.querySelector('#center');
  const show = store.doc && (store.readOnly || store.encryptPassword);
  if (!show) { bar?.remove(); return; }
  if (!bar && center) {
    bar = document.createElement('div');
    bar.id = 'prot-banner';
    // under the document tabs bar when there is one
    const tabs = center.querySelector(':scope > #doc-tabs-bar');
    if (tabs) tabs.after(bar); else center.prepend(bar);
  }
  if (!bar) return;
  if (!store.readOnly) {
    bar.className = 'prot-banner enc';
    bar.innerHTML = `${icon('lock')}<span>${escapeHtml(t('prot.bannerEncrypted'))}</span>`;
    return;
  }
  const text = reason === 'final' ? t('prot.bannerFinal') : reason === 'modify' ? t('prot.bannerModify') : t('prot.bannerReadOnly');
  bar.className = `prot-banner ${reason || ''}`;
  bar.innerHTML = `${icon(reason === 'final' ? 'check' : 'lock')}<b>${escapeHtml(reason === 'final' ? t('prot.final') : t('prot.readOnly'))}</b><span>${escapeHtml(text)}</span>`;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'ibtn primary prot-edit-anyway';
  b.innerHTML = `${icon(reason === 'modify' ? 'unlock' : 'pen')}<span>${escapeHtml(reason === 'modify' ? t('prot.enterPw') : t('prot.editAnyway'))}</span>`;
  b.addEventListener('click', () => editAnyway());
  bar.appendChild(b);
}

/** Opening a document with a password to modify: the password, or read-only. */
async function askModifyPassword() {
  const pw = passwordField();
  pw.className = 'prot-modify-pw';
  const body = form([[t('prot.password'), pw]], t('prot.modifyAsk', { name: store.doc?.title || t('untitled') }));
  const ctx = openDialog({ id: 'prot-ask-modify', title: t('prot.modifyTitle'), icon: 'lock', size: 'm', body, closeValue: 'ro', buttons: [
    { label: t('prot.openReadOnly'), icon: 'eye', left: true, value: 'ro' },
    { label: t('btn.ok'), primary: true, icon: 'unlock', action: async () => {
      if (await verifyPassword(pw.value, store.doc.protection.modify)) return 'ok';
      body.msg(t('prot.wrong')); pw.select(); return false;
    } },
  ] });
  const r = await ctx.result;
  if (r === 'ok') { modifyUnlocked = true; setReadOnly(false); } else setReadOnly(true, 'modify');
}

function onDoc() {
  // an empty tab slot (a new tab before its document is loaded): nothing to set up yet
  if (!store.doc) { setReadOnly(false); return; }
  // store fields follow the document between tabs: a tab coming back keeps its state
  if (store.doc && store.protKey === store.recoveryId) { setReadOnly(store.readOnly, store.protReason); return; }
  store.protKey = store.recoveryId;
  store.encryptPassword = nextPassword;
  nextPassword = null;
  modifyUnlocked = false;
  const p = store.doc.protection || {};
  if (p.final) setReadOnly(true, 'final');
  else if (p.readOnlyRecommended) setReadOnly(true, 'recommended');
  else setReadOnly(false);
  if (p.modify && !p.final) { setReadOnly(true, 'modify'); setTimeout(askModifyPassword, 50); }
}

let lastToast = 0;
export function initProtect() {
  store.on('doc', onDoc);
  store.on('readOnlyBlocked', () => {
    if (Date.now() - lastToast > 1500) { toast(t('prot.blocked')); lastToast = Date.now(); }
    document.querySelector('#prot-banner')?.classList.add('flash');
    setTimeout(() => document.querySelector('#prot-banner')?.classList.remove('flash'), 700);
    store.emit('slide');
  });
  // read-only: objects cannot be picked up, typed into or dragged (comment markers stay clickable)
  const stage = document.querySelector('#canvas-scroll');
  const guard = (e) => { if (store.readOnly && !e.target.closest?.('.comment-pin')) { e.stopPropagation(); if (e.type !== 'pointerdown') e.preventDefault(); } };
  for (const ev of ['pointerdown', 'dblclick', 'drop']) stage?.addEventListener(ev, guard, true);
}
