// Pictures of products: light is followed through the model by several workers, and the picture grows
// clearer while one looks at it. The window beside it sets light, backdrop, floor, lens and size.
import { module } from '../engine.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { $, dialog, esc, say } from '../ui.js';

/** Finishes a body can have: metal and roughness, kept in the model with its colour. */
export const FINISHES = [
  ['gloss', [0, 0.22], '유광 플라스틱', 'Glossy plastic'], ['matte', [0, 0.6], '무광 플라스틱', 'Matte plastic'], ['rubber', [0, 0.95], '고무', 'Rubber'],
  ['polished', [1, 0.08], '광택 금속', 'Polished metal'], ['brushed', [1, 0.32], '무광 금속', 'Brushed metal'], ['cast', [1, 0.6], '주물', 'Cast metal'],
];
export const pbrOf = (id) => { const f = FINISHES.find(([k]) => k === id); return f ? { metallic: f[1][0], roughness: f[1][1], dielectric_ior: 1.5 } : null; };
/** Which of them a look has; '' when the material decides. */
export const finishOf = (p) => (p ? FINISHES.map(([k, [m, r]]) => [k, Math.abs(m - p.metallic) * 2 + Math.abs(r - p.roughness)]).sort((a, b) => a[1] - b[1])[0][0] : '');
const metals = /steel|alumin|brass|copper|titanium|iron|metal/i;
const natural = (stuff) => (/polycarb|abs|pla|nylon/i.test(stuff) ? [0, 0.35] : /oak|wood/i.test(stuff) ? [0, 0.7] : /cast iron/i.test(stuff) ? [1, 0.55] : metals.test(stuff) ? [1, 0.28] : [0, 0.4]);

export const FIRST = { place: 'studio', around: -45, up: 50, power: 100, light: 100, top: '#f4f6f9', low: '#cfd6df', empty: false, floor: true, shine: 25, blur: 0, size: '1920x1080', rounds: 64 };
export const SIZES = ['1280x720', '1920x1080', '3840x2160', '1200x1200', '2400x2400', '1080x1920'];
const colour = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** Everything the workers need, as one block of bytes: the settings and 21 numbers for each triangle. */
export function pack(m, v, cam, [w, h]) {
  const { scene } = m.now;
  const { view } = m;
  const stuffOf = new Map((m.facts?.bodies ?? []).map((b) => [b.name, b.material ?? '']));
  const { n } = scene;
  const take = ([from, count]) => n.subarray(from, from + count);
  const many = scene.bodies.reduce((a, b) => a + b.corner[1] / 3, 0);
  const out = new Float32Array(many * 21);
  const stuff = [];
  let at = 0;
  let low = Infinity;
  for (const b of scene.bodies) {
    const [p, q, corner, face] = [take(b.at), take(b.normal), take(b.corner), take(b.face)];
    const plain = b.weld ? [1, 0.5] : b.finish ? [b.finish.metallic, b.finish.roughness] : natural(stuffOf.get(b.name) ?? '');
    const clear = 1 - (b.opacity ?? 1);
    const looks = new Map(b.looks.map(([f, c, pbr]) => [f, [c, pbr ? [pbr.metallic, pbr.roughness] : plain]]));
    const move = view.poses?.get(b.name);
    // A pose is three rows of four (src/solid/play.js).
    const turn = (x, y, z, one) => (move ? [0, 4, 8].map((i) => move[i] * x + move[i + 1] * y + move[i + 2] * z + move[i + 3] * one) : [x, y, z]);
    let last = null;
    for (let t = 0; t < corner.length; t += 3) {
      const [c, finish] = looks.get(face[t / 3] ?? 0) ?? [b.color, plain];
      if (finish !== last) { stuff.push({ count: 0, metal: finish[0], rough: finish[1], clear }); last = finish; }
      stuff.at(-1).count += 1;
      for (let i = 0; i < 3; i++) {
        const k = corner[t + i] * 3;
        const a = turn(p[k], p[k + 1], p[k + 2], 1);
        if (a[2] < low) low = a[2];
        out.set(a, at + i * 3);
        out.set(turn(q[k], q[k + 1], q[k + 2], 0), at + 9 + i * 3);
      }
      out.set(c, at + 18);
      at += 21;
    }
  }
  const { x, y, z } = view.axes(cam);
  const far = cam.far * 1.9;
  const box = view.box ?? [[0, 0, 0], [100, 100, 100]];
  const wide = Math.hypot(...box[1].map((e, i) => e - box[0][i]));
  // A parallel view is seen from outside of everything, but above the floor.
  const flat = cam.flat;
  const away = flat ? wide * 2 + cam.far : far;
  const eye = cam.at.map((e, i) => e + z[i] * away);
  const half = flat ? cam.far / 2 : Math.tan(0.255);
  const look = {
    w, h, eye, x, y, z, half, flat, focus: away, open: flat ? 0 : (v.blur / 100) * wide * 0.12,
    stuff, floor: v.floor && Number.isFinite(low) ? low - wide * 1e-5 : null, shine: v.shine / 100, back: [colour(v.top), colour(v.low)], empty: v.empty, place: v.place,
    lamp: [(cam.yaw * 180) / Math.PI - 90 + v.around, v.up], power: v.power / 100, light: v.light / 100,
  };
  const head = new TextEncoder().encode(JSON.stringify(look));
  const all = new Uint8Array(4 + head.length + out.byteLength);
  new DataView(all.buffer).setUint32(0, head.length, true);
  all.set(head, 4);
  all.set(new Uint8Array(out.buffer), 4 + head.length);
  return all.buffer;
}

