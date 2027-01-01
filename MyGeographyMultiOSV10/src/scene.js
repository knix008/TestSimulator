// From an area to land: fetches the heights, the picture and the houses, and hands them to the 3D
// view one after the other, so that something is to be seen early.
import { land, ask } from './engine.js';
import * as net from './net.js';
import { bounds } from './map2d.js';
import { L, lang } from './i18n.js';

/** How finely: points on the longer side, pixels of the picture, height tiles at most. */
export const DETAIL = { fast: [257, 1024, 30], normal: [513, 2048, 64], fine: [1025, 4096, 144], finest: [2049, 8192, 300] };
/** How the land looks when nothing else was chosen. */
export const LOOKS = { mode: 'map', up: 1, shade: 100, shadows: true, contours: false, step: 0, grid: false, edges: true, block: true, sky: true, haze: 15, water: true, level: 0, town: true, things: true, skin: true, names: true, compass: true };
/** What the steps of making a land weigh in the whole, as far as they take time. */
const WEIGH = { heights: 0.38, land: 0.06, light: 0.08, map: 0.36, town: 0.12 };
/** Houses only where they can be seen: on land up to this many metres across. */
export const TOWN_MOST = 14000;

export class Scene {
  /** hooks: progress(share, words), log(kind, words), source(id), key(source), failed */
  constructor(view, hooks) { this.view = view; this.hooks = hooks; this.turn = 0; this.ready = false; }
  stopped(n) { if (n !== this.turn) throw new DOMException('stopped', 'AbortError'); }
  pixelsOf(detail) { return (DETAIL[detail] ?? DETAIL.fine)[1]; }
  stop() { this.turn++; this.abort?.abort(); this.hooks.progress(1, ''); }

  /** One step has come so far. */
  step(n, name, share, ko, en) {
    if (n !== this.turn || !this.steps) return;
    this.steps[name] = share; const all = Object.entries(WEIGH).filter(([k]) => k in this.steps);
    const sum = all.reduce((s, [k, w]) => s + w * this.steps[k], 0) / all.reduce((s, [, w]) => s + w, 0);
    this.hooks.progress(Math.min(0.99, sum), ko ? L(ko, en) : this.words ?? '', { steps: this.steps, stop: true });
    if (ko) this.words = L(ko, en);
  }
  /** One tile with its coarser stand-in where there is none. */
  async heightTile(s, z, x, y, signal) {
    for (let k = 0; k <= 8 && z - k >= 0; k++) {
      const id = `${z - k}/${x >> k}/${y >> k}`;
      this.asked[id] ??= net.tile(s, z - k, x >> k, y >> k, { key: this.hooks.key(s), signal }).then((b) => land('tile', { z: z - k, x: x >> k, y: y >> k, code: net.codeOf(s) }, b)).then(() => true, (e) => { if (e.name === 'AbortError') throw e; this.why ??= e; return false; });
      if (await this.asked[id]) return k;
    }
    return -1;
  }

