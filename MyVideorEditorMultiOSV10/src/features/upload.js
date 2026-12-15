// Sending a finished video to a service: YouTube, Google Drive, Vimeo and TikTok. The app has no account
// of its own with them: the user registers an application with the service and gives its client ID (or an
// access token) here, kept in settings.services on this computer.
//
// Signing in: on the desktop in the system's browser, answered to an address on this computer (net.rs
// login_*); in the browser in a window answered to login.html. Files go in parts, so a broken line
// costs one part and not the whole file.
import { t } from '../i18n.js';
import * as native from '../platform/native.js';
import { request, sendFile } from '../platform/net.js';

const aborted = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });
/** Google takes parts in multiples of 256 KB. */
const PART = 32 << 20;
const TIKTOK_PART = 32 << 20;

/** Where each service answers (tests put a stand-in here). */
export const ADDRESSES = {
  googleLogin: 'https://accounts.google.com/o/oauth2/v2/auth',
  googleToken: 'https://oauth2.googleapis.com/token',
  youtube: 'https://www.googleapis.com/upload/youtube/v3/videos',
  drive: 'https://www.googleapis.com/upload/drive/v3/files',
  vimeo: 'https://api.vimeo.com',
  tiktokLogin: 'https://www.tiktok.com/v2/auth/authorize/',
  tiktok: 'https://open.tiktokapis.com',
};

/** Opens the sign-in page in the system's browser (tests answer it themselves). */
export const outside = { open: native.openExternal };

const GOOGLE = {
  login: 'googleLogin', token: 'googleToken', id: 'googleId', secret: 'googleSecret', refresh: 'googleRefresh', idName: 'client_id',
  help: 'https://console.cloud.google.com/apis/credentials', extra: { access_type: 'offline', prompt: 'consent' },
};
const TIKTOK = { login: 'tiktokLogin', id: 'tiktokId', secret: 'tiktokSecret', refresh: 'tiktokRefresh', idName: 'client_key', help: 'https://developers.tiktok.com/apps', extra: {} };
const YOUTUBE_VISIBILITY = ['private', 'unlisted', 'public'];
const VIMEO_VISIBILITY = { private: 'nobody', unlisted: 'unlisted', public: 'anybody' };

export const UPLOADS = {
  youtube: { icon: 'uploadVideo', name: 'YouTube', account: GOOGLE, scope: 'https://www.googleapis.com/auth/youtube.upload', title: 100, text: 5000, tags: true, visibility: YOUTUBE_VISIBILITY, kids: true },
  drive: { icon: 'cloudDrive', name: 'Google Drive', account: GOOGLE, scope: 'https://www.googleapis.com/auth/drive.file', title: 200, text: 4000 },
  vimeo: { icon: 'uploadVideo', name: 'Vimeo', token: 'vimeoToken', help: 'https://developer.vimeo.com/apps', title: 128, text: 5000, visibility: YOUTUBE_VISIBILITY },
  // Its servers refuse web pages; the user finishes the post in the TikTok app.
  tiktok: { icon: 'phone', name: 'TikTok', account: TIKTOK, scope: 'video.upload', desktopOnly: true },
};
export const uploadServices = (desktop = native.isDesktop()) => Object.entries(UPLOADS).filter(([, s]) => desktop || !s.desktopOnly).map(([id, s]) => ({ id, name: s.name, icon: s.icon }));

// ───────────────────────── signing in

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(48)));
/** What the service can check the later request against (PKCE). TikTok wants it in hex. */
export async function challengeOf(verifier, account) {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return account.idName === 'client_key' ? hex(sum) : base64url(sum);
}

/** Access tokens of this session by account and scope: { token, until }. */
const tokens = new Map();
export const forgetTokens = () => tokens.clear();

const keep = (app, patch) => app.updateSettings({ services: { ...app.settings().services, ...patch } }, { quiet: true });
const form = (fields) => new URLSearchParams(fields).toString();
const wrong = (answer) => {
  const data = answer.json() ?? {};
  const detail = data.error_description ?? data.error?.message ?? data.developer_message ?? (typeof data.error === 'string' ? data.error : '');
  return new Error(`${t('net.status', { status: answer.status })}${detail ? ` — ${detail}` : ''}`);
};

/** Waits for login.html in the browser. */
function webAnswer(state, signal) {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel('myvideoeditor-login');
    const end = (done, value) => { channel.close(); signal?.removeEventListener('abort', stop); done(value); };
    const stop = () => end(reject, aborted());
    signal?.addEventListener('abort', stop, { once: true });
    channel.onmessage = ({ data }) => { if (data?.state === state) end(resolve, data); };
  });
}

