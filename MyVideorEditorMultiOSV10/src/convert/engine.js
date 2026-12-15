// One way to run FFmpeg everywhere: the desktop app runs the installed (or downloaded) program, the
// browser runs the WebAssembly build, fetched once on demand and kept in the browser. The desktop app
// falls back to the WebAssembly build when there is no FFmpeg. The same argument lists work in both.
import { encodeInBrowser, gentle, missingCodecs, splitForBrowser } from './browser-codecs.js';
import * as native from '../platform/native.js';
import { store } from '../ai/store.js';
import { kindOf } from './formats.js';
import { readLog, readProbe } from './args.js';
import { t } from '../i18n.js';

const CORE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core';
/** Subtitles burnt in by the WebAssembly build need a font of their own (there are no system fonts). */
const FONT = 'https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-kr@5.2.5/files/noto-sans-kr-korean-400-normal.woff';
export const CORE_MB = 31;

const extension = (name) => (/\.([a-z0-9]{1,8})$/i.exec(name ?? '')?.[1] ?? 'bin').toLowerCase();
export class Stopped extends Error { constructor() { super(t('engine.stopped')); this.name = 'AbortError'; } }

let jobs = 0;

/** A file to read: { name, path } on the desktop, { name, file } in the browser (or made here). */
export const sourceOf = (value) => (typeof value === 'string' ? { name: value.split(/[\\/]/).pop(), path: value, size: 0 } : { name: value.name ?? 'file', file: value, size: value.size ?? 0 });

export async function fetchKept(url, onProgress) {
  const kept = await store.get(url).catch(() => null);
  if (kept) return kept;
  const response = await fetch(url).catch((error) => { throw new Error(t('engine.offline'), { cause: error }); });
  if (!response.ok) throw new Error(`${t('engine.offline')} (${response.status})`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const parts = [];
  let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    parts.push(value);
    done += value.length;
    onProgress?.(done, Math.max(total, done));
  }
  const bytes = await new Blob(parts).arrayBuffer();
  await store.put(url, bytes).catch(() => {});
  return bytes;
}

class WasmEngine {
  constructor() { this.worker = null; this.waiting = new Map(); this.queue = Promise.resolve(); this.encoders = null; }

  async kept() { return (await store.list().catch(() => [])).some((e) => e.key === `${CORE}.wasm`); }

  async load(onProgress) {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const js = await fetchKept(`${CORE}.js`);
      const wasm = await fetchKept(`${CORE}.wasm`, onProgress);
      this.worker = new Worker(new URL('./ffmpeg-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => this.answer(data);
      this.worker.onerror = (event) => { for (const entry of this.waiting.values()) entry.reject(new Error(event.message || t('engine.failed'))); this.waiting.clear(); this.drop(); };
      await this.ask({ type: 'load', js, wasm });
    })();
    this.loading.catch(() => { this.loading = null; });
    return this.loading;
  }

  drop() { this.worker?.terminate(); this.worker = null; this.loading = null; }

  answer(data) {
    const entry = this.waiting.get(data.id);
    if (!entry) return;
    if (data.type === 'progress') { entry.onProgress?.(data); return; }
    this.waiting.delete(data.id);
    if (data.type === 'done') { entry.resolve(data); return; }
    // A failed run can leave the program's memory in pieces: the next one starts afresh.
    if (data.crashed) this.drop();
    entry.reject(Object.assign(new Error(data.message), { fault: data.fault === true }));
  }

  ask(message, onProgress) {
    const id = `w${jobs += 1}`;
    return new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject, onProgress }); this.worker.postMessage({ ...message, id }); });
  }

  /** One run at a time: the worker is single-threaded. */
  run(message, { signal, onProgress } = {}) {
    const turn = this.queue.then(async () => {
      const stop = () => { for (const entry of this.waiting.values()) entry.reject(new Stopped()); this.waiting.clear(); this.drop(); };
      signal?.addEventListener('abort', stop, { once: true });
      const once = async () => {
        if (signal?.aborted) throw new Stopped();
        await this.load();
        if (signal?.aborted) throw new Stopped();
        return this.ask({ type: 'run', ...message }, onProgress);
      };
      // After many runs the program can trip over its own memory: the same job then works in a fresh one.
      try { return await once().catch((error) => { if (!error.fault) throw error; return once(); }); } finally { signal?.removeEventListener('abort', stop); }
    });
    this.queue = turn.catch(() => {});
    return turn;
  }

  async listEncoders() {
    if (!this.encoders) {
      const { log } = await this.run({ steps: [['-encoders']] });
      const missing = await missingCodecs();
      this.encoders = [...log.matchAll(/^\s*[VAS][F.][S.][X.][B.][D.]\s+(\S+)/gm)].map((m) => m[1]).filter((name) => name !== '=' && !missing.includes(name));
    }
    return this.encoders;
  }
}

class Engine {
  constructor() { this.wasm = new WasmEngine(); this.custom = () => ''; this.found = null; this.progress = new Map(); this.listening = null; }

