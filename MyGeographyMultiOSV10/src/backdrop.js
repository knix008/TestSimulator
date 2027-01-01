// The land behind the start page: twenty made-up landscapes and ten cities, slowly turning under a
// wandering sun. They come from the engine (synth.rs, cityscape.rs); nothing is fetched for them. They are made in a
// worker, so that the page goes on meanwhile.
import { scenery } from './engine.js';
import { View3D } from './view3d.js';
import { LOOKS } from './scene.js';

export const CITIES = new Set(['downtown', 'harbour', 'riverside', 'oldtown', 'avenues', 'suburb', 'flats', 'island', 'hillside', 'canals']);

const SIDE = 24000;
/** Cities: how wide, and how they are seen. Houses want a closer look than mountains. */
const TOWN = 3200;
const TOWN_SEAT = { far: [19, 0.62], near: [15, 0.34], above: [48, 0.62], street: [7, 0.36] };
const LIGHT = { day: [155, 46], dusk: [262, 7], night: [200, -14] };
const SEAT = { far: [19, 0.72], near: [16, 0.42], above: [52, 0.7], street: [8, 0.5] };
export class Backdrop {
  constructor(host) {
    this.host = host; this.turns = 0; this.o = { speed: 1, clear: 0, view: 'far', light: 'theme' };
    this.view = new View3D(host, { ...LOOKS, mode: 'height', compass: false, names: false, edges: false, block: false, town: false, rulers: false, scaleBar: false, haze: 45, sharp: 1, fov: 46, still: true });
    this.view.bare = true;
    this.turn = 20; this.sunTurn = 0;
  }
  theme(colors, dark) { this.dark = dark; this.light(); }
  set(o) { const { view, light } = this.o; Object.assign(this.o, o); this.view.canvas.style.opacity = 1 - this.o.clear * 0.9; if (view !== this.o.view) this.seat(); if (light !== this.o.light) this.light(); }
  seat() { const s = this.city ? TOWN_SEAT : SEAT; const [tilt, far] = s[this.o.view] ?? s.far; Object.assign(this.view.camera, { x: 0, y: 0, tilt, far, turn: this.turn }); if (this.view.land) this.view.changed(); }
  light() {
    const l = this.o.light === 'theme' ? (this.dark ? 'dusk' : 'day') : this.o.light;
    const [azimuth, altitude] = LIGHT[l]; this.view.sun = { azimuth: azimuth + Math.sin(this.sunTurn) * 35, altitude };
    if (this.view.land) { this.view.draw(); this.shadow(); }
  }
  /** One shadow after the other; what is asked for meanwhile is the next. */
  async shadow() {
    this.wanted = true;
    if (this.casting) return;
    this.casting = true;
    try {
      while (this.wanted) {
        this.wanted = false;
        const { turns } = this; const { azimuth, altitude } = this.view.sun;
        const d = (await scenery('shadow', { azimuth, altitude: Math.max(altitude, 0.5) })).floats();
        if (turns === this.turns && d.length === this.view.land.z.length) { this.view.painter.dark(d); this.view.draw(); }
      }
    } catch (e) { console.warn(e); } finally { this.casting = false; }
  }
  /** Another land. The one before stays until the new one is there; `ready` is when it stands. */
  change(kind) { this.kind = kind; this.ready = this.make(kind, this.turns = this.turns + 1).catch((e) => console.warn(e)); return this.ready; }
  async make(kind, turn) {
    const old = () => turn !== this.turns; const city = CITIES.has(kind);
    const n = city ? 385 : 257; const side = city ? TOWN : SIDE;
    const g = await scenery('synth', { kind, n, region: { lon: 0, lat: 45, w: side, h: side }, seed: 7 });
    const wait = [scenery('slopes'), city && scenery('ground'), city && scenery('built'), scenery('sky')];
    const [slopes, ground, town, sky] = await Promise.all(wait);
    if (old()) return;
    this.city = city;
    Object.assign(this.view.looks, { mode: city ? 'map' : 'height', town: city, water: g.ok.min < -5, level: 0, haze: city ? 50 : 45, up: city ? 1 : g.ok.max - g.ok.min > 1200 ? 1.3 : 2.4 });
    if (city) {
      const c = document.createElement('canvas'); c.width = c.height = ground.ok.side; const p = c.getContext('2d');
      p.putImageData(new ImageData(new Uint8ClampedArray(ground.bytes), c.width), 0, 0); this.view.painter.map(c);
    }
    this.view.setLand({ ...g.ok, z: g.floats(), slopes: slopes.floats(), w: side, h: side });
    this.view.painter.open(sky.ok.w, sky.ok.h, sky.bytes);
    this.seat(); this.light();
    if (city) { await this.view.painter.town(town.floats(0, town.ok.numbers), town.ints(town.ok.numbers, town.ok.corners), () => !old()); this.view.draw(); }
  }
  run(on) {
    this.on = on; this.view.hidden = !on; cancelAnimationFrame(this.going);
    if (!on) return;
    if (!this.kind) this.change('alps');
    this.view.resize();
    let was = performance.now(); let lit = was;
    const go = (now) => {
      this.going = requestAnimationFrame(go);
      // Thirty pictures a second are enough for something this slow.
      if (now - was < 30) return;
      const d = Math.min(200, now - was) / 1000; was = now;
      if (document.hidden || !this.o.speed || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      this.turn += d * 1.6 * this.o.speed; this.view.camera.turn = this.turn; this.view.limit(); this.view.seen.clear(); this.view.draw();
      if (now - lit > 400) { lit = now; this.sunTurn += 0.02 * this.o.speed; this.light(); }
    };
    this.going = requestAnimationFrame(go);
  }
}
