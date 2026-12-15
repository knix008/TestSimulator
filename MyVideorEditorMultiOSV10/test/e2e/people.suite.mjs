// End-to-end cases of the people in the gallery. The recogniser is a stand-in that goes by the colour
// of a picture; AI_MODELS=1 runs the real one on public portraits (NASA).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { answering } from './services.suite.mjs';
import { fresh, noError, problems, W } from './web.suite.mjs';

const PICTURES = `
  const shot = async (name, hue) => { const c = Object.assign(document.createElement('canvas'), { width: 320, height: 240 }); const g = c.getContext('2d'); g.fillStyle = 'hsl(' + hue + ' 70% 50%)'; g.fillRect(0, 0, 320, 240); g.fillStyle = '#fff'; g.beginPath(); g.arc(160, 110, 60, 0, 7); g.fill(); const b = await new Promise((r) => c.toBlob(r, 'image/png')); return { name, file: new File([b], name, { type: 'image/png', lastModified: 1765000000000 }), size: b.size }; };
  const view = await api.openTool('gallery'); await view.people.load(); await view.people.forget(); view.items = []; view.show = 'all';
  const { unit } = await import('/src/domain/people.js');
  const find = async (picture) => { const c = document.createElement('canvas'); const g = c.getContext('2d'); g.drawImage(picture, 0, 0); const [r, gr, b] = g.getImageData(3, 3, 1, 1).data; const k = [r, gr, b].indexOf(Math.max(r, gr, b)); return [{ box: [0.3, 0.2, 0.4, 0.5], score: 0.9, vec: unit(Float32Array.from({ length: 8 }, (_, i) => (i === k ? 1 : 0.05 * Math.sin(i + r)))) }]; };
  const scan = view.people.scan.bind(view.people); view.people.scan = (items, pictures, o) => scan(items, pictures, { ...o, find });
  const ensure = api.ai.ensurePack; api.ai.ensurePack = async () => true;`;
const photo = async (name) => { const r = await fetch(`https://commons.wikimedia.org/wiki/Special:FilePath/${name}?width=1000`, { headers: { 'User-Agent': 'face-test/1.0' } }); assert.ok(r.ok, `${name}: ${r.status}`); return Buffer.from(await r.arrayBuffer()).toString('base64'); };

export const cases = [
  {
    group: 'people', name: 'faces are grouped by person, named, joined, taken out and remembered',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${PICTURES}
        view.drop([await shot('a1.png', 0), await shot('a2.png', 5), await shot('a3.png', 355), await shot('b1.png', 120), await shot('b2.png', 125), await shot('c1.png', 240), await shot('c2.png', 235)]);
        await view.on_faces(); const list = () => view.people.list(view.items); const sizes = list().map((p) => p.keys.size); const [a, b] = list();
        view.on_show('person:' + a.id); const shown = view.shown().map((i) => i.name).sort(); view.option('person.' + a.id, '지수'); await new Promise((x) => setTimeout(x, 100)); const named = list()[0].name;
        for (let i = 0; i < 40 && !view.host.querySelector('.gl-face img'); i += 1) await new Promise((x) => setTimeout(x, 50)); const faces = view.host.querySelectorAll('.gl-face img').length;
        const { People } = await import('/src/features/people.js'); const again = new People(); await again.load(); const kept = again.list(view.items)[0].name;
        answers.push({ into: a.id }); view.on_show('person:' + b.id); await view.on_mergePeople(); const joined = list().map((p) => [p.name, p.keys.size]);
        view.chosen.add(view.shown().find((i) => i.name.startsWith('b')).key); await view.on_notThem(); const out = list().find((p) => p.name)?.keys.size;
        const waiting = view.people.waiting(view.items).length; await view.people.forget(); view.render(); const none = list().length; api.ai.ensurePack = ensure; view.items = []; view.show = 'all'; view.render();
        return { sizes, shown, named, faces, kept, joined, out, waiting, none };`));
      assert.deepEqual(r, { sizes: [3, 2, 2], shown: ['a1.png', 'a2.png', 'a3.png'], named: '지수', faces: r.faces, kept: '지수', joined: [['지수', 5], ['', 2]], out: 4, waiting: 0, none: 0 });
      assert.ok(r.faces > 0, 'no face is shown');
      await noError(app, 'people');
    },
  },
  ...(process.env.AI_MODELS ? [{
    group: 'AI', name: 'the people of real photos are told apart: three portraits and the three together',
    run: async (app) => {
      await fresh(app);
      const names = ['Apollo_11_Crew.jpg', 'Neil_Armstrong_pose.jpg', 'Buzz_Aldrin_(S69-31743).jpg', 'Michael_Collins_(S69-31742).jpg'];
      const files = []; for (const n of names) files.push([n, await photo(n)]);
      const r = await W(app, answering([], `const view = await api.openTool('gallery'); await view.people.load(); await view.people.forget(); view.items = [];
        const files = ${JSON.stringify(files)}; view.drop(files.map(([name, b]) => { const file = new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], name, { type: 'image/jpeg' }); return { name, file, size: file.size }; }));
        await view.on_faces(); const out = view.people.list(view.items).map((p) => [...p.keys].map((k) => k.split(':')[0]).sort()); const faces = view.people.faces.length; await view.people.forget(); view.items = []; view.render(); return { out, faces };`));
      assert.equal(r.faces, 6);
      assert.deepEqual(r.out.map((l) => l.join(' + ')).sort(), names.slice(1).map((n) => `Apollo_11_Crew.jpg + ${n}`).sort());
    },
  }] : []),
  ...['ko', 'en'].map((language) => ({
    group: 'align', name: `the gallery lines up with people in it (${language === 'ko' ? 'Korean' : 'English'})`,
    run: async (app) => {
      await fresh(app, language);
      await W(app, answering([], `${PICTURES} view.drop([await shot('a1.png', 0), await shot('a2.png', 5), await shot('b1.png', 120), await shot('b2.png', 125)]); await view.on_faces(); const [a] = view.people.list(view.items); await view.people.rename(a.id, '지수'); view.on_show('person:' + a.id); api.ai.ensurePack = ensure; return 1;`));
      await sleep(500);
      const found = await problems(app, '.tool-view:not([hidden])');
      const cut = await app.main.eval(`[...document.querySelectorAll('.tk-side button')].filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim())`);
      if (process.env.FORM_SHOTS) { await W(app, `document.querySelector('[data-section="people"]').scrollIntoView(); return 1;`); fs.writeFileSync(path.join(process.env.FORM_SHOTS, `people-${language}.png`), Buffer.from((await app.main.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); }
      await W(app, `const view = await api.openTool('gallery'); await view.people.forget(); view.items = []; view.show = 'all'; view.render(); return 1;`);
      await fresh(app);
      assert.deepEqual([...found, ...cut], []);
    },
  })),
];
