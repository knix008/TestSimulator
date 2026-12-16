// End-to-end cases of the asset packs rail: the months, using a pack's items, packs of the user's own
// (a theme and colours, an AI, collected material), pack files, addresses, and how it all lines up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { mockServices } from './mock-services.mjs';
import { answering } from './services.suite.mjs';
import { fresh, noError, problems, W } from './web.suite.mjs';

const shot = async (app, name) => { if (process.env.FORM_SHOTS) fs.writeFileSync(path.join(process.env.FORM_SHOTS, `${name}.png`), Buffer.from((await app.main.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };
/** The rail opened on an empty project, nothing of earlier cases left, and what reads the panel. */
const PACKS = `
  const panel = document.querySelector('#left-panel'); const packs = api.packs; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (test, what) => { const end = Date.now() + 30000; while (!await test()) { if (Date.now() > end) throw new Error('timed out: ' + what); await wait(50); } };
  const click = async (act, more = '') => { await until(() => panel.querySelector('[data-pack="' + act + '"]' + more), act); panel.querySelector('[data-pack="' + act + '"]' + more).click(); await wait(250); };
  api.updateSettings({ packs: { favourites: [], made: [], sources: [] } }, { quiet: true }); Object.assign(packs.state, { open: null, query: '', shelf: 'month', month: 0 });
  if (!w.state.doc) api.newProject({ silent: true }); a.railOpen('packs'); await wait(200);
  const clips = () => w.state.doc.project.clips; const painted = (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4 * 97) seen.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return seen.size; };`;
/** Exports the open pack and opens the written file again, through the window's drop. */
const ROUND_TRIP = `
  const roundTrip = async () => {
    const before = new Set(packs.shelf().map((p) => p.id));
    if (api.desktop) {
      const native = await import('/src/platform/native.js'); const path = await native.invoke('scratch_path', { name: 'shared.myvpack' });
      window.__myvideoeditorSavePicks = [path]; await packs.exportPack(packs.find(packs.state.open)); await a.handleDroppedPaths([path]);
    } else {
      let kept = null; const old = window.showSaveFilePicker; window.showSaveFilePicker = async ({ suggestedName }) => ({ name: suggestedName, createWritable: async () => ({ write: async (b) => { kept = b; }, close: async () => {} }) });
      await packs.exportPack(packs.find(packs.state.open)); window.showSaveFilePicker = old; await a.handleDroppedFiles([new File([kept], 'shared.myvpack')]);
    }
    await until(() => packs.state.open && !before.has(packs.state.open) && packs.state.open.startsWith('file-'), 'the pack opens again'); return packs.find(packs.state.open);
  };
  const tidy = async () => { for (const p of packs.shelf()) if (p.record) { packs.state.open = p.id; a.railOpen('packs'); await wait(100); const ask = w.popups.open; w.popups.open = () => Promise.resolve({ choice: 'go' }); panel.querySelector('[data-pack="remove"]')?.click(); await wait(300); w.popups.open = ask; } };`;

export const cases = [
  {
    group: 'packs', name: 'the month’s packs are painted; months, all themes, a search and hearts show others',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, `${PACKS}
        const covers = () => [...panel.querySelectorAll('.pack-tile')]; await until(() => covers().length === 9 && covers().slice(0, 4).every((c) => painted(c.querySelector('canvas')) > 3), 'covers');
        const first = packs.shelf().map((p) => p.id); const select = panel.querySelector('[data-pack-month]'); select.value = '3'; select.dispatchEvent(new Event('change', { bubbles: true })); await wait(200); const earlier = packs.shelf().map((p) => p.id);
        await click('shelf', '[data-value="all"]'); const all = covers().length;
        panel.querySelectorAll('[data-pack="like"]')[1].click(); await wait(200); await click('shelf', '[data-value="liked"]'); const liked = covers().length;
        const box = panel.querySelector('[data-pack-query]'); box.focus(); box.value = '${'생일'}'; box.dispatchEvent(new Event('input', { bubbles: true })); await wait(400);
        const found = packs.shelf().length; const typing = document.activeElement?.matches('[data-pack-query]'); const rail = panel.querySelector('.lib-rail');
        return { first, earlier, all, liked, found, typing };`);
      assert.ok(r.earlier.every((id) => !r.first.includes(id)), 'another month has other packs');
      assert.equal(r.all, 32);
      assert.equal(r.liked, 1);
      assert.ok(r.found > 0 && r.typing, 'the search finds packs while the box keeps the focus');
      await noError(app, 'packs');
    },
  },
  {
    group: 'packs', name: 'every kind of item of a pack goes into the video',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, `${PACKS}
        await click('open'); const pack = packs.find(packs.state.open); const of = (kind) => pack.items.find((i) => i.kind === kind); const add = async (kind, place) => { const n = clips().length; await packs.use(pack.id, of(kind).id, place); await wait(120); return clips().length - n; };
        const out = {}; for (const kind of ['background', 'title', 'intro', 'lower', 'card', 'outro', 'badge', 'overlay', 'music', 'sound']) out[kind] = await add(kind);
        const base = clips().find((c) => c.type === 'background'); a.select([base.id]); await packs.use(pack.id, of('look').id); await packs.use(pack.id, of('transition').id);
        const now = clips().find((c) => c.id === base.id); panel.querySelector('[data-lib-add]').click(); await wait(150); const audio = await api.library.url(w.state.doc.project.media.find((m) => m.generated?.startsWith('music:new:')));
        const bytes = (await (await fetch(audio)).arrayBuffer()).byteLength; const pictures = [...panel.querySelectorAll('canvas[data-preview^="pack:"]')].slice(0, 6).map(painted);
        return { out, filter: now.filter === of('look').filter, transition: now.transition?.kind === of('transition').transition, bytes, pictures };`);
      for (const [kind, n] of Object.entries(r.out)) assert.ok(n >= 1, `${kind} was not added`);
      assert.ok(r.filter && r.transition, 'the look and the transition are on the selected clip');
      assert.ok(r.bytes > 500000, 'the endless music is written');
      assert.ok(r.pictures.every((n) => n > 1), `empty pictures: ${r.pictures}`);
      await noError(app, 'pack items');
    },
  },
  {
    group: 'packs', name: 'a pack in the user’s colours: made, designed again, kept, shared as a file and deleted',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([{ name: '우리 여행', base: 'travel', c0: '#101828', c1: '#ff0066', c2: '#00bbff', c3: '#ffffff', w0: '제주도' }], `${PACKS} ${ROUND_TRIP}
        await click('shelf', '[data-value="mine"]'); await click('make'); await until(() => packs.state.open?.startsWith('my-'), 'the made pack'); const made = packs.find(packs.state.open); const id = made.id;
        const n = clips().length; await packs.use(id, made.items.find((i) => i.kind === 'title').id); const said = clips().slice(n).map((c) => c.text?.content);
        await click('again'); const again = packs.find(id); await click('brand'); const shared = await roundTrip(); const kept = JSON.parse(localStorage.getItem((await import('/src/domain/settings.js')).STORAGE_KEY)).packs.made.length;
        const out = { name: made.ko, colours: Object.values(made.colours).sort(), said, other: JSON.stringify(again.items) !== JSON.stringify(made.items), brand: api.settings().brand.colors.includes('#ff0066'), shared: [shared.ko, Object.values(shared.colours).sort()], kept, fields: asked[0].fields.length };
        await tidy(); packs.state.open = id; a.railOpen('packs'); await wait(150); w.popups.open = () => Promise.resolve({ choice: 'go' }); await click('remove'); return { ...out, left: packs.shelf().length };`));
      assert.deepEqual([r.name, r.said.includes('제주도'), r.other, r.brand, r.kept, r.left], ['우리 여행', true, true, true, 1, 0]);
      assert.deepEqual(r.colours, ['#00bbff', '#101828', '#ff0066', '#ffffff']);
      assert.deepEqual(r.shared, [r.name, r.colours]);
      await noError(app, 'made pack');
    },
  },
  {
    group: 'packs', name: 'saved blocks, backgrounds, media and colour tables travel in a pack file',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([{ name: 'Studio kit', author: 'Team', license: 'CC BY 4.0' }], `${PACKS} ${ROUND_TRIP}
        const canvas = new OffscreenCanvas(64, 36); canvas.getContext('2d').fillRect(0, 0, 64, 36); const [photo] = await a.importBlob(await canvas.convertToBlob({ type: 'image/png' }), 'photo.png', { place: { at: 0 } });
        const clip = clips().find((c) => c.mediaId === photo.id); const saved = { id: 'b-test', name: 'Opening', aspect: '16:9', duration: clip.duration, clips: [JSON.parse(JSON.stringify(clip))], media: [{ ...photo, thumb: null }] };
        const { packLut } = await import('/src/domain/lut.js'); const { parseLut } = await import('/src/domain/lut.js'); const rows = []; for (let i = 0; i < 8; i++) rows.push([i & 1, (i >> 1) & 1, i >> 2].join(' ')); api.apply('op.lut', (p) => { p.luts.push(packLut(parseLut('LUT_3D_SIZE 2\\n' + rows.join('\\n'), 'x.cube'), { id: 'l1', name: 'Warm' })); });
        const bg = { id: 'custom-t1', name: 'Mine', type: 'linear', colors: ['#112233', '#445566'], angle: 45 }; api.updateSettings({ blocks: [saved], customBackgrounds: [bg] }, { quiet: true });
        await click('shelf', '[data-value="mine"]'); await click('collect'); await until(() => packs.state.open?.startsWith('file-'), 'the collected pack'); const kinds = packs.find(packs.state.open).items.map((i) => i.kind).sort();
        const again = await roundTrip(); api.updateSettings({ blocks: [], customBackgrounds: [] }, { quiet: true }); await api.newTab(); api.newProject({ silent: true }); a.railOpen('packs'); await wait(200);
        const use = async (kind) => { await packs.use(again.id, again.items.find((i) => i.kind === kind).id); await wait(200); }; await use('block'); await use('background'); await use('lut'); await use('media'); await use('media');
        const p = w.state.doc.project; const brought = p.media.filter((m) => m.name === 'photo.png'); const url = await api.library.url(brought[0]); const size = (await (await fetch(url)).arrayBuffer()).byteLength;
        const out = { kinds, types: [...new Set(p.clips.map((c) => c.type))].sort(), media: brought.length, credit: brought[0].credit, size, lut: p.luts[0]?.name, on: p.clips.some((c) => c.lut), by: panel.textContent.includes('Team') };
        await tidy(); return { ...out, left: packs.shelf().length };`));
      assert.deepEqual(r.kinds, ['background', 'block', 'lut', 'media']);
      assert.deepEqual(r.types, ['background', 'image']);
      assert.ok(r.media >= 1 && r.media <= 2 && r.size > 50, 'the files came along');
      assert.equal(r.credit.creator, 'Team');
      assert.deepEqual([r.lut, r.on, r.by, r.left], ['Warm', true, true, 0]);
      await noError(app, 'collected pack');
    },
  },
  {
    group: 'packs', name: 'an AI thinks up a pack; a list of packs at an address is remembered',
    run: async (app) => {
      const idea = { name: '바다 여행', base: 'summer', colors: ['#002244', '#ff8800', '#00ccdd', '#ffffff'], font: 'gothic', words: ['바다로', '파도와 함께', '또 만나요'], emoji: ['🌊', '🐚'] };
      const { writePackFile } = await import('../../src/domain/pack-file.js');
      const file = Buffer.from(writePackFile({ name: 'Remote kit', author: 'Club', items: [{ kind: 'background', ko: 'Blue', background: { type: 'solid', colors: ['#123456'] } }] }));
      const mock = await mockServices({
        '/packs/index.json': { body: { format: 'myvideoeditor-packs', name: 'Club packs', packs: [{ name: 'Remote kit', url: 'remote.myvpack', author: 'Club' }] } },
        '/packs/remote.myvpack': { type: 'application/zip', body: file },
      }, { 'POST /api/chat': () => ({ body: { message: { content: `\`\`\`json\n${JSON.stringify(idea)}\n\`\`\`` } } }) });
      try {
        await fresh(app);
        const r = await W(app, answering([{ topic: '여름 바다' }, { url: `${mock.url}/packs/index.json` }, {}], `${PACKS} ${ROUND_TRIP}
          const ai = api.settings().ai; api.updateSettings({ ai: { ...ai, provider: 'ollama', providers: { ...ai.providers, ollama: { ...ai.providers.ollama, url: '${mock.url}', model: 'test' } } } }, { quiet: true });
          await click('shelf', '[data-value="mine"]'); await click('ai'); await until(() => packs.state.open?.startsWith('my-'), 'the AI pack'); const made = packs.find(packs.state.open);
          await click('back'); await click('address'); await until(() => packs.state.open?.startsWith('file-'), 'the pack of the list'); const got = packs.find(packs.state.open); const sources = api.settings().packs.sources.map((s) => s.name);
          api.updateSettings({ ai }, { quiet: true }); await tidy(); return { made: [made.ko, made.theme.emoji.length, made.theme.words[0][0]], got: got.ko, sources };`));
        assert.deepEqual(r, { made: ['바다 여행', 2, '바다로'], got: 'Remote kit', sources: ['Club packs'] });
        assert.match(mock.calls.find((c) => c.path === '/api/chat').body.toString(), /여름 바다/);
        await noError(app, 'AI pack');
      } finally { await mock.close(); }
    },
  },
  {
    group: 'packs', name: 'the shelves and an open pack line up in both languages',
    run: async (app) => {
      const found = [];
      for (const language of ['ko', 'en']) {
        await fresh(app, language);
        for (const shelf of ['month', 'all', 'liked', 'mine']) {
          await W(app, `${PACKS} await click('shelf', '[data-value="${shelf}"]'); ${shelf === 'mine' ? "packs.saveMade({ id: 'my-x', name: 'A pack of my own with a long name', base: 'food', colors: ['#101010', '#ff0000', '#00ff00', '#ffffff'], seed: 2 }); packs.state.open = null; api.updateSettings({ packs: { ...api.settings().packs, sources: [{ url: 'https://example.org/a.json', name: 'example.org' }] } }, { quiet: true }); a.railOpen('packs'); await wait(200);" : ''} return 1;`);
          await sleep(500);
          for (const p of await problems(app, '#left-panel .lib-body')) found.push(`${language} ${shelf}: ${p}`);
          await shot(app, `packs-${shelf}-${language}`);
        }
        await W(app, `const panel = document.querySelector('#left-panel'); panel.querySelector('.pack-tile [data-pack="open"]').click(); await new Promise((r) => setTimeout(r, 900)); return 1;`);
        for (const p of await problems(app, '#left-panel .lib-body')) found.push(`${language} pack: ${p}`);
        await shot(app, `packs-open-${language}`);
        await W(app, `api.updateSettings({ packs: { favourites: [], made: [], sources: [] } }, { quiet: true }); Object.assign(api.packs.state, { open: null, shelf: 'month' }); a.railOpen('media'); return 1;`);
      }
      assert.deepEqual(found, [], found.slice(0, 12).join('\n'));
    },
  },
];
