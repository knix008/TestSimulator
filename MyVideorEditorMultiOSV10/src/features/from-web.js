// Files from the web: from an address the user types (a shared link of a cloud drive too), and
// subtitles found through the OpenSubtitles service with the user's own key.
import { kindOf } from '../convert/formats.js';
import { twoLetters } from '../convert/subtitles.js';
import { languageName, languageOptions } from '../ai/languages.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';
import { directAddress, fetchFile, request } from '../platform/net.js';

const isAbort = (error) => error?.name === 'AbortError';

/** Fetches what is at an address, with a progress popup: a source { name, path | file, size }, or null. */
export async function fetchFromAddress(app, text) {
  const url = directAddress(text);
  if (!url) { app.notify('error', t('net.notAddress')); return null; }
  try {
    const got = await app.ai.withProgress({ title: t('net.fetching'), icon: 'fromLink', text: new URL(url).host }, async ({ signal, post }) => fetchFile(url, {
      signal, dir: app.desktop ? await native.invoke('media_folder', { kind: 'video' }) : '',
      onProgress: (done, total) => post({ text: new URL(url).host, done, total, bytes: true }),
    }));
    if (!kindOf(got.name, got.type)) throw new Error(t('net.notMedia', { name: got.name }));
    return got;
  } catch (error) { if (isAbort(error)) { app.notify('info', t('engine.stopped')); return null; } throw error; }
}

/** Asks for an address and fetches it. */
export async function fromAddress(app) {
  const answer = await app.popups.open('form', {
    title: t('net.title'), icon: 'fromLink', ok: t('net.get'), okIcon: 'download', note: t(app.desktop ? 'net.note' : 'net.noteWeb'),
    fields: [{ key: 'url', type: 'text', label: t('net.address'), icon: 'link', placeholder: 'https://', required: true }],
  });
  return answer ? fetchFromAddress(app, answer.url) : null;
}

// ───────────────────────── subtitles

const API = 'https://api.opensubtitles.com/api/v1';
/** "My.Film.2019.1080p.x264-ABC.mkv" → "My Film 2019". */
export function titleOfFile(name) {
  const base = String(name).replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ').replace(/[[({][^\])}]*[\])}]/g, ' ');
  return base.replace(/\b(2160p|1080p|720p|480p|4k|uhd|hdr|web-?dl|webrip|blu-?ray|bdrip|brrip|dvdrip|hdtv|x26[45]|h ?26[45]|hevc|aac|ac3|dts)\b.*$/i, '').replace(/\s+/g, ' ').trim() || base.trim();
}

/** The first or last bytes of a source without reading all of it. */
async function edges(source, part) {
  if (source.file) return source.file.size < part ? null : { size: source.file.size, pieces: await Promise.all([source.file.slice(0, part), source.file.slice(source.file.size - part)].map((b) => b.arrayBuffer())) };
  const size = await native.invoke('file_size', { path: source.path });
  if (size < part) return null;
  await native.allowMedia([source.path]);
  const piece = async (from) => { const r = await fetch(native.mediaUrl(source.path), { headers: { Range: `bytes=${from}-${from + part - 1}` } }); return (await r.arrayBuffer()).slice(0, part); };
  return { size, pieces: [await piece(0), await piece(size - part)] };
}

/** The service's file mark: size + the sum of the first and last 64 KB as 64-bit numbers ('' for tiny files). */
export async function fileMark(source) {
  const found = await edges(source, 65536);
  if (!found || found.pieces.some((p) => p.byteLength < 65536)) return '';
  let sum = BigInt(found.size);
  for (const piece of found.pieces) { const view = new DataView(piece); for (let i = 0; i < 65536; i += 8) sum = BigInt.asUintN(64, sum + view.getBigUint64(i, true)); }
  return sum.toString(16).padStart(16, '0');
}