/** Light as it is seen: what is brighter than white fades softly, then the curve of screens. */
const TONES = Uint8ClampedArray.from({ length: 4097 }, (_, i) => {
  const v = i / 1024;
  const c = v < 0.8 ? v : 0.8 + 0.2 * (1 - Math.exp(-(v - 0.8) / 0.2));
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
});
const tone = (v) => TONES[v <= 0 ? 0 : v >= 4 ? 4096 : (v * 1024 + 0.5) | 0];

/** The workers and the picture they make. */
export class Light {
  constructor(canvas, told = () => {}) {
    this.canvas = canvas;
    this.told = told;
    this.turn = 0;
    // Some of the machine is left for everything else.
    const many = Math.max(1, Math.min(16, Math.floor((navigator.hardwareConcurrency || 4) * 0.65)));
    this.hands = Array.from({ length: many }, () => {
      const w = new Worker(new URL('./lightwork.js', import.meta.url), { type: 'module' });
      w.onmessage = ({ data }) => this.heard(w, data);
      w.onerror = (e) => this.heard(w, { broken: e.message, turn: this.turn });
      w.postMessage({ module });
      return w;
    });
  }
  /** Starts anew; what the workers still do for the old picture is thrown away. */
  begin(scene, w, h, rounds) {
    this.turn += 1;
    Object.assign(this, { w, h, rounds, got: 0, broken: '', born: performance.now() });
    this.part = Math.max(4, Math.ceil(h / (this.hands.length * 3)));
    this.parts = Math.ceil(h / this.part);
    this.sum = new Float32Array(w * h * 4);
    this.times = new Uint32Array(this.parts);
    this.fresh = new Set();
    this.next = 0;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    for (const k of this.hands) { k.postMessage({ scene, turn: this.turn }); this.give(k); this.give(k); }
    this.told(this);
  }
  give(k) {
    if (this.next >= this.parts * this.rounds) return;
    const part = this.next % this.parts;
    k.postMessage({ turn: this.turn, part, from: part * this.part, to: Math.min(this.h, (part + 1) * this.part), round: Math.floor(this.next / this.parts) });
    this.next += 1;
  }
  heard(k, d) {
    if (d.turn !== this.turn) return;
    if (d.broken) { this.broken = d.broken; this.told(this); return; }
    const v = new Float32Array(d.rows);
    const from = d.from * this.w * 4;
    for (let i = 0; i < v.length; i++) this.sum[from + i] += v[i];
    this.times[d.part] += 1;
    this.got += 1;
    this.fresh.add(d.part);
    this.give(k);
    if (this.done) { cancelAnimationFrame(this.soon); this.soon = 0; this.paint(); } else this.soon ||= requestAnimationFrame(() => { this.soon = 0; if (this.done || performance.now() - (this.shown ?? 0) > 90) this.paint(); });
    if (this.got % this.parts === 0 || this.done) this.told(this);
  }
  get done() { return this.got >= this.parts * this.rounds; }
  /** More rounds for a picture that is there already. */
  more(rounds) { if (!this.sum || rounds <= this.rounds) return; const idle = this.done; this.rounds = rounds; if (idle) for (const k of this.hands) { this.give(k); this.give(k); } this.told(this); }
  paint() {
    const c = this.canvas.getContext('2d');
    for (const p of this.fresh) {
      const from = p * this.part;
      const rows = Math.min(this.h, from + this.part) - from;
      const img = c.createImageData(this.w, rows);
      const o = img.data;
      const { sum } = this;
      const k = 1 / this.times[p];
      const start = from * this.w * 4;
      for (let i = 0; i < o.length; i += 4) {
        const a = Math.min(1, Math.max(0, sum[start + i + 3] * k));
        const b = a > 0.001 ? k / a : 0;
        o[i] = tone(sum[start + i] * b); o[i + 1] = tone(sum[start + i + 1] * b); o[i + 2] = tone(sum[start + i + 2] * b); o[i + 3] = Math.round(a * 255);
      }
      c.putImageData(img, 0, from);
    }
    this.fresh.clear();
    this.shown = performance.now();
  }
  stop() { cancelAnimationFrame(this.soon); this.turn += 1; for (const k of this.hands) k.terminate(); this.hands = []; }
}

