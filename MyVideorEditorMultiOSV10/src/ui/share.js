// Sharing the exported video (and the project package) — the Share popup's actions.
//
// - Desktop: a read-only HTTP server in the app (src-tauri/src/share.rs) serves just that file on the
//   local network, at an address with a random token; the popup shows the link and its QR code.
// - Web: the system share sheet with the file where the browser has one (Web Share API), else a download.
//
// - Both: sending it to a video service or a cloud drive (features/upload.js).
//
// The app gives `host`: { t, desktop, popups, native, notify(kind, text), showError(key, error), hasProject(),
// savePackage() → path | null (desktop), buildPackage() → { bytes, name } (web), exportVideo(), upload(service, file),
// accounts(), services }.

export class ShareController {
  constructor(host) {
    this.host = host;
    /** The last exported file: { name, path (desktop), size, bytes (web), type }. */
    this.file = null;
    /** What the desktop app shares now: { url, path, name, size } or null. */
    this.share = null;
    this.busy = '';
    this.error = '';
    this.open = false;
  }

  /** Called after an export is saved. */
  exported(file) {
    this.file = file;
    this.error = '';
    this.post();
  }

  canShareFiles() {
    try {
      return typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [new File([new Uint8Array(1)], 'video.mp4', { type: 'video/mp4' })] }));
    } catch {
      return false;
    }
  }

  state() {
    const f = this.file;
    return {
      type: 'share-state', desktop: this.host.desktop, file: f ? { name: f.name, path: f.path ?? null, size: f.size ?? 0 } : null,
      share: this.share ? { url: this.share.url, name: this.share.name, size: this.share.size, path: this.share.path } : null,
      busy: this.busy, error: this.error, canShareFiles: !this.host.desktop && this.canShareFiles(), hasProject: this.host.hasProject(),
      services: this.host.services ?? [],
    };
  }

  post() { if (this.open) this.host.popups.post('share', this.state()); }

  set(changes) {
    Object.assign(this, changes);
    this.post();
  }

  /** Opens the Share popup (File › Share, the export progress popup). */
  async show() {
    if (this.host.desktop) this.share = await this.host.native.invoke('share_status').catch(() => null);
    this.error = '';
    this.open = true;
    await this.host.popups.open('share', this.state());
    this.open = false;
  }

  async start(path = this.file?.path) {
    if (!path) return;
    this.set({ busy: 'start', error: '' });
    try {
      const share = await this.host.native.invoke('share_start', { path });
      this.set({ share, busy: '' });
    } catch (error) {
      this.set({ busy: '', error: this.host.native.errorText(error) });
    }
  }

  async stop() {
    await this.host.native.invoke('share_stop').catch(() => {});
    this.set({ share: null, error: '' });
    this.host.notify('info', this.host.t('share.stopped'));
  }

  async copy() {
    if (!this.share) return;
    await this.host.native.clipboardWrite(this.share.url);
    this.host.notify('success', this.host.t('share.copied'));
  }

  folder() {
    const path = this.share?.path ?? this.file?.path;
    if (path) this.host.native.invoke('reveal_path', { path }).catch((error) => this.host.showError('error.open', error));
  }

  /** Web: the share sheet with the file, else a download. */
  async sendFile(bytes, name, type) {
    const file = new File([bytes], name, { type });
    if (this.canShareFiles() && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
        // NotAllowedError (no user gesture left) and the like: download instead.
      }
    }
    await this.host.native.saveFileWeb(file, { name, saveAs: true, mime: type });
  }

  async web() {
    if (!this.file?.bytes) return;
    try {
      await this.sendFile(this.file.bytes, this.file.name, this.file.type || 'application/octet-stream');
    } catch (error) {
      this.set({ error: this.host.native.errorText(error) });
    }
  }

  /** The project package (.myvideoz) for team work: saved and shared (desktop), or sent (web). */
  async sendPackage() {
    if (!this.host.hasProject()) return;
    this.set({ busy: 'package', error: '' });
    try {
      if (this.host.desktop) {
        const path = await this.host.savePackage();
        this.set({ busy: '' });
        if (path) await this.start(path);
      } else {
        const pack = await this.host.buildPackage();
        this.set({ busy: '' });
        if (pack) await this.sendFile(pack.bytes, pack.name, 'application/zip');
      }
    } catch (error) {
      this.set({ busy: '', error: this.host.native.errorText(error) });
    }
  }

  /** To a video service or a cloud drive: its questions come in windows of their own. */
  async upload(service) {
    if (!this.file) return;
    this.set({ busy: 'upload', error: '' });
    try { await this.host.upload(service, this.file); } finally { this.set({ busy: '' }); }
  }

  /** Popup actions (popups.on). */
  bind(popups) {
    popups.on('share-open', () => this.show());
    popups.on('share-start', () => this.start());
    popups.on('share-stop', () => this.stop());
    popups.on('share-copy', () => this.copy());
    popups.on('share-folder', () => this.folder());
    popups.on('share-web', () => this.web());
    popups.on('share-package', () => this.sendPackage());
    popups.on('share-upload', (data) => this.upload(data?.service));
    popups.on('share-accounts', () => this.host.accounts());
    popups.on('share-export', () => this.host.exportVideo());
  }
}
