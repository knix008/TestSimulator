// Draws every bitmap icon of the app (no dependencies):
//   assets/app.png, assets/app.ico      program icon (1024 px source, Windows .ico)
//   public/favicon.png                  browser tab / About picture
//   src-tauri/icons/tray/*.png          tray icon states and the colored tray-menu icons (16/32/64 px)
//   src-tauri/icons/*                   platform icon set, from `tauri icon assets/app.png`
// Usage: node scripts/generate-icons.mjs [--assets-only]
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodePng } from "./png.mjs";
import {
  arc, ball, bevel, circle, clamp01, ellipse, hex, intersect, layer, mix, polygon, render, ring, rotate, roundRect, segment, subtract, union, vertical,
  pathShape,
} from "./sdf.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---- glyphs in a 24-unit box -------------------------------------------------------------------

// Classic handset: thick ear and mouth pieces joined by a thinner curve.
// The same handset outline as the app's own phone icon (src/icons.js), so every icon shows one phone.
const HANDSET_PATH =
  "M6.6 3.2c1-.6 2.3-.3 2.9.7l1.6 2.7c.5.9.3 2-.5 2.7l-1.2 1c.9 1.9 2.3 3.4 4.2 4.3l1-1.2c.7-.8 1.8-1 2.7-.5l2.7 1.6c1 .6 1.3 1.9.7 2.9l-.8 1.3c-.9 1.5-2.7 2.2-4.4 1.7C9.6 19 5 14.4 3.6 8.5c-.4-1.7.3-3.5 1.7-4.4z";
const handset = pathShape(HANDSET_PATH);
const camera = union(roundRect(2.5, 7, 15.5, 17, 2.6), polygon([[14.5, 12], [21.5, 7.6], [21.5, 16.4]]));
const person = union(circle(12, 8, 4.4), intersect(ellipse(12, 21, 8.2, 7.4), (x, y) => y - 20.5));
const gear = (() => {
  const teeth = [];
  for (let k = 0; k < 8; k += 1) teeth.push(rotate(roundRect(10.2, 1.6, 13.8, 6.5, 1), k * 45, 12, 12));
  return subtract(union(circle(12, 12, 7.4), ...teeth), circle(12, 12, 3.2));
})();
const moon = subtract(circle(11.5, 12.5, 8.5), circle(16.5, 8, 7.2));
const bell = union(
  intersect(circle(12, 10.6, 6.7), (x, y) => y - 15),
  roundRect(5.3, 10.6, 18.7, 16, 0.6),
  roundRect(3.6, 14.6, 20.4, 17.8, 1.6),
  circle(12, 19.6, 2.2),
  circle(12, 3.9, 1.6),
);
const power = union(arc(12, 13, 7.2, -55, 235, 2.8), segment(12, 3.5, 12, 11.5, 2.8));
const windowFrame = roundRect(2.5, 4, 21.5, 20, 2.6);
const windowBar = intersect(windowFrame, (x, y) => y - 8.6);
const info = circle(12, 12, 9.5);
const infoGlyph = union(roundRect(10.6, 10.2, 13.4, 17.6, 1.2), circle(12, 7.3, 1.7));

/** Maps a 24-unit glyph into the box (x, y, size) of another design space. */
const fit = (shape, x, y, size) => (px, py) => shape(((px - x) * 24) / size, ((py - y) * 24) / size) * (size / 24);

// A dark hairline around small icons keeps them visible on light and dark menus alike.
const outline = (shape, color = [0, 0, 0, 90]) => layer((x, y) => shape(x, y) - 0.7, color);

const ICONS = {
  open: () => [
    outline(windowFrame),
    layer(windowFrame, ball(hex("#ffffff"), hex("#cfe0f5"), 12, 12, 10)),
    layer(windowBar, vertical(hex("#7cb6ff"), hex("#2f6fdc"), 4, 9)),
    layer(fit(handset, 7, 9.5, 10), hex("#1fa463")),
  ],
  profile: () => [outline(person), layer(person, ball(hex("#c9a7ff"), hex("#6a35d0"), 12, 12, 11))],
  settings: () => [outline(gear), layer(gear, ball(hex("#a8c3e6"), hex("#3f5f8f"), 12, 12, 10))],
  dnd: () => [outline(moon), layer(moon, ball(hex("#a9a3ff"), hex("#4b3cc9"), 10, 11, 9))],
  bell: () => [outline(bell), layer(bell, ball(hex("#ffe17a"), hex("#e09b00"), 12, 11, 9))],
  "bell-off": () => [
    outline(bell),
    layer(bell, ball(hex("#ffe17a"), hex("#e09b00"), 12, 11, 9)),
    layer(segment(3.6, 3.6, 20.4, 20.4, 4.6), hex("#ffffff")),
    layer(segment(3.6, 3.6, 20.4, 20.4, 2.6), hex("#e5484d")),
  ],
  quit: () => [outline(power), layer(power, ball(hex("#ff8a8a"), hex("#c9252c"), 12, 12, 10))],
  call: () => [outline(handset), layer(handset, ball(hex("#7ee2a8"), hex("#13894f"), 12, 12, 10))],
  video: () => [outline(camera), layer(camera, ball(hex("#8cc4ff"), hex("#1f5fd0"), 12, 12, 10))],
  about: () => [outline(info), layer(info, ball(hex("#8cc4ff"), hex("#1f5fd0"), 12, 12, 10)), layer(infoGlyph, hex("#ffffff"))],
};