const row = (glyph, ko, en, inside) => `<label class="set">${icon(glyph)}<span>${L(ko, en)}</span>${inside}</label>`;
const slider = (k, v, low, high) => `<span class="slide"><input type="range" data-r="${k}" min="${low}" max="${high}" value="${v[k]}"><output>${v[k]}</output></span>`;
const pick = (k, v, list) => `<select data-r="${k}">${list.map(([a, ko, en = ko]) => `<option value="${a}" ${String(v[k]) === String(a) ? 'selected' : ''}>${esc(L(ko, en))}</option>`).join('')}</select>`;
const tick = (k, v) => `<input type="checkbox" class="switch" data-r="${k}" ${v[k] ? 'checked' : ''}>`;

/** The window. */
export async function render(m) {
  const { app } = m;
  if (!m.state?.bodies.length) { say(L('먼저 바디를 만드세요.', 'Make a body first.'), true); return; }
  if (!m.facts) m.facts = await m.engine.ask('run', { id: 'inspect.measure', params: {} }).then(({ result }) => result, () => ({ bodies: [], total: {} }));
  const v = { ...FIRST, ...app.s.render3 };
  const cam = { ...m.view.cam, at: [...m.view.cam.at] };
  let light;
  let calm = 0;
  await dialog({
    id: 'render', icon: 'render3', title: L('제품 렌더링', 'Product rendering'), width: 1180,
    body: `<div class="render3"><div class="render3-view"><div class="render3-page"><canvas aria-label="${L('렌더링한 그림', 'The rendered picture')}"></canvas></div><div class="render3-foot"><progress max="1" value="0"></progress><span></span></div></div><div class="render3-set">
      <h3>${icon('sun3')}<span>${L('빛', 'Light')}</span></h3>${row('shapes3', '장소', 'Place', pick('place', v, [['studio', '스튜디오', 'Studio'], ['day', '맑은 날 밖', 'Outdoors in the sun'], ['soft', '그림자가 옅은 방', 'Room with soft light']]))}${row('angle', '빛의 방향', 'Direction', slider('around', v, -180, 180))}${row('height3', '빛의 높이', 'Height of the light', slider('up', v, 10, 90))}${row('lamp3', '등의 세기', 'Strength of the lamp', slider('power', v, 0, 200))}${row('sun3', '전체 밝기', 'Brightness', slider('light', v, 30, 200))}
      <h3>${icon('picturefile')}<span>${L('배경과 바닥', 'Backdrop and floor')}</span></h3>${row('colour', '배경 위쪽', 'Upper colour', `<input type="color" data-r="top" value="${v.top}">`)}${row('palette', '배경 아래쪽', 'Lower colour', `<input type="color" data-r="low" value="${v.low}">`)}${row('xray', '투명한 배경', 'Transparent backdrop', tick('empty', v))}${row('planes3', '바닥과 그림자', 'Floor and shadow', tick('floor', v))}${row('mirror3', '바닥에 비침', 'Mirrored in the floor', slider('shine', v, 0, 100))}
      <h3>${icon('camera3')}<span>${L('그림', 'Picture')}</span></h3>${row('blur3', '앞뒤 흐림', 'Blur off the focus', slider('blur', v, 0, 100))}${row('scalebar', '크기 (픽셀)', 'Size in pixels', pick('size', v, SIZES.map((s) => [s, s.replace('x', ' × ')])))}${row('quality3', '품질', 'Quality', pick('rounds', v, [[16, '빠르게', 'Fast'], [64, '보통', 'Normal'], [256, '좋게', 'Good'], [1024, '아주 좋게', 'Very good']]))}
    </div></div>`,
    buttons: [['again', 'reset', L('처음 값으로', 'First values')], ['close', 'close', L('닫기', 'Close')], ['save', 'picturefile', L('그림 저장…', 'Save the picture…'), true]],
    mount: (box) => {
      const canvas = $('canvas', box);
      const page = $('.render3-page', box);
      const told = (l) => {
        const part = l.got / (l.parts * l.rounds);
        $('progress', box).value = part;
        const rest = part > 0.02 ? ((performance.now() - l.born) / part) * (1 - part) / 1000 : 0;
        $('.render3-foot span', box).textContent = l.broken ? L(`그리지 못했습니다: ${l.broken}`, `Could not be drawn: ${l.broken}`) : l.done ? L(`다 그렸습니다 · ${l.w} × ${l.h}`, `Done · ${l.w} × ${l.h}`) : `${Math.floor(part * 100)}%${rest > 1 ? ` · ${L(`${Math.ceil(rest)}초 남음`, `${Math.ceil(rest)} s left`)}` : ''}`;
        box.dataset.state = l.broken ? 'broken' : l.done ? 'done' : 'busy';
      };
      light = new Light(canvas, told);
      const begin = (quick = false) => {
        const [w, h] = v.size.split('x').map(Number);
        page.style.aspectRatio = `${w} / ${h}`;
        page.style.width = `min(100%, ${(56 * w) / h}vh)`;
        const k = quick ? Math.max(1, Math.max(w, h) / 480) : 1;
        const size = [Math.round(w / k), Math.round(h / k)];
        light.begin(pack(m, v, cam, size), ...size, quick ? 4 : Number(v.rounds));
      };
      const soon = () => { begin(true); clearTimeout(calm); calm = setTimeout(() => { if (box.isConnected) begin(); }, 350); };
      const take = (t) => {
        const k = t.dataset.r;
        if (!k) return;
        v[k] = t.type === 'checkbox' ? t.checked : t.type === 'range' || k === 'rounds' ? Number(t.value) : t.value;
        if (t.nextElementSibling?.tagName === 'OUTPUT') t.nextElementSibling.textContent = t.value;
        app.keep({ render3: { ...v } });
        // Better quality goes on with what is there.
        if (k === 'rounds' && v.rounds > light.rounds && light.w === Number(v.size.split('x')[0])) light.more(v.rounds); else if (t.type === 'range' || t.type === 'color') soon(); else begin();
      };
      box.addEventListener('input', (e) => take(e.target));
      // The picture is turned, moved and brought nearer like the model itself.
      let from = null;
      canvas.addEventListener('pointerdown', (e) => { from = [e.clientX, e.clientY, e.button === 1 || e.shiftKey]; try { canvas.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ } e.preventDefault(); });
      canvas.addEventListener('pointermove', (e) => {
        if (!from || !e.buttons) return;
        const [a, b] = [e.clientX - from[0], e.clientY - from[1]];
        from = [e.clientX, e.clientY, from[2]];
        if (from[2]) { const { x, y } = m.view.axes(cam); const k = cam.far / canvas.clientHeight; cam.at = cam.at.map((c, i) => c - x[i] * a * k + y[i] * b * k); } else { cam.yaw -= a * 0.008; cam.pitch = Math.max(-1.55, Math.min(1.55, cam.pitch + b * 0.008)); }
        soon();
      });
      canvas.addEventListener('pointerup', () => { from = null; });
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.far *= Math.exp(Math.sign(e.deltaY) * 0.12); soon(); }, { passive: false });
      box.again = () => { Object.assign(v, FIRST); app.keep({ render3: {} }); for (const t of box.querySelectorAll('[data-r]')) { if (t.type === 'checkbox') t.checked = v[t.dataset.r]; else t.value = v[t.dataset.r]; if (t.nextElementSibling?.tagName === 'OUTPUT') t.nextElementSibling.textContent = t.value; } begin(); };
      begin();
    },
    press: async (b, box) => {
      if (b === 'again') { box.again(); return false; }
      if (b !== 'save') return true;
      const [w] = v.size.split('x').map(Number);
      if (light.w !== w || light.got < light.parts) { say(L('그림이 나타날 때까지 잠깐 기다려 주세요.', 'Wait a moment until the picture is there.'), true); return false; }
      light.paint();
      const blob = await new Promise((yes) => { light.canvas.toBlob(yes, 'image/png'); });
      await app.save(app.file('png', m.title()), blob, 'image/png');
      return false;
    },
  });
  clearTimeout(calm);
  light?.stop();
}
