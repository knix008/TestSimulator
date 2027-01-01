// The land behind the start page: twenty made-up landscapes, slowly turning under a wandering sun.
// They come from the engine (synth.rs); nothing is fetched for them.
import { full } from './engine.js';
import { View3D } from './view3d.js';
import { LOOKS } from './scene.js';

const SIDE = 24000;
const LIGHT = { day: [155, 46], dusk: [262, 7], night: [200, -14] };
const SEAT = { far: [19, 0.72], near: [16, 0.42], above: [52, 0.7], street: [8, 0.5] };
export class Backdrop {
  constructor(host) {
    this.host = host; this.o = { speed: 1, clear: 0, view: 'far', light: 'theme' };
    this.view = new View3D(host, { ...LOOKS, mode: 'height', compass: false, names: false, edges: false, block: false, town: false, rulers: false, scaleBar: false, haze: 45, sharp: 1, fov: 46, still: true });
    this.view.bare = true;
    this.turn = 20; this.sunTurn = 0;
  }
  theme(colors, dark) { this.dark = dark; this.light(); }
  set(o) { Object.assign(this.o, o); this.view.canvas.style.opacity = 1 - this.o.clear * 0.9; this.seat(); this.light(); }
  seat() { const [tilt, far] = SEAT[this.o.view] ?? SEAT.far; Object.assign(this.view.camera, { x: 0, y: 0, tilt, far, turn: this.turn }); if (this.view.land) this.view.changed(); }
  light() {
    const l = this.o.light === 'theme' ? (this.dark ? 'dusk' : 'day') : this.o.light;
    const [azimuth, altitude] = LIGHT[l]; const at = { azimuth: azimuth + Math.sin(this.sunTurn) * 35, altitude };
    this.view.sun = at;
    if (!this.view.land) return;
    this.view.painter.dark(full('shadow', { azimuth: at.azimuth, altitude: Math.max(at.altitude, 0.5) }).floats()); this.view.draw();
  }
  change(kind) {
    this.kind = kind;
    const n = 257; const region = { lon: 0, lat: 45, w: SIDE, h: SIDE };
    const g = full('synth', { kind, n, region, seed: 7 }); const slopes = full('slopes').floats();
    const sea = g.ok.min < -5;
    Object.assign(this.view.looks, { water: sea, level: 0, up: g.ok.max - g.ok.min > 1200 ? 1.3 : 2.4 });
    this.view.setLand({ ...g.ok, z: g.floats(), slopes, w: SIDE, h: SIDE });
    const s = full('sky'); this.view.painter.open(s.ok.w, s.ok.h, s.bytes);
    this.seat(); this.light();
  }
  cover(on) { this.covered = on; }
  run(on) {
    this.on = on; this.view.hidden = !on; cancelAnimationFrame(this.going);
    if (!on) return;
    if (!this.view.land) this.change(this.kind ?? 'alps');
    this.view.resize();
    let was = performance.now(); let lit = was;
    const go = (now) => {
      this.going = requestAnimationFrame(go);
      // Thirty pictures a second are enough for something this slow.
      if (now - was < 30) return;
      const d = Math.min(200, now - was) / 1000; was = now;
      if (this.covered || document.hidden || !this.o.speed || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      this.turn += d * 1.6 * this.o.speed; this.view.camera.turn = this.turn; this.view.limit(); this.view.seen.clear(); this.view.draw();
      if (now - lit > 400) { lit = now; this.sunTurn += 0.02 * this.o.speed; this.light(); }
    };
    this.going = requestAnimationFrame(go);
  }
}