  /** What runs the conversions: { kind: 'native' | 'wasm', ready, version, source, path, encoders }. */
  async info({ fresh = false } = {}) {
    if (fresh) this.found = null;
    if (native.isDesktop()) {
      this.found ??= await native.invoke('ffmpeg_info', { custom: this.custom() }).catch(() => null);
      if (this.found?.path) return { kind: 'native', ready: true, ...this.found };
      this.found = null;
    }
    return { kind: 'wasm', ready: Boolean(this.wasm.worker) || await this.wasm.kept(), version: '5.1 (WebAssembly)', source: 'wasm', path: null, encoders: this.wasm.encoders ?? [] };
  }

  /** Ready to run, with the list of encoders (downloads the WebAssembly build when it is the one to use). */
  async ensure(onProgress) {
    const info = await this.info();
    if (info.kind === 'native') return info;
    await this.wasm.load(onProgress);
    return { ...info, ready: true, encoders: await this.wasm.listEncoders() };
  }

  async listen() {
    this.listening ??= native.listen('ffmpeg-progress', (p) => this.progress.get(p.job)?.(p));
    await this.listening;
  }

  /** The file's path for the desktop program; a Blob is first written to the scratch folder. */
  async pathOf(source, cleanup) {
    if (source.path) return source.path;
    const path = await native.invoke('scratch_path', { name: `in.${extension(source.name)}` });
    await native.writeBinaryFile(path, new Uint8Array(await source.file.arrayBuffer()));
    cleanup?.push(path);
    return path;
  }

  async blobOf(source) {
    if (source.file) return source.file;
    await native.allowMedia([source.path]);
    const response = await fetch(native.mediaUrl(source.path));
    if (!response.ok) throw new Error(t('engine.unreadable', { name: source.name }));
    return response.blob();
  }

  /**
   * Runs FFmpeg. `build({ inputs, output, passlog, fonts })` answers the argument lists (one per pass).
   * `inputs`: sources in order; `target`: { ext } and, on the desktop, optionally { path }.
   * Answers { path } (desktop program) or { blob }.
   */
  async run({ inputs, target, build, type = '', seconds = 0, signal, onProgress, needsFont = false }) {
    const info = await this.ensure();
    const report = (p) => onProgress?.({ value: seconds ? Math.min(0.999, Math.max(0, p.seconds) / seconds) : 0, ...p });
    if (info.kind === 'native') {
      await this.listen();
      const cleanup = [];
      const paths = [];
      for (const source of inputs) paths.push(await this.pathOf(source, cleanup));
      const output = target.path ?? await native.invoke('scratch_path', { name: `${target.name ?? 'out'}.${target.ext}` });
      const passlog = await native.invoke('scratch_path', { name: `pass${jobs += 1}` });
      const steps = await build({ inputs: paths, output, passlog, info });
      try {
        for (const [index, args] of steps.entries()) {
          if (signal?.aborted) throw new Stopped();
          const job = `job${jobs += 1}`;
          this.progress.set(job, (p) => report({ ...p, value: seconds ? Math.min(0.999, (index + p.seconds / seconds) / steps.length) : 0 }));
          const stop = () => native.invoke('ffmpeg_stop', { job, finish: false });
          signal?.addEventListener('abort', stop, { once: true });
          try {
            const outcome = await native.invoke('ffmpeg_run', { job, args, custom: this.custom() });
            if (outcome.stopped) throw new Stopped();
            this.lastLog = outcome.log;
          } finally { this.progress.delete(job); signal?.removeEventListener('abort', stop); }
        }
        return { path: output };
      } finally {
        for (const path of cleanup) native.invoke('scratch_remove', { path }).catch(() => {});
        if (steps.length > 1) for (const ext of ['-0.log', '-0.log.mbtree']) native.invoke('scratch_remove', { path: `${passlog}${ext}` }).catch(() => {});
      }
    }
    const files = [];
    for (const [i, source] of inputs.entries()) files.push({ name: `in${i}.${extension(source.name)}`, data: await this.blobOf(source) });
    const writes = needsFont ? [{ name: 'font.woff', data: new Uint8Array(await fetchKept(FONT)) }] : [];
    const name = `out.${target.ext}`;
    const steps = (await build({ inputs: files.map((f) => `/in/${f.name}`), output: `/out/${name}`, passlog: '/out/pass', info, fonts: needsFont ? '/out' : '' })).map(gentle);
    const browser = splitForBrowser(steps[steps.length - 1]);
    if (browser) {
      const bytes = await this.throughBrowser(browser, { files, writes, name, seconds, signal, onProgress });
      const blob = new Blob([bytes], { type });
      if (target.path) { await native.writeBinaryFile(target.path, bytes); return { path: target.path, blob }; }
      return { blob };
    }
    let step = 0;
    let last = 0;
    const { bytes, log } = await this.wasm.run({ files, writes, steps, output: name }, {
      signal, onProgress: (p) => { if (p.seconds < last - 0.5) step = Math.min(steps.length - 1, step + 1); last = p.seconds; report({ ...p, value: seconds ? Math.min(0.999, (step + p.seconds / seconds) / steps.length) : 0 }); },
    });
    this.lastLog = log;
    const blob = new Blob([bytes], { type });
    if (target.path) { await native.writeBinaryFile(target.path, bytes); return { path: target.path, blob }; }
    return { blob };
  }

