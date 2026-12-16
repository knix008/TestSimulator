// The "Online media" rail of the library: searching free pictures, videos and music, listening to
// music before adding it, and adding an item (download → the app's media folder on the desktop, the
// browser's storage on the web → a media item with its credit). Also the project's credits text.
//
// The app gives `host`: { t, render(), importBlob(blob, name, options), notify(kind, text), showError(key, error),
// project(), dropPayload(payload, place), projectEnd(), clipboardWrite(text), form(params), keys() and keepKeys(keys) (the user's
// own API keys by provider), colour() (for one-colour icons), download(url) (past the browser's rules; desktop only) }.
import { creditLine, projectCredits } from '../domain/credits.js';
import { downloadStock, fileNameOf, iconColour, PROVIDERS, searchStock, STOCK_KINDS } from '../media/stock.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';

/** Topics offered before the first search: the search words (the catalogues are mostly English), named by stock.topic.*. */
export const STOCK_TOPICS = ['nature', 'city', 'ocean', 'sky', 'people', 'food', 'piano', 'rain'];

const KIND_ICONS = { image: 'exportFrame', illustration: 'palette', icon: 'stickers', video: 'exportVideo', audio: 'music', sound: 'volume' };
const json = (value) => escapeHtml(JSON.stringify(value));
const formatSize = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes > 0 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : '');
const formatTime = (seconds) => {
  const s = Math.round(seconds || 0);
  return s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
};

/** An SVG file as a PNG picture, its longer side 1600 pixels. */
async function pictureOf(blob, side = 1600) {
  const url = URL.createObjectURL(new Blob([await blob.arrayBuffer()], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = side / Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round((img.naturalWidth || 1) * k)), height: Math.max(1, Math.round((img.naturalHeight || 1) * k)) });
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => { canvas.toBlob((made) => (made ? resolve(made) : reject(new Error('no picture'))), 'image/png'); });
  } finally { URL.revokeObjectURL(url); }
}

export class StockPanel {
  constructor(host) {
    this.host = host;
    this.kind = 'image';
    /** Where pictures and videos are looked for: 'open' or an id of PROVIDERS. */
    this.source = 'open';
    this.query = '';
    this.items = [];
    this.page = 1;
    this.more = false;
    this.loading = false;
    this.searched = false;
    this.error = null;
    /** id → download progress 0…1 (or -1: size unknown). */
    this.downloads = new Map();
    this.playing = null;
    this.audio = null;
    this.abort = null;
    /** What is in the search box (kept when the panel is drawn again). */
    this.typed = null;
  }

  item(id) { return this.items.find((it) => it.id === id) ?? null; }

  /** Where this kind is looked for now. */
  where() { return PROVIDERS[this.source]?.kinds.includes(this.kind) ? this.source : 'open'; }

  /** Chooses where to look; a library asks for the user's key the first time. */
  async choose(source) {
    if (source !== 'open' && !this.host.keys()[source] && !await this.askKey(source)) { this.host.render(); return; }
    this.source = source;
    if (this.query) this.search(this.typed ?? this.query); else this.host.render();
  }

  async askKey(source) {
    const t = this.host.t;
    const { name, site } = PROVIDERS[source];
    const answer = await this.host.form({ title: t('stock.keyTitle', { name }), icon: 'globe', note: t('stock.keyNote'), fields: [{ key: 'key', type: 'password', label: t('stock.key'), icon: 'lock', required: true }, { key: 'site', type: 'link', label: t('stock.getKey'), icon: 'fromLink', value: site }] });
    if (!answer) return false;
    this.host.keepKeys({ ...this.host.keys(), [source]: answer.key.trim() });
    return true;
  }

