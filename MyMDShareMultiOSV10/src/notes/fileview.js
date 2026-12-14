// Files that are not notes or canvases, in a tab: pictures (zoom to fit / actual size), audio,
// video, PDF (the browser's own viewer), and anything else as a card with its size and an
// "open in the default app" button (desktop).
import { basename, extname, isAudio, isImage, isPdf, isVideo } from '../domain/paths.js';
import { escapeHtml } from '../domain/markdown.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const sizeText = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

export class FileView {
  constructor(app, state = {}) {
    this.app = app;
    this.type = 'file';
    this.path = state.path;
    this.fit = true;
    this.el = document.createElement('div');
    this.el.className = 'view file-view';
  }

  title() { return basename(this.path); }
  icon() { return isImage(this.path) ? 'imageNote' : isAudio(this.path) ? 'audioFile' : isVideo(this.path) ? 'videoFile' : isPdf(this.path) ? 'pdfExport' : 'attach'; }
  state() { return { type: 'file', path: this.path }; }

  async load() {
    const session = this.app.session;
    const path = this.path;
    const url = await session.url(path).catch(() => '');
    const name = escapeHtml(basename(path));
    if (isImage(path)) {
      this.el.innerHTML = `<div class="file-image ${this.fit ? 'fit' : ''}" data-image-box title="${escapeHtml(t('file.zoomTip'))}"><img src="${escapeHtml(url)}" alt="${name}" draggable="false"></div>`;
      this.el.querySelector('[data-image-box]').addEventListener('click', (e) => { this.fit = !this.fit; e.currentTarget.classList.toggle('fit', this.fit); });
    } else if (isAudio(path)) this.el.innerHTML = `<div class="file-media">${icon('audioFile', 'icon huge')}<b>${name}</b><audio controls src="${escapeHtml(url)}"></audio></div>`;
    else if (isVideo(path)) this.el.innerHTML = `<div class="file-media video"><video controls src="${escapeHtml(url)}"></video></div>`;
    else if (isPdf(path)) this.el.innerHTML = `<iframe class="file-pdf" title="${name}" src="${escapeHtml(url)}"></iframe>`;
    else {
      const entry = session.index.files.get(path);
      this.el.innerHTML = `<div class="file-other">${icon('attach', 'icon huge')}<b>${name}</b><span class="muted">${escapeHtml(extname(path).toUpperCase() || t('file.unknownType'))} · ${escapeHtml(sizeText(entry?.size ?? 0))}</span>
        ${this.app.desktop ? `<button class="button" data-file-open>${icon('openExternal')}<span>${escapeHtml(t('file.openDefault'))}</span></button>` : ''}</div>`;
      this.el.querySelector('[data-file-open]')?.addEventListener('click', () => this.app.openWithDefault(path));
    }
  }

  renamed(path) { this.path = path; }
  externalChange() { this.load(); }
  vaultChanged() {}
  settingsChanged() {}
  focus() {}
  destroy() { this.el.remove(); }
}