  /** A conversion whose picture the browser encodes (browser-codecs.js): copy, encode, put together. */
  async throughBrowser(plan, { files, writes, name, seconds, signal, onProgress }) {
    const share = (from, part) => (p) => onProgress?.({ value: from + part * Math.min(1, typeof p === 'number' ? p : seconds ? p.seconds / seconds : 0) });
    const { bytes } = await this.wasm.run({ files, writes, steps: [plan.middle('/out/middle.mkv')], output: 'middle.mkv' }, { signal, onProgress: share(0, 0.3) });
    const middle = new Blob([bytes], { type: 'video/x-matroska' });
    const facts = await this.probe({ name: 'middle.mkv', file: middle });
    const fps = facts.fps || 30;
    const picture = await encodeInBrowser(middle, plan, { fps, seconds: facts.duration }, { signal, onProgress: share(0.3, 0.68) });
    const made = await this.wasm.run({ files: [{ name: `picture.${picture.ext}`, data: picture.blob }, { name: 'middle.mkv', data: middle }], steps: [plan.last({ picture: `/in/picture.${picture.ext}`, middle: '/in/middle.mkv', fps })], output: name }, { signal });
    this.lastLog = made.log;
    return made.bytes;
  }

  /** Runs FFmpeg for what it says (scene scores, levels …): `args` after the input; answers the log. */
  async log(source, args, { seconds = 0, signal, onProgress } = {}) {
    const info = await this.ensure();
    const report = (p) => onProgress?.({ value: seconds ? Math.min(0.999, Math.max(0, p.seconds) / seconds) : 0 });
    if (info.kind !== 'native') {
      const name = `in0.${extension(source.name)}`;
      return (await this.wasm.run({ files: [{ name, data: await this.blobOf(source) }], steps: [['-i', `/in/${name}`, ...args, '-f', 'null', '-']] }, { signal, onProgress: report })).log;
    }
    await this.listen();
    const cleanup = [];
    const path = await this.pathOf(source, cleanup);
    const job = `log${jobs += 1}`;
    const stop = () => native.invoke('ffmpeg_stop', { job, finish: false });
    this.progress.set(job, report);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const outcome = await native.invoke('ffmpeg_run', { job, args: ['-i', path, ...args, '-f', 'null', '-'], custom: this.custom() });
      if (outcome.stopped) throw new Stopped();
      return outcome.log;
    } finally {
      this.progress.delete(job);
      signal?.removeEventListener('abort', stop);
      for (const p of cleanup) native.invoke('scratch_remove', { path: p }).catch(() => {});
    }
  }

  /** Width, length, codecs … of a file. */
  async probe(source) {
    // An animated GIF is a video to FFmpeg (its picture reader takes no -loop).
    const kind = extension(source.name) === 'gif' ? 'video' : kindOf(source.name, source.file?.type);
    const info = await this.ensure();
    if (info.kind === 'native') {
      const cleanup = [];
      const path = await this.pathOf(source, cleanup);
      try { return readProbe(await native.invoke('ffmpeg_probe', { path, custom: this.custom() }), kind === 'image' ? 'image' : undefined); } catch {
        // An FFmpeg without its ffprobe: the facts are in the log.
        const outcome = await native.invoke('ffmpeg_run', { job: `probe${jobs += 1}`, args: ['-i', path, '-t', '0.01', '-f', 'null', '-'], custom: this.custom() });
        return readLog(outcome.log, kind === 'image' ? 'image' : undefined);
      } finally { for (const p of cleanup) native.invoke('scratch_remove', { path: p }).catch(() => {}); }
    }
    const data = await this.blobOf(source);
    const { log } = await this.wasm.run({ files: [{ name: `in0.${extension(source.name)}`, data }], steps: [['-i', `/in/in0.${extension(source.name)}`]] });
    const facts = readLog(log, kind === 'image' ? 'image' : undefined);
    if (!facts.hasVideo && !facts.hasAudio) throw new Error(t('engine.unreadable', { name: source.name }));
    return { ...facts, size: data.size };
  }

  /** The bytes of a result (a desktop result is read from its file; `keep` false removes a scratch file). */
  async blob(result, type = '', { keep = false } = {}) {
    if (result.blob) return result.blob;
    const response = await fetch(native.mediaUrl(result.path));
    const blob = new Blob([await response.arrayBuffer()], { type });
    if (!keep) native.invoke('scratch_remove', { path: result.path }).catch(() => {});
    return blob;
  }
}

export const engine = new Engine();