  /** The rail's content (library.js). */
  html() {
    const t = this.host.t;
    const kinds = STOCK_KINDS.map((k) => {
      return `<button class="segment ${this.kind === k ? 'active' : ''}" data-stock="kind" data-value="${k}" aria-pressed="${this.kind === k}" title="${escapeHtml(t(`stock.kind.${k}`))}">${icon(KIND_ICONS[k])}<span>${escapeHtml(t(`stock.kind.${k}`))}</span></button>`;
    }).join('');
    const sources = Object.entries(PROVIDERS).filter(([, p]) => p.kinds.includes(this.kind));
    const search = `<div class="stock-search">
        <input type="search" data-stock-query value="${escapeHtml(this.typed ?? this.query)}" placeholder="${escapeHtml(t('stock.placeholder'))}" aria-label="${escapeHtml(t('stock.placeholder'))}" enterkeyhint="search" />
        <button class="button" data-stock="search" title="${escapeHtml(t('stock.search'))}" aria-label="${escapeHtml(t('stock.search'))}">${icon('search')}</button>
      </div>
      <div class="lib-filter"><span class="segmented small stock-kinds" role="radiogroup">${kinds}</span></div>
      ${sources.length ? `<div class="lib-filter text-filter"><select data-stock-source data-icon="globe" aria-label="${escapeHtml(t('stock.source'))}" title="${escapeHtml(t('stock.source'))}">${[['open', t('stock.source.open')], ...sources.map(([id, p]) => [id, p.name])].map(([id, name]) => `<option value="${id}" ${id === this.where() ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></div>` : ''}`;
    let body;
    if (this.loading && !this.items.length) {
      body = `<div class="lib-empty stock-state">${icon('hourglass')}<span>${escapeHtml(t('stock.searching'))}</span></div>`;
    } else if (this.error) {
      body = `<div class="lib-empty stock-state error" role="alert">${icon(this.error === 'stock.offline' ? 'unlink' : 'warning')}<span>${escapeHtml(t(`${this.error}`))}</span>
        <button class="button" data-stock="retry">${icon('refresh')}<span>${escapeHtml(t('stock.retry'))}</span></button></div>`;
    } else if (!this.searched) {
      body = `<p class="muted small">${escapeHtml(t('stock.blurb'))}</p>
        <div class="stock-topics">${STOCK_TOPICS.map((id) => `<button class="button stock-topic" data-stock="topic" data-value="${id}">${icon('search')}<span>${escapeHtml(t(`stock.topic.${id}`))}</span></button>`).join('')}</div>`;
    } else if (!this.items.length) {
      body = `<div class="lib-empty stock-state">${icon('search')}<span>${escapeHtml(t('stock.none', { query: this.query }))}</span></div>`;
    } else {
      body = `<div class="lib-grid stock-grid">${this.items.map((it) => this.tile(it)).join('')}</div>
        ${this.more ? `<div class="lib-actions"><button class="button lib-action" data-stock="more" ${this.loading ? 'disabled' : ''}>${icon(this.loading ? 'hourglass' : 'chevronDown')}<span>${escapeHtml(t(this.loading ? 'stock.searching' : 'stock.more'))}</span></button></div>` : ''}`;
    }
    return `${search}${body}<p class="muted small stock-note">${icon('info')}<span>${escapeHtml(t('stock.note'))}</span></p>`;
  }

  tile(it) {
    const t = this.host.t;
    const progress = this.downloads.get(it.id);
    const busy = progress != null;
    const c = it.credit ?? {};
    const tip = [it.title, `${t('stock.creator')}: ${c.creator || t('stock.unknown')}`, `${t('stock.license')}: ${c.license || t('stock.unknown')}`, c.url || c.source].filter(Boolean).join('\n');
    const pic = it.thumb ? `<img src="${escapeHtml(it.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : icon(it.kind === 'audio' ? 'music' : it.kind === 'video' ? 'exportVideo' : 'exportFrame');
    const facts = [it.kind === 'image' && it.width ? `${it.width}×${it.height}` : formatTime(it.duration), formatSize(it.size)].filter(Boolean).join(' · ');
    const listening = this.playing === it.id;
    const progressBar = `<span class="stock-progress"><i style="width:${progress >= 0 ? Math.round(progress * 100) : 35}%" class="${progress < 0 ? 'indeterminate' : ''}"></i></span>`;
    return `<div class="lib-tile stock-tile kind-${it.kind} ${busy ? 'busy' : ''}" draggable="${busy ? 'false' : 'true'}" data-drag="${json({ kind: 'stock', id: it.id })}" title="${escapeHtml(tip)}">
      ${it.kind === 'audio'
    ? `<button class="lib-pic" data-stock="listen" data-id="${escapeHtml(it.id)}" title="${escapeHtml(t(listening ? 'library.stopListen' : 'library.listen'))}" aria-label="${escapeHtml(`${t(listening ? 'library.stopListen' : 'library.listen')}: ${it.title}`)}" aria-pressed="${listening}">${icon(listening ? 'stop' : 'play')}${busy ? progressBar : ''}</button>`
    : `<button class="lib-pic" data-stock="add" data-id="${escapeHtml(it.id)}" aria-label="${escapeHtml(`${t('stock.add')}: ${it.title}`)}" ${busy ? 'disabled' : ''}>${pic}${busy ? progressBar : ''}</button>`}
      <span class="lib-name">${escapeHtml(it.title)}</span>
      <small class="lib-sub">${escapeHtml([c.license, c.source].filter(Boolean).join(' · '))}${facts ? `<br>${escapeHtml(facts)}` : ''}</small>
      <button class="lib-plus" data-stock="add" data-id="${escapeHtml(it.id)}" title="${escapeHtml(t('stock.addTip'))}" aria-label="${escapeHtml(t('stock.addTip'))}" ${busy ? 'disabled' : ''}>${icon('plus')}</button>
    </div>`;
  }

  /** Clicks and the Enter key inside the rail. */
  bind(root) {
    root.addEventListener('click', (event) => {
      const el = event.target.closest?.('[data-stock]');
      if (!el || el.disabled || !root.contains(el)) return;
      event.preventDefault();
      event.stopPropagation();
      const what = el.dataset.stock;
      const input = root.querySelector('[data-stock-query]');
      if (what === 'search') this.search(input?.value ?? this.query);
      else if (what === 'retry') this.search(this.query, { page: this.page });
      else if (what === 'kind') { this.kind = el.dataset.value; this.stopListening(); if (this.query) this.search(input?.value ?? this.query); else this.host.render(); }
      else if (what === 'topic') this.search(el.dataset.value);
      else if (what === 'more') this.search(this.query, { page: this.page + 1 });
      else if (what === 'add') this.add(el.dataset.id);
      else if (what === 'listen') this.listen(el.dataset.id);
    }, true);
    root.addEventListener('change', (event) => { if (event.target.matches?.('[data-stock-source]')) this.choose(event.target.value); });
    root.addEventListener('input', (event) => {
      if (event.target.matches?.('[data-stock-query]')) this.typed = event.target.value;
    });
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target.matches?.('[data-stock-query]')) {
        event.preventDefault();
        this.search(event.target.value);
      }
    });
  }

  async search(query, { page = 1 } = {}) {
    const q = String(query ?? '').trim();
    if (!q) return;
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    if (page === 1) { this.items = []; this.stopListening(); }
    this.query = q;
    this.typed = q;
    this.loading = true;
    this.error = null;
    this.host.render();
    try {
      const result = await searchStock(this.kind, q, { page, signal: abort.signal, source: this.where(), key: this.host.keys()[this.where()] ?? '' });
      if (this.abort !== abort) return;
      const seen = new Set(this.items.map((it) => it.id));
      this.items = [...this.items, ...result.items.filter((it) => !seen.has(it.id))];
      this.page = page;
      this.more = result.more && result.items.length > 0;
      this.searched = true;
    } catch (error) {
      if (abort.signal.aborted) return;
      this.error = error?.code ?? 'stock.failed';
      // A key that is not accepted is asked for again next time.
      if (this.error === 'stock.badKey') { const { [this.where()]: gone, ...keys } = this.host.keys(); this.host.keepKeys(keys); this.source = 'open'; }
      this.page = page;
    } finally {
      if (this.abort === abort) { this.loading = false; this.abort = null; this.host.render(); }
    }
  }

  /** Downloads an item and adds it as media (and to the timeline when `place` is given). */
  async add(id, place = { at: null }) {
    const it = this.item(id);
    if (!it || this.downloads.has(id)) return null;
    const t = this.host.t;
    this.downloads.set(id, it.size ? 0 : -1);
    this.host.render();
    let last = 0;
    try {
      const wanted = iconColour(it, this.host.colour());
      let blob = await downloadStock(wanted, {
        onProgress: (done, total) => {
          if (!total || performance.now() - last < 150) return;
          last = performance.now();
          this.downloads.set(id, Math.min(1, done / total));
          this.host.render();
        },
      }).catch((error) => { if (error?.code === 'stock.failed' && this.host.download) return this.host.download(wanted.url); throw error; });
      // Drawings and icons are vector files: a picture of them works everywhere.
      const drawn = it.ext === 'svg';
      if (drawn) blob = await pictureOf(blob);
      const credit = { ...it.credit };
      const items = await this.host.importBlob(blob, drawn ? fileNameOf({ ...it, ext: 'png' }) : fileNameOf(it), { place, recorded: false, credit });
      return items?.[0] ?? null;
    } catch (error) {
      const code = error?.code?.startsWith('stock.') ? error.code : null;
      if (code) this.host.notify('error', `${t('stock.downloadFailed', { name: it.title })} ${t(code)}`);
      else this.host.showError('stock.downloadError', error, it.url);
      return null;
    } finally {
      this.downloads.delete(id);
      this.host.render();
    }
  }

  listen(id) {
    const it = this.item(id);
    if (!it?.preview) return;
    if (this.playing === id) { this.stopListening(); this.host.render(); return; }
    this.stopListening();
    const audio = new Audio();
    audio.src = it.preview;
    audio.addEventListener('ended', () => { if (this.audio === audio) { this.stopListening(); this.host.render(); } });
    audio.addEventListener('error', () => {
      if (this.audio !== audio) return;
      this.stopListening();
      this.host.notify('error', this.host.t(globalThis.navigator?.onLine === false ? 'stock.offline' : 'stock.previewFailed'));
      this.host.render();
    });
    audio.play().catch(() => {});
    this.audio = audio;
    this.playing = id;
    this.host.render();
  }

  stopListening() {
    if (this.audio) { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load?.(); }
    this.audio = null;
    this.playing = null;
  }

  // ───────────────────────── credits

  words() {
    const t = this.host.t;
    return { by: t('credits.by'), untitled: t('credits.untitled'), unknown: t('stock.unknown') };
  }

  /** The project's credits as text (empty when no media has one). */
  creditsText() {
    const lines = projectCredits(this.host.project(), this.words());
    return lines.length ? `${this.host.t('credits.title')}\n${lines.join('\n')}` : '';
  }

  hasCredits() { return (this.host.project()?.media ?? []).some((m) => m.credit); }

  async copyCredits() {
    const text = this.creditsText();
    if (!text) { this.host.notify('info', this.host.t('credits.none')); return; }
    await this.host.clipboardWrite(text);
    this.host.notify('success', this.host.t('credits.copied', { count: text.split('\n').length - 1 }));
  }

  /** The credits as a text clip at the end of the video. */
  creditsCard() {
    const text = this.creditsText();
    if (!text) { this.host.notify('info', this.host.t('credits.none')); return; }
    this.host.dropPayload({ kind: 'text', id: 'plain', content: text }, { at: this.host.projectEnd() });
  }

  creditLine(credit) { return creditLine(credit, this.words()); }
}
