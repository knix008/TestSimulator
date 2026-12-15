// End-to-end cases of sending a video to a service, against a stand-in on this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { mockServices } from './mock-services.mjs';
import { answering } from './services.suite.mjs';
import { alignmentProblems } from '../align.mjs';
import { fresh, noError, W } from './web.suite.mjs';

/** A video service: takes resumable uploads (Google's and tus), breaks the line once when asked to. */
async function services({ breakOnce = false } = {}) {
  const got = { google: [], tus: [], tiktok: [] };
  let broke = !breakOnce;
  const join = (list) => Buffer.concat(list);
  const size = (call) => Number(/\/(\d+)$/.exec(call.headers['content-range'])[1]);
  const google = (result) => (call) => {
    if (call.method === 'POST') { got.meta = JSON.parse(call.body); got.auth = call.headers.authorization; got.google = []; return { headers: { Location: `${mock.url}/session${call.path}` }, body: {} }; }
    return result;
  };
  const session = (result) => (call) => {
    if (call.body.length) got.google.push(call.body);
    if (!broke) { broke = true; return { status: 503, body: 'later' }; }
    const have = join(got.google).length;
    return have >= size(call) ? { body: result } : { status: 308, headers: have ? { Range: `bytes=0-${have - 1}` } : {}, body: '' };
  };
  const mock = await mockServices({}, {
    'POST /token': (call) => { const f = Object.fromEntries(new URLSearchParams(call.body.toString())); (got.token ??= []).push(f); return f.grant_type === 'refresh_token' && f.refresh_token !== 'r1' ? { status: 400, body: { error: 'invalid_grant' } } : { body: { access_token: 't1', expires_in: 3600, refresh_token: 'r1' } }; },
    'POST /youtube': google(), 'POST /drive': google(),
    'PUT /session/youtube': session({ id: 'abc123' }), 'PUT /session/drive': session({ id: 'd1', webViewLink: 'https://drive.google.com/file/d/d1/view' }),
    'POST /me/videos': (call) => { got.meta = JSON.parse(call.body); got.auth = call.headers.authorization; return got.auth === 'bearer good' ? { body: { link: 'https://vimeo.com/77', upload: { upload_link: `${mock.url}/tus` } } } : { status: 401, body: { developer_message: 'The token is wrong' } }; },
    'PATCH /tus': (call) => { got.tus.push(call.body); return { status: 204, headers: { 'Upload-Offset': String(join(got.tus).length) } }; },
    'HEAD /tus': () => ({ headers: { 'Upload-Offset': String(join(got.tus).length) } }),
    'POST /v2/oauth/token': (call) => { got.token = Object.fromEntries(new URLSearchParams(call.body.toString())); return { body: { access_token: 'tt', expires_in: 86400 } }; },
    'POST /v2/post/publish/inbox/video/init': (call) => { got.meta = JSON.parse(call.body); return { body: { data: { publish_id: 'p', upload_url: `${mock.url}/put` }, error: { code: 'ok' } } }; },
    'PUT /put': (call) => { got.tiktok.push(call.headers['content-range']); return { status: 201, body: '' }; },
  });
  return { mock, got, bytes: () => join(got.google), tus: () => join(got.tus) };
}

/** The page's side: the stand-in's addresses, a video of `size` bytes, and a sign-in that says yes. */
const READY = (url, size) => `
  const up = await import('/src/features/upload.js'); const native = await import('/src/platform/native.js'); const was = { ...up.ADDRESSES };
  Object.assign(up.ADDRESSES, { googleLogin: '${url}/login', googleToken: '${url}/token', youtube: '${url}/youtube', drive: '${url}/drive', vimeo: '${url}', tiktokLogin: '${url}/login', tiktok: '${url}' }); up.forgetTokens();
  const bytes = Uint8Array.from({ length: ${size} }, (_, i) => i % 251); const logins = [];
  const file = api.desktop ? { name: 'My trip.mp4', path: await native.storeMediaFile('My trip.mp4', bytes), size: bytes.length } : { name: 'My trip.mp4', bytes, type: 'video/mp4', size: bytes.length };
  const windowOpen = window.open; window.open = (u) => { const q = new URL(u).searchParams; logins.push(Object.fromEntries(q)); const f = document.createElement('iframe'); f.src = q.get('redirect_uri') + '#' + new URLSearchParams({ state: q.get('state'), access_token: 'web1', expires_in: '3600' }); document.body.append(f); setTimeout(() => f.remove(), 3000); return f; };
  const openOutside = up.outside.open; up.outside.open = async (u) => { const q = new URL(u).searchParams; logins.push(Object.fromEntries(q)); const { request } = await import('/src/platform/net.js'); request({ url: q.get('redirect_uri') + '?' + new URLSearchParams({ state: q.get('state'), code: 'c1' }) }).catch((e) => console.warn(e)); };
  const said = []; const asks = w.popups.open; w.popups.open = (k, x, o) => { if (k === 'confirm') { said.push(x.message); return Promise.resolve({ choice: 'close' }); } return asks(k, x, o); };
  const done = () => { window.open = windowOpen; up.outside.open = openOutside; Object.assign(up.ADDRESSES, was); up.forgetTokens(); };
  api.updateSettings({ services: { ...api.settings().services, googleId: '', googleSecret: '', googleRefresh: {}, vimeoToken: '', tiktokId: '', tiktokRefresh: {} } }, { quiet: true });`;
