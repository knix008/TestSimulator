// npm run samples — the sample vaults on disk and their pictures.
//   public/sample-images/  the pictures the sample vaults use, one per format (JPG, PNG, GIF, WebP, AVIF, BMP, SVG),
//                          drawn here from SVG with sharp (BMP: written by hand, sharp has no BMP encoder). The
//                          app copies them into a sample vault when it makes one (src/domain/samples.js SAMPLE_IMAGES).
//   samples/<ko|en>/<name>/ every sample vault as files (Markdown, canvas, pictures) to open as a vault or browse.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imagesDir = path.join(root, 'public', 'sample-images');
const { SAMPLE_IDS, SAMPLE_IMAGES, sampleFiles, sampleImagesOf } = await import(pathToFileURL(path.join(root, 'src', 'domain', 'samples.js')).href);

const W = 640;
const H = 400;
const svg = (body, w = W, h = H) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);

const SCENES = {
  // Mountains at dawn over a lake (JPG: a photo-like picture).
  landscape: `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset=".55" stop-color="#f59e0b"/><stop offset="1" stop-color="#fde68a"/></linearGradient>
    <linearGradient id="lake" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d4ed8"/><stop offset="1" stop-color="#0c1e4a"/></linearGradient></defs>
    <rect width="640" height="400" fill="url(#sky)"/><circle cx="470" cy="200" r="46" fill="#fff7ed" opacity=".95"/>
    <path d="M0 290 120 150 210 240 320 110 430 250 520 170 640 280V400H0z" fill="#334155"/><path d="M320 110 350 150 330 148 300 142z M120 150 140 175 112 172z" fill="#f8fafc"/>
    <path d="M0 300 90 230 200 290 310 210 420 290 540 230 640 300V400H0z" fill="#1e293b"/><rect y="300" width="640" height="100" fill="url(#lake)"/>
    <g stroke="#fde68a" stroke-width="3" opacity=".6"><path d="M430 320h80M445 340h50M455 360h30"/></g>`,
  // A sunny island with a volcano (JPG, the trip sample).
  island: `<defs><linearGradient id="s2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#e0f2fe"/></linearGradient></defs>
    <rect width="640" height="400" fill="url(#s2)"/><circle cx="90" cy="80" r="40" fill="#fde047"/>
    <path d="M60 300 250 140 300 130 350 140 560 300z" fill="#4d7c0f"/><path d="M250 140 300 130 350 140 330 165 300 158 270 165z" fill="#a3a3a3"/>
    <path d="M0 290h640v110H0z" fill="#0ea5e9"/><path d="M0 300q40-10 80 0t80 0 80 0 80 0 80 0 80 0 80 0 80 0" fill="none" stroke="#e0f2fe" stroke-width="4"/>
    <g fill="#166534"><circle cx="150" cy="270" r="18"/><circle cx="180" cy="262" r="22"/><circle cx="470" cy="268" r="20"/></g>`,
  // A bar chart with a transparent background (PNG: sharp edges, alpha).
  chart: `<rect x="10" y="10" width="620" height="380" rx="18" fill="#ffffff" fill-opacity=".85" stroke="#cbd5e1" stroke-width="2"/>
    <g stroke="#e2e8f0" stroke-width="2"><path d="M70 330h520M70 260h520M70 190h520M70 120h520"/></g>
    <g><rect x="100" y="220" width="70" height="110" rx="6" fill="#60a5fa"/><rect x="210" y="170" width="70" height="160" rx="6" fill="#34d399"/><rect x="320" y="120" width="70" height="210" rx="6" fill="#fbbf24"/><rect x="430" y="80" width="70" height="250" rx="6" fill="#f87171"/></g>
    <path d="M135 210 245 160 355 110 465 70" fill="none" stroke="#1e293b" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
  // A flower (WebP).
  flower: `<rect width="640" height="400" fill="#ecfccb"/><path d="M320 400V230" stroke="#15803d" stroke-width="12"/><path d="M320 330q-70-10-90-60 70 0 90 60zM320 300q70-10 90-60-70 0-90 60z" fill="#22c55e"/>
    <g fill="#f472b6">${[0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="320" cy="150" rx="34" ry="70" transform="rotate(${a} 320 200)"/>`).join('')}</g><circle cx="320" cy="200" r="34" fill="#facc15"/>`,
  // A sunset at sea (AVIF).
  sunset: `<defs><linearGradient id="s3" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7c3aed"/><stop offset=".5" stop-color="#f43f5e"/><stop offset="1" stop-color="#fb923c"/></linearGradient>
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9f1239"/><stop offset="1" stop-color="#1e1b4b"/></linearGradient></defs>
    <rect width="640" height="260" fill="url(#s3)"/><circle cx="320" cy="260" r="80" fill="#fde047"/><rect y="260" width="640" height="140" fill="url(#sea)"/>
    <g stroke="#fde047" stroke-width="5" stroke-linecap="round" opacity=".8"><path d="M250 285h140M270 310h100M290 335h60M305 360h30"/></g>
    <path d="M90 230q20-14 40 0M120 205q16-11 32 0" fill="none" stroke="#1e1b4b" stroke-width="4"/>`,
  // A book cover (PNG, the reading sample).
  cover: `<rect width="640" height="400" fill="#f1f5f9"/><g transform="translate(220 30)"><rect width="200" height="300" rx="6" fill="#1e3a8a"/><rect x="12" width="10" height="300" fill="#1e40af"/>
    <circle cx="100" cy="120" r="44" fill="#fde047"/><path d="M60 130l40-30 40 30" fill="none" stroke="#1e3a8a" stroke-width="8"/><rect x="40" y="200" width="120" height="12" rx="6" fill="#bfdbfe"/><rect x="60" y="225" width="80" height="10" rx="5" fill="#93c5fd"/></g>
    <ellipse cx="320" cy="350" rx="130" ry="14" fill="#cbd5e1"/>`,
  // Linked notes (PNG, the Zettelkasten sample).
  network: `<rect width="640" height="400" fill="#0f172a"/><g stroke="#64748b" stroke-width="3">${[[320, 200, 160, 110], [320, 200, 480, 100], [320, 200, 500, 300], [320, 200, 150, 300], [160, 110, 80, 200], [480, 100, 580, 180], [150, 300, 260, 350], [500, 300, 400, 350]].map(([a, b, c, d]) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`).join('')}</g>
    <g>${[[320, 200, 34, '#a78bfa'], [160, 110, 22, '#60a5fa'], [480, 100, 22, '#34d399'], [500, 300, 22, '#fbbf24'], [150, 300, 22, '#f472b6'], [80, 200, 12, '#94a3b8'], [580, 180, 12, '#94a3b8'], [260, 350, 12, '#94a3b8'], [400, 350, 12, '#94a3b8']].map(([x, y, r, c]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`).join('')}</g>`,
  // A lighthouse at night (WebP, the novel sample).
  lighthouse: `<rect width="640" height="400" fill="#1e1b4b"/><g fill="#fef9c3">${[[60, 50], [140, 90], [530, 40], [590, 110], [420, 70], [250, 40]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.5"/>`).join('')}</g>
    <path d="M330 140 640 60V220z" fill="#fde047" opacity=".35"/><path d="M290 340 305 150h30l15 190z" fill="#f8fafc"/><path d="M297 250h46l3 30h-52zM302 190h36l2 25h-40z" fill="#dc2626"/>
    <rect x="300" y="120" width="40" height="30" fill="#fde047"/><path d="M294 120 320 96 346 120z" fill="#dc2626"/><path d="M0 330 220 320 300 340 420 335 640 345V400H0z" fill="#334155"/><rect y="360" width="640" height="40" fill="#1e3a8a"/>`,
  // A whiteboard with sticky notes (PNG, the meeting sample).
  board: `<rect width="640" height="400" fill="#e2e8f0"/><rect x="40" y="30" width="560" height="320" rx="10" fill="#fff" stroke="#94a3b8" stroke-width="6"/>
    ${[[80, 70, '#fde68a', -3], [210, 80, '#bbf7d0', 2], [340, 70, '#bfdbfe', -2], [470, 85, '#fbcfe8', 3], [120, 210, '#fed7aa', 2], [270, 205, '#ddd6fe', -3]].map(([x, y, c, r]) => `<g transform="rotate(${r} ${x + 50} ${y + 50})"><rect x="${x}" y="${y}" width="100" height="100" fill="${c}"/><path d="M${x + 14} ${y + 30}h70M${x + 14} ${y + 50}h55M${x + 14} ${y + 70}h62" stroke="#475569" stroke-width="5" stroke-linecap="round"/></g>`).join('')}
    <path d="M420 270q60-40 120 0" fill="none" stroke="#dc2626" stroke-width="5" stroke-linecap="round"/><path d="M540 270l-14-4 6 14z" fill="#dc2626"/><rect x="280" y="350" width="80" height="12" rx="4" fill="#64748b"/>`,
};
/** Vectors on a grid (SVG, the lecture sample). */
const VECTORS = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="280" viewBox="0 0 280 280"><rect width="280" height="280" fill="#fff"/>
  <g stroke="#e2e8f0">${Array.from({ length: 13 }, (_, i) => `<path d="M${20 + i * 20} 20v240M20 ${20 + i * 20}h240"/>`).join('')}</g><path d="M20 140h240M140 20v240" stroke="#64748b" stroke-width="2"/>
  <defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 10 5 0 10z" fill="context-stroke"/></marker></defs>
  <path d="M140 140 220 80" stroke="#2563eb" stroke-width="5" marker-end="url(#a)"/><path d="M140 140 200 200" stroke="#dc2626" stroke-width="5" marker-end="url(#a)"/><path d="M140 140 280 140" stroke="none"/>
  <text x="226" y="76" font-family="serif" font-size="22" font-style="italic" fill="#2563eb">u</text><text x="206" y="218" font-family="serif" font-size="22" font-style="italic" fill="#dc2626">v</text></svg>\n`;

/** A ball bouncing (animated GIF, 10 frames). */
function bounceFrame(i, n) {
  const t = i / n;
  const y = 300 - Math.abs(Math.sin(t * Math.PI)) * 220;
  const squash = y > 280 ? 1.25 : 1;
  return svg(`<rect width="640" height="400" fill="#fef3c7"/><rect y="340" width="640" height="60" fill="#a16207"/><ellipse cx="${120 + t * 400}" cy="340" rx="${40 - (300 - y) / 10}" ry="8" fill="#000" opacity=".2"/>
    <ellipse cx="${120 + t * 400}" cy="${y}" rx="${40 * squash}" ry="${40 / squash}" fill="#ef4444"/><circle cx="${108 + t * 400}" cy="${y - 12}" r="9" fill="#fff" opacity=".7"/>`);
}

/** 24-bit BMP from raw RGB rows (bottom-up, rows padded to 4 bytes). */
function bmp(rgb, width, height) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + rowSize * height;
  const out = Buffer.alloc(size);
  out.write('BM', 0, 'ascii'); out.writeUInt32LE(size, 2); out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14); out.writeInt32LE(width, 18); out.writeInt32LE(height, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28);
  out.writeUInt32LE(rowSize * height, 34); out.writeInt32LE(2835, 38); out.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) {
    const dst = 54 + (height - 1 - y) * rowSize;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 3;
      out[dst + x * 3] = rgb[s + 2]; out[dst + x * 3 + 1] = rgb[s + 1]; out[dst + x * 3 + 2] = rgb[s];
    }
  }
  return out;
}