/** The list of the service as choices: [{ id, name, title, detail, language, exact, count }], the file's own first. */
export function readFound(data) {
  return (data?.data ?? []).flatMap(({ attributes: a }) => (a?.files?.length ? [{
    id: a.files[0].file_id, name: a.files[0].file_name || a.release || 'subtitles', title: a.release || a.files[0].file_name, language: twoLetters(String(a.language).split('-')[0]) || a.language, exact: Boolean(a.moviehash_match), count: Number(a.download_count) || 0,
    film: [a.feature_details?.title, a.feature_details?.year].filter(Boolean).join(' · '),
  }] : [])).sort((a, b) => Number(b.exact) - Number(a.exact) || b.count - a.count);
}

async function ask(app, path, options = {}) {
  const { subtitleKey, subtitleServer } = app.settings().services;
  const answer = await request({ ...options, url: `${subtitleServer || API}${path}`, headers: { 'Api-Key': subtitleKey, Accept: 'application/json', 'X-User-Agent': `MyVideoEditor v${app.version()}` } });
  if (answer.status === 401 || answer.status === 403) { app.updateSettings({ services: { ...app.settings().services, subtitleKey: '' } }, { quiet: true }); throw new Error(t('subs.badKey')); }
  if (!answer.ok) throw new Error(answer.json()?.message || t('net.status', { status: answer.status }));
  return answer.json();
}

async function keyReady(app) {
  if (app.settings().services.subtitleKey) return true;
  const answer = await app.popups.open('form', {
    title: t('subs.title'), icon: 'subtitleSearch', ok: t('common.ok'), note: t('subs.keyNote'),
    fields: [{ key: 'key', type: 'password', label: t('subs.key'), icon: 'lock', required: true }, { key: 'site', type: 'link', label: t('subs.getKey'), icon: 'fromLink', value: 'https://www.opensubtitles.com/consumers' }],
  });
  if (!answer) return false;
  app.updateSettings({ services: { ...app.settings().services, subtitleKey: answer.key.trim() } }, { quiet: true });
  return true;
}

/** Looks subtitles up for a video and fetches the one chosen: { source, language }, or null. */
export async function findSubtitles(app, source) {
  if (!await keyReady(app)) return null;
  const language = app.settings().services.subtitleLanguage || app.language();
  const asked = await app.popups.open('form', {
    title: t('subs.title'), icon: 'subtitleSearch', ok: t('subs.search'), okIcon: 'search', note: t('subs.note'),
    fields: [
      { key: 'query', type: 'text', label: t('subs.query'), icon: 'fileVideo', value: source ? titleOfFile(source.name) : '', required: true },
      { key: 'language', type: 'select', label: t('ai.language'), icon: 'globe', value: language, options: languageOptions(app.language()) },
    ],
  });
  if (!asked) return null;
  app.updateSettings({ services: { ...app.settings().services, subtitleLanguage: asked.language } }, { quiet: true });
  const mark = source ? await fileMark(source).catch(() => '') : '';
  const found = readFound(await ask(app, `/subtitles?${new URLSearchParams({ languages: asked.language, ...(mark ? { moviehash: mark } : {}), query: asked.query.toLowerCase() })}`));
  if (!found.length) { app.notify('info', t('subs.none')); return null; }
  const choice = await app.popups.open('form', {
    title: t('subs.found', { count: found.length }), icon: 'subtitleSearch', ok: t('subs.get'), okIcon: 'download',
    fields: [{ key: 'id', type: 'list', label: t('subs.title'), icon: 'captions', value: found[0].id, options: found.map((f) => [f.id, f.title, [f.film, languageName(f.language, app.language()), t('subs.count', { count: f.count }), f.exact ? t('subs.exact') : ''].filter(Boolean).join(' · ')]) }],
  });
  if (!choice) return null;
  const link = await ask(app, '/download', { method: 'POST', body: { file_id: choice.id, sub_format: 'srt' } });
  if (!link?.link) throw new Error(link?.message || t('subs.none'));
  const file = await request({ url: link.link });
  if (!file.ok) throw new Error(t('net.status', { status: file.status }));
  const picked = found.find((f) => f.id === choice.id);
  const name = /\.srt$/i.test(link.file_name ?? '') ? link.file_name : `${picked.name.replace(/\.\w+$/, '')}.srt`;
  return { source: { name, file: new File([file.bytes], name, { type: 'application/x-subrip' }), size: file.bytes.length }, language: picked.language };
}