  async make(doc, { detail = 'fine', keep = false } = {}) {
    const n = ++this.turn;
    this.abort?.abort();
    const { signal } = this.abort = new AbortController();
    this.steps = { heights: 0, land: 0, light: 0, map: 0, town: 0 };
    const say = (...a) => this.step(n, ...a);
    const [points, pixels, most] = DETAIL[detail] ?? DETAIL.fine;
    const s = this.hooks.source(doc.height);
    const region = { ...doc.region };
    try {
      const made = doc.ground && doc.ground !== 'real'; const { relief = [], ground } = doc;
      if (made) this.steps.heights = 1; else say('heights', 0.01, '고도를 받는 중', 'Fetching heights');
      const { ok: p } = await land('plan', { region, n: points, size: net.sizeOf(s), max: s.max, most });
      this.stopped(n);
      this.asked = {}; this.why = null;
      let [done, good, coarse] = [0, 0, 0];
      if (!made) await Promise.all(p.tiles.map(async ([x, y]) => { const k = await this.heightTile(s, p.z, x, y, signal); this.stopped(n); done++; if (k >= 0) good++; if (k > 0) coarse++; say('heights', done / p.tiles.length, `고도를 받는 중 ${done}/${p.tiles.length}`, `Fetching heights ${done}/${p.tiles.length}`); }));
      const own = (await land('own-list')).ok;
      this.stopped(n);
      if (!made && !good && !own.length) throw this.why && !/^HTTP 404/.test(this.why.message) ? this.why : new Error('no heights came');
      say('land', 0.3, '지형을 만드는 중', 'Building the land');
      const g = made ? await land('blank', { region, n: points, ground, relief }) : await land('land', { nx: p.nx, ny: p.ny, relief });
      const slopes = (await land('slopes')).floats();
      this.stopped(n);
      const l = this.land = { ...g.ok, z: g.floats(), slopes, w: region.w, h: region.h, region, zoom: p.z };
      if (coarse) this.hooks.log('info', L(`고도 타일 ${coarse}개는 더 거친 자료로 채웠습니다.`, `${coarse} height tiles were made good by coarser ones.`));
      if (l.holes > 0.001) this.hooks.log('warning', L(`고도가 없는 곳 ${(l.holes * 100).toFixed(1)}%를 둘레 값으로 메웠습니다.`, `${(l.holes * 100).toFixed(1)}% had no heights and was filled from around.`));
      if (l.mended) this.hooks.log('info', L(`고도 자료의 잘못된 벽과 틈(${(l.mended * 100).toFixed(2)}%)을 둘레 높이로 고쳤습니다.`, `False walls and gaps in the heights (${(l.mended * 100).toFixed(2)}%) were levelled with the land around.`));
      this.ready = true;
      this.view.painter.map(null);
      this.view.names = [];
      this.view.setLand(l, keep);
      this.hooks.landed(l);
      say('land', 1, '빛과 그림자를 계산하는 중', 'Working out light and shadow');
      await this.light(true, (k) => say('light', k));
      this.stopped(n);
      say('light', 1);
      const jobs = [this.cover(doc, pixels, n, signal).catch((e) => { if (e.name === 'AbortError') throw e; this.hooks.log('error', L('지도 그림을 입히지 못했습니다.', 'The map could not be laid on.'), e); }), this.town(doc, n, signal).catch((e) => { if (e.name === 'AbortError') throw e; this.hooks.log('warning', L('건물과 지명을 받지 못했습니다.', 'Buildings and names did not arrive.'), e); })];
      await Promise.all(jobs);
      this.stopped(n);
      this.hooks.progress(1, '');
      return true;
    } catch (e) {
      if (e.name === 'AbortError' || n !== this.turn) return false;
      this.hooks.progress(1, '');
      throw e;
    }
  }

  /** The map over the land: a coarse one first, then the fine one. */
  async cover(doc, pixels, n = this.turn, signal = this.abort?.signal) {
    const maps = [this.hooks.source(doc.map), ...doc.overlays.map((o) => this.hooks.source(o))].filter(Boolean);
    const b = bounds(this.land.region);
    const wide = Math.max(b[2] - b[0], b[3] - b[1]);
    pixels = Math.min(pixels, this.view.painter.most);
    const zoomFor = (s, px) => { let z = Math.min(s.max, Math.max(s.min ?? 0, Math.floor(Math.log2(px * 1.02 / wide / net.sizeOf(s))))); if (z < 0) z = 0; return z; };
    if (!this.hooks.making()) this.steps = { map: 0 };
    let of = 0; let got = 0;
    const lay = async (px) => {
      const k = px / wide; const c = document.createElement('canvas'); c.width = Math.max(1, Math.round((b[2] - b[0]) * k)); c.height = Math.max(1, Math.round((b[3] - b[1]) * k));
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
      let missing = 0; let all = 0;
      for (const s of maps) {
        const z = zoomFor(s, px); const m = 2 ** z; const jobs = [];
        for (let y = Math.max(0, Math.floor(b[1] * m)); y <= Math.min(m - 1, Math.floor(b[3] * m - 1e-9)); y++) for (let x = Math.floor(b[0] * m); x <= Math.floor(b[2] * m - 1e-9); x++) jobs.push([x, y]);
        all += jobs.length; if (px === pixels) of += jobs.length;
        await Promise.all(jobs.map(async ([x, y]) => {
          const put = (i, sx, sy, q) => { const [u, v] = [Math.floor((x / m - b[0]) * k), Math.floor((y / m - b[1]) * k)]; g.drawImage(i, sx, sy, q, q, u, v, Math.ceil(((x + 1) / m - b[0]) * k) - u, Math.ceil(((y + 1) / m - b[1]) * k) - v); i.close?.(); };
          const tx = ((x % m) + m) % m;
          for (let j = 0; j <= 4 && z - j >= 0; j++) {
            try { const i = await net.picture(s, z - j, tx >> j, y >> j, { key: this.hooks.key(s), signal }); this.stopped(n); const q = i.width / 2 ** j; put(i, (tx % 2 ** j) * q, (y % 2 ** j) * q, q); break; } catch (e) { if (e.name === 'AbortError') throw e; this.lastMap = e; if (s.kind === 'overlay') break; if (j === 4 || z - j === 0) missing++; }
          }
          if (px === pixels) { got++; this.step(n, 'map', Math.min(0.99, got / of), `지도를 입히는 중 ${got}/${of}`, `Laying the map ${got}/${of}`); }
        }));
      }
      this.stopped(n);
      return [c, missing, all];
    };
    this.view.photo = Boolean(maps.find((s) => s.kind === 'map')?.photo);
    if (pixels > 1024) { const [c] = await lay(512); this.view.painter.map(c); this.view.draw(); }
    const [c, missing, all] = await lay(pixels);
    this.view.painter.map(c); this.cloth = c; this.view.draw(); this.step(n, 'map', 1);
    if (missing) this.hooks.log(missing > all / 2 ? 'error' : 'warning', L(`지도 타일 ${missing}개를 받지 못했습니다.`, `${missing} map tiles did not arrive.`), this.lastMap);
  }