/** A pixel-art house, 16×16 cells drawn 16 px each (BMP). */
const PIXELS = [
  '................', '.......RR.......', '......RRRR......', '.....RRRRRR.....', '....RRRRRRRR....', '...RRRRRRRRRR...', '..RRRRRRRRRRRR..', '...WWWWWWWWWW...',
  '...WBBWWWWBBW...', '...WBBWWWWBBW...', '...WWWWDDWWWW...', '...WWWWDDWWWW...', '...WWWWDDWWWW...', 'GGGGGGGDDGGGGGGG', 'GGGGGGGGGGGGGGGG', 'GGGGGGGGGGGGGGGG',
];
const PIXEL_COLORS = { '.': [186, 230, 253], R: [220, 38, 38], W: [254, 243, 199], B: [56, 189, 248], D: [120, 53, 15], G: [34, 197, 94] };
function pixelHouse(cell = 16) {
  const n = 16 * cell;
  const rgb = Buffer.alloc(n * n * 3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) rgb.set(PIXEL_COLORS[PIXELS[Math.floor(y / cell)][Math.floor(x / cell)]], (y * n + x) * 3);
  return bmp(rgb, n, n);
}

async function makeImages() {
  rmSync(imagesDir, { recursive: true, force: true });
  mkdirSync(imagesDir, { recursive: true });
  const write = (name, bytes) => writeFileSync(path.join(imagesDir, name), bytes);
  write('landscape.jpg', await sharp(svg(SCENES.landscape)).jpeg({ quality: 86, mozjpeg: true }).toBuffer());
  write('island.jpg', await sharp(svg(SCENES.island)).jpeg({ quality: 86, mozjpeg: true }).toBuffer());
  write('chart.png', await sharp(svg(SCENES.chart)).png({ compressionLevel: 9 }).toBuffer());
  write('cover.png', await sharp(svg(SCENES.cover)).png({ compressionLevel: 9 }).toBuffer());
  write('flower.webp', await sharp(svg(SCENES.flower)).webp({ quality: 85 }).toBuffer());
  write('sunset.avif', await sharp(svg(SCENES.sunset)).avif({ quality: 60 }).toBuffer());
  const frames = await Promise.all(Array.from({ length: 10 }, (_, i) => sharp(bounceFrame(i, 10)).resize(320, 200).png().toBuffer()));
  write('bounce.gif', await sharp(frames, { join: { animated: true } }).gif({ delay: 90, loop: 0 }).toBuffer());
  write('house.bmp', pixelHouse(12));
  write('network.png', await sharp(svg(SCENES.network)).png({ compressionLevel: 9 }).toBuffer());
  write('board.png', await sharp(svg(SCENES.board)).png({ compressionLevel: 9 }).toBuffer());
  write('lighthouse.webp', await sharp(svg(SCENES.lighthouse)).webp({ quality: 85 }).toBuffer());
  write('vectors.svg', VECTORS);
  write('logo.svg',svg(`<rect x="20" y="20" width="200" height="200" rx="40" fill="#4f46e5"/><path d="M70 170V70l50 50 50-50v100" fill="none" stroke="#fff" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>`, 240, 240));
  const made = SAMPLE_IMAGES.map((x) => x.file);
  console.log(`[samples] public/sample-images: ${made.join(', ')}`);
}

