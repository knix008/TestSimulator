// Builds the sample presentations into real files in /samples (project root):
//   samples/<id>.ko.spch, samples/<id>.en.spch     .spch bundles packed by the wasm core, exactly as Save writes them
//   samples/thumbs/<id>.<lang>.png                  first-slide thumbnails (the gallery and the start page show these)
//   samples/index.json                              the catalogue the app reads (src/js/content/sampleFiles.js)
// The generators stay in src/js/content/samples.js (+ build.js); only this script runs them.
// The page is opened in a headless browser (tests/e2e/cdp.mjs) so every sample is built, rendered and
// packed by the app's own code.
//   npm run samples                 all samples
//   npm run samples -- smp-a smp-b  only these ids (index.json is still rewritten for all)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, page, freePort, sleep } from '../tests/e2e/cdp.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'samples');
const only = new Set(process.argv.slice(2).filter((a) => !a.startsWith('-')));
const LANGS = ['ko', 'en'];
const THUMB_BOX = { w: 336, h: 224 };   // 2× the gallery card (168 × 112)

const port = await freePort();
const server = spawn(process.execPath, [path.join(root, 'server.js'), String(port)], { cwd: root, stdio: 'ignore', windowsHide: true });
const url = `http://127.0.0.1:${port}/`;
for (let i = 0; i < 50; i++) { try { await fetch(url); break; } catch { await sleep(100); } }

const browser = await launch({ width: 1400, height: 900 });
let failed = false;
try {
  const p = await page(browser);
  await p.goto(url);
  await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, showStart: false, lang: 'en', autosaveMin: 0 })); Storage.prototype.setItem = () => {}; 1`);
  await p.goto(url);
  await p.waitFor('document.body.dataset.ready === "1"', 30000);
  const E = (expr) => p.eval(expr);

  // the generator modules, the packer and the renderer, once
  await E(`(async () => {
    const [smp, tpl, doc, plat, rast, rend] = await Promise.all([import('/js/content/samples.js'), import('/js/content/templates.js'), import('/js/io/document.js'), import('/js/io/platform.js'), import('/js/io/rasterize.js'), import('/js/render/render.js')]);
    const { normalizeDoc } = await import('/js/core/model.js');
    const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
    window.__mk = {
      list: () => smp.SAMPLES.map((s) => ({ id: s.id, cat: s.cat, ko: s.ko, en: s.en, descKo: s.descKo, descEn: s.descEn, size: s.size })),
      cats: () => tpl.TEMPLATE_CATS.map((c) => ({ id: c.id, ko: c.ko, en: c.en })),
      async pack(id, lang) {
        const it = smp.SAMPLES.find((s) => s.id === id);
        const d = normalizeDoc(it.build(lang));
        d.title = lang === 'ko' ? it.ko : it.en;
        // the file's own thumbnail (480 px), as Save stores it
        const thumb = await rast.slideToPng(d.slides[0], d, () => null, 480);
        const bytes = await plat.packBundle(doc.docToBundle(d, new Map(), thumb), 'myspeech');
        window.__mk.doc = d;
        return { data: b64(bytes), slides: d.slides.length, w: d.size.w, h: d.size.h };
      },
      // the first slide as the live gallery draws it, in a box at the top-left corner
      show(w) {
        document.getElementById('__mk-box')?.remove();
        const d = window.__mk.doc;
        const box = document.createElement('div');
        box.id = '__mk-box';
        box.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;background:#fff;line-height:0';
        box.appendChild(rend.renderScaled(d.slides[0], d, w, { mode: 'thumb' }));
        document.body.appendChild(box);
        const r = box.firstChild.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height) };
      },
    };
    return 1;
  })()`);

  const list = await E('__mk.list()');
  const cats = await E('__mk.cats()');
  fs.mkdirSync(path.join(out, 'thumbs'), { recursive: true });
  const index = { format: 'myspeech-samples', version: 1, langs: LANGS, categories: cats, samples: [] };
  const old = (() => { try { return JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')); } catch { return null; } })();
  let bytes = 0, made = 0;
  for (const s of list) {
    const entry = { id: s.id, cat: s.cat, ko: s.ko, en: s.en, descKo: s.descKo, descEn: s.descEn, size: s.size, width: 0, height: 0, slides: {}, files: {}, thumbs: {} };
    for (const lang of LANGS) {
      const file = `${s.id}.${lang}.spch`, thumb = `thumbs/${s.id}.${lang}.png`;
      entry.files[lang] = file;
      entry.thumbs[lang] = thumb;
      if (only.size && !only.has(s.id)) {
        const prev = old?.samples?.find((x) => x.id === s.id);
        if (!prev || !fs.existsSync(path.join(out, file))) throw new Error(`${s.id} has no earlier file — run without ids first`);
        Object.assign(entry, { width: prev.width, height: prev.height });
        entry.slides[lang] = prev.slides[lang];
        continue;
      }
      const r = await E(`__mk.pack(${JSON.stringify(s.id)}, ${JSON.stringify(lang)})`);
      const data = Buffer.from(r.data, 'base64');
      fs.writeFileSync(path.join(out, file), data);
      entry.slides[lang] = r.slides;
      entry.width = r.w; entry.height = r.h;
      // thumbnail: fit the box whatever the page orientation (posters, cards, letters)
      let tw = Math.floor(r.w * Math.min(THUMB_BOX.w / r.w, THUMB_BOX.h / r.h) + 1e-6);
      while (Math.round(r.h * (tw / r.w)) > THUMB_BOX.h) tw--;
      const box = await E(`__mk.show(${tw})`);
      await E('document.fonts.ready.then(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))))');
      await sleep(60);
      const shot = await p.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: box.w, height: box.h, scale: 1 } });
      const png = Buffer.from(shot.data, 'base64');
      fs.writeFileSync(path.join(out, thumb), png);
      bytes += data.length + png.length;
      made++;
      process.stdout.write(`  ${s.id.padEnd(34)} ${lang}  ${String(r.slides).padStart(2)} slides  ${(data.length / 1024).toFixed(0).padStart(5)} KB  thumb ${box.w}×${box.h}\n`);
    }
    index.samples.push(entry);
  }
  await E(`document.getElementById('__mk-box')?.remove(), 1`);
  // files of samples that no longer exist
  const keep = new Set(index.samples.flatMap((e) => [...Object.values(e.files), ...Object.values(e.thumbs)]));
  for (const f of fs.readdirSync(out)) if (f.endsWith('.spch') && !keep.has(f)) fs.rmSync(path.join(out, f));
  for (const f of fs.readdirSync(path.join(out, 'thumbs'))) if (!keep.has(`thumbs/${f}`)) fs.rmSync(path.join(out, 'thumbs', f));
  fs.writeFileSync(path.join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  const errs = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x));
  if (errs.length) { failed = true; console.error(`page errors:\n${errs.join('\n')}`); }
  console.log(`[samples] ${index.samples.length} samples · ${made} files built (${(bytes / 1048576).toFixed(1)} MB) → samples/`);
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
