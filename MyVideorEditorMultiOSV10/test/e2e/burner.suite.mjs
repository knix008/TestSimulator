// End-to-end cases of the disc burner: images of data discs, DVDs with a menu and audio CDs, made in
// the browser and in the app. Nothing is ever written to a drive.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { answering } from './services.suite.mjs';
import { fixture } from './tools.suite.mjs';
import { fresh, noError, problems, W } from './web.suite.mjs';

const MOVE = fixture('move.mp4', 'video/mp4');
/** Files for the burner: in the app they lie on the disk first. */
const SOURCES = `
  const native = await import('/src/platform/native.js');
  const given = async (file, place) => { if (!api.desktop) return { name: file.name, file, place, size: file.size }; const path = await native.invoke('scratch_path', { name: file.name }); await native.writeBinaryFile(path, new Uint8Array(await file.arrayBuffer())); return { name: file.name, path, size: file.size }; };
  const view = await api.openTool('burner'); for (const k of Object.keys(view.lists)) view.lists[k] = []; Object.assign(view.o, { target: 'iso', label: '', menu: false, view: 'list', chapters: 10, pal: true, wide: true, menuTitle: '' });
  const written = async (path) => { await native.allowMedia([path]); const a = await fetch(native.mediaUrl(path)); if (!a.ok) throw new Error(path + ': ' + a.status); return a.arrayBuffer(); };
  const bytesOf = async (n = 0) => (view.done.path ? new Uint8Array(await written(view.done.path)) : new Uint8Array(await view.done.again[n].blob.arrayBuffer()));
  const tone = async (name, seconds) => new File([(await import('/src/export/wav.js')).encodeWav([Float32Array.from({ length: 44100 * seconds }, (x, i) => Math.sin(i / 20) * 0.3)], 44100)], name);`;
/** The names in a folder of an image: the sector of its list is told by the descriptor at \`at\`. */
const LIST = `const listed = (b, sector) => { const out = {}; let p = sector * 2048; while (b[p]) { const n = b[p + 32]; const v = new DataView(b.buffer, b.byteOffset + p); if (n > 1) out[new TextDecoder().decode(b.slice(p + 33, p + 33 + n)).replace(/\\0/g, '')] = [v.getUint32(2, true), v.getUint32(10, true)]; p += b[p]; } return out; };`;

