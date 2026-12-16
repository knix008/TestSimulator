// Documents written together: the list (one's own, those others share) and the page a document is
// written on. The text itself is the editor's (docs/editor.js), its way to the server and back is
// docs/sync.js; this is everything around them: the toolbar, who else is here, sharing, versions,
// taking it away as a file or on paper. The open document stays as it is while another page is shown.
import { getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { isMobile } from './platform/api.js';
import { escapeHtml as h } from './ui/dom.js';
import { confirmPopup, openPopup, showMenu } from './ui/popups.js';
import { field, footButtons, promptPopup, select } from './dialogs.js';
import { saveBlob, saveText } from './meet/recorder.js';
import { colorOfPerson, DocEditor } from './docs/editor.js';
import { DocSync } from './docs/sync.js';
import { insert, textOf } from './docs/delta.js';
import { docHtml, toHtml, toMarkdown } from './docs/doctext.js';

const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
const tool = (act, glyph, label, { value = '', cls = '', key = '' } = {}) => `<button class="icon-button ${cls}" data-doc="${act}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(label)}${key ? ` (${key})` : ''}" aria-label="${h(label)}">${icon(glyph)}</button>`;
const button = (act, glyph, label, { value = '', cls = '' } = {}) => `<button class="button small ${cls}" data-doc="${act}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(label)}" aria-label="${h(label)}">${icon(glyph)}<span>${h(label)}</span></button>`;

const TEXT_COLORS = ['', '#e5484d', '#d9822b', '#b58900', '#2e9e57', '#0a8fa8', '#3a6cf0', '#8e4ec6', '#c2298a', '#6b7280'];
const BACK_COLORS = ['', '#ffd6d6', '#ffe3c2', '#fff3a3', '#cdf2d8', '#c9eef5', '#d5e0ff', '#e8d9fb', '#fbd5ea', '#e3e6eb'];
const STYLES = [['text', 'textTool', 0], ['h1', 'headingTool', 1], ['h2', 'headingTool', 2], ['h3', 'headingTool', 3]];
const fileName = (title) => (title || t('doc.untitled')).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);

/** An address as a link takes it ('' when it is none). */
export function linkOf(text) {
  const s = text.trim();
  if (!s) return '';
  if (/^(https?:\/\/|mailto:)\S+$/i.test(s)) return s.slice(0, 2000);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return `mailto:${s}`;
  return /^[^\s/:]+\.[^\s]+$/.test(s) ? `https://${s}`.slice(0, 2000) : '';
}