async function tokenRequest(account, fields) {
  const url = account === TIKTOK ? `${ADDRESSES.tiktok}/v2/oauth/token/` : ADDRESSES[account.token];
  const answer = await request({ method: 'POST', url, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(fields) });
  const data = answer.json();
  if (!answer.ok || !data?.access_token) throw wrong(answer);
  return data;
}

/** A token for the service, from this session, the kept sign-in, or by signing in now. */
async function accessToken(app, service, signal) {
  const { account, scope } = service;
  const s = app.settings().services;
  if (service.token) return s[service.token];
  const key = `${account.id}:${scope}`;
  const have = tokens.get(key);
  if (have && have.until > Date.now() + 60_000) return have.token;
  const secret = s[account.secret] ? { client_secret: s[account.secret] } : {};
  const remember = (data) => {
    tokens.set(key, { token: data.access_token, until: Date.now() + (Number(data.expires_in) || 3600) * 1000 });
    if (data.refresh_token && native.isDesktop()) keep(app, { [account.refresh]: { ...app.settings().services[account.refresh], [scope]: data.refresh_token } });
    return data.access_token;
  };
  const kept = s[account.refresh]?.[scope];
  if (kept) {
    try { return remember(await tokenRequest(account, { [account.idName]: s[account.id], ...secret, grant_type: 'refresh_token', refresh_token: kept })); } catch (error) {
      if (signal?.aborted) throw aborted();
      // The sign-in was withdrawn or has run out: sign in again.
      keep(app, { [account.refresh]: { ...s[account.refresh], [scope]: undefined } });
      console.warn('sign-in', error);
    }
  }
  const state = random();
  const common = { [account.idName]: s[account.id], scope, state, ...account.extra };
  if (!native.isDesktop()) {
    const { access_type: _a, ...rest } = common;
    const back = new URL('../login.html', import.meta.url).href;
    const waiting = webAnswer(state, signal);
    const url = `${ADDRESSES[account.login]}?${form({ ...rest, response_type: 'token', redirect_uri: back })}`;
    if (!globalThis.open(url, '_blank', 'popup,width=560,height=720')) await app.ask({ icon: 'account', title: t('upload.signIn'), message: t('upload.openWindow'), buttons: [{ id: 'ok', label: t('upload.signIn'), icon: 'account', primary: true }] }).then((id) => { if (id === 'ok') globalThis.open(url, '_blank', 'popup,width=560,height=720'); });
    const data = await waiting;
    if (!data.access_token) throw new Error(t('upload.notSignedIn', { reason: data.error ?? '' }));
    return remember(data);
  }
  const port = await native.invoke('login_open');
  const back = `http://127.0.0.1:${port}/${account === TIKTOK ? 'callback/' : ''}`;
  const verifier = random();
  const url = `${ADDRESSES[account.login]}?${form({ ...common, response_type: 'code', redirect_uri: back, code_challenge: await challengeOf(verifier, account), code_challenge_method: 'S256' })}`;
  const stop = () => native.invoke('login_stop', { port });
  signal?.addEventListener('abort', stop, { once: true });
  let data;
  try {
    await outside.open(url);
    data = Object.fromEntries(new URLSearchParams(await native.invoke('login_wait', { port }).catch((error) => { throw signal?.aborted ? aborted() : new Error(native.errorText(error)); })));
  } finally { signal?.removeEventListener('abort', stop); }
  if (data.state !== state || !data.code) throw new Error(t('upload.notSignedIn', { reason: data.error_description ?? data.error ?? '' }));
  return remember(await tokenRequest(account, { [account.idName]: s[account.id], ...secret, grant_type: 'authorization_code', code: data.code, code_verifier: verifier, redirect_uri: back }));
}

// ───────────────────────── sending

/** Sends in parts and starts a part again when the line breaks; `send(from, length)` → the next position. */
async function inParts(size, part, send, signal) {
  let from = 0;
  let tries = 0;
  while (from < size || size === 0) {
    if (signal?.aborted) throw aborted();
    try {
      const next = await send(from, Math.min(part, size - from));
      tries = 0;
      if (next == null) return;
      from = next;
    } catch (error) {
      if (signal?.aborted) throw aborted();
      tries += 1;
      if (error.final || tries > 4) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 400 * 2 ** tries); });
    }
  }
}
const refuse = (answer) => Object.assign(wrong(answer), { final: answer.status < 500 && answer.status !== 429 && answer.status !== 408 });