const same = (buffer, size) => { assert.equal(buffer.length, size); for (let i = 0; i < size; i += 9973) assert.equal(buffer[i], i % 251); };

export const cases = [
  {
    group: 'upload', name: 'a video goes to YouTube in parts, over a broken line, and to Google Drive',
    run: async (app) => {
      await fresh(app);
      const s = await services({ breakOnce: true });
      const size = 33 << 20;
      try {
        const r = await W(app, answering([{ googleId: ' id1 ', googleSecret: 'sec' }, { title: 'A <day> out', description: 'Hello', tags: 'sea, sun #sea', visibility: 'unlisted', kids: false }], `${READY(s.mock.url, size)}
          try { const a = await up.uploadTo(api, 'youtube', file); return { a, logins, said, asked: asked.map((x) => x.fields.map((f) => f.key)), kept: api.settings().services, error: w.lastError ?? null }; } finally { done(); }`));
        assert.deepEqual(r.a, { link: 'https://youtu.be/abc123', manage: 'https://studio.youtube.com/video/abc123/edit' });
        same(s.bytes(), size);
        assert.deepEqual(s.got.meta, { snippet: { title: 'A day out', description: 'Hello', tags: ['sea', 'sun'], categoryId: '22' }, status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false } });
        assert.equal(r.logins.length, 1);
        assert.equal(r.logins[0].client_id, 'id1');
        assert.match(r.logins[0].scope, /youtube\.upload$/);
        assert.deepEqual(r.said, ['https://youtu.be/abc123']);
        if (app.frame) { assert.equal(s.got.auth, 'Bearer web1'); assert.equal(r.logins[0].response_type, 'token'); } else {
          assert.equal(s.got.auth, 'Bearer t1');
          assert.equal(s.got.token[0].code, 'c1');
          assert.ok(s.got.token[0].code_verifier.length >= 43 && r.logins[0].code_challenge);
          assert.deepEqual(Object.values(r.kept.googleRefresh), ['r1']);
        }
        // The drive: signed in anew for its own scope; the file name keeps its ending.
        const d = await W(app, answering([{ title: 'Trip', description: '' }], `${READY(s.mock.url, 1000)}
          api.updateSettings({ services: { ...api.settings().services, googleId: 'id1' } }, { quiet: true });
          try { return await up.uploadTo(api, 'drive', file); } finally { done(); }`));
        assert.equal(d.link, 'https://drive.google.com/file/d/d1/view');
        assert.equal(s.got.meta.name, 'Trip.mp4');
        same(s.bytes(), 1000);
        await noError(app, 'uploading');
      } finally { await s.mock.close(); }
    },
  },
  {
    group: 'upload', name: 'a video goes to Vimeo; a wrong token is told and the keys can be changed and removed',
    run: async (app) => {
      await fresh(app);
      const s = await services();
      try {
        const r = await W(app, answering([{ vimeoToken: 'bad' }, { title: 'One', visibility: 'private' }, { vimeoToken: 'good', googleId: 'g' }, { title: 'One', description: 'D', visibility: 'public' }, { vimeoToken: '', googleId: '' }], `${READY(s.mock.url, 5000)}
          const errors = []; const showError = api.showError; api.showError = (k, e) => errors.push([k, e.message]);
          try { const a = await up.uploadTo(api, 'vimeo', file); await up.editAccounts(api); const b = await up.uploadTo(api, 'vimeo', file); await up.editAccounts(api); return { a, b, errors, left: [api.settings().services.vimeoToken, api.settings().services.googleId] }; } finally { api.showError = showError; done(); }`));
        assert.equal(r.a, null);
        assert.equal(r.errors.length, 1);
        assert.match(r.errors[0][1], /401.*The token is wrong/);
        assert.equal(r.b.link, 'https://vimeo.com/77');
        same(s.tus(), 5000);
        assert.deepEqual(s.got.meta, { upload: { approach: 'tus', size: '5000' }, name: 'One', description: 'D', privacy: { view: 'anybody' } });
        assert.deepEqual(r.left, ['', '']);
      } finally { await s.mock.close(); }
    },
  },
  {
    group: 'upload', name: 'a video goes to TikTok', desktopOnly: true,
    run: async (app) => {
      await fresh(app);
      const s = await services();
      try {
        const r = await W(app, answering([{ tiktokId: 'k1', tiktokSecret: 's' }], `${READY(s.mock.url, 70 << 20)} try { return { a: await up.uploadTo(api, 'tiktok', file), logins }; } finally { done(); }`));
        assert.deepEqual(r.a, { link: null });
        assert.equal(r.logins[0].client_key, 'k1');
        assert.match(r.logins[0].code_challenge, /^[0-9a-f]{64}$/);
        assert.match(r.logins[0].redirect_uri, /\/callback\/$/);
        const [a, total] = [32 << 20, 70 << 20];
        assert.deepEqual(s.got.meta.source_info, { source: 'FILE_UPLOAD', video_size: total, chunk_size: a, total_chunk_count: 2 });
        assert.deepEqual(s.got.tiktok, [`bytes 0-${a - 1}/${total}`, `bytes ${a}-${total - 1}/${total}`]);
      } finally { await s.mock.close(); }
    },
  },
  ...['ko', 'en'].map((language) => ({
    group: 'align', name: `the windows for voices, sharing and accounts line up (${language === 'ko' ? 'Korean' : 'English'})`, webOnly: true,
    run: async (app) => {
      await fresh(app, language);
      const services = `(await import('/src/features/upload.js'))`;
      const windows = {
        tts: ['tts', `w.popups.open('tts', { text: 'Hello. 안녕하세요.' })`],
        share: ['share', `w.popups.open('share', { file: { name: 'My trip.mp4', size: 52000000 }, desktop: false, canShareFiles: false, services: ${services}.uploadServices(true), hasProject: true })`],
        accounts: ['form', `${services}.editAccounts(api)`],
        connect: ['form', `${services}.uploadTo(api, 'youtube', { name: 'a.mp4', bytes: new Uint8Array(1) })`],
        upload: ['form', `(api.updateSettings({ services: { ...api.settings().services, googleId: 'x' } }, { quiet: true }), ${services}.uploadTo(api, 'youtube', { name: 'My trip.mp4', bytes: new Uint8Array(1) }))`],
      };
      const bad = [];
      await W(app, `await w.popups.closeAll(); return 1;`);
      for (const [name, [kind, open]] of Object.entries(windows)) {
        await W(app, `window.__open = (async () => { await ${open}; })().catch((e) => { window.__openError = String(e.stack ?? e); }); return 1;`);
        await app.waitFrame(kind, 'document.querySelector("footer button, .popup-foot button, button.primary")', 10000).catch(async (e) => { throw new Error(`${name}: ${e.message} ${await app.main.eval('String(window.__openError) + [...document.querySelectorAll(".web-popup")].map((x) => x.className + (x.className.includes("error") ? x.querySelector("iframe").contentDocument.body.innerText : ""))')}`); });
        await sleep(400);
        const found = await app.main.eval(`document.querySelector('.web-popup-${kind} iframe').contentWindow.eval(${JSON.stringify(`(() => { ${alignmentProblems}; const cut = [...document.querySelectorAll('button, .row-label')].filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 1).map((b) => 'cut off: ' + b.textContent.trim()); const v = document.querySelector('.popup-body, .editor'); const raw = document.body.innerText.match(/\\b(upload|tts|share|subs)\\.[a-zA-Z.]+/g) ?? []; return [...alignmentProblems('body'), ...cut, ...raw, ...(v && v.scrollHeight > v.clientHeight + 2 ? ['body scrolls ' + v.scrollHeight + '>' + v.clientHeight] : [])]; })()`)})`);
        for (const f of found) bad.push(`${name}: ${f}`);
        if (process.env.FORM_SHOTS) fs.writeFileSync(path.join(process.env.FORM_SHOTS, `up-${name}-${language}.png`), Buffer.from((await app.main.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
        await W(app, `w.popups.close('${kind}'); await window.__open; api.updateSettings({ services: { ...api.settings().services, googleId: '' } }, { quiet: true }); return 1;`);
      }
      await fresh(app);
      assert.deepEqual(bad, []);
    },
  })),
];
