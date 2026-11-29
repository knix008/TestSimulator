// The open documents and their tabs: opening (files on the desktop with their encoding and line ending; files
// picked or dropped in the browser), new documents, saving (in the document's encoding, BOM and line ending, with
// optional backups, trimming and a final newline), reloading in another encoding, closing, change detection, the
// per-file memory (caret, bookmarks, language) and the session. Every tab keeps its own editor alive in the
// document stack, so switching tabs keeps scroll, folds and undo history.
import { call as core, fromBase64, toBase64 } from '../core/core.js';
import * as native from '../platform/native.js';
import { FILE_PREFS_KEY } from '../domain/settings.js';
import { t } from '../i18n.js';
import { createSourceEditor } from './source.js';
import { decryptBytes, encryptBytes, isEncrypted } from '../domain/crypto.js';

const loadJson = (key, fallback) => { try { return JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } };
const saveJson = (key, value) => { try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); } catch { /* full */ } };
export const baseName = (path) => String(path ?? '').split(/[\\/]/).pop() || String(path ?? '');
export const dirName = (path) => { const s = String(path ?? ''); const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')); return i > 0 ? s.slice(0, i) : ''; };
export const EOL_TEXT = { crlf: '\r\n', lf: '\n', cr: '\r' };

let tabSeq = 0;
let untitled = 0;

/**
 * app: { settings(), updateSettings(patch, o), notify(kind, text), showError(key, error, ctx), ask(params), withProgress(titleKey, name, task, o),
 *        stack() → the element the panes live in, structure() (tabs added/removed), activated(tab), changed(tab), cursor(tab),
 *        editorOptions(tab) → the source editor's callbacks (complete, hover, jump, contextMenu …), saved(tab), closed(tab), languages(),
 *        askPassword({ name, retry }) → the password or null, remoteWrite(doc, bytes), remoteRead(doc) → bytes, userLanguageFor(path) → id | null }
 */
export function createDocuments(app) {
  const tabs = [];
  let activeId = null;

  const active = () => tabs.find((x) => x.id === activeId) ?? null;
  const activeDoc = () => active()?.doc ?? null;
  const activeEditor = () => { const tab = active(); return tab?.kind === 'text' ? tab.editor : null; };

  // ───────── per-file memory

  const prefKey = (doc) => doc.path ?? (doc.webKey ? `web:${doc.webKey}` : null);
  function filePrefs(doc) { const key = prefKey(doc); return key ? loadJson(FILE_PREFS_KEY, {})[key] ?? {} : {}; }
  function setFilePrefs(doc, patch) {
    const key = prefKey(doc);
    if (!key) return;
    const all = loadJson(FILE_PREFS_KEY, {});
    all[key] = { ...(all[key] ?? {}), ...patch, at: Date.now() };
    const keys = Object.keys(all).sort((a, b) => (all[b].at ?? 0) - (all[a].at ?? 0));
    for (const k of keys.slice(400)) delete all[k];
    saveJson(FILE_PREFS_KEY, all);
  }
  function remember(tab) {
    if (tab?.kind !== 'text' || !app.settings().rememberCaret) return;
    const c = tab.editor.cursor();
    setFilePrefs(tab.doc, { caret: c.pos, bookmarks: tab.editor.bookmarks(), lang: tab.doc.langPinned ? tab.doc.lang : undefined });
  }

  // ───────── tabs

  function modifiedOf(tab) {
    const d = tab.editor.doc();
    const saved = tab.doc.savedDoc;
    if (d === saved) return false;
    if (!saved || d.length !== saved.length) return true;
    return !d.eq(saved);
  }

  function makePane(tab) {
    const pane = document.createElement('div');
    pane.className = 'doc-pane';
    pane.dataset.tab = tab.id;
    pane.hidden = true;
    pane.innerHTML = '<div class="doc-bar"></div><div class="doc-body"><div class="ed-host ed-main"></div></div>';
    app.stack().append(pane);
    tab.pane = pane;
    return pane;
  }

  function makeTextTab(doc, text, { activate = true, caret = null } = {}) {
    const tab = { id: `t${(tabSeq += 1)}`, kind: 'text', doc, editor: null, pane: null, split: false, hexMode: false, lastEditor: 'main' };
    makePane(tab);
    const prefs = filePrefs(doc);
    const options = app.editorOptions(tab);
    tab.editor = createSourceEditor(tab.pane.querySelector('.ed-main'), {
      ...options,
      text,
      lang: doc.lang,
      readonly: doc.readonly,
      settings: app.settings,
      eol: () => doc.eol,
      bookmarks: prefs.bookmarks ?? [],
      onChange: (view, u) => { const was = doc.modified; doc.modified = modifiedOf(tab); if (was !== doc.modified) app.structure(); app.changed(tab, u); },
      onCursor: () => app.cursor(tab),
      onFocus: (view) => { tab.lastEditor = view === tab.editor.view ? 'main' : 'twin'; app.focused?.(tab); },
    });
    doc.savedDoc = tab.editor.doc();
    doc.modified = false;
    tabs.push(tab);
    const pos = caret ?? (app.settings().rememberCaret && Number.isFinite(prefs.caret) ? prefs.caret : null);
    if (pos != null && pos <= tab.editor.length()) requestAnimationFrame(() => tab.editor.select(pos, pos, { center: true, focus: false }));
    if (activate) activate_(tab.id); else app.structure();
    return tab;
  }

  function activate_(id) {
    const before = active();
    if (before && before.id !== id) remember(before);
    activeId = id;
    for (const tab of tabs) if (tab.pane) tab.pane.hidden = tab.id !== id;
    const tab = active();
    tab?.editor?.measure();
    app.structure();
    app.activated(tab);
    if (tab?.kind === 'text') requestAnimationFrame(() => { if (active() === tab && !document.activeElement?.closest?.('input, textarea, select')) tab.editor.focus(); });
    return tab;
  }

  // ───────── opening

  const findOpen = (path) => tabs.find((x) => x.kind === 'text' && x.doc.path && samePath(x.doc.path, path));
  const samePath = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();

  async function languageFor(path, text) {
    const pinned = path ? filePrefs({ path }).lang : null;
    if (pinned) return { id: pinned, pinned: true };
    const user = app.userLanguageFor?.(path);
    if (user) return { id: user, pinned: false };
    const l = await core('detectLanguage', { path: path ?? '', text: text.slice(0, 400) }).catch(() => ({ id: 'plaintext' }));
    return { id: l.id, pinned: false };
  }

  function newDoc(fields) {
    return { id: `d${(tabSeq += 1)}`, name: '', path: null, handle: null, webKey: null, lang: 'plaintext', langPinned: false, encoding: app.settings().defaultEncoding, bom: app.settings().writeBom,
      eol: app.settings().defaultEol, readonly: false, modified: false, savedDoc: null, size: 0, mtime: 0, lossy: false, binary: false, bytes: null, untitled: false, remote: null, encrypted: null, ...fields };
  }

  /** A new, empty document (UltraEdit "New": in the default encoding and line ending). */
  async function newDocument({ lang = 'plaintext', text = '', name = null } = {}) {
    untitled += 1;
    const doc = newDoc({ name: name ?? `${t('file.untitled')}-${untitled}`, lang, untitled: true });
    return makeTextTab(doc, text);
  }

  /** A document from a text (samples, results, a decoded selection …), not tied to a file. */
  async function openText(text, name, { lang = null, readonly = false } = {}) {
    const l = lang ? { id: lang } : await languageFor(name, text);
    const doc = newDoc({ name, lang: l.id, untitled: true, readonly });
    return makeTextTab(doc, text);
  }

  /** An encrypted file (UltraEdit "Encrypt file"): asks the password until it fits; the plain bytes, or null. */
  async function decryptOpen(name, bytes) {
    for (let retry = false; ; retry = true) {
      const password = await app.askPassword({ name, retry });
      if (!password) return null;
      try { return { plain: await decryptBytes(bytes, password), password }; } catch (error) { if (error.code !== 'password') throw error; }
    }
  }

  /** The document's text as bytes in its encoding, BOM and line ending (and encrypted when it is). */
  async function encodeDoc(doc, text) {
    const r = await core('encode', { text: text.replace(/\n/g, EOL_TEXT[doc.eol] ?? '\n'), encoding: doc.encoding, bom: doc.bom });
    const plain = fromBase64(r.data);
    return doc.encrypted ? encryptBytes(plain, doc.encrypted.password) : plain;
  }

  /** A text document from bytes (decoded by the core): remote files, decrypted files. */
  async function openBytes(bytes, fields, { encrypted = null, activate = true } = {}) {
    const s = app.settings();
    const r = await core('decode', { data: toBase64(bytes), encoding: 'auto', fallback: s.fallbackEncoding });
    const l = await languageFor(fields.path ?? fields.name, r.text);
    const doc = newDoc({ ...fields, lang: l.id, langPinned: l.pinned, encoding: r.encoding, bom: r.bom, eol: ['crlf', 'lf', 'cr'].includes(r.lineEnding) ? r.lineEnding : s.defaultEol, size: bytes.length, lossy: r.lossy, encrypted });
    return makeTextTab(doc, r.text, { activate });
  }

  /** A file on an FTP / SFTP server (UltraEdit's remote files): saving writes it back to the server. */
  async function openRemote({ remote, name, bytes }) {
    const open = tabs.find((x) => x.doc.remote && x.doc.remote.url === remote.url);
    if (open) return activate_(open.id);
    let plain = bytes;
    let encrypted = null;
    if (isEncrypted(bytes)) {
      const d = await decryptOpen(name, bytes);
      if (!d) return null;
      plain = d.plain;
      encrypted = { password: d.password };
    }
    return openBytes(plain, { name, remote, webKey: remote.url }, { encrypted });
  }

  /** Opens a file on the desktop (an open one is brought to the front). `line`/`col` place the caret. */
  async function openPath(path, { readonly = false, encoding = null, line = null, col = 1, select = 0, activate = true } = {}) {
    const open = findOpen(path);
    if (open) {
      if (activate) activate_(open.id);
      if (line) open.editor.gotoLine(line, col, select);
      return open;
    }
    const s = app.settings();
    const r = await native.invoke('src_read', { path, encoding: encoding ?? (s.defaultEncoding === 'auto' ? 'auto' : 'auto'), fallback: s.fallbackEncoding });
    if (r.binary && r.data && isEncrypted(fromBase64(r.data))) {
      const d = await decryptOpen(baseName(path), fromBase64(r.data));
      if (!d) return null;
      const tab = await openBytes(d.plain, { name: baseName(path), path, mtime: r.mtime, readonly: readonly || r.readonly }, { encrypted: { password: d.password }, activate });
      if (line) requestAnimationFrame(() => tab.editor.gotoLine(line, col, select));
      return tab;
    }
    if (r.binary && r.data) {
      const choice = await app.ask({ kind: 'binary', icon: 'binary', title: t('open.binaryTitle'), message: t('open.binary', { name: baseName(path) }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'text', label: t('open.asText'), icon: 'editorText' }, { id: 'hex', label: t('open.asHex'), icon: 'hexCode', primary: true }] });
      if (choice === 'cancel') return null;
      if (choice === 'hex') return openBinary({ path, name: baseName(path), bytes: fromBase64(r.data), mtime: r.mtime, readonly: readonly || r.readonly });
    }
    const big = r.size > s.largeFileMb * 1048576;
    if (big && await app.ask({ kind: 'large', icon: 'warning', title: t('open.largeTitle'), message: t('open.large', { name: baseName(path), size: Math.round(r.size / 1048576) }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'open', label: t('action.open'), icon: 'folderOpen', primary: true }] }) !== 'open') return null;
    const l = await languageFor(path, r.text);
    const doc = newDoc({ name: baseName(path), path, lang: big ? 'plaintext' : l.id, langPinned: l.pinned, encoding: r.encoding, bom: r.bom, eol: r.lineEnding === 'crlf' || r.lineEnding === 'lf' || r.lineEnding === 'cr' ? r.lineEnding : r.lineEnding === 'mixed' ? 'crlf' : s.defaultEol,
      readonly: readonly || s.openReadonly || r.readonly, size: r.size, mtime: r.mtime, lossy: r.lossy, large: big });
    if (r.lineEnding === 'mixed') app.notify('warning', t('open.mixedEol', { name: doc.name }));
    if (r.lossy) app.notify('warning', t('open.lossy', { name: doc.name, encoding: r.encoding }));
    const tab = makeTextTab(doc, r.text, { activate });
    if (line) requestAnimationFrame(() => tab.editor.gotoLine(line, col, select));
    return tab;
  }

  /** Opens a file picked or dropped in the browser (decoded by the core). */
  async function openWebFile(file, handle = null) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const s = app.settings();
    if (isEncrypted(bytes)) {
      const d = await decryptOpen(file.name, bytes);
      if (!d) return null;
      return openBytes(d.plain, { name: file.name, handle, webKey: `${file.name}:${file.size}`, mtime: file.lastModified, webFile: true }, { encrypted: { password: d.password } });
    }
    const r = await core('decode', { data: toBase64(bytes), encoding: 'auto', fallback: s.fallbackEncoding });
    if (r.binary) {
      const choice = await app.ask({ kind: 'binary', icon: 'binary', title: t('open.binaryTitle'), message: t('open.binary', { name: file.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'text', label: t('open.asText'), icon: 'editorText' }, { id: 'hex', label: t('open.asHex'), icon: 'hexCode', primary: true }] });
      if (choice === 'cancel') return null;
      if (choice === 'hex') return openBinary({ name: file.name, bytes, handle, webKey: `${file.name}:${file.size}` });
    }
    const l = await languageFor(file.name, r.text);
    const doc = newDoc({ name: file.name, handle, webKey: `${file.name}:${file.size}`, lang: l.id, encoding: r.encoding, bom: r.bom, eol: ['crlf', 'lf', 'cr'].includes(r.lineEnding) ? r.lineEnding : s.defaultEol, size: bytes.length, mtime: file.lastModified, lossy: r.lossy, webFile: true });
    return makeTextTab(doc, r.text);
  }

  /** A binary file in the hex view only. */
  function openBinary({ path = null, name, bytes, mtime = 0, readonly = false, handle = null, webKey = null }) {
    const doc = newDoc({ name, path, handle, webKey, binary: true, bytes, size: bytes.length, mtime, readonly, lang: 'plaintext' });
    const tab = { id: `t${(tabSeq += 1)}`, kind: 'hex', doc, pane: null, hex: null };
    makePane(tab);
    tabs.push(tab);
    app.mountHex(tab);
    activate_(tab.id);
    return tab;
  }

  /** A compare tab (editor/compare.js draws it). */
  function openCompare(left, right, options = {}) {
    const doc = newDoc({ name: `${left.name} ↔ ${right.name}`, untitled: true, compare: true });
    const tab = { id: `t${(tabSeq += 1)}`, kind: 'compare', doc, pane: null, left, right, options };
    makePane(tab);
    tabs.push(tab);
    app.mountCompare(tab);
    activate_(tab.id);
    return tab;
  }

  /** A preview tab (HTML, Markdown) of a text tab. */
  function openPreview(source) {
    const existing = tabs.find((x) => x.kind === 'preview' && x.source === source);
    if (existing) return activate_(existing.id);
    const doc = newDoc({ name: `${t('preview.prefix')} ${source.doc.name}`, untitled: true });
    const tab = { id: `t${(tabSeq += 1)}`, kind: 'preview', doc, pane: null, source };
    makePane(tab);
    tabs.push(tab);
    app.mountPreview(tab);
    activate_(tab.id);
    return tab;
  }

  // ───────── saving

  /** The text as it goes to disk: trimmed, final newline, the document's line ending. */
  function outgoing(tab) {
    const s = app.settings();
    let text = tab.editor.text();
    if (s.trimOnSave) text = text.replace(/[ \t]+$/gm, '');
    if (s.finalNewline && text.length && !text.endsWith('\n')) text += '\n';
    if (text !== tab.editor.text()) tab.editor.setText(text, { userEvent: 'input.trim' });
    return text;
  }

  async function checkEncoding(tab, text) {
    const enc = tab.doc.encoding;
    if (/^utf-/.test(enc)) return true;
    const bad = await core('unmappable', { text: text.length > 4 << 20 ? text.slice(0, 4 << 20) : text, encoding: enc }).catch(() => []);
    if (!bad.length) return true;
    const choice = await app.ask({ kind: 'lossy', icon: 'warning', title: t('save.lossyTitle'), message: t('save.lossy', { encoding: enc, chars: bad.join(' ') }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'utf8', label: t('save.asUtf8'), icon: 'dialogSaveUtf8', primary: true }, { id: 'save', label: t('save.anyway'), icon: 'dialogSaveAnyway', danger: true }] });
    if (choice === 'utf8') { tab.doc.encoding = 'utf-8'; return true; }
    return choice === 'save';
  }

  async function save(tab = active(), { as = false } = {}) {
    if (!tab) return false;
    if (tab.kind === 'hex') return app.saveHex(tab, { as });
    if (tab.kind !== 'text') return false;
    const doc = tab.doc;
    const text = outgoing(tab);
    if (!(await checkEncoding(tab, text))) return false;
    try {
      if (doc.remote && !as) {
        const bytes = await encodeDoc(doc, text);
        await app.remoteWrite(doc, bytes);
        doc.size = bytes.length;
      } else if (native.isDesktop() && doc.encrypted) {
        let path = doc.path;
        if (!path || as) {
          path = await native.chooseSavePath(doc.path ?? doc.name, ['all']);
          if (!path) return false;
        }
        const bytes = await encodeDoc(doc, text);
        const r = await native.invoke('src_write_bytes', { path, data: toBase64(bytes), backup: app.settings().backupOnSave });
        Object.assign(doc, { path, name: baseName(path), size: r.size, mtime: r.mtime, untitled: false, remote: null });
      } else if (native.isDesktop()) {
        let path = doc.path;
        if (!path || as) {
          path = await native.chooseSavePath(doc.path ?? (app.settings().lastDirectory ? `${app.settings().lastDirectory}/${doc.name}` : doc.name), ['all', 'src', 'txt']);
          if (!path) return false;
        }
        // someone else changed the file since it was read: ask first
        if (path === doc.path && doc.mtime && app.settings().detectChanges) {
          const [st] = await native.invoke('src_stat', { paths: [path] }).catch(() => [null]);
          if (st?.exists && st.mtime && st.mtime > doc.mtime + 1000 && await app.ask({ kind: 'overwrite', icon: 'warning', title: t('save.changedTitle'), message: t('save.changed', { name: doc.name }), buttons: [{ id: 'cancel', label: t('common.cancel'), primary: true }, { id: 'save', label: t('save.overwrite'), icon: 'dialogOverwrite', danger: true }] }) !== 'save') return false;
        }
        const r = await native.invoke('src_write', { path, text, encoding: doc.encoding, bom: doc.bom, eol: doc.eol, backup: app.settings().backupOnSave });
        const renamed = path !== doc.path;
        Object.assign(doc, { path, name: baseName(path), size: r.size, mtime: r.mtime, untitled: false, remote: null });
        if (renamed && !doc.langPinned) { const l = await languageFor(path, text); if (l.id !== doc.lang) { doc.lang = l.id; tab.editor.setLanguage(l.id); } }
        app.updateSettings({ lastDirectory: dirName(path) }, { quiet: true });
      } else {
        const bytes = await encodeDoc(doc, text);
        const mime = doc.encrypted ? 'application/octet-stream' : 'text/plain';
        const saved = await native.saveFileWeb(new Blob([bytes], { type: mime }), { name: doc.name, handle: doc.handle, saveAs: as || !doc.handle, mime });
        if (!saved) return false;
        Object.assign(doc, { name: saved.name ?? doc.name, handle: saved.handle ?? doc.handle, size: bytes.length, untitled: false, webKey: doc.webKey ?? `${saved.name}:${bytes.length}`, remote: null });
      }
      doc.savedDoc = tab.editor.doc();
      doc.modified = false;
      tab.editor.markSaved();
      app.notify('success', t('notice.saved', { name: doc.name }));
      app.saved(tab);
      app.structure();
      return true;
    } catch (error) {
      app.showError('error.save', error, doc.path ?? doc.name);
      return false;
    }
  }

  async function saveAll() {
    for (const tab of tabs.filter((x) => (x.kind === 'text' || x.kind === 'hex') && x.doc.modified)) if (!(await save(tab))) return false;
    return true;
  }

  /** Reads the file again (in another encoding when given: UltraEdit "reload as"). */
  async function reload(tab = active(), { encoding = null, quiet = false } = {}) {
    if (tab?.kind !== 'text' || (!tab.doc.path && !tab.doc.remote)) return false;
    const doc = tab.doc;
    if (doc.remote || doc.encrypted) return reloadBytes(tab, { encoding, quiet });
    if (doc.modified && !quiet && await app.ask({ kind: 'reload', icon: 'warning', title: t('action.reload'), message: t('reload.discard', { name: doc.name }), buttons: [{ id: 'cancel', label: t('common.cancel'), primary: true }, { id: 'reload', label: t('action.reload'), icon: 'reload', danger: true }] }) !== 'reload') return false;
    const r = await native.invoke('src_read', { path: doc.path, encoding: encoding ?? 'auto', fallback: app.settings().fallbackEncoding });
    tab.editor.setText(r.text, { userEvent: 'input.reload' });
    Object.assign(doc, { encoding: r.encoding, bom: r.bom, eol: ['crlf', 'lf', 'cr'].includes(r.lineEnding) ? r.lineEnding : doc.eol, size: r.size, mtime: r.mtime, lossy: r.lossy });
    doc.savedDoc = tab.editor.doc();
    doc.modified = false;
    tab.editor.refreshEol();
    app.structure();
    app.changed(tab);
    if (!quiet) app.notify('success', t('reload.done', { name: doc.name, encoding: r.encoding }));
    return true;
  }

  /** Reads a remote or encrypted file again (the bytes come from the server or the disk, decrypted). */
  async function reloadBytes(tab, { encoding = null, quiet = false } = {}) {
    const doc = tab.doc;
    if (doc.modified && !quiet && await app.ask({ kind: 'reload', icon: 'warning', title: t('action.reload'), message: t('reload.discard', { name: doc.name }), buttons: [{ id: 'cancel', label: t('common.cancel'), primary: true }, { id: 'reload', label: t('action.reload'), icon: 'reload', danger: true }] }) !== 'reload') return false;
    let bytes = doc.remote ? await app.remoteRead(doc) : fromBase64(await native.readBase64File(doc.path));
    if (doc.encrypted) bytes = await decryptBytes(bytes, doc.encrypted.password);
    const r = await core('decode', { data: toBase64(bytes), encoding: encoding ?? 'auto', fallback: app.settings().fallbackEncoding });
    tab.editor.setText(r.text, { userEvent: 'input.reload' });
    Object.assign(doc, { encoding: r.encoding, bom: r.bom, eol: ['crlf', 'lf', 'cr'].includes(r.lineEnding) ? r.lineEnding : doc.eol, size: bytes.length, lossy: r.lossy });
    doc.savedDoc = tab.editor.doc();
    doc.modified = false;
    tab.editor.refreshEol();
    app.structure();
    app.changed(tab);
    if (!quiet) app.notify('success', t('reload.done', { name: doc.name, encoding: r.encoding }));
    return true;
  }

  /** The web: the bytes of a document read again in another encoding (kept from the open). */
  async function reinterpret(tab, encoding) {
    const doc = tab.doc;
    if (doc.path || doc.remote) return reload(tab, { encoding });
    // no file to read again: encode in the old encoding, decode in the new one
    const r = await core('encode', { text: tab.editor.text(), encoding: doc.encoding, bom: false });
    const d = await core('decode', { data: r.data, encoding, fallback: encoding });
    tab.editor.setText(d.text);
    doc.encoding = d.encoding;
    app.structure();
    return true;
  }

  // ───────── closing

  async function close(tab = active(), { force = false } = {}) {
    if (!tab) return true;
    if (!force && tab.doc.modified && (tab.kind === 'text' || tab.kind === 'hex')) {
      const choice = await app.ask({ kind: 'close', icon: 'dialogUnsaved', title: t('confirm.closeTitle'), message: t('confirm.closeUnsaved', { name: tab.doc.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'discard', label: t('confirm.discard'), icon: 'dialogDontSave', danger: true }, { id: 'save', label: t('action.save'), icon: 'save', primary: true }] });
      if (choice === 'cancel') return false;
      if (choice === 'save' && !(await save(tab))) return false;
    }
    remember(tab);
    const i = tabs.indexOf(tab);
    if (i < 0) return true;
    tabs.splice(i, 1);
    tab.editor?.destroy();
    tab.hex?.destroy?.();
    tab.merge?.destroy?.();
    tab.pane?.remove();
    app.closed(tab);
    if (activeId === tab.id) {
      const next = tabs[Math.min(i, tabs.length - 1)];
      activeId = null;
      if (next) activate_(next.id); else { app.structure(); app.activated(null); }
    } else app.structure();
    return true;
  }

  async function closeAll({ except = null } = {}) {
    for (const tab of [...tabs]) if (tab !== except && !(await close(tab))) return false;
    return true;
  }

  /** Files changed or removed on disk since they were read (desktop, on focus). */
  async function checkChanged() {
    if (!native.isDesktop() || !app.settings().detectChanges) return;
    const list = tabs.filter((x) => x.kind === 'text' && x.doc.path && x.doc.mtime);
    if (!list.length) return;
    const stats = await native.invoke('src_stat', { paths: list.map((x) => x.doc.path) }).catch(() => []);
    for (const [i, tab] of list.entries()) {
      const st = stats[i];
      if (!st || tab.checking) continue;
      if (!st.exists) { if (!tab.doc.missing) { tab.doc.missing = true; app.notify('warning', t('changed.removed', { name: tab.doc.name })); app.structure(); } continue; }
      tab.doc.missing = false;
      if (st.mtime > tab.doc.mtime + 1000) {
        tab.checking = true;
        const choice = tab.doc.modified
          ? await app.ask({ kind: 'changed', icon: 'dialogChanged', title: t('changed.title'), message: t('changed.modified', { name: tab.doc.name }), buttons: [{ id: 'keep', label: t('changed.keep'), primary: true }, { id: 'reload', label: t('action.reload'), icon: 'reload', danger: true }] })
          : await app.ask({ kind: 'changed', icon: 'dialogChanged', title: t('changed.title'), message: t('changed.clean', { name: tab.doc.name }), buttons: [{ id: 'keep', label: t('changed.keep') }, { id: 'reload', label: t('action.reload'), icon: 'reload', primary: true }] });
        if (choice === 'reload') await reload(tab, { quiet: true }); else tab.doc.mtime = st.mtime;
        tab.checking = false;
      }
    }
  }

  return {
    tabs,
    get activeId() { return activeId; },
    active, activeDoc, activeEditor, activate: activate_,
    newDocument, openText, openPath, openWebFile, openBinary, openCompare, openPreview, openRemote, openBytes, encodeDoc, decryptOpen,
    save, saveAll, reload, reinterpret, close, closeAll, checkChanged,
    filePrefs, setFilePrefs, remember, findOpen, modifiedOf, outgoing,
  };
}