export const cases = [
  {
    group: 'burner', name: 'files and folders become a data disc image in the browser', webOnly: true,
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${SOURCES} ${LIST}
        view.option('kind', 'data'); await view.add([await given(new File(['hello'], 'a.txt')), await given(new File(['inside'], 'b.txt'), 'box/deep/b.txt')]);
        await view.on_start(); const b = await bytesOf(); const root = new DataView(b.buffer).getUint32(17 * 2048 + 158, true); const top = listed(b, root); const box = listed(b, top.box[0]); const deep = listed(b, box.deep[0]); const [at, size] = deep['b.txt;1'];
        return { name: view.done.again[0].name, top: Object.keys(top).sort(), text: new TextDecoder().decode(b.slice(at * 2048, at * 2048 + size)), said: view.host.querySelector('.bn-now.done')?.innerText };`));
      assert.deepEqual([r.name, r.top, r.text], ['a.iso', ['a.txt;1', 'box'], 'inside']);
      await noError(app, 'data disc');
    },
  },
  {
    group: 'burner', name: 'two videos become a DVD image with a menu: a title each, pictures, buttons',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${SOURCES} ${LIST}
        view.option('kind', 'video'); await view.add([await given(${MOVE}), await given(${MOVE.replace("'move.mp4'", "'second.mp4'")})]);
        view.items[1].title = '두 번째'; view.option('menu', true); Object.assign(view.o, { menuTitle: '우리 집', menuTheme: 'ember' }); view.menuMusic = null;
        await view.on_start(); const b = await bytesOf(); const files = listed(b, 25);
        const at = (name) => files[name][0] * 2048; const word = (p) => new DataView(b.buffer).getUint32(p); const hli = at('VIDEO_TS.VOB;1') + 0x2d + 0x60;
        const canvas = view.drawPage(0, 0); const g = canvas.getContext('2d'); const page = view.menu().pages[0]; const p = page.buttons[0]; const d = g.getImageData(p.x + 4, p.y + 20, p.w - 8, 60).data; const seen = new Set(); for (let i = 0; i < d.length; i += 40) seen.add(d[i] >> 4);
        const out = { files: Object.keys(files).sort(), titles: b[at('VIDEO_TS.IFO;1') + word(at('VIDEO_TS.IFO;1') + 0xc4) * 2048 + 1], buttons: b[hli + 17], said: b[hli + 1], thumbs: [...view.thumbs.values()].filter(Boolean).length, colours: seen.size, shown: Boolean(view.host.querySelector('.bn-menu-view canvas')), picture: canvas.toDataURL('image/png') };
        if (window.__keepDvd) { let text = ''; for (let i = 0; i < b.length; i += 32768) text += String.fromCharCode(...b.subarray(i, i + 32768)); out.image = btoa(text); }
        if (view.done.path) await native.invoke('scratch_remove', { path: view.done.path }).catch(() => {}); return out;`.replace('window.__keepDvd', process.env.DVD_OUT ? 'true' : 'false')));
      if (process.env.DVD_OUT) { fs.writeFileSync(process.env.DVD_OUT, Buffer.from(r.image, 'base64')); fs.writeFileSync(`${process.env.DVD_OUT}.png`, Buffer.from(r.picture.split(',')[1], 'base64')); }
      assert.deepEqual(r.files, ['VIDEO_TS.BUP;1', 'VIDEO_TS.IFO;1', 'VIDEO_TS.VOB;1', 'VTS_01_0.BUP;1', 'VTS_01_0.IFO;1', 'VTS_01_1.VOB;1']);
      assert.deepEqual([r.titles, r.buttons, r.said, r.thumbs, r.shown], [3, 3, 1, 2, true]);
      assert.ok(r.colours > 3, 'the button shows no picture');
      await noError(app, 'dvd');
    },
  },
  {
    group: 'burner', name: 'the same videos become a Blu-ray image with a menu in full HD',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${SOURCES}
        view.option('kind', 'video'); await view.add([await given(${MOVE}), await given(${MOVE.replace("'move.mp4'", "'second.mp4'")})]);
        view.option('kind', 'bluray'); Object.assign(view.o, { picture: 'auto', sound: 'surround', bdSize: 'bd25', menuTitle: '우리 집' }); view.option('menu', true); view.menuMusic = null;
        const shared = view.items.length; const shown = view.host.querySelector('[data-o="picture"]')?.selectedOptions?.[0]?.textContent ?? ''; const size = view.menu().size;
        await view.on_start(); const b = await bytesOf(); const text = new TextDecoder('latin1'); const marks = {}; const streams = [];
        for (let at = 0; at < b.length; at += 2048) { const four = text.decode(b.subarray(at, at + 8)); if (/^(INDX|MOBJ|MPLS|HDMV)0200$/.test(four)) marks[four.slice(0, 4)] = (marks[four.slice(0, 4)] ?? 0) + 1; }
        if (window.__keepBd) { let all = ''; for (let i = 0; i < b.length; i += 32768) all += String.fromCharCode(...b.subarray(i, i + 32768)); marks.image = btoa(all); }
        if (view.done.path) await native.invoke('scratch_remove', { path: view.done.path }).catch(() => {}); return { marks, shared, size, shown, whole: b.length % 65536 };`.replace('window.__keepBd', process.env.BD_OUT ? 'true' : 'false')));
      if (process.env.BD_OUT) { fs.writeFileSync(process.env.BD_OUT, Buffer.from(r.marks.image, 'base64')); delete r.marks.image; }
      assert.deepEqual(r.marks, { INDX: 2, MOBJ: 2, MPLS: 8, HDMV: 6 }, 'all and two titles and a page; three clips, each list kept twice');
      assert.deepEqual([r.shared, r.whole], [2, 0]);
      assert.ok(r.size.width >= 1280, 'the menu is in HD');
      await noError(app, 'blu-ray');
    },
  },
  {
    group: 'burner', name: 'songs become an audio CD image: whole sectors and a list of the tracks',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${SOURCES}
        view.option('kind', 'audio'); view.o.normalize = false; await view.add([await given(await tone('first.wav', 5)), await given(await tone('second.wav', 1))]);
        await view.on_start(); if (view.done.path) return { cue: new TextDecoder().decode(await written(view.done.path)), size: await native.invoke('file_size', { path: view.done.path.replace(/cue$/, 'bin') }) };
        const [bin, cue] = view.done.again; return { cue: await cue.blob.text(), size: bin.blob.size, names: [bin.name, cue.name] };`));
      assert.equal(r.size, (375 + 300) * 2352, 'five seconds, then the shortest track');
      assert.match(String(r.cue), /TRACK 02 AUDIO\s+TITLE "second"\s+INDEX 01 00:05:00/);
      await noError(app, 'audio cd');
    },
  },
  ...['ko', 'en'].map((language) => ({
    group: 'align', name: `the burner lines up with the menu of a disc shown (${language === 'ko' ? 'Korean' : 'English'})`,
    run: async (app) => {
      await fresh(app, language);
      await W(app, `${SOURCES} view.option('kind', 'video'); await view.add([await given(${MOVE}), await given(${MOVE.replace("'move.mp4'", "'second.mp4'")})]); view.option('menu', true); view.option('kind', 'bluray'); for (const d of view.host.querySelectorAll('details')) d.open = true; return 1;`);
      await sleep(400);
      const found = await problems(app, '.tool-view:not([hidden])');
      const cut = await app.main.eval(`[...document.querySelectorAll('.tk-stage button, .tk-side button, .tk-foot button, .tk-side .tk-label span')].filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim())`);
      if (process.env.FORM_SHOTS) fs.writeFileSync(path.join(process.env.FORM_SHOTS, `burner-${language}.png`), Buffer.from((await app.main.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
      await W(app, `const view = await api.openTool('burner'); view.option('menu', false); view.lists.video = []; view.render(); return 1;`);
      await fresh(app);
      assert.deepEqual([...found, ...cut], []);
    },
  })),
];