/** Every sample vault, both languages, as files under samples/. */
async function writeVaults() {
  const out = path.join(root, 'samples');
  rmSync(out, { recursive: true, force: true });
  const { readFileSync } = await import('node:fs');
  const texts = (await import(pathToFileURL(path.join(root, 'src', 'i18n', 'app-texts.js')).href)).default;
  let count = 0;
  for (const lang of ['ko', 'en']) {
    for (const id of SAMPLE_IDS) {
      const name = texts[lang]?.[`sample.${id}`] ?? id;
      const dir = path.join(out, lang, name);
      for (const [file, text] of Object.entries(sampleFiles(id, lang))) {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), text);
        count++;
      }
      for (const image of sampleImagesOf(id, lang)) {
        mkdirSync(path.dirname(path.join(dir, image.path)), { recursive: true });
        writeFileSync(path.join(dir, image.path), readFileSync(path.join(imagesDir, image.file)));
        count++;
      }
    }
  }
  writeFileSync(path.join(out, 'README.md'), `# Sample vaults\n\nGenerated by \`npm run samples\` (scripts/generate-samples.mjs) from src/domain/samples.js — the same vaults the start page makes.\nOpen any folder under \`ko/\` or \`en/\` as a vault. Pictures: JPG, PNG, GIF (animated), WebP, AVIF, BMP and SVG.\n`);
  console.log(`[samples] samples/: ${count} files in ${SAMPLE_IDS.length * 2} vaults`);
}

await makeImages();
await writeVaults();