/** The resumable protocol of Google's services: what the service answers at the end. */
async function toGoogle({ url, meta, token, source, size, type }, { signal, onProgress }) {
  const opened = await request({ method: 'POST', url, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': type }, body: JSON.stringify(meta) }, { signal });
  const to = opened.headers.location;
  if (!opened.ok || !to) throw wrong(opened);
  let result = null;
  let broken = false;
  const received = (answer, otherwise) => { const m = /bytes=0-(\d+)/.exec(answer.headers.range ?? ''); return m ? Number(m[1]) + 1 : otherwise; };
  await inParts(size, PART, async (from, length) => {
    let at = from;
    if (broken) {
      const asked = await request({ method: 'PUT', url: to, headers: { 'Content-Range': `bytes */${size}` }, body: new Uint8Array(0) }, { signal });
      if (asked.ok) { result = asked.json(); return null; }
      if (asked.status !== 308) throw refuse(asked);
      at = received(asked, 0);
      broken = false;
      if (at !== from) return at;
    }
    broken = true;
    const answer = await sendFile({ url: to, headers: { 'Content-Type': type, 'Content-Range': `bytes ${at}-${at + length - 1}/${size}` }, source, from: at, length }, { signal, onProgress });
    if (answer.ok) { result = answer.json(); return null; }
    if (answer.status !== 308) throw refuse(answer);
    broken = false;
    return received(answer, at + length);
  }, signal);
  return result;
}

const senders = {
  async youtube(job, watch) {
    const { title, description, tags, visibility, kids } = job.details;
    const meta = { snippet: { title, description, tags: tagsOf(tags), categoryId: '22' }, status: { privacyStatus: visibility, selfDeclaredMadeForKids: Boolean(kids) } };
    const done = await toGoogle({ ...job, url: `${ADDRESSES.youtube}?uploadType=resumable&part=snippet,status`, meta }, watch);
    if (!done?.id) throw new Error(t('upload.noAnswer'));
    return { link: `https://youtu.be/${done.id}`, manage: `https://studio.youtube.com/video/${done.id}/edit` };
  },
  async drive(job, watch) {
    const { title, description } = job.details;
    const ending = /\.\w{2,5}$/.exec(job.name)?.[0] ?? '';
    const done = await toGoogle({ ...job, url: `${ADDRESSES.drive}?uploadType=resumable&fields=id,webViewLink`, meta: { name: title.endsWith(ending) ? title : title + ending, description, mimeType: job.type } }, watch);
    if (!done?.id) throw new Error(t('upload.noAnswer'));
    return { link: done.webViewLink ?? `https://drive.google.com/file/d/${done.id}/view` };
  },
  async vimeo({ details, token, source, size }, { signal, onProgress }) {
    const headers = { Authorization: `bearer ${token}`, Accept: 'application/vnd.vimeo.*+json;version=3.4', 'Content-Type': 'application/json' };
    const made = await request({ method: 'POST', url: `${ADDRESSES.vimeo}/me/videos`, headers, body: { upload: { approach: 'tus', size: String(size) }, name: details.title, description: details.description, privacy: { view: VIMEO_VISIBILITY[details.visibility] } } }, { signal });
    const video = made.json();
    const to = video?.upload?.upload_link;
    if (!made.ok || !to) throw wrong(made);
    const tus = { 'Tus-Resumable': '1.0.0' };
    const offset = (answer) => { if (!answer.ok) throw refuse(answer); return Number(answer.headers['upload-offset']); };
    let broken = false;
    await inParts(size, PART, async (from, length) => {
      if (broken) { const at = offset(await request({ method: 'HEAD', url: to, headers: tus }, { signal })); broken = false; return at; }
      broken = true;
      const at = offset(await sendFile({ method: 'PATCH', url: to, headers: { ...tus, 'Upload-Offset': String(from), 'Content-Type': 'application/offset+octet-stream' }, source, from, length }, { signal, onProgress }));
      broken = false;
      return Number.isFinite(at) ? at : from + length;
    }, signal);
    return { link: video.link, manage: video.manage_link ?? null };
  },
  async tiktok({ token, source, size, type }, { signal, onProgress }) {
    // Every part but the last is the same size; the last one may be up to twice as long.
    const count = Math.max(1, Math.floor(size / TIKTOK_PART));
    const part = count === 1 ? size : TIKTOK_PART;
    const opened = await request({ method: 'POST', url: `${ADDRESSES.tiktok}/v2/post/publish/inbox/video/init/`, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: part, total_chunk_count: count } }) }, { signal });
    const to = opened.json()?.data?.upload_url;
    if (!opened.ok || !to) throw wrong(opened);
    for (let i = 0; i < count; i += 1) {
      const from = i * part;
      const length = i === count - 1 ? size - from : part;
      await inParts(1, 1, async () => {
        const answer = await sendFile({ url: to, headers: { 'Content-Type': type, 'Content-Range': `bytes ${from}-${from + length - 1}/${size}` }, source, from, length }, { signal, onProgress });
        if (!answer.ok) throw refuse(answer);
        return null;
      }, signal);
    }
    return { link: null };
  },
};