  /** Houses and names from vector tiles. */
  async town(doc, n = this.turn, signal = this.abort?.signal) {
    const { region } = this.land; const { looks } = this.view;
    // Land that was made up has only what was put on it.
    const real = (doc.ground ?? 'real') === 'real'; const wide = Math.max(region.w, region.h); const houses = real && looks.town && wide <= TOWN_MOST;
    if (!this.hooks.making()) this.steps = { town: 0 };
    await land('town', { buildings: looks.town ? doc.buildings ?? [] : [] }); this.stopped(n);
    this.tall = 0; this.houses = 0;
    const more = this.things(real && looks.things && wide <= TOWN_MOST, n, signal);
    if (real && (houses || looks.names)) {
      const s = await net.vectorSource(this.hooks.source('vector'));
      let z = Math.min(14, s.max);
      let tiles = (await land('tiles', { region, z })).ok;
      // Names alone come from coarser tiles: twenty are plenty.
      while (!houses && tiles.length > 20 && z > 0) tiles = (await land('tiles', { region, z: --z })).ok;
      let bad = null; let got = 0; let poor = 0; const shapes = this.hooks.source('buildings');
      await Promise.all(tiles.map(async ([x, y]) => { try {
          // Names come from the one service, houses from the other, which knows their roofs and parts. Where that is away, plain houses stand in.
          const [b, h] = await Promise.all([net.tile(s, z, x, y, { signal }), houses && shapes ? net.piece(shapes, z, x, y, { signal }).then((t) => t ?? true, (e) => { if (e.name === 'AbortError') throw e; this.lastTown = e; return null; }) : null]);
          this.stopped(n); let good = h === true; if (h && h !== true) try { await land('buildings', { z, x, y }, h); good = true; } catch (e) { this.lastTown = e; }
          if (houses && !good) poor++;
          this.stopped(n); await land('vector', { z, x, y, houses: houses && !good, names: true }, b);
        } catch (e) { if (e.name === 'AbortError') throw e; if (!/404/.test(e.message)) bad = e; } got++; this.step(n, 'town', 0.02 + 0.68 * got / tiles.length, `건물과 지명을 받는 중 ${got}/${tiles.length}`, `Fetching buildings and names ${got}/${tiles.length}`); }));
      this.stopped(n);
      if (poor) this.hooks.log('warning', L(`건물 타일 ${poor}개는 지붕과 부분이 없는 간단한 자료로 세웠습니다.`, `${poor} tiles of buildings were made from plain data without roofs and parts.`), this.lastTown);
      if (bad) this.hooks.log('warning', L('건물·지명 일부를 받지 못했습니다.', 'Some buildings or names did not arrive.'), bad);
    }
    await more; this.stopped(n);
    this.step(n, 'town', 0.75, '건물을 세우는 중', 'Putting up the buildings');
    const r = await land('built'); this.stopped(n); this.step(n, 'town', 0.85);
    await this.view.painter.town(r.floats(0, r.ok.numbers), r.ok.corners ? r.ints(r.ok.numbers, r.ok.corners) : new Uint32Array(), () => n === this.turn); this.stopped(n);
    const { numbers, corners, lower, trees } = r.ok; this.view.painter.trees(r.floats(numbers + corners + lower * 2, trees));
    this.sink(r); this.stand = r.ok.things;
    this.houses = r.ok.houses; this.tall = r.ok.tall;
    const t = r.ok.told; this.told = t;
    if (t.measured + t.storeys + t.guessed) this.hooks.log('info', L(`건물 ${(t.measured + t.storeys + t.guessed).toLocaleString()}채: 높이를 아는 것 ${t.measured.toLocaleString()}, 층수로 계산한 것 ${t.storeys.toLocaleString()}, 크기와 둘레로 어림한 것 ${t.guessed.toLocaleString()}`, `${(t.measured + t.storeys + t.guessed).toLocaleString()} buildings: ${t.measured.toLocaleString()} of known height, ${t.storeys.toLocaleString()} from their storeys, ${t.guessed.toLocaleString()} estimated from size and neighbours`));
    const w = this.stand; if (w.trees + w.bridges + w.walls + w.masts + w.lamps) this.hooks.log('info', L(`땅 위의 물체: 나무 ${w.trees.toLocaleString()}그루, 다리 ${w.bridges.toLocaleString()}, 담과 성벽 ${w.walls.toLocaleString()}, 탑과 기둥 ${w.masts.toLocaleString()}, 가로등 ${w.lamps.toLocaleString()}`, `On the ground: ${w.trees.toLocaleString()} trees, ${w.bridges.toLocaleString()} bridges, ${w.walls.toLocaleString()} walls, ${w.masts.toLocaleString()} masts, ${w.lamps.toLocaleString()} lamps`));
    this.rawNames = r.ok.names; this.speak();
    if (this.houses || w.trees + w.bridges) await this.light(); else this.view.draw();
    this.stopped(n); this.step(n, 'town', 1);
    this.hooks.built?.();
  }
  /** Trees, bridges, walls and masts. Without them the land is still good, so that nothing here stops it. */
  async things(wanted, n, signal) {
    const s = this.hooks.source('things'); if (!wanted || !s) return;
    const z = s.max; let bad = null; const { region } = this.land;
    await Promise.all((await land('tiles', { region, z })).ok.map(async ([x, y]) => { try { const b = await net.piece(s, z, x, y, { signal }); this.stopped(n); if (b) await land('things', { z, x, y }, b); } catch (e) { if (e.name !== 'AbortError') bad = e; } }));
    if (bad && n === this.turn) this.hooks.log('warning', L('나무와 다리 일부를 받지 못했습니다.', 'Some trees and bridges did not arrive.'), bad);
  }
  /** Where the land would come through a roof it is drawn lower. Its heights stay as they are. */
  sink(r) {
    const { numbers, corners, lower: n } = r.ok; if (!n && !this.sunk) return;
    const { nx, ny, z } = this.land; const d = z.slice();
    if (n) { const at = r.ints(numbers + corners, n); const to = r.floats(numbers + corners + n, n); at.forEach((k, i) => { d[k] = Math.min(d[k], to[i]); }); }
    this.sunk = n > 0; this.view.painter.heights(nx, ny, d);
  }
  /** Names in the language of the page. */
  speak() { this.view.names = (this.rawNames ?? []).map((p) => ({ ...p, say: (lang() === 'ko' ? p.ko : p.en) ?? p.name })); this.view.seen.clear(); }