export class DocsPage {
  constructor(app) {
    this.app = app;
    this.docs = null;
    this.filter = '';
    this.open = null;
    this.looks = {};
    this.el = document.createElement('div');
    this.el.className = 'page docs-page';
    this.el.dataset.page = 'docs';
    const fail = (e) => app.notify('error', app.errorText(e));
    // A button of the toolbar does not take the cursor out of the text.
    for (const name of ['pointerdown', 'mousedown']) this.el.addEventListener(name, (e) => { if (e.target.closest('.doc-tools button')) e.preventDefault(); });
    this.el.addEventListener('click', (e) => { const b = e.target.closest('[data-doc]'); if (b) this.act(b.dataset.doc, b.dataset.value ?? '', b).catch(fail); });
    this.el.addEventListener('input', (e) => { if (e.target.matches('[data-doc-search]')) { this.filter = e.target.value; this.drawList(); } });
    this.el.addEventListener('change', (e) => { if (e.target.matches('[data-doc-title]')) this.rename(this.open?.id, e.target.value).catch(fail); });
    this.el.addEventListener('keydown', (e) => {
      if (!e.target.matches('[data-doc-title]') || e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); this.open?.editor?.focus(); }
    });
  }

  get session() { return this.app.session; }
  get online() { return this.session.conn.state === 'open' && Boolean(this.session.team?.open); }
  get shown() { return this.el.isConnected; }

  /** Shows the page in its place (again: in the language of now, the document as it was left). */
  mount(host) {
    if (this.el.parentNode !== host) {
      host.replaceChildren(this.el);
      this.draw();
      if (!this.open) this.refresh();
    } else if (this.lang !== getLanguage()) this.draw();
  }

  draw() {
    this.lang = getLanguage();
    if (this.open) this.drawDoc(); else this.drawPage();
  }

  // ───────── the list

  async refresh() {
    if (this.online && this.session.docsOn) {
      try { this.docs = (await this.session.docAsk({ op: 'list' })).docs.sort((a, b) => b.at - a.at); this.failed = ''; } catch (e) { this.failed = this.app.errorText(e); }
    }
    this.drawList();
  }

  drawPage() {
    this.el.innerHTML = `<div class="page-head">${icon('docs')}<div class="page-title"><h2>${h(t('page.docs'))}</h2><p>${h(t('page.docs.desc'))}</p></div>${button('new', 'plus', t('doc.new'), { cls: 'primary' })}</div>
      <div class="page-scroll"><span class="search-box doc-search">${icon('search')}<input type="search" data-doc-search value="${h(this.filter)}" placeholder="${h(t('doc.search'))}" aria-label="${h(t('doc.search'))}" /></span><div class="page-cards" data-doc-list></div></div>`;
    this.drawList();
  }

  drawList() {
    const box = this.el.querySelector('[data-doc-list]');
    if (!box) return;
    const note = (glyph, text) => `<div class="row empty">${icon(glyph)}<span>${h(text)}</span></div>`;
    const s = this.session;
    this.el.querySelector('[data-doc="new"]').disabled = !this.online || !s.docsOn;
    if (!s.docsOn) { box.innerHTML = note('lock', t('error.doc.off')); return; }
    if (!this.docs || this.failed) { box.innerHTML = note(this.failed ? 'warning' : 'hourglass', this.failed || t(s.conn.state === 'open' ? 'doc.loading' : 'conn.off')); return; }
    const q = this.filter.trim().toLowerCase();
    const found = this.docs.filter((d) => !q || d.title.toLowerCase().includes(q) || d.by.toLowerCase().includes(q));
    const row = (d) => `<div class="doc-row" data-doc-row="${h(d.id)}">
      <button class="doc-open" data-doc="open" data-value="${h(d.id)}" title="${h(t('doc.open'))}">${icon('docs')}<span><b>${h(d.title || t('doc.untitled'))}</b><small class="muted">${d.mine ? '' : `${h(d.by)} · `}${h(when(d.at))}${d.changedBy ? ` · ${h(t('doc.changedBy', { name: d.changedBy }))}` : ''}</small></span></button>
      ${d.mine ? (d.shared ? `<span class="badge info">${icon(d.everyone ? 'globe' : 'users')}${h(t(d.everyone ? 'doc.everyoneShort' : 'doc.sharedShort'))}</span>` : '') : `<span class="badge">${icon(d.can === 'edit' ? 'edit' : 'eye')}${h(t(d.can === 'edit' ? 'doc.canEdit' : 'doc.canView'))}</span>`}
      ${d.mine ? `${tool('share', 'sharing', t('doc.share'), { value: d.id })}${tool('rename', 'rename', t('doc.rename'), { value: d.id })}${tool('delete', 'trash', t('action.delete'), { value: d.id, cls: 'danger' })}` : ''}</div>`;
    const card = (glyph, key, list, none) => `<section class="page-card"><h3>${icon(glyph)}<span>${h(t(key))}</span><span class="nav-count">${list.length}</span></h3>${list.map(row).join('') || note(q ? 'search' : glyph, t(q ? 'doc.noMatch' : none))}</section>`;
    box.innerHTML = card('user', 'doc.mine', found.filter((d) => d.mine), 'doc.noMine') + card('sharing', 'doc.ofOthers', found.filter((d) => !d.mine), 'doc.noOthers');
  }

  // ───────── the document

  openDoc(id) {
    if (this.open?.id === id) return;
    this.closeDoc();
    const o = { id, doc: this.docs?.find((d) => d.id === id) ?? { id, title: '', can: 'view' }, people: [] };
    o.sync = new DocSync(id, {
      send: (m) => this.session.send(m),
      changed: (delta, how) => o.editor.onChanged(delta, how),
      state: () => { this.drawState(); this.sayCursor(); },
    });
    o.editor = new DocEditor(o.sync, {
      label: t('doc.text'),
      onSelect: (looks) => { this.looks = looks; this.drawTools(); },
      onCursor: (from, to) => { o.cursor = [from, to]; this.sayCursor(); },
    });
    o.editor.askLink = () => this.askLink();
    o.editor.openLink = (url) => this.app.openUrl(url);
    o.editor.setWritable(false);
    this.open = o;
    this.looks = {};
    this.draw();
    if (this.online) o.sync.open();
  }

  closeDoc() {
    const o = this.open;
    if (!o) return;
    this.open = null;
    if (this.online) o.sync.close();
    o.editor.destroy();
  }

  /** Where the cursor is, said when the server has the text it stands in. */
  sayCursor() {
    const o = this.open;
    if (!o?.cursor || !o.sync.saved) return;
    const [from, to] = o.cursor;
    o.cursor = null;
    this.session.send({ t: 'doc', op: 'cursor', id: o.id, from, to, rev: o.sync.rev });
  }

  drawDoc() {
    const { doc, editor } = this.open;
    const T = (act, glyph, key, extra) => tool(act, glyph, t(key), extra);
    this.el.innerHTML = `<div class="page-head doc-head">${T('back', 'chevronLeft', 'doc.back')}
        <input type="text" class="doc-title" data-doc-title maxlength="120" value="${h(doc.title)}" placeholder="${h(t('doc.untitled'))}" aria-label="${h(t('doc.title'))}" ${doc.can === 'edit' ? '' : 'readonly'} />
        <span class="doc-state" data-doc-state role="status"></span><span class="doc-people" data-doc-people></span>
        ${doc.mine ? button('share', 'sharing', t('doc.share'), { value: doc.id }) : ''}${button('versions', 'history', t('doc.versions'))}${T('more', 'more', 'doc.more')}</div>
      <div class="doc-tools" data-doc-tools role="toolbar" aria-label="${h(t('doc.tools'))}">
        <span class="doc-group">${T('undo', 'undo', 'doc.undo', { key: 'Ctrl+Z' })}${T('redo', 'redo', 'doc.redo', { key: 'Ctrl+Y' })}</span>
        <span class="doc-group"><button class="button small doc-style" data-doc="style" title="${h(t('doc.style'))}" aria-label="${h(t('doc.style'))}" aria-haspopup="menu">${icon('textTool')}<span data-doc-style></span>${icon('caretDown')}</button></span>
        <span class="doc-group">${T('f:b', 'bold', 'doc.bold', { key: 'Ctrl+B' })}${T('f:i', 'italic', 'doc.italic', { key: 'Ctrl+I' })}${T('f:u', 'underline', 'doc.underline', { key: 'Ctrl+U' })}${T('f:s', 'strike', 'doc.strike')}${T('f:c', 'codeTool', 'doc.code')}${T('fg', 'textColor', 'doc.textColor')}${T('bg', 'fillColor', 'doc.backColor')}${T('link', 'hyperlink', 'doc.link', { key: 'Ctrl+K' })}</span>
        <span class="doc-group">${T('f:list', 'listTool', 'doc.bullets', { value: 'bullet' })}${T('f:list', 'listNumber', 'doc.numbers', { value: 'number' })}${T('f:list', 'listCheck', 'doc.checks', { value: 'check' })}${T('f:quote', 'quoteTool', 'doc.quote')}${T('f:pre', 'codeBlock', 'doc.codeBlock')}${T('outdent', 'indentLess', 'doc.outdent', { key: 'Shift+Tab' })}${T('indent', 'indentMore', 'doc.indent', { key: 'Tab' })}</span>
        <span class="doc-group">${T('f:align', 'textAlignLeft', 'doc.left')}${T('f:align', 'textAlignCenter', 'doc.center', { value: 'center' })}${T('f:align', 'textAlignRight', 'doc.right', { value: 'right' })}</span>
        <span class="doc-group">${T('f:clear', 'clearFormat', 'doc.clear')}</span></div>
      <div class="doc-scroll"></div>`;
    const pane = this.el.querySelector('.doc-scroll');
    pane.append(editor.host);
    const o = this.open;
    pane.scrollTop = o.scroll ?? 0;
    pane.addEventListener('scroll', () => { if (pane.isConnected) o.scroll = pane.scrollTop; });
    // The blank space under the text belongs to it.
    pane.addEventListener('mousedown', (e) => { if ((e.target === pane || e.target === editor.host) && editor.writable) { e.preventDefault(); editor.sel = [editor.end, editor.end]; editor.focus(); } });
    this.drawState();
    this.drawTools();
    this.drawPeople();
    editor.drawCursors();
  }

  drawState() {
    const box = this.el.querySelector('[data-doc-state]');
    const o = this.open;
    if (!box || !o) return;
    const now = !o.sync.ready ? 'loading' : !o.sync.online ? 'offline' : o.sync.saved ? 'saved' : 'saving';
    const may = o.sync.ready && o.doc.can === 'edit';
    if (o.editor.writable !== may || o.editor.text.contentEditable !== String(may)) o.editor.setWritable(may);
    for (const b of this.el.querySelectorAll('[data-doc-tools] button')) {
      const stack = { undo: o.sync.undos, redo: o.sync.redos }[b.dataset.doc];
      b.disabled = !may || stack?.length === 0;
    }
    const text = t(now === 'saved' && !may ? 'doc.viewOnly' : `doc.state.${now}`);
    if (box.title === text) return;
    box.dataset.state = now;
    box.title = text;
    box.innerHTML = `${icon({ loading: 'hourglass', offline: 'unlink', saved: may ? 'check' : 'eye', saving: 'refresh' }[now])}<span>${h(text)}</span>`;
  }

  drawTools() {
    const bar = this.el.querySelector('[data-doc-tools]');
    if (!bar || !this.open) return;
    const a = this.looks;
    const on = { 'f:b': a.b, 'f:i': a.i, 'f:u': a.u, 'f:s': a.s, 'f:c': a.c, 'f:quote': a.quote, 'f:pre': a.pre, link: a.link, fg: a.fg, bg: a.bg };
    for (const b of bar.querySelectorAll('[data-doc]')) {
      const act = b.dataset.doc;
      const v = b.dataset.value ?? '';
      if (!(act in on) && act !== 'f:list' && act !== 'f:align') continue;
      const is = act === 'f:list' ? (a.list === 'checked' ? 'check' : a.list) === v : act === 'f:align' ? (a.align ?? '') === v : Boolean(on[act]);
      b.classList.toggle('active', is);
      b.setAttribute('aria-pressed', String(is));
    }
    for (const k of ['fg', 'bg']) bar.querySelector(`[data-doc="${k}"]`).style.setProperty('--mark', a[k] ?? 'transparent');
    bar.querySelector('[data-doc-style]').textContent = t(`doc.style.${a.h ? `h${a.h}` : 'text'}`);
  }

  drawPeople() {
    const box = this.el.querySelector('[data-doc-people]');
    if (!box || !this.open) return;
    const others = this.open.people.filter((p) => p.id !== this.session.welcome?.id);
    box.innerHTML = others.slice(0, 5).map((p) => `<span class="doc-person" style="background:${colorOfPerson(p.id)}" title="${h(t('doc.here', { name: p.name }))}">${h([...p.name][0] ?? '?')}</span>`).join('') + (others.length > 5 ? `<span class="doc-person more">+${others.length - 5}</span>` : '');
  }

  // ───────── what the server says

  onMessage(msg) {
    const o = this.open;
    if (msg.op === 'changed') {
      clearTimeout(this.again);
      if (!o && this.shown) this.again = setTimeout(() => this.refresh(), 150);
      return;
    }
    if (msg.op === 'invited') { this.invited(msg); return; }
    if (msg.op === 'error') {
      // Not open for the server (any more): opened again. Not to be had: back to the list.
      if (o && msg.code === 'doc.notOpen') { o.sync.open(); return; }
      this.app.notify('error', this.app.errorText(msg.code));
      if (o && !o.sync.online) this.leave();
      return;
    }
    if (!o || msg.id !== o.id) return;
    const later = (fn) => o.editor.receive((m) => { if (this.open === o) fn(m); }, msg);
    switch (msg.op) {
      case 'opened': later((m) => this.opened(o, m)); break;
      case 'edit': later((m) => o.sync.onEdit(m)); break;
      case 'rejected':
        later((m) => o.sync.onRejected(m));
        this.app.notify('warn', this.app.errorText(msg.error));
        break;
      case 'cursor': later((m) => o.editor.setOther(m.who, m.name, m.at.map((p) => o.sync.here(p)))); break;
      case 'people': later((m) => this.people(o, m.people)); break;
      case 'renamed': {
        o.doc.title = msg.title;
        const input = this.el.querySelector('[data-doc-title]');
        if (input && document.activeElement !== input) input.value = msg.title;
        break;
      }
      case 'access': {
        const was = o.doc;
        o.doc = msg.doc;
        if (was.can !== msg.doc.can) later(() => this.drawDoc());
        break;
      }
      case 'closed': this.app.notify('warn', this.app.errorText(msg.reason)); this.leave(); break;
      default: break;
    }
  }

  opened(o, msg) {
    const first = !o.sync.ready;
    const was = o.doc.can;
    o.doc = msg.doc;
    o.sync.onOpened(msg);
    this.people(o, msg.people);
    if (first || was !== msg.doc.can) this.drawDoc(); else this.drawState();
    if (first && this.shown && msg.doc.can === 'edit') o.editor.focus();
  }

  people(o, people) {
    const me = this.session.welcome?.id;
    o.people = people;
    const here = new Set(people.map((p) => p.id));
    for (const id of [...o.editor.others.keys()]) if (!here.has(id) || id === me) o.editor.setOther(id);
    for (const p of people) if (p.id !== me && !o.editor.others.has(p.id)) o.editor.setOther(p.id, p.name, p.at.map((x) => o.sync.here(x)));
    this.drawPeople();
  }

  /** The connection went, or is back and team chat with it. */
  onConnection() {
    const o = this.open;
    if (!this.online) {
      if (o?.sync.online) o.sync.offline();
      if (!o) this.drawList();
    } else if (o) { if (!o.sync.online) o.sync.open(); } else if (this.shown) this.refresh();
  }

  async invited(msg) {
    const yes = await confirmPopup({ kind: 'doc-invite', title: t('doc.invitedTitle'), message: t('doc.invited', { name: msg.by, title: msg.title || t('doc.untitled') }), glyph: 'notes', ok: t('doc.open'), cancel: t('doc.later') });
    if (yes) { this.openDoc(msg.id); this.app.run('page:docs'); }
  }

  leave() {
    this.closeDoc();
    this.draw();
    if (this.shown) this.refresh();
  }

  // ───────── what is done here

  async act(act, value, el) {
    const o = this.open;
    const docOf = (id) => (o?.id === id ? o.doc : this.docs?.find((d) => d.id === id));
    if (act.startsWith('f:')) { o.editor.format(act.slice(2), value || null); return; }
    switch (act) {
      case 'new': {
        const { doc } = await this.session.docAsk({ op: 'create', title: '' });
        (this.docs ??= []).unshift(doc);
        this.openDoc(doc.id);
        break;
      }
      case 'open': this.openDoc(value); break;
      case 'back': this.leave(); break;
      case 'undo': case 'redo': o.editor.history(act); break;
      case 'indent': o.editor.format('indent', 1); break;
      case 'outdent': o.editor.format('indent', -1); break;
      case 'style': showMenu(STYLES.map(([id, glyph, n]) => ({ label: t(`doc.style.${id}`), glyph, checked: (this.looks.h ?? 0) === n, run: () => o.editor.format('h', n) })), el); break;
      case 'fg': case 'bg': this.colors(act, el); break;
      case 'link': await this.askLink(); break;
      case 'rename': {
        const title = await promptPopup({ title: t('doc.rename'), label: t('doc.title'), value: docOf(value).title, glyph: 'rename', max: 120 });
        if (title) { await this.rename(value, title); await this.refresh(); }
        break;
      }
      case 'delete': await this.remove(docOf(value)); break;
      case 'share': await this.share(docOf(value)); break;
      case 'versions': this.versions(); break;
      case 'more': this.more(el); break;
      default: break;
    }
  }

  async rename(id, title) { if (id) await this.session.docAsk({ op: 'rename', id, title: title.trim() }); }

  async remove(d) {
    if (!await confirmPopup({ title: t('doc.deleteTitle'), message: t('doc.deleteAsk', { title: d.title || t('doc.untitled') }), ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' })) return;
    await this.session.docAsk({ op: 'delete', id: d.id });
    if (this.open?.id === d.id) this.leave(); else await this.refresh();
  }

  colors(which, el) {
    const list = which === 'fg' ? TEXT_COLORS : BACK_COLORS;
    const { editor } = this.open;
    showMenu([{ grid: true, columns: 5, items: list.map((c) => ({ label: c || t('doc.noColor'), html: `<i class="doc-swatch ${c ? '' : 'none'}" style="background:${c || 'transparent'}"></i>`, run: () => editor.format(which, c || null) })) }], el, { className: 'doc-colors' });
  }

  async askLink() {
    const { editor } = this.open ?? {};
    if (!editor?.writable) return;
    const [from, to] = editor.range();
    const on = editor.linkAt(from);
    const words = from === to && !on;
    const popup = openPopup({
      kind: 'doc-link',
      title: t('doc.link'),
      glyph: 'hyperlink',
      width: 480,
      body: `<label class="prompt-field"><span>${h(t('doc.linkUrl'))}</span><input type="text" data-url maxlength="2000" value="${h(on?.link ?? '')}" placeholder="https://" spellcheck="false" /></label>
        ${words ? `<label class="prompt-field"><span>${h(t('doc.linkWords'))}</span><input type="text" data-words maxlength="300" /></label>` : ''}<p class="popup-error" data-error role="alert" hidden></p>`,
      foot: `${on ? `<button class="button danger" data-remove>${icon('unlink')}<span>${h(t('doc.linkRemove'))}</span></button>` : ''}${footButtons('action.cancel', 'action.ok')}`,
      onMount(el, p) {
        const done = () => {
          const url = linkOf(el.querySelector('[data-url]').value);
          const error = el.querySelector('[data-error]');
          if (!url) { error.textContent = t('doc.linkBad'); error.hidden = false; return; }
          p.close({ url, words: el.querySelector('[data-words]')?.value.trim() ?? '' });
        };
        el.querySelector('[data-ok]').addEventListener('click', done);
        el.querySelector('[data-remove]')?.addEventListener('click', () => p.close({ url: '', words: '' }));
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.matches('input')) { e.preventDefault(); done(); } });
      },
    });
    const answer = await popup.result;
    if (this.open?.editor !== editor) return;
    editor.focus();
    if (answer) editor.link(answer.url, answer.words);
  }

  async share(d) {
    const s = this.session;
    const people = [...(s.team?.users.values() ?? [])].filter((u) => u.key !== s.team.me).sort((a, b) => a.name.localeCompare(b.name));
    const levels = ['', 'view', 'edit'];
    const nameOf = (v) => t(`doc.level.${v || 'none'}`);
    const glyphOf = (v) => ({ view: 'eye', edit: 'edit' }[v] ?? 'lock');
    const popup = openPopup({
      kind: 'doc-share',
      title: t('doc.shareTitle', { title: d.title || t('doc.untitled') }),
      glyph: 'sharing',
      width: 560,
      body: `${field('globe', 'doc.everyone', select('data-everyone', d.everyone ?? '', levels, nameOf, glyphOf, t('doc.everyone')))}
        <span class="search-box compact doc-share-find">${icon('search')}<input type="search" data-find placeholder="${h(t('team.search'))}" aria-label="${h(t('team.search'))}" /></span>
        <div class="doc-share-list">${people.map((u) => `<div class="doc-share-row" data-name="${h(`${u.name} ${u.email ?? ''}`.toLowerCase())}"><span class="presence-dot ${h(u.presence)}"></span><span class="team-row-name">${h(u.name)}${u.email ? `<small class="muted">${h(u.email)}</small>` : ''}</span>${select(`data-key="${h(u.key)}"`, d.members?.[u.key] ?? '', levels, nameOf, glyphOf, u.name)}</div>`).join('') || `<div class="row empty">${icon('users')}<span>${h(t('team.noPeople'))}</span></div>`}</div>`,
      foot: `${s.inMeeting ? `<button class="button" data-meeting title="${h(t('doc.withMeetingTip'))}">${icon('meetingInfo')}<span>${h(t('doc.withMeeting'))}</span></button>` : ''}${footButtons('action.cancel', 'action.save')}`,
      onMount(el, p) {
        el.querySelector('[data-find]').addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); for (const r of el.querySelectorAll('[data-name]')) r.hidden = Boolean(q) && !r.dataset.name.includes(q); });
        el.querySelector('[data-ok]').addEventListener('click', () => p.close({ everyone: el.querySelector('[data-everyone]').value, members: Object.fromEntries([...el.querySelectorAll('[data-key]')].filter((x) => x.value).map((x) => [x.dataset.key, x.value])) }));
        el.querySelector('[data-meeting]')?.addEventListener('click', () => p.close({ meeting: true }));
      },
    });
    const answer = await popup.result;
    if (!answer) return;
    const { doc } = await s.docAsk(answer.meeting ? { op: 'meeting', id: d.id, level: 'edit' } : { op: 'share', id: d.id, ...answer });
    if (this.open?.id === doc.id) this.open.doc = doc; else await this.refresh();
    this.app.notify('success', t(answer.meeting ? 'doc.meetingAsked' : 'doc.shareSaved'));
  }

  versions() {
    const o = this.open;
    const s = this.session;
    let list = null;
    let shown = null;
    const can = o.doc.can === 'edit';
    openPopup({
      kind: 'doc-versions',
      title: t('doc.versions'),
      glyph: 'history',
      width: 860,
      height: 600,
      body: '<div class="doc-versions"><div class="doc-version-list" data-list></div><div class="doc-version-text" data-text></div></div>',
      foot: `${can ? `<button class="button" data-keep>${icon('save')}<span>${h(t('doc.keepVersion'))}</span></button>` : ''}<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.close'))}</span></button>${can ? `<button class="button primary" data-restore disabled>${icon('history')}<span>${h(t('doc.restore'))}</span></button>` : ''}`,
      onMount: (el, p) => {
        const note = (glyph, text) => `<div class="row empty">${icon(glyph)}<span>${h(text)}</span></div>`;
        const fail = (e) => this.app.notify('error', this.app.errorText(e));
        const size = (v) => t('doc.chars', { n: v.chars.toLocaleString(getLanguage()) });
        const draw = () => {
          el.querySelector('[data-list]').innerHTML = !list ? note('hourglass', t('doc.loading')) : list.map((v) => `<button class="doc-version ${shown === v.id ? 'active' : ''}" data-version="${v.id}"><b>${h(v.name || when(v.at))}</b><small class="muted">${v.name ? `${h(when(v.at))} · ` : ''}${h(v.by)} · ${h(size(v))}</small></button>`).join('') || note('history', t('doc.noVersions'));
        };
        const text = el.querySelector('[data-text]');
        const load = async () => { list = (await s.docAsk({ op: 'versions', id: o.id })).versions; draw(); };
        text.innerHTML = note('eye', t('doc.pickVersion'));
        draw();
        load().catch((e) => { list = []; draw(); fail(e); });
        el.addEventListener('click', async (event) => {
          const v = event.target.closest('[data-version]');
          try {
            if (v) {
              const got = await s.docAsk({ op: 'version', id: o.id, version: Number(v.dataset.version) });
              shown = got.version;
              text.innerHTML = `<div class="doc-text">${docHtml(got.text).join('')}</div>`;
              draw();
              if (can) el.querySelector('[data-restore]').disabled = false;
            } else if (event.target.closest('[data-keep]')) {
              const name = await promptPopup({ title: t('doc.keepVersion'), label: t('doc.versionName'), glyph: 'save', max: 80 });
              if (name) { await s.docAsk({ op: 'keep', id: o.id, name }); await load(); }
            } else if (event.target.closest('[data-restore]') && shown) {
              await s.docAsk({ op: 'restore', id: o.id, version: shown });
              p.close();
              this.app.notify('success', t('doc.restored'));
            }
          } catch (e) { fail(e); }
        });
      },
    });
  }

  more(el) {
    const o = this.open;
    const title = o.doc.title || t('doc.untitled');
    const off = !o.sync.ready;
    const fail = (e) => this.app.notify('error', this.app.errorText(e));
    const save = (make) => () => make().then((path) => { if (path) this.app.notify('success', t('notice.saved', { path })); }, fail);
    showMenu([
      { label: t('doc.saveMarkdown'), glyph: 'reportMarkdown', disabled: off, run: save(() => saveText(toMarkdown(o.sync.text), `${fileName(title)}.md`)) },
      { label: t('doc.saveHtml'), glyph: 'reportHtml', disabled: off, run: save(() => saveBlob(new Blob([toHtml(o.sync.text, title)], { type: 'text/html;charset=utf-8' }), `${fileName(title)}.html`)) },
      ...(isMobile() ? [] : [{ label: t('doc.print'), glyph: 'print', disabled: off, run: () => this.print(toHtml(o.sync.text, title)) }]),
      { label: t('doc.copyAll'), glyph: 'copy', disabled: off, run: () => this.app.copyText(textOf(o.sync.text)) },
      '-',
      { label: t('doc.duplicate'), glyph: 'duplicate', disabled: off || !this.online, run: () => this.duplicate(title).catch(fail) },
      ...(o.doc.mine ? ['-', { label: t('action.delete'), glyph: 'trash', danger: true, run: () => this.remove(o.doc).catch(fail) }] : []),
    ], el);
  }

  async duplicate(title) {
    const { text } = this.open.sync;
    const { doc } = await this.session.docAsk({ op: 'create', title: t('doc.copyOf', { title }).slice(0, 120), text: text.length ? text : [insert('\n')] });
    (this.docs ??= []).unshift(doc);
    this.openDoc(doc.id);
  }

  /** On paper: a page of its own, never seen, prints itself. */
  print(html) {
    document.querySelector('.doc-print')?.remove();
    const frame = Object.assign(document.createElement('iframe'), { className: 'doc-print', srcdoc: html });
    frame.setAttribute('aria-hidden', 'true');
    frame.addEventListener('load', () => {
      frame.contentWindow.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 0));
      frame.contentWindow.focus();
      frame.contentWindow.print();
    });
    document.body.append(frame);
  }
}