// Tray: a glossy ball with a white handset; the colour tells the state.
const trayBall = (light, dark, badge) => () => {
  const layers = [
    layer(circle(12, 12, 11.4), [0, 0, 0, 70]),
    layer(circle(12, 12, 10.8), ball(light, dark, 12, 12, 11)),
    layer((x, y) => Math.max(circle(12, 12, 10)(x, y), circle(12, 1, 11)(x, y)), [255, 255, 255, 70]),
    layer(fit(handset, 4.6, 4.8, 15), hex("#ffffff")),
  ];
  if (badge) {
    layers.push(layer(circle(18.8, 5.4, 5), hex("#ffffff")));
    layers.push(layer(circle(18.8, 5.4, 4), ball(badge[0], badge[1], 18.8, 5.4, 4)));
    if (badge[2]) layers.push(layer(roundRect(16.4, 4.6, 21.2, 6.2, 0.8), hex("#ffffff")));
  }
  return layers;
};
const TRAY = {
  "tray-idle": trayBall(hex("#6fe3a1"), hex("#0f8a52")),
  "tray-ring": trayBall(hex("#ffc069"), hex("#e0560b")),
  "tray-dnd": trayBall(hex("#c3c9d4"), hex("#59627a"), [hex("#ff7b7b"), hex("#c9252c"), true]),
  "tray-unread": trayBall(hex("#6fe3a1"), hex("#0f8a52"), [hex("#ff7b7b"), hex("#d3262e")]),
};

// ---- program icon (1024 design) ------------------------------------------------------------------

function appLayers(size) {
  const small = size <= 32;
  const m = small ? 36 : 72;
  // One tile, made round by its shading alone: bright top rim, dark bottom rim, a curved light, a soft shadow.
  const top = m;
  const bottom = 1024 - m - (small ? 0 : 16);
  const face = roundRect(m, top, 1024 - m, bottom, small ? 230 : 214);
  const layers = [];
  if (!small) layers.push(layer(roundRect(m + 18, top + 40, 1024 - m - 18, bottom + 26, 214), [4, 26, 20, 150], 40));
  const faceBase = (x, y) => {
    const t = (y - top) / (bottom - top);
    const base = mix(mix(hex("#55eab0"), hex("#18a877"), t * 1.1), hex("#0c7a58"), clamp01((t - 0.55) * 2));
    // A soft spotlight from the top left and a darker far corner make the face look curved.
    const light = clamp01(1 - Math.hypot(x - 260, y - 230) / 620);
    const dark = clamp01((Math.hypot(x - 260, y - 230) - 620) / 560);
    return mix(mix(base, hex("#b8ffe2"), light * 0.38), hex("#06503a"), dark * 0.35);
  };
  layers.push(layer(face, bevel(faceBase, top, bottom, small ? 70 : 96, 0.6, 0.7)));
  // Gloss: brightest near the top, fading to nothing well before the middle (no edge to read as a second layer).
  layers.push(layer((x, y) => face(x, y) + (small ? 30 : 40), (x, y, d) => [255, 255, 255, 70 * (1 - clamp01((y - top) / 360)) ** 2 * (1 - clamp01(Math.abs(x - 512) / 520) ** 4) * clamp01(-d / 90)]));
  if (small) {
    layers.push(layer(fit(handset, 200, 190, 640), hex("#ffffff")));
    return layers;
  }
  // Chat bubble with a tail, standing a little off the tile (its own thin side and shadow).
  const bubble = union(roundRect(186, 196, 838, 676, 168), polygon([[262, 590], [430, 668], [204, 816]]));
  const lifted = (shape, dy) => (x, y) => shape(x, y - dy);
  layers.push(layer(lifted(bubble, 34), [3, 40, 28, 130], 26));
  layers.push(layer(lifted(bubble, 12), (_x, y) => mix(hex("#a9cfc0"), hex("#6f9c8b"), (y - 200) / 620)));
  layers.push(layer(bubble, bevel(vertical(hex("#ffffff"), hex("#d9f1e7"), 196, 816), 196, 816, 16, 0.25, 0.22)));
  // A real handset (the app's phone outline) with depth: shadow, darker side, glossy face.
  const phone = fit(handset, 268, 186, 500);
  layers.push(layer(lifted(phone, 22), [6, 60, 34, 110], 14));
  layers.push(layer(lifted(phone, 10), hex("#0a5c34")));
  layers.push(layer(phone, bevel(ball(hex("#7ef0ad"), hex("#119150"), 440, 380, 260), 236, 700, 20, 0.45, 0.25)));
  layers.push(layer((x, y) => Math.max(phone(x, y) + 10, circle(330, 230, 170)(x, y)), [255, 255, 255, 70]));
  // Video badge: a blue ball with a white camera, bottom right, with its own depth.
  const c = [770, 744];
  const r = 160;
  layers.push(layer(circle(c[0] + 6, c[1] + 30, r + 20), [4, 30, 60, 140], 26));
  layers.push(layer(circle(c[0], c[1] + 10, r + 22), hex("#b9c7d8")));
  layers.push(layer(circle(c[0], c[1], r + 22), vertical(hex("#ffffff"), hex("#dfe8f2"), c[1] - r, c[1] + r)));
  layers.push(layer(circle(c[0], c[1] + 8, r), hex("#0f3c96")));
  layers.push(layer(circle(c[0], c[1], r), ball(hex("#8cc4ff"), hex("#1a4fc2"), c[0], c[1], r)));
  layers.push(layer((x, y) => Math.max(circle(c[0], c[1], r - 12)(x, y), circle(c[0], c[1] - r * 0.95, r * 1.25)(x, y)), [255, 255, 255, 90]));
  layers.push(layer(fit(camera, c[0] - 108, c[1] - 110, 216), hex("#ffffff")));
  return layers;
}

