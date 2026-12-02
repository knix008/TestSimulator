// Unit tests for package samplesdir: the sample presentations are real files in /samples
// (scripts/make-samples.mjs writes them from src/js/content/samples.js). index.json is valid,
// every listed .spch exists in Korean and English, opens through the wasm core as the document the
// generator builds, and every thumbnail exists; the runtime reads the files, never the generator.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCore } from '../../src/js/io/coreWasm.js';
import { bundleToDoc } from '../../src/js/io/document.js';
import { SAMPLES } from '../../src/js/content/samples.js';
import { TEMPLATE_CATS } from '../../src/js/content/templates.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = path.join(root, 'samples');
const index = () => JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
const LANGS = ['ko', 'en'];
const REBUILD = ' — run "npm run samples"';

/** PNG width / height from the IHDR chunk. */
function pngSize(buf) {
  assert(buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('ascii', 12, 16) === 'IHDR', 'not a PNG');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

export const tests = [
  {
    name: 'samples dir: index.json is valid (format, categories, one entry per sample with ko / en files and thumbnails)',
    run() {
      assert(fs.existsSync(path.join(dir, 'index.json')), `samples/index.json is missing${REBUILD}`);
      const ix = index();
      assert(ix.format === 'myspeech-samples' && ix.version === 1, 'format / version');
      assert(JSON.stringify(ix.langs) === JSON.stringify(LANGS), `langs ${ix.langs}`);
      assert(JSON.stringify(ix.categories.map((c) => c.id)) === JSON.stringify(TEMPLATE_CATS.map((c) => c.id)), 'categories follow the template categories');
      assert(ix.categories.every((c) => c.ko && c.en), 'category names in both languages');
      assert(Array.isArray(ix.samples) && ix.samples.length >= 40, `${ix.samples?.length} samples`);
      const ids = new Set();
      for (const s of ix.samples) {
        assert(/^smp-[a-z0-9-]+$/.test(s.id) && !ids.has(s.id), `id ${s.id}`);
        ids.add(s.id);
        assert(ix.categories.some((c) => c.id === s.cat), `${s.id}: category ${s.cat}`);
        for (const k of ['ko', 'en', 'descKo', 'descEn', 'size']) assert(typeof s[k] === 'string' && s[k].trim(), `${s.id}: ${k}`);
        assert(s.width > 0 && s.height > 0, `${s.id}: page size`);
        for (const lang of LANGS) {
          assert(s.files[lang] === `${s.id}.${lang}.spch`, `${s.id}: ${lang} file name ${s.files[lang]}`);
          assert(s.thumbs[lang] === `thumbs/${s.id}.${lang}.png`, `${s.id}: ${lang} thumbnail ${s.thumbs[lang]}`);
          assert(Number.isInteger(s.slides[lang]) && s.slides[lang] >= 1, `${s.id}: ${lang} slide count`);
        }
      }
      // the same number per category (the start page shows them in equal groups)
      const per = new Set(ix.categories.map((c) => ix.samples.filter((s) => s.cat === c.id).length));
      assert(per.size === 1, `per category ${[...per]}`);
    },
  },
  {
    name: 'samples dir: index.json matches the generator (ids, categories, titles, descriptions, sizes)',
    run() {
      const ix = index();
      assert(JSON.stringify(ix.samples.map((s) => s.id)) === JSON.stringify(SAMPLES.map((s) => s.id)), `ids differ from src/js/content/samples.js${REBUILD}`);
      for (const g of SAMPLES) {
        const s = ix.samples.find((x) => x.id === g.id);
        for (const k of ['cat', 'ko', 'en', 'descKo', 'descEn', 'size']) assert(s[k] === g[k], `${g.id}: ${k} "${s[k]}" ≠ "${g[k]}"${REBUILD}`);
      }
    },
  },
  {
    name: 'samples dir: every listed file exists in Korean and English, and no stray files',
    run() {
      const ix = index();
      const listed = new Set();
      for (const s of ix.samples) for (const lang of LANGS) {
        for (const rel of [s.files[lang], s.thumbs[lang]]) {
          listed.add(rel);
          const f = path.join(dir, rel);
          assert(fs.existsSync(f) && fs.statSync(f).size > 0, `missing samples/${rel}${REBUILD}`);
        }
      }
      const present = [...fs.readdirSync(dir).filter((f) => f.endsWith('.spch')), ...fs.readdirSync(path.join(dir, 'thumbs')).map((f) => `thumbs/${f}`)];
      const stray = present.filter((f) => !listed.has(f));
      assert(!stray.length, `files not in index.json: ${stray.join(', ')}`);
      assert(present.length === ix.samples.length * 4, `${present.length} files`);
    },
  },
  {
    name: 'samples dir: every .spch opens through the wasm core as the document the generator builds',
    async run() {
      const core = await loadCore();
      const ix = index();
      let slides = 0;
      for (const s of ix.samples) {
        const g = SAMPLES.find((x) => x.id === s.id);
        for (const lang of LANGS) {
          const bytes = new Uint8Array(fs.readFileSync(path.join(dir, s.files[lang])));
          const { doc, media } = bundleToDoc(core.open(bytes, {}));
          assert(doc.format === 'myspeech' && Array.isArray(doc.slides), `${s.files[lang]}: not a document`);
          assert(doc.slides.length === s.slides[lang], `${s.files[lang]}: ${doc.slides.length} slides, index says ${s.slides[lang]}`);
          assert(doc.size.w === s.width && doc.size.h === s.height, `${s.files[lang]}: size ${doc.size.w}×${doc.size.h}`);
          assert(doc.title === (lang === 'ko' ? s.ko : s.en), `${s.files[lang]}: title "${doc.title}"`);
          assert(doc.lang === lang || !doc.lang || doc.lang.startsWith(lang), `${s.files[lang]}: language ${doc.lang}`);
          assert(media instanceof Map, 'media map');
          // the generator builds the same deck (the file is not stale)
          const built = g.build(lang);
          assert(built.slides.length === doc.slides.length, `${s.files[lang]}: the generator now makes ${built.slides.length} slides${REBUILD}`);
          assert(built.size.w === doc.size.w && built.size.h === doc.size.h, `${s.files[lang]}: generator size differs${REBUILD}`);
          const texts = (d) => JSON.stringify(d.slides.map((sl) => sl.elements.length));
          assert(texts(built) === texts(doc), `${s.files[lang]}: element counts differ from the generator${REBUILD}`);
          slides += doc.slides.length;
        }
      }
      assert(slides > 300, `only ${slides} slides`);
    },
  },
  {
    name: 'samples dir: Korean and English files are a pair (same deck, different text)',
    async run() {
      const core = await loadCore();
      for (const s of index().samples) {
        const [ko, en] = LANGS.map((lang) => bundleToDoc(core.open(new Uint8Array(fs.readFileSync(path.join(dir, s.files[lang]))), {})).doc);
        assert(ko.slides.length === en.slides.length && s.slides.ko === s.slides.en, `${s.id}: ${ko.slides.length} / ${en.slides.length} slides`);
        assert(ko.size.w === en.size.w && ko.size.h === en.size.h, `${s.id}: page sizes differ`);
        assert(ko.title !== en.title, `${s.id}: same title in both languages`);
      }
    },
  },
  {
    name: 'samples dir: every thumbnail is a PNG of the page shape, at most 336 × 224',
    run() {
      for (const s of index().samples) for (const lang of LANGS) {
        const { w, h } = pngSize(fs.readFileSync(path.join(dir, s.thumbs[lang])));
        assert(w <= 336 && h <= 224 && (w >= 300 || h >= 200), `${s.thumbs[lang]}: ${w}×${h}`);
        assert(Math.abs(w / h - s.width / s.height) < 0.03, `${s.thumbs[lang]}: ${w}×${h} is not ${s.width}×${s.height}`);
      }
    },
  },
  {
    name: 'samples dir: the runtime reads the files — no page module imports the generator',
    run() {
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
      const users = walk(path.join(root, 'src', 'js')).filter((f) => f.endsWith('.js') && !f.endsWith(`${path.sep}samples.js`))
        .filter((f) => /content\/samples\.js|['"]\.\/samples\.js['"]/.test(fs.readFileSync(f, 'utf8')));
      assert(!users.length, `imports of content/samples.js: ${users.map((f) => path.relative(root, f)).join(', ')}`);
      const sf = fs.readFileSync(path.join(root, 'src', 'js', 'content', 'sampleFiles.js'), 'utf8');
      assert(/samples\/'/.test(sf) && /index\.json/.test(sf), 'sampleFiles.js reads samples/index.json');
      // the web server, the web build and the desktop build all carry the folder
      assert(/'\/samples\/'/.test(fs.readFileSync(path.join(root, 'server.js'), 'utf8')), 'server.js serves /samples');
      assert(/'samples'/.test(fs.readFileSync(path.join(root, 'scripts', 'build-web.mjs'), 'utf8')), 'build-web copies samples/');
      assert(/link_root_folder\("samples"/.test(fs.readFileSync(path.join(root, 'src-tauri', 'build.rs'), 'utf8')), 'build.rs links samples/');
      const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
      assert(!ignore.some((l) => /^\/?samples\/?$|^\/?samples\//.test(l.trim())), '.gitignore must not ignore samples/');
    },
  },
];