/** "a, b #c" → ['a', 'b', 'c'], at most 500 characters in all as YouTube takes them. */
export function tagsOf(text) {
  const out = [];
  let length = 0;
  for (const tag of String(text ?? '').split(/[,\n#]+/).map((x) => x.replace(/[<>]/g, '').trim()).filter(Boolean)) {
    const cost = tag.length + (tag.includes(' ') ? 2 : 0) + (out.length ? 1 : 0);
    if (out.includes(tag)) continue;
    if (length + cost > 500) break;
    out.push(tag);
    length += cost;
  }
  return out;
}

const typeOf = (name) => ({ mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', gif: 'image/gif', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', png: 'image/png', jpg: 'image/jpeg' })[name.split('.').pop().toLowerCase()] ?? 'application/octet-stream';

// ───────────────────────── the questions

const accountFields = (service, s) => (service.token
  ? [{ key: service.token, type: 'password', label: t('upload.token'), icon: 'lock', value: s[service.token], required: true }]
  : [{ key: service.account.id, type: 'text', label: t('upload.clientId'), icon: 'account', value: s[service.account.id], required: true },
    ...(native.isDesktop() ? [{ key: service.account.secret, type: 'password', label: t('upload.clientSecret'), icon: 'lock', value: s[service.account.secret] }] : [])]);

/** Asks once for what the service needs to know the app by. */
async function accountReady(app, id) {
  const service = UPLOADS[id];
  const s = app.settings().services;
  if (s[service.token ?? service.account.id]) return true;
  const answer = await app.popups.open('form', {
    title: t('upload.connect', { name: service.name }), icon: 'account', ok: t('common.ok'),
    note: t(id === 'vimeo' ? 'upload.noteVimeo' : id === 'tiktok' ? 'upload.noteTiktok' : native.isDesktop() ? 'upload.noteGoogle' : 'upload.noteGoogleWeb', { back: native.isDesktop() ? '' : new URL('../login.html', import.meta.url).href }),
    fields: [...accountFields(service, s), { key: 'site', type: 'link', label: t('upload.getKey'), icon: 'fromLink', value: service.help ?? service.account.help }],
  });
  if (!answer) return false;
  keep(app, Object.fromEntries(Object.entries(answer).filter(([key]) => key !== 'site').map(([key, value]) => [key, String(value).trim()])));
  return true;
}

/** Looking at, changing and removing the keys and accounts of every service. */
export async function editAccounts(app) {
  const s = app.settings().services;
  const desktop = native.isDesktop();
  const signed = Object.fromEntries([GOOGLE, TIKTOK].map((a) => [a.refresh, Object.values(s[a.refresh] ?? {}).some(Boolean)]));
  const answer = await app.popups.open('form', {
    title: t('upload.accounts'), icon: 'account', ok: t('common.ok'), note: t('upload.accountsNote'),
    fields: [
      { key: 'googleId', type: 'text', label: `Google — ${t('upload.clientId')}`, icon: 'cloudDrive', value: s.googleId },
      ...(desktop ? [{ key: 'googleSecret', type: 'password', label: `Google — ${t('upload.clientSecret')}`, icon: 'lock', value: s.googleSecret }] : []),
      ...(signed.googleRefresh ? [{ key: 'keepGoogle', type: 'toggle', label: `Google — ${t('upload.staySigned')}`, icon: 'account', value: true }] : []),
      { key: 'vimeoToken', type: 'password', label: `Vimeo — ${t('upload.token')}`, icon: 'uploadVideo', value: s.vimeoToken },
      ...(desktop ? [{ key: 'tiktokId', type: 'text', label: `TikTok — ${t('upload.clientId')}`, icon: 'phone', value: s.tiktokId }, { key: 'tiktokSecret', type: 'password', label: `TikTok — ${t('upload.clientSecret')}`, icon: 'lock', value: s.tiktokSecret }] : []),
      ...(signed.tiktokRefresh ? [{ key: 'keepTiktok', type: 'toggle', label: `TikTok — ${t('upload.staySigned')}`, icon: 'account', value: true }] : []),
      { key: 'subtitleKey', type: 'password', label: t('upload.subtitleKey'), icon: 'subtitleSearch', value: s.subtitleKey },
    ],
  });
  if (!answer) return;
  const { keepGoogle, keepTiktok, ...typed } = answer;
  const next = Object.fromEntries(Object.entries(typed).map(([key, value]) => [key, String(value).trim()]));
  if (keepGoogle === false || next.googleId !== s.googleId) next.googleRefresh = {};
  if (keepTiktok === false || (desktop && next.tiktokId !== s.tiktokId)) next.tiktokRefresh = {};
  keep(app, next);
  forgetTokens();
  app.notify('success', t('upload.accountsSaved'));
}

/** Sends `file` ({ name, path } or { name, bytes | file, type }) to a service, with the questions and the progress. */
export async function uploadTo(app, id, file) {
  const service = UPLOADS[id];
  if (!await accountReady(app, id)) return null;
  const details = service.title ? await app.popups.open('form', {
    title: t('upload.to', { name: service.name }), icon: service.icon, ok: t('upload.go'), okIcon: 'uploadVideo',
    note: t(id === 'youtube' ? 'upload.notePublic' : 'upload.noteRights'),
    fields: [
      { key: 'title', type: 'text', label: t('upload.title'), icon: 'edit', value: file.name.replace(/\.\w{2,5}$/, '').slice(0, service.title), required: true },
      { key: 'description', type: 'area', label: t('upload.description'), placeholder: t('upload.description'), rows: 4, value: '' },
      ...(service.tags ? [{ key: 'tags', type: 'text', label: t('upload.tags'), icon: 'tag', placeholder: t('upload.tagsHint'), value: '' }] : []),
      ...(service.visibility ? [{ key: 'visibility', type: 'segments', label: t('upload.visibility'), icon: 'eye', value: 'private', options: service.visibility.map((v) => [v, t(`upload.${v}`)]) }] : []),
      ...(service.kids ? [{ key: 'kids', type: 'toggle', label: t('upload.kids'), icon: 'account', value: false }] : []),
    ],
  }) : {};
  if (!details) return null;
  if (details.title) details.title = details.title.replace(/[<>]/g, '').trim().slice(0, service.title);
  if (details.description) details.description = details.description.replace(/[<>]/g, '').slice(0, service.text);
  const source = file.path ? { path: file.path } : { file: file.file ?? new File([file.bytes], file.name, { type: file.type }) };
  try {
    const done = await app.ai.withProgress({ title: t('upload.to', { name: service.name }), icon: service.icon, text: t('upload.signingIn') }, async ({ signal, post }) => {
      const size = source.file?.size ?? file.size ?? Number(await native.invoke('file_size', { path: file.path }));
      const token = await accessToken(app, service, signal);
      if (signal.aborted) throw aborted();
      post({ text: t('upload.sending'), done: 0, total: size, bytes: true });
      let last = 0;
      const onProgress = (sent) => { const now = performance.now(); if (now - last > 150) { last = now; post({ text: t('upload.sending'), done: sent, total: size, bytes: true }); } };
      return senders[id]({ details, token, source, size, name: file.name, type: file.type || typeOf(file.name) }, { signal, onProgress });
    });
    if (!done.link) { app.notify('success', t('upload.doneTiktok')); return done; }
    const next = await app.ask({ icon: 'check', title: t('upload.done', { name: service.name }), message: done.link, buttons: [{ id: 'close', label: t('common.close') }, { id: 'copy', label: t('share.copy'), icon: 'copy' }, { id: 'open', label: t('upload.open'), icon: 'readerExternal', primary: true }] });
    if (next === 'copy') { await native.clipboardWrite(done.link); app.notify('success', t('share.copied')); }
    if (next === 'open') await native.openExternal(done.link);
    return done;
  } catch (error) {
    if (error?.name === 'AbortError') app.notify('info', t('upload.cancelled'));
    else app.showError('upload.failed', error);
    return null;
  }
}