  /** Shadow and sky light for where the sun stands now. Only the latest wish is fulfilled. */
  async light(sky = true, tell = () => {}) {
    if (!this.ready) return;
    if (sky) { const s = await land('sky', {}, undefined, (k) => tell(k * 0.8)); this.view.painter.open(s.ok.w, s.ok.h, s.bytes); }
    await this.shadow();
  }
  async shadow() {
    if (!this.ready) return;
    this.wanted = true;
    if (this.working) return this.working;
    this.working = (async () => {
      while (this.wanted) {
        this.wanted = false;
        const { azimuth, altitude } = this.view.sun; const turn = this.turn;
        const r = await land('shadow', { azimuth, altitude: Math.max(altitude, 0.05) });
        const d = r.floats();
        if (turn === this.turn && d.length === this.land.nx * this.land.ny) { this.dark = d; this.view.painter.dark(d); this.view.draw(); this.hooks.shaded?.(); }
      }
    })().finally(() => { this.working = null; });
    return this.working;
  }

  /** The shading of the area as a picture, for the flat map. */
  relief(side = 512) {
    const { nx, ny, slopes } = this.land; const d = this.dark; const k = Math.max(1, Math.ceil(Math.max(nx, ny) / side)); const [w, h] = [Math.floor((nx - 1) / k) + 1, Math.floor((ny - 1) / k) + 1];
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); const im = g.createImageData(w, h);
    const { azimuth: a, altitude } = this.view.sun; const r = Math.PI / 180; const t = Math.max(0, altitude) * r; const v = [Math.sin(a * r) * Math.cos(t), Math.cos(a * r) * Math.cos(t), Math.sin(t)]; const up = this.view.looks.up;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const p = j * k * nx + i * k; const [x, y] = [-slopes[p * 2] * up, -slopes[p * 2 + 1] * up]; const l = Math.max(0, (x * v[0] + y * v[1] + v[2]) / Math.hypot(x, y, 1)); const o = (j * w + i) * 4; const s = Math.min(1, 0.45 + 0.72 * l * (d && d[p] > 0.05 ? 0 : 1) / Math.max(0.35, v[2])) * 255; im.data[o] = s; im.data[o + 1] = s; im.data[o + 2] = Math.min(255, s + 14); im.data[o + 3] = 255; }
    g.putImageData(im, 0, 0); return c;
  }
}
export { ask };
