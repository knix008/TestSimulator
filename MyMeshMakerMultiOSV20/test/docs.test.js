// The program's name, its documents and its bundled examples stay in step:
// the rename to MyMeshMaker, every model named wherever models are listed,
// both user's guides with the same chapters, and every example picture
// present, listed and credited.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EXAMPLES, PICTURE_SIZE, picturePath, resultPath, videoPath } from '/__xtask/samples/list.js';

// Width and height from a PNG or WebP header.
function imageSize(b) {
  if (b.subarray(1, 4).toString() === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') {
    const kind = b.subarray(12, 16).toString();
    if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)]; }
  }
  throw new Error('not a PNG or WebP picture');
}

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const MODELS = ['Stable Fast 3D', 'SPAR3D', 'TripoSR', 'TRELLIS', 'TRELLIS.2', 'FLUX.2 klein', 'Depth Anything 3'];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '__pycache__') walk(p, out); } else out.push(p);
  }
  return out;
}

describe('the name is MyMeshMaker', () => {
  it('in the crate, the desktop bundle and the version number', () => {
    const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
    expect(conf.productName).toBe('MyMeshMaker');
    expect(conf.mainBinaryName).toBe('MyMeshMaker');
    expect(conf.identifier).toBe('com.shkwon.mymeshmaker');
    // One version: Cargo.toml's. The engine and the documents say the same.
    expect(conf.version).toBeUndefined();
    const crate = read('src-tauri/Cargo.toml');
    expect(crate).toMatch(/name = "mymeshmaker"/);
    const version = crate.match(/^version = "([^"]+)"/m)[1];
    expect(read('engine/mymeshmaker/__init__.py')).toContain(`__version__ = "${version}"`);
    for (const rel of ['README.md', 'doc/UsersGuide.html', 'doc/UsersGuide.en.html', 'doc/Tutorial.html', 'doc/Tutorial.en.html']) expect(read(rel), rel).toContain(version);
    expect(read('src-tauri/src/main.rs')).toContain('mymeshmaker_lib::run()');
  });

  it('does not share ports with MyStableFast3D', () => {
    expect(read('xtask/src/tasks.rs')).toContain('const PORT: u16 = 5197');
    expect(read('src-tauri/launcher/src/lib.rs')).toContain('DEFAULT_PORT: u16 = 57670');
    expect(read('src/lib/settings.js')).toContain("'http://127.0.0.1:57670'");
  });

  it('needs no Node.js: no package files, and no command of its tools in code or documents', () => {
    for (const rel of ['package.json', 'package-lock.json', 'node_modules', 'vite.config.mjs', 'scripts']) expect(fs.existsSync(path.join(root, rel)), rel).toBe(false);
    const files = [
      ...['src', 'engine', 'doc', 'src-tauri/src', 'src-tauri/launcher'].flatMap((d) => walk(path.join(root, d))),
      ...fs.readdirSync(root).map((n) => path.join(root, n)),
    ].filter((f) => /\.(js|jsx|py|rs|html|md|json|txt|cmd|sh)$/.test(f));
    const hits = files.filter((f) => /\bnpm (run|install|ci|test|start)\b|\bnpx\b|package\.json/.test(fs.readFileSync(f, 'utf8')));
    expect(hits.map((f) => path.relative(root, f))).toEqual([]);
  });

  it('leaves no trace of the old name in code, engine or guides', () => {
    const files = [
      ...walk(path.join(root, 'src')), ...walk(path.join(root, 'engine')), ...walk(path.join(root, 'xtask', 'src')), ...walk(path.join(root, 'xtask', 'page')),
      ...walk(path.join(root, 'src-tauri', 'src')), path.join(root, 'doc', 'UsersGuide.html'), path.join(root, 'doc', 'UsersGuide.en.html'),
      path.join(root, 'index.html'), path.join(root, 'UsersGuide.md'),
    ].filter((f) => /\.(js|jsx|mjs|py|rs|html|md|json|css)$/.test(f));
    const hits = files.filter((f) => /MyStableFast3D|mystablefast3d|mysf3d|MYSF3D/.test(fs.readFileSync(f, 'utf8')));
    expect(hits.map((f) => path.relative(root, f))).toEqual([]);
    expect(fs.existsSync(path.join(root, 'engine', 'mymeshmaker', '__init__.py'))).toBe(true);
  });
});

