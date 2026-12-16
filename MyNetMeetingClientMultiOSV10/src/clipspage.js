// Clips: short films made here (meet/cliprec.js) and kept on the server. The page has the recorder
// (what is filmed, the film running, looking at it before it is sent), the library, and the page a
// clip is watched on, with what the others wrote at its moments. A film goes on being made while
// another page is shown.
import { getLanguage, t, formatBytes } from './i18n.js';
import { icon } from './icons.js';
import { host, hostBytes, isDesktop } from './platform/api.js';
import { escapeHtml as h } from './ui/dom.js';
import { confirmPopup, openPopup, showMenu } from './ui/popups.js';
import { field, footButtons, promptPopup, sw } from './dialogs.js';
import { mediaError } from './meet/media.js';
import { saveBlob } from './meet/recorder.js';
import { clipKinds, ClipRecorder, clipSupported } from './meet/cliprec.js';

const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
const clock = (ms) => { const s = Math.floor(ms / 1000); const p = (n) => String(n).padStart(2, '0'); return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`; };
const tool = (act, glyph, label, { value = '', cls = '' } = {}) => `<button class="icon-button ${cls}" data-clip="${act}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(label)}" aria-label="${h(label)}">${icon(glyph)}</button>`;
const button = (act, glyph, label, { value = '', cls = '', disabled = false } = {}) => `<button class="button small ${cls}" data-clip="${act}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(label)}" aria-label="${h(label)}" ${disabled ? 'disabled' : ''}>${icon(glyph)}<span>${h(label)}</span></button>`;
const note = (glyph, text) => `<div class="row empty">${icon(glyph)}<span>${h(text)}</span></div>`;
const KIND_ICONS = { screen: 'screenShare', both: 'shareRegion', camera: 'camera' };

export class ClipsPage {
  constructor(app) {
    this.app = app;
    this.clips = null;
    this.filter = '';
    this.watching = null;
    this.rec = null;
    this.film = null;
    this.up = null;
    this.setup = { kind: clipKinds()[0], mic: true, sound: false };
    this.pictures = new Map();
    this.el = document.createElement('div');
    this.el.className = 'page clips-page';
    this.el.dataset.page = 'clips';
    const fail = (e) => app.notify('error', app.errorText(e));
    this.el.addEventListener('click', (e) => { const b = e.target.closest('[data-clip]'); if (b && !b.matches('input')) this.act(b.dataset.clip, b.dataset.value ?? '', b).catch(fail); });
    this.el.addEventListener('input', (e) => {
      if (e.target.matches('[data-clip-search]')) { this.filter = e.target.value; this.drawList(); }
      if (e.target.matches('[data-film-title]') && this.film) this.film.title = e.target.value;
    });
    this.el.addEventListener('change', (e) => { const k = e.target.dataset.clipSet; if (k) this.setup[k] = e.target.checked; });
    this.el.addEventListener('keydown', (e) => {
      if (e.isComposing || !e.target.matches('[data-comment]')) return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.act('comment').catch(fail); }
    });
    // The moment a comment is about: where the film stood when its writing began.
    this.el.addEventListener('beforeinput', (e) => { if (e.target.matches('[data-comment]') && !e.target.value) { this.at = this.moment(); this.drawMoment(); } });
  }

  get session() { return this.app.session; }
  get online() { return this.session.conn.state === 'open' && Boolean(this.session.team?.open); }
  get shown() { return this.el.isConnected; }
  get maxBytes() { return (this.session.welcome?.clips?.maxMb ?? 300) * 1048576; }
  get recording() { return this.rec && (this.rec.state === 'on' || this.rec.state === 'paused') ? this.rec : null; }

  mount(place) {
    if (this.el.parentNode !== place) {
      place.replaceChildren(this.el);
      this.draw();
      this.refresh();
    } else if (this.lang !== getLanguage()) this.draw();
  }

  draw() {
    this.lang = getLanguage();
    if (this.watching) this.drawWatch(); else this.drawPage();
  }

  // ───────── the library

  async refresh() {
    if (this.online && this.session.clipsOn) {
      try { this.clips = (await this.session.clipAsk({ op: 'list' })).clips; this.failed = ''; } catch (e) { this.failed = this.app.errorText(e); }
    }
    if (!this.watching) { this.drawList(); this.drawMaker(); return; }
    const now = this.clips?.find((c) => c.id === this.watching.id);
    if (now) { this.watching = now; this.drawAbout(); } else if (this.clips && !this.failed) { this.app.notify('warn', t('error.clip.notFound')); this.leave(); }
  }

  drawPage() {
    this.el.innerHTML = `<div class="page-head">${icon('clips')}<div class="page-title"><h2>${h(t('page.clips'))}</h2><p>${h(t('page.clips.desc'))}</p></div></div>
      <div class="page-scroll"><section class="page-card clip-maker" data-maker></section>
        <span class="search-box doc-search">${icon('search')}<input type="search" data-clip-search value="${h(this.filter)}" placeholder="${h(t('clip.search'))}" aria-label="${h(t('clip.search'))}" /></span>
        <div data-clip-list></div></div>`;
    this.makerKey = '';
    this.drawMaker();
    this.drawList();
  }

  drawList() {
    const box = this.el.querySelector('[data-clip-list]');
    if (!box) return;
    const s = this.session;
    if (!s.clipsOn) { box.innerHTML = note('lock', t('error.clip.off')); return; }
    if (!this.clips || this.failed) { box.innerHTML = note(this.failed ? 'warning' : 'hourglass', this.failed || t(s.conn.state === 'open' ? 'clip.loading' : 'conn.off')); return; }
    const q = this.filter.trim().toLowerCase();
    const found = this.clips.filter((c) => !q || c.title.toLowerCase().includes(q) || c.by.toLowerCase().includes(q));
    const tile = (c) => `<button class="clip-tile" data-clip="watch" data-value="${h(c.id)}" title="${h(c.title)}"><span class="clip-picture">${c.poster ? `<img alt="" data-poster="${h(c.id)}" draggable="false" />` : icon('film', 'icon big')}<time>${clock(c.ms)}</time></span>
      <b>${h(c.title)}</b><small class="muted">${c.mine ? '' : `${h(c.by)} · `}${h(when(c.at))}</small><small class="muted clip-counts"><span title="${h(t('clip.views'))}">${icon('eye')}${c.views}</span><span title="${h(t('clip.comments'))}">${icon('comment')}${c.comments.length}</span>${c.mine && (c.everyone || c.link || c.members?.length) ? `<span title="${h(t('clip.sharedTip'))}">${icon(c.everyone ? 'globe' : c.link ? 'link' : 'users')}</span>` : ''}</small></button>`;
    const part = (glyph, key, list, none) => `<section class="page-card wide"><h3>${icon(glyph)}<span>${h(t(key))}</span><span class="nav-count">${list.length}</span></h3>${list.length ? `<div class="clip-grid">${list.map(tile).join('')}</div>` : note(q ? 'search' : glyph, t(q ? 'doc.noMatch' : none))}</section>`;
    box.innerHTML = part('user', 'clip.mine', found.filter((c) => c.mine), 'clip.noMine') + part('sharing', 'clip.ofOthers', found.filter((c) => !c.mine), 'clip.noOthers');
    for (const img of box.querySelectorAll('[data-poster]')) this.picture(img.dataset.poster).then((url) => { if (url) img.src = url; });
  }

  /** The bytes of a clip (desktop: the page cannot ask the server itself, its certificate is the app's to check). */
  async bytes(id, poster) { return new Blob([await host('meet_clip_bytes', { id, poster, token: this.session.welcome?.token ?? '', xfer: `clip-${id}` })], { type: poster ? 'image/jpeg' : 'video/webm' }); }
  path(id, more = '') { return `/clips/${encodeURIComponent(id)}${more}?token=${encodeURIComponent(this.session.welcome?.token ?? '')}`; }
  picture(id) {
    if (!this.pictures.has(id)) {
      const got = isDesktop() ? this.bytes(id, true) : fetch(this.path(id, '.jpg')).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`http.${r.status}`))));
      this.pictures.set(id, got.then((b) => URL.createObjectURL(b), () => { this.pictures.delete(id); return ''; }));
    }
    return this.pictures.get(id);
  }

  // ───────── making one

  drawMaker() {
    const box = this.el.querySelector('[data-maker]');
    if (!box) return;
    const may = this.session.clipsOn;
    box.hidden = !may && !this.rec && !this.film;
    const r = this.rec;
    const at = this.up ? 'up' : this.film ? 'film' : r ? (this.count ? `count${this.count}` : r.state) : `off${this.online}`;
    const key = `${at}|${this.setup.kind}|${this.lang}`;
    if (this.makerKey === key) { this.tick(); return; }
    this.makerKey = key;
    const head = (glyph, text, extra = '') => `<h3>${icon(glyph)}<span>${h(text)}</span><span class="grow"></span>${extra}</h3>`;
    if (this.up) {
      box.innerHTML = `${head('upload', t('clip.sending'))}<div class="clip-send"><div class="progress-bar"><i data-up style="width:0%"></i></div><span data-up-text></span></div>`;
    } else if (this.film) {
      const f = this.film;
      f.url ??= URL.createObjectURL(f.blob);
      box.innerHTML = `${head('film', t('clip.ready'), `<small class="muted">${clock(f.ms)} · ${h(formatBytes(f.blob.size))}</small>`)}${f.full ? `<p class="page-note">${icon('info')}<span>${h(t('clip.full'))}</span></p>` : ''}
        <div class="clip-making"><video class="clip-preview" controls playsinline src="${f.url}"></video><div class="clip-form"><label class="prompt-field"><span>${h(t('clip.title'))}</span><input type="text" data-film-title maxlength="120" value="${h(f.title ?? '')}" placeholder="${h(t('clip.titleHint'))}" /></label>
        <div class="clip-buttons">${button('send', 'upload', t('clip.send'), { cls: 'primary', disabled: !this.online })}${button('keep', 'save', t('clip.keepFile'))}${button('again', 'refresh', t('clip.again'))}${button('drop', 'trash', t('clip.drop'), { cls: 'danger' })}</div></div></div>`;
    } else if (r) {
      const on = r.state === 'on' || r.state === 'paused';
      box.innerHTML = `${head('record', t(this.count ? 'clip.soon' : r.state === 'paused' ? 'clip.paused' : on ? 'clip.recording' : 'clip.opening'), on ? '<b class="clip-clock" data-clock-clip></b>' : '')}
        <div class="clip-making"><div class="clip-preview live" data-live>${this.count ? `<b class="clip-count">${this.count}</b>` : ''}</div><div class="clip-form"><p class="muted" data-size></p>
        <div class="clip-buttons">${on ? `${button('stop', 'recordStop', t('clip.stop'), { cls: 'primary' })}${button('pause', r.state === 'paused' ? 'play' : 'pause', t(r.state === 'paused' ? 'clip.resume' : 'clip.pause'))}` : ''}${button('drop', 'close', t('action.cancel'))}</div>${on ? `<p class="muted">${icon('info')} ${h(t('clip.elsewhere'))}</p>` : ''}</div></div>`;
      box.querySelector('[data-live]').prepend(r.video);
      r.video.play().catch(() => {});
    } else {
      const ok = clipSupported();
      const kinds = clipKinds();
      const check = (key, glyph, on) => `<label class="check-row" title="${h(t(`clip.${key}Tip`))}"><input type="checkbox" data-clip-set="${key}" ${on ? 'checked' : ''} />${icon(glyph)}<span>${h(t(`clip.${key}`))}</span></label>`;
      box.innerHTML = `${head('record', t('clip.make'), `<small class="muted">${h(t('clip.limit', { n: this.session.welcome?.clips?.maxMb ?? 300 }))}</small>`)}
        ${ok ? `<div class="clip-setup"><div class="segmented" role="radiogroup" aria-label="${h(t('clip.what'))}">${kinds.map((k) => `<button class="segment ${this.setup.kind === k ? 'active' : ''}" role="radio" aria-checked="${this.setup.kind === k}" data-clip="kind" data-value="${k}" title="${h(t(`clip.kind.${k}Tip`))}">${icon(KIND_ICONS[k])}<span>${h(t(`clip.kind.${k}`))}</span></button>`).join('')}</div>
        ${check('mic', 'mic', this.setup.mic)}${this.setup.kind === 'camera' ? '' : check('sound', 'speaker', this.setup.sound)}<span class="grow"></span>${button('start', 'record', t('clip.start'), { cls: 'primary', disabled: !this.online })}</div>` : note('warning', t('error.clip.noCodec'))}`;
    }
    this.tick();
  }

  /** The clock and the size, without drawing the rest again. */
  tick() {
    const r = this.recording;
    const put = (what, text) => { const e = this.el.querySelector(what); if (e && e.textContent !== text) e.textContent = text; };
    if (r) { put('[data-clock-clip]', clock(r.ms)); put('[data-size]', t('clip.size', { n: formatBytes(r.bytes), max: formatBytes(this.maxBytes) })); }
    if (this.up) {
      const p = this.up.total ? Math.min(100, Math.round((this.up.done / this.up.total) * 100)) : 0;
      const bar = this.el.querySelector('[data-up]');
      if (bar) bar.style.width = `${p}%`;
      put('[data-up-text]', p >= 100 ? t('clip.storing') : `${p}%`);
    }
    this.app.clipTick?.();
  }

  async start() {
    if (this.rec || this.film) return;
    const r = new ClipRecorder({
      settings: this.app.state.settings,
      maxBytes: this.maxBytes,
      onState: () => { if (this.rec === r) this.drawMaker(); },
      onEnd: (film) => {
        if (this.rec !== r) return;
        this.rec = null;
        this.count = 0;
        this.film = film;
        this.drawMaker();
        this.app.clipTick?.();
        if (film && !this.shown) this.app.notify('info', t('clip.readyNotice'));
      },
    });
    this.rec = r;
    this.drawMaker();
    try { if (!await r.open(this.setup)) return; } catch (e) {
      if (this.rec === r) this.rec = null;
      this.drawMaker();
      // (Nobody was asked for nothing: the choice of the screen was cancelled.)
      if (this.setup.kind === 'camera' || e?.name !== 'NotAllowedError') this.app.notify('error', t(mediaError(e)));
      return;
    }
    for (this.count = 3; this.count > 0; this.count -= 1) {
      this.drawMaker();
      await new Promise((go) => { setTimeout(go, 700); });
      if (this.rec !== r) { this.count = 0; return; }
    }
    r.start();
  }

  drop() {
    if (this.film?.url) URL.revokeObjectURL(this.film.url);
    this.film = null;
    this.rec?.cancel();
    this.rec = null;
    this.count = 0;
    this.drawMaker();
    this.app.clipTick?.();
  }

  async send() {
    const f = this.film;
    if (!f || this.up) return;
    if (f.blob.size > this.maxBytes) throw new Error('clip.tooLarge');
    this.up = { done: 0, total: f.blob.size };
    this.drawMaker();
    try {
      const clip = await this.upload(f.blob, (f.title ?? '').trim(), (done, total) => { if (this.up) { this.up = { done, total }; this.tick(); } });
      // (Without its picture it is still a clip.)
      if (f.poster) await this.session.clipAsk({ op: 'poster', id: clip.id, data: f.poster }).catch(() => {});
      this.up = null;
      this.drop();
      await this.refresh();
      this.app.notify('success', t('clip.sent', { title: clip.title }));
      if (this.shown) this.watch(clip.id);
    } finally {
      this.up = null;
      this.drawMaker();
    }
  }

  async upload(blob, title, progress) {
    const token = this.session.welcome?.token ?? '';
    if (isDesktop()) {
      const xfer = `clip-up-${Date.now()}`;
      this.transfer = { xfer, progress };
      return hostBytes('meet_clip_upload', new Uint8Array(await blob.arrayBuffer()), { 'x-title': encodeURIComponent(title), 'x-token': token, 'x-xfer': xfer });
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/clips?title=${encodeURIComponent(title)}`);
      xhr.setRequestHeader('X-Meet-Token', token);
      xhr.upload.onprogress = (e) => progress(e.loaded, e.total);
      xhr.onload = () => { let body = {}; try { body = JSON.parse(xhr.responseText); } catch { /* not an answer of ours */ } if (xhr.status === 200) resolve(body); else reject(new Error(body.error ?? `http.${xhr.status}`)); };
      xhr.onerror = () => reject(new Error('net.failed'));
      xhr.send(blob);
    });
  }
  /** How far a transfer of the desktop app is. */
  onTransfer(d) { if (d.id === this.transfer?.xfer) this.transfer.progress(d.done, d.total); }

  // ───────── watching one

  watch(id) {
    const c = this.clips?.find((x) => x.id === id);
    if (!c) return;
    this.watching = c;
    this.at = null;
    this.draw();
    if (!c.mine) this.session.clipAsk({ op: 'watch', id }).catch(() => {});
  }

  leave() {
    const v = this.el.querySelector('[data-film]');
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
    if (this.filmUrl) URL.revokeObjectURL(this.filmUrl);
    this.filmUrl = '';
    this.watching = null;
    this.draw();
  }

  drawWatch() {
    const was = this.el.querySelector('[data-film]');
    this.el.innerHTML = `<div class="page-head doc-head">${tool('back', 'chevronLeft', t('clip.back'))}<div class="page-title" data-about></div><span class="clip-tools" data-tools></span></div>
      <div class="clip-watch"><div class="clip-stage"><video controls playsinline data-film></video><p class="clip-wait muted" data-wait hidden></p></div>
      <aside class="clip-side"><h3>${icon('comment')}<span>${h(t('clip.comments'))}</span><span class="nav-count" data-count></span></h3><div class="clip-comments" data-comments></div>
        <div class="team-compose"><button class="clip-moment" data-clip="moment" title="${h(t('clip.momentTip'))}" data-moment></button><textarea data-comment rows="2" maxlength="1000" placeholder="${h(t('clip.commentHint'))}" aria-label="${h(t('clip.commentHint'))}"></textarea>${tool('comment', 'send', t('clip.commentSend'), { cls: 'primary-icon' })}</div></aside></div>`;
    const v = this.el.querySelector('[data-film]');
    if (was) was.replaceWith(v);
    v.addEventListener('timeupdate', () => { if (!this.el.querySelector('[data-comment]')?.value) this.drawMoment(); });
    v.addEventListener('error', () => { if (v.getAttribute('src')) this.say(t('clip.cannotPlay')); });
    this.drawAbout();
    this.drawMoment();
    this.load(v, 0);
  }

  say(text) { const p = this.el.querySelector('[data-wait]'); if (p) { p.textContent = text; p.hidden = !text; } }

  async load(v, at) {
    const { id } = this.watching;
    if (isDesktop() && !this.filmUrl) {
      this.say(t('clip.loading'));
      let film;
      try { film = await this.bytes(id, false); } catch (e) { this.say(this.app.errorText(e)); return; }
      if (this.watching?.id !== id || !v.isConnected) return;
      this.filmUrl = URL.createObjectURL(film);
      this.say('');
    }
    v.src = this.filmUrl || this.path(id);
    if (at) v.currentTime = at;
  }

  drawAbout() {
    const c = this.watching;
    const about = this.el.querySelector('[data-about]');
    if (!about) return;
    about.innerHTML = `<h2>${h(c.title)}</h2><p>${h(c.by)} · ${h(when(c.at))} · ${h(t('clip.viewsN', { n: c.views }))}</p>`;
    this.el.querySelector('[data-tools]').innerHTML = `${c.mine ? `${button('share', 'sharing', t('doc.share'))}${button('post', 'teamChat', t('clip.post'))}` : ''}${tool('download', 'download', t('chat.download'))}${c.mine ? `${tool('rename', 'rename', t('doc.rename'))}${tool('delete', 'trash', t('action.delete'), { cls: 'danger' })}` : ''}`;
    this.el.querySelector('[data-count]').textContent = String(c.comments.length);
    this.el.querySelector('[data-comments]').innerHTML = [...c.comments].sort((a, b) => a.ms - b.ms || a.at - b.at).map((x) => `<div class="clip-comment"><div class="chat-head"><button class="clip-moment" data-clip="go" data-value="${x.ms}" title="${h(t('clip.goMoment'))}">${clock(x.ms)}</button><b>${h(x.name)}</b><span class="grow"></span><time title="${h(when(x.at))}">${h(new Date(x.at).toLocaleDateString(getLanguage(), { month: 'short', day: 'numeric' }))}</time>${x.mine || c.mine ? tool('uncomment', 'trash', t('action.delete'), { value: x.id, cls: 'tiny danger' }) : ''}</div><p>${h(x.text)}</p></div>`).join('') || note('comment', t('clip.noComments'));
  }

  moment() { return Math.round((this.el.querySelector('[data-film]')?.currentTime ?? 0) * 1000); }
  drawMoment() {
    const b = this.el.querySelector('[data-moment]');
    const typing = this.el.querySelector('[data-comment]')?.value || this.at !== null;
    if (b) b.textContent = clock(typing && this.at !== null ? this.at : this.moment());
  }

  // ───────── what the server says

  onMessage(msg) {
    if (msg.op !== 'changed') return;
    clearTimeout(this.again);
    if (this.shown) this.again = setTimeout(() => this.refresh(), 150);
  }

  onConnection() {
    if (!this.online) { if (this.shown && !this.watching) { this.drawList(); this.drawMaker(); } return; }
    if (!this.shown) return;
    this.refresh();
    // The film comes by the window's token, which is a new one now.
    const v = this.el.querySelector('[data-film]');
    const src = v?.getAttribute('src');
    if (this.watching && src && !this.filmUrl && src !== this.path(this.watching.id)) { const on = !v.paused; this.load(v, v.currentTime); if (on) v.play().catch(() => {}); }
  }

  // ───────── what is done here

  async act(act, value, el) {
    const c = this.watching;
    const s = this.session;
    switch (act) {
      case 'kind': this.setup.kind = value; this.drawMaker(); break;
      case 'start': await this.start(); break;
      case 'stop': this.rec?.stop(); break;
      case 'pause': this.rec?.pause(); break;
      case 'drop':
        if (this.film && !await confirmPopup({ title: t('clip.drop'), message: t('clip.dropAsk'), ok: t('clip.drop'), cancel: t('action.cancel'), danger: true, glyph: 'trash' })) return;
        this.drop();
        break;
      case 'again': this.drop(); await this.start(); break;
      case 'keep': {
        const path = await saveBlob(this.film.blob, `${(this.film.title || 'clip').replace(/[\\/:*?"<>|]/g, '_')}.webm`);
        if (path) this.app.notify('success', t('notice.saved', { path }));
        break;
      }
      case 'send': await this.send(); break;
      case 'watch': this.watch(value); break;
      case 'back': this.leave(); this.refresh(); break;
      case 'go': { const v = this.el.querySelector('[data-film]'); v.currentTime = Number(value) / 1000; v.play().catch(() => {}); break; }
      case 'moment': this.at = this.moment(); this.drawMoment(); this.el.querySelector('[data-comment]').focus(); break;
      case 'comment': {
        const box = this.el.querySelector('[data-comment]');
        const text = box.value.trim();
        if (!text) return;
        const got = await s.clipAsk({ op: 'comment', id: c.id, text, ms: this.at ?? this.moment() });
        box.value = '';
        this.at = null;
        this.now(got.clip);
        this.drawMoment();
        break;
      }
      case 'uncomment': this.now((await s.clipAsk({ op: 'commentDelete', id: c.id, comment: Number(value) })).clip); break;
      case 'rename': {
        const title = await promptPopup({ title: t('doc.rename'), label: t('clip.title'), value: c.title, glyph: 'rename', max: 120 });
        if (title) this.now((await s.clipAsk({ op: 'rename', id: c.id, title })).clip);
        break;
      }
      case 'delete':
        if (!await confirmPopup({ title: t('clip.deleteTitle'), message: t('clip.deleteAsk', { title: c.title }), ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' })) return;
        // (Gone from here first: what follows is no surprise.)
        await s.clipAsk({ op: 'delete', id: c.id });
        this.clips = this.clips.filter((x) => x.id !== c.id);
        this.leave();
        break;
      case 'share': await this.share(c); break;
      case 'post': this.post(c, el); break;
      case 'download': await this.download(c); break;
      default: break;
    }
  }

  now(clip) {
    const i = this.clips?.findIndex((x) => x.id === clip.id) ?? -1;
    if (i >= 0) this.clips[i] = clip;
    if (this.watching?.id === clip.id) { this.watching = clip; this.drawAbout(); }
  }

  async download(c) {
    const name = `${c.title.replace(/[\\/:*?"<>|]/g, '_')}.webm`;
    if (isDesktop()) {
      const path = await host('meet_fetch', { path: this.path(c.id), name, xfer: `clip-${c.id}` });
      this.app.notify('success', t('notice.saved', { path }));
      return;
    }
    const a = Object.assign(document.createElement('a'), { href: `${this.path(c.id)}&download=1`, download: name });
    document.body.append(a);
    a.click();
    a.remove();
  }

  linkOf(c) { return this.app.serverUrl(c.url); }

  async share(c) {
    const s = this.session;
    const people = [...(s.team?.users.values() ?? [])].filter((u) => u.key !== s.team.me).sort((a, b) => a.name.localeCompare(b.name));
    const popup = openPopup({
      kind: 'clip-share',
      title: t('doc.shareTitle', { title: c.title }),
      glyph: 'sharing',
      width: 540,
      body: `${field('globe', 'clip.everyone', sw('data-everyone', c.everyone, 'clip.everyone'))}
        ${field('link', 'clip.link', sw('data-link', c.link, 'clip.link'), 'clip.linkTip')}
        <div class="clip-url" data-url-row ${c.url ? '' : 'hidden'}><input type="text" readonly data-url value="${h(c.url ? this.linkOf(c) : '')}" aria-label="${h(t('clip.link'))}" /><button class="button small" data-copy>${icon('linkCopy')}<span>${h(t('clip.copyLink'))}</span></button></div>
        <span class="search-box compact doc-share-find">${icon('search')}<input type="search" data-find placeholder="${h(t('team.search'))}" aria-label="${h(t('team.search'))}" /></span>
        <div class="doc-share-list">${people.map((u) => `<label class="doc-share-row" data-name="${h(`${u.name} ${u.email ?? ''}`.toLowerCase())}"><input type="checkbox" data-key="${h(u.key)}" ${c.members?.includes(u.key) ? 'checked' : ''} /><span class="team-row-name">${h(u.name)}${u.email ? `<small class="muted">${h(u.email)}</small>` : ''}</span></label>`).join('') || note('users', t('team.noPeople'))}</div>`,
      foot: footButtons('action.cancel', 'action.save'),
      onMount: (el, p) => {
        const read = () => ({ everyone: el.querySelector('[data-everyone]').checked, link: el.querySelector('[data-link]').checked, members: [...el.querySelectorAll('[data-key]:checked')].map((x) => x.dataset.key) });
        el.querySelector('[data-find]').addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); for (const r of el.querySelectorAll('[data-name]')) r.hidden = Boolean(q) && !r.dataset.name.includes(q); });
        // The link is there (or dead) at once: there is something to copy.
        el.querySelector('[data-link]').addEventListener('change', async (e) => {
          const now = c.id === this.watching?.id ? this.watching : c;
          try {
            const got = (await s.clipAsk({ op: 'share', id: c.id, everyone: now.everyone, members: now.members ?? [], link: e.target.checked })).clip;
            this.now(got);
            el.querySelector('[data-url-row]').hidden = !got.url;
            el.querySelector('[data-url]').value = got.url ? this.linkOf(got) : '';
          } catch (x) { e.target.checked = !e.target.checked; this.app.notify('error', this.app.errorText(x)); }
        });
        el.querySelector('[data-copy]').addEventListener('click', () => this.app.copyText(el.querySelector('[data-url]').value));
        el.querySelector('[data-ok]').addEventListener('click', () => p.close(read()));
      },
    });
    const answer = await popup.result;
    if (!answer) return;
    this.now((await s.clipAsk({ op: 'share', id: c.id, ...answer })).clip);
    this.app.notify('success', t('doc.shareSaved'));
  }

  /** Its link into a conversation of team chat (the link is turned on for it). */
  post(c, el) {
    const s = this.session;
    const list = [...s.team.channels.values()].sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0)).slice(0, 30);
    const to = async (ch) => {
      try {
        let clip = c;
        if (!c.url) { clip = (await s.clipAsk({ op: 'share', id: c.id, everyone: c.everyone, members: c.members ?? [], link: true })).clip; this.now(clip); }
        s.teamPost(ch.id, { text: `${clip.title}\n${this.linkOf(clip)}` });
        this.app.notify('success', t('clip.posted', { name: s.teamTitle(ch) }));
      } catch (e) { this.app.notify('error', this.app.errorText(e)); }
    };
    showMenu(list.length ? list.map((ch) => ({ label: s.teamTitle(ch), glyph: ch.kind === 'dm' ? 'chat' : ch.public ? 'hash' : 'lock', run: () => to(ch) })) : [{ label: t('clip.noChats'), glyph: 'info', disabled: true }], el, { header: { glyph: 'teamChat', title: t('clip.postTo') } });
  }
}
