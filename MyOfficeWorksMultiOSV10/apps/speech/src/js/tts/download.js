// Model download manager (package tts) — DOM-free, unit tested against a fake server.
// Files download one after another with HTTP Range resume: what arrived is kept in the
// storage in parts, so a cancelled / broken download goes on where it stopped. Each file is
// checked against its size and SHA-256 (catalog.js) before the model counts as installed.
//
// storage (async): { has(model, file) → bool, partSize(model, file) → bytes, appendPart(model, file, u8),
//   resetParts(model, file), finish(model, file) → Uint8Array (the whole file, now stored),
//   drop(model, file), setInstalled(model, manifest) }
import { fileUrl, modelBytes } from './catalog.js';

export class DownloadError extends Error {
  constructor(message, { canceled = false, status = 0 } = {}) { super(message); this.canceled = canceled; this.status = status; }
}

export async function sha256Hex(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Bytes per second over the last few seconds. */
export function speedMeter(windowMs = 3000) {
  const pts = [];
  return (bytes, now = Date.now()) => {
    pts.push([now, bytes]);
    while (pts.length > 2 && now - pts[0][0] > windowMs) pts.shift();
    const [t0, b0] = pts[0];
    return now > t0 ? ((bytes - b0) * 1000) / (now - t0) : 0;
  };
}

/**
 * downloadModel(model, { storage, fetch, base, signal, onProgress, chunkBytes, verify }) → manifest
 * onProgress({ model, file, fileIndex, fileCount, received, total, speed, phase: 'download'|'verify'|'done' })
 */
export async function downloadModel(model, { storage, fetch: fetchFn = globalThis.fetch, base, signal, onProgress = () => {}, chunkBytes = 4 << 20, verify = true } = {}) {
  const total = modelBytes(model);
  const files = model.files;
  const meter = speedMeter();
  let done = 0;
  const report = (file, i, extra, phase = 'download') => {
    const received = done + extra;
    onProgress({ model: model.id, file: file?.name || '', fileIndex: i, fileCount: files.length, received, total, speed: meter(received), phase });
  };
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (signal?.aborted) throw new DownloadError('canceled', { canceled: true });
    if (await storage.has(model.id, file.name)) { done += file.size; report(file, i, 0); continue; }
    let have = await storage.partSize(model.id, file.name);
    if (file.size && have > file.size) { await storage.resetParts(model.id, file.name); have = 0; }
    if (!file.size || have < file.size) {
      const headers = have > 0 ? { Range: `bytes=${have}-` } : {};
      let res;
      try { res = await fetchFn(fileUrl(model, file, base), { headers, signal, redirect: 'follow' }); }
      catch (e) { if (signal?.aborted || e?.name === 'AbortError') throw new DownloadError('canceled', { canceled: true }); throw new DownloadError(String(e?.message || e)); }
      if (res.status === 416 && file.size && have === file.size) { /* already complete */ }
      else if (!res.ok) throw new DownloadError(`HTTP ${res.status} — ${file.name}`, { status: res.status });
      else {
        if (have > 0 && res.status !== 206) { await storage.resetParts(model.id, file.name); have = 0; }   // the server ignored Range: start over
        const reader = res.body.getReader();
        let buf = [], bufLen = 0;
        const flush = async () => {
          if (!bufLen) return;
          const u8 = new Uint8Array(bufLen);
          let o = 0;
          for (const b of buf) { u8.set(b, o); o += b.length; }
          buf = []; bufLen = 0;
          await storage.appendPart(model.id, file.name, u8);
        };
        try {
          for (;;) {
            const { done: end, value } = await reader.read();
            if (end) break;
            buf.push(value); bufLen += value.length; have += value.length;
            if (bufLen >= chunkBytes) await flush();
            report(file, i, have);
          }
          await flush();
        } catch (e) {
          await flush().catch(() => {});   // keep what arrived: the next start resumes from here
          if (signal?.aborted || e?.name === 'AbortError') throw new DownloadError('canceled', { canceled: true });
          throw new DownloadError(String(e?.message || e));
        }
      }
    }
    if (file.size && have !== file.size) throw new DownloadError(`size mismatch — ${file.name} (${have} / ${file.size})`);
    report(file, i, have, 'verify');
    const bytes = await storage.finish(model.id, file.name);
    if (verify && file.sha256) {
      const got = await sha256Hex(bytes);
      if (got !== file.sha256) { await storage.drop(model.id, file.name); throw new DownloadError(`checksum mismatch — ${file.name}`); }
    }
    done += file.size || bytes.length;
    report(file, i, 0);
  }
  const manifest = { model: model.id, repo: model.repo, files: files.map((f) => ({ name: f.name, size: f.size })), at: new Date().toISOString() };
  await storage.setInstalled(model.id, manifest);
  onProgress({ model: model.id, file: '', fileIndex: files.length, fileCount: files.length, received: total, total, speed: 0, phase: 'done' });
  return manifest;
}

/** In-memory storage (unit tests; also the shape the IndexedDB storage follows). */
export function memoryStorage() {
  const parts = new Map(), files = new Map(), installed = new Map();
  const k = (m, f) => `${m}/${f}`;
  return {
    parts, files, installed,
    async has(m, f) { return files.has(k(m, f)); },
    async partSize(m, f) { return (parts.get(k(m, f)) || []).reduce((a, b) => a + b.length, 0); },
    async appendPart(m, f, u8) { const l = parts.get(k(m, f)) || []; l.push(u8); parts.set(k(m, f), l); },
    async resetParts(m, f) { parts.delete(k(m, f)); },
    async finish(m, f) {
      const l = parts.get(k(m, f)) || [];
      const n = l.reduce((a, b) => a + b.length, 0);
      const u8 = new Uint8Array(n);
      let o = 0;
      for (const b of l) { u8.set(b, o); o += b.length; }
      parts.delete(k(m, f)); files.set(k(m, f), u8);
      return u8;
    },
    async drop(m, f) { files.delete(k(m, f)); parts.delete(k(m, f)); },
    async setInstalled(m, man) { installed.set(m, man); },
  };
}