describe('documents', () => {
  it('name every model where the models are listed', () => {
    for (const rel of ['README.md', 'UsersGuide.md', 'LICENSE-MODELS.md', 'NOTICE.md', 'Architecture.md', 'doc/UsersGuide.html', 'doc/UsersGuide.en.html', 'src/components/AboutDialog.jsx']) {
      const text = read(rel);
      for (const m of MODELS) {
        expect(text.includes(m), `${rel} does not mention ${m}`).toBe(true);
      }
    }
  });

  it('both user\'s guides have the same chapters, all in the table of contents', () => {
    const chapters = (html) => [...html.matchAll(/<h2 id="([a-z0-9]+)">(\d+)\. /g)].map((m) => `${m[2]}:${m[1]}`);
    const toc = (html) => [...html.matchAll(/<li><a href="#([a-z0-9]+)">(\d+)\. /g)].map((m) => `${m[2]}:${m[1]}`);
    const ko = read('doc/UsersGuide.html');
    const en = read('doc/UsersGuide.en.html');
    expect(chapters(ko)).toEqual(chapters(en));
    expect(toc(ko)).toEqual(chapters(ko));
    expect(toc(en)).toEqual(chapters(en));
    expect(chapters(ko)).toContain('18:print3d');
    // Numbered 1 … n without gaps.
    expect(chapters(ko).map((c) => Number(c.split(':')[0]))).toEqual(chapters(ko).map((_, i) => i + 1));
  });

  it('the pages show only pictures that are there, in their own language', () => {
    for (const page of ['UsersGuide', 'Tutorial']) {
      for (const [file, english] of [[`doc/${page}.html`, false], [`doc/${page}.en.html`, true]]) {
        const pictures = [...read(file).matchAll(/src="images\/([^"]+)"/g)].map((m) => m[1]);
        expect(pictures.length, file).toBeGreaterThan(5);
        for (const n of pictures) {
          expect(fs.existsSync(path.join(root, 'doc', 'images', n)), `${file}: ${n}`).toBe(true);
          if (n !== 'icon.svg') expect(n.endsWith('.en.png'), `${file}: ${n}`).toBe(english);
        }
      }
    }
  });

  it('describe saving for a 3D printer and its shortcut', () => {
    for (const rel of ['README.md', 'UsersGuide.md', 'doc/UsersGuide.html', 'doc/UsersGuide.en.html']) {
      const text = read(rel);
      expect(text, rel).toMatch(/3MF/);
      expect(text, rel).toMatch(/Shift\s*(<\/kbd>)?\+\s*(<kbd>)?P/);
    }
  });
});

describe('example pictures', () => {
  const index = JSON.parse(read('samples/index.json'));

  it('has 40 examples, each with its words, picture and 3D model', () => {
    expect(EXAMPLES).toHaveLength(40);
    expect(new Set(EXAMPLES.map((e) => e.id)).size).toBe(40);
    for (const e of EXAMPLES) {
      for (const key of ['ko', 'en', 'pko', 'pen', 'style']) expect(e[key], `${e.id} ${key}`).toBeTruthy();
      const picture = index.images.find((i) => i.file === picturePath(e));
      const result = index.results.find((i) => i.file === resultPath(e));
      expect(picture, e.id).toBeTruthy();
      expect(picture.prompt).toEqual({ ko: e.pko, en: e.pen });
      expect(result, e.id).toBeTruthy();
      expect(result.image).toBe(picture.file);
    }
    expect(EXAMPLES.filter((e) => e.rig).length).toBe(5);
    expect(index.videos.map((v) => v.file)).toEqual(EXAMPLES.filter((e) => e.video).map(videoPath));
  });

  it('lists every sample file, and only files that are there', () => {
    const listed = ['results', 'images', 'videos', 'models'].flatMap((g) => index[g].flatMap((e) => [e.file, ...(e.files || [])]));
    const files = ['results', 'images', 'videos', 'models'].flatMap((d) => fs.readdirSync(path.join(root, 'samples', d)).map((n) => `${d}/${n}`));
    expect(files.sort()).toEqual(listed.sort());
  });

  it('every 3D model is a small GLB', () => {
    let total = 0;
    for (const e of index.results) {
      const b = fs.readFileSync(path.join(root, 'samples', e.file));
      expect(b.subarray(0, 4).toString(), e.file).toBe('glTF');
      expect(b.readUInt32LE(8), e.file).toBe(b.length);
      expect(b.length, e.file).toBeLessThan(3 * 1024 * 1024);
      total += b.length;
    }
    expect(total).toBeLessThan(70 * 1024 * 1024);
  });

  it('every picture to convert is natively at least PICTURE_SIZE square and small enough to ship', () => {
    expect(PICTURE_SIZE).toBeGreaterThanOrEqual(1024);
    let total = 0;
    for (const e of index.images) {
      const bytes = fs.readFileSync(path.join(root, 'samples', e.file));
      const [w, h] = imageSize(bytes);
      expect(w, `${e.file} width`).toBeGreaterThanOrEqual(PICTURE_SIZE);
      expect(h, `${e.file} height`).toBeGreaterThanOrEqual(PICTURE_SIZE);
      expect(bytes.length, e.file).toBeLessThan(2 * 1024 * 1024);
      total += bytes.length;
    }
    expect(total).toBeLessThan(40 * 1024 * 1024);
  });

  it('every picture has a small transparent preview for the start screen, and no preview is left over', () => {
    for (const e of index.images) {
      expect(e.thumb, e.file).toMatch(/^thumbs\/.+\.webp$/);
      const bytes = fs.readFileSync(path.join(root, 'samples', e.thumb));
      expect(bytes.subarray(12, 16).toString(), e.thumb).toBe('VP8X'); // WebP with alpha
      expect(bytes.length, e.thumb).toBeLessThan(40 * 1024);
    }
    const thumbs = fs.readdirSync(path.join(root, 'samples', 'thumbs')).map((n) => `thumbs/${n}`);
    expect(thumbs.sort()).toEqual([...index.images, ...index.results].map((e) => e.thumb).sort());
  });

  it('the OBJ example is kept despite the root .gitignore', () => {
    expect(read('.gitignore')).toContain('!/samples/models/*.obj');
    expect(read('samples/models/mug.obj').startsWith('mtllib mug.mtl')).toBe(true);
  });
});