// ---- writers -------------------------------------------------------------------------------------

function encodeIco(draw, design) {
  const sizes = [32, 16, 20, 24, 40, 48, 64, 128, 256];
  const images = sizes.map((size) => {
    const rgba = render(size, design, draw(size));
    if (size >= 256) return encodePng(size, rgba);
    const header = Buffer.alloc(40);
    header.writeUInt32LE(40, 0);
    header.writeInt32LE(size, 4);
    header.writeInt32LE(size * 2, 8);
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    const xor = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const from = (y * size + x) * 4;
        const to = ((size - 1 - y) * size + x) * 4;
        xor[to] = rgba[from + 2];
        xor[to + 1] = rgba[from + 1];
        xor[to + 2] = rgba[from];
        xor[to + 3] = rgba[from + 3];
      }
    }
    const and = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
    header.writeUInt32LE(xor.length + and.length, 20);
    return Buffer.concat([header, xor, and]);
  });
  const dir = Buffer.alloc(6 + 16 * sizes.length);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(sizes.length, 4);
  let offset = dir.length;
  sizes.forEach((size, i) => {
    const e = 6 + i * 16;
    dir[e] = size >= 256 ? 0 : size;
    dir[e + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, e + 4);
    dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(images[i].length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += images[i].length;
  });
  return Buffer.concat([dir, ...images]);
}

const write = (file, bytes) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
};

const trayDir = path.join(root, "src-tauri", "icons", "tray");
for (const [name, draw] of Object.entries({ ...ICONS, ...TRAY })) {
  for (const size of [16, 32, 64]) write(path.join(trayDir, `${name}-${size}.png`), encodePng(size, render(size, 24, draw())));
}
write(path.join(root, "assets", "app.png"), encodePng(1024, render(1024, 1024, appLayers(1024))));
write(path.join(root, "assets", "app.ico"), encodeIco(appLayers, 1024));
write(path.join(root, "public", "favicon.png"), encodePng(128, render(128, 1024, appLayers(128))));
console.log(`wrote ${Object.keys(ICONS).length + Object.keys(TRAY).length} tray/menu icons, assets/app.png, assets/app.ico, public/favicon.png`);

if (!process.argv.includes("--assets-only")) {
  execSync("npx tauri icon assets/app.png -o src-tauri/icons", { cwd: root, stdio: "inherit", shell: true });
  for (const name of ["source.png"]) fs.rmSync(path.join(root, "src-tauri", "icons", name), { force: true });
  for (const dir of ["android", "ios"]) fs.rmSync(path.join(root, "src-tauri", "icons", dir), { recursive: true, force: true });
  fs.copyFileSync(path.join(root, "assets", "app.ico"), path.join(root, "src-tauri", "icons", "icon.ico"));
}
