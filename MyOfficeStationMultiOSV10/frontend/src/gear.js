// Cameras, terminals and doors as they look, in metres. Each one is fixed at its origin to a wall
// behind it and looks along +z.
import * as THREE from './three/three.module.js';
import { RoundedBoxGeometry } from './three/RoundedBoxGeometry.js';
import { L } from './i18n.js';

/** What there is to choose from: [name, words by which a model says it is one, height in cm]. */
export const MODELS = {
  camera: {
    dome: [() => L('돔 카메라', 'Dome camera'), /dome/i, 250],
    bullet: [() => L('불릿 카메라', 'Bullet camera'), /bullet/i, 250],
    turret: [() => L('터릿 카메라', 'Turret camera'), /turret|eyeball/i, 250],
    ptz: [() => L('회전형(PTZ) 카메라', 'PTZ camera'), /ptz|speed ?dome/i, 260],
    box: [() => L('박스 카메라', 'Box camera'), /\bbox\b/i, 240],
    webcam: [() => L('웹캠', 'Webcam'), /webcam/i, 125],
  },
  device: {
    face: [() => L('얼굴 인식 단말기', 'Face terminal'), /face/i, 135],
    mini: [() => L('소형 얼굴 단말기', 'Small face terminal'), /mini/i, 135],
    pad: [() => L('지문·키패드 단말기', 'Fingerprint and keypad terminal'), /pad|finger|key/i, 130],
    card: [() => L('카드 리더', 'Card reader'), /card|osdp|reader|wiegand/i, 120],
  },
};
/** The one a spot shows: the chosen one, else what the device says about itself, else the usual one. */
export function modelOf(kind, chosen, says = '') {
  const all = MODELS[kind]; if (!all) return '';
  // "Speed dome" is no dome: the more exact words first.
  return all[chosen] ? chosen : ['ptz', 'webcam', 'mini', ...Object.keys(all)].find((k) => all[k]?.[1].test(says)) ?? Object.keys(all)[0];
}
export const usualHeight = (kind, model) => MODELS[kind]?.[model]?.[2] ?? 0;

const mat = (color, roughness = 0.5, metalness = 0, more = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more });
const M = {
  white: mat('#e9ecef', 0.42), pale: mat('#c9ced4', 0.5), dark: mat('#23272d', 0.5), black: mat('#0b0d10', 0.16, 0.25),
  steel: mat('#9aa3ad', 0.3, 0.85), rubber: mat('#15181c', 0.85), smoke: new THREE.MeshPhysicalMaterial({ color: '#11161c', roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.62, clearcoat: 1 }),
  glass: new THREE.MeshPhysicalMaterial({ color: '#0d1b33', roughness: 0.04, metalness: 0.4, clearcoat: 1 }), infra: mat('#4b1518', 0.3, 0.2), wood: mat('#b98a5b', 0.6), pane: new THREE.MeshPhysicalMaterial({ color: '#bcd8ea', roughness: 0.08, transparent: true, opacity: 0.35 }),
};
/** They are shared by all: only what a piece owns is thrown away with it. */
const shared = new Set(Object.values(M));
export const own = (m) => !shared.has(m);

const add = (to, geometry, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geometry, material); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = m.receiveShadow = true; to.add(m); return m; };
const block = (w, h, d, r = 0.004) => new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
const tube = (r, h, r2 = r, n = 40) => new THREE.CylinderGeometry(r, r2, h, n);
const ACROSS = Math.PI / 2;
/** A lens looking along +z: barrel, ring and glass. */
function lens(to, r, x, y, z) {
  add(to, tube(r * 1.35, r * 0.9), M.black, x, y, z, ACROSS);
  add(to, new THREE.TorusGeometry(r * 1.1, r * 0.14, 12, 40), M.steel, x, y, z + r * 0.45);
  const g = add(to, new THREE.SphereGeometry(r, 28, 18, 0, Math.PI * 2, 0, 1.1), M.glass, x, y, z - r * 0.05, ACROSS); g.scale.set(1, 0.6, 1);
}
/** A small light whose colour tells the state. */
function light(to, r, x, y, z) { const m = new THREE.MeshStandardMaterial({ color: '#111', emissive: '#22c55e', emissiveIntensity: 1.6 }); const l = add(to, new THREE.SphereGeometry(r, 14, 10), m, x, y, z); l.castShadow = false; return l; }
/** Infrared lights in a ring around the lens. */
const ring = (to, n, r, size, x, y, z) => { for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; add(to, tube(size, 0.003, size, 14), M.infra, x + Math.cos(a) * r, y + Math.sin(a) * r, z, ACROSS); } };

const CAMERAS = {
  dome(g) {
    add(g, block(0.11, 0.13, 0.018, 0.012), M.white, 0, 0.02, 0.009); add(g, block(0.045, 0.04, 0.1, 0.012), M.white, 0, 0.045, 0.06); // plate and arm
    add(g, tube(0.066, 0.036, 0.072), M.white, 0, 0.02, 0.13); add(g, tube(0.073, 0.012), M.pale, 0, -0.002, 0.13);
    add(g, new THREE.SphereGeometry(0.056, 40, 20, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), M.smoke, 0, -0.008, 0.13).castShadow = false;
    const eye = new THREE.Group(); eye.position.set(0, -0.016, 0.13); eye.rotation.x = 0.6; g.add(eye); add(eye, new THREE.SphereGeometry(0.03, 24, 16), M.dark); lens(eye, 0.012, 0, 0, 0.028);
    return light(g, 0.0035, 0.04, 0.02, 0.187);
  },
  turret(g) {
    add(g, tube(0.062, 0.03, 0.066), M.white, 0, 0, 0.015, ACROSS); add(g, new THREE.TorusGeometry(0.05, 0.009, 14, 44), M.pale, 0, 0, 0.032);
    const eye = new THREE.Group(); eye.position.z = 0.05; eye.rotation.x = 0.42; g.add(eye);
    add(eye, new THREE.SphereGeometry(0.049, 36, 24), M.white); add(eye, tube(0.037, 0.012), M.black, 0, 0, 0.04, ACROSS); lens(eye, 0.012, 0, 0.008, 0.049); for (const x of [-0.018, 0.018]) add(eye, tube(0.008, 0.004), M.infra, x, -0.016, 0.047, ACROSS);
    return light(eye, 0.003, 0, -0.024, 0.047);
  },
  bullet(g) {
    add(g, tube(0.05, 0.02, 0.054), M.white, 0, 0, 0.01, ACROSS); add(g, tube(0.016, 0.06), M.white, 0, -0.008, 0.045, ACROSS + 0.3); add(g, new THREE.SphereGeometry(0.021, 24, 16), M.pale, 0, -0.016, 0.078);
    const b = new THREE.Group(); b.position.set(0, 0.01, 0.13); b.rotation.x = 0.3; g.add(b);
    add(b, tube(0.036, 0.17), M.white, 0, 0, 0.03, ACROSS); add(b, block(0.08, 0.006, 0.2, 0.003), M.white, 0, 0.04, 0.045); for (const x of [-0.038, 0.038]) add(b, block(0.005, 0.026, 0.19, 0.002), M.white, x, 0.029, 0.045);
    add(b, tube(0.034, 0.008), M.black, 0, 0, 0.116, ACROSS); lens(b, 0.013, 0, 0, 0.122); ring(b, 10, 0.025, 0.0036, 0, 0, 0.121);
    return light(b, 0.003, 0, -0.03, 0.121);
  },
  ptz(g) {
    add(g, block(0.12, 0.18, 0.02, 0.014), M.white, 0, 0.04, 0.01); add(g, block(0.06, 0.05, 0.2, 0.02), M.white, 0, 0.09, 0.11); add(g, tube(0.035, 0.05), M.white, 0, 0.055, 0.2);
    add(g, tube(0.075, 0.07, 0.092), M.white, 0, 0, 0.2); add(g, tube(0.094, 0.014), M.pale, 0, -0.038, 0.2);
    const eye = new THREE.Group(); eye.position.set(0, -0.075, 0.2); eye.rotation.x = 0.4; g.add(eye);
    for (const x of [-0.068, 0.068]) add(g, block(0.016, 0.08, 0.07, 0.007), M.white, x, -0.07, 0.2);
    add(eye, new THREE.SphereGeometry(0.06, 36, 24), M.dark); add(eye, block(0.07, 0.07, 0.03, 0.012), M.black, 0, 0, 0.05); lens(eye, 0.019, 0, 0.006, 0.068); ring(eye, 8, 0.029, 0.0042, 0, 0.006, 0.066);
    return light(eye, 0.0035, 0, -0.028, 0.066);
  },
  box(g) {
    add(g, block(0.07, 0.09, 0.012, 0.005), M.pale, 0, -0.03, 0.006); add(g, tube(0.01, 0.09), M.pale, 0, -0.03, 0.05, ACROSS); add(g, tube(0.01, 0.045), M.pale, 0, -0.012, 0.092);
    const b = new THREE.Group(); b.position.set(0, 0.035, 0.1); b.rotation.x = 0.26; g.add(b);
    add(b, block(0.068, 0.058, 0.13, 0.006), M.white); add(b, tube(0.024, 0.06, 0.027), M.rubber, 0, 0, 0.09, ACROSS); add(b, new THREE.TorusGeometry(0.0255, 0.002, 8, 36), M.steel, 0, 0, 0.1); lens(b, 0.015, 0, 0, 0.119);
    return light(b, 0.003, 0.024, 0.02, 0.066);
  },
  webcam(g) {
    const z = 0.05; add(g, block(0.096, 0.03, 0.028, 0.014), M.dark, 0, 0, z); add(g, block(0.09, 0.025, 0.004, 0.002), M.black, 0, 0, z + 0.014); lens(g, 0.008, 0, 0, z + 0.016);
    add(g, tube(0.006, 0.03), M.dark, 0, -0.026, z - 0.004); add(g, block(0.05, 0.008, 0.06, 0.003), M.dark, 0, -0.044, z - 0.004);
    return light(g, 0.002, 0.02, 0, z + 0.017);
  },
};

/** The display of a terminal; `show` draws on it. */
function display(to, w, h, x, y, z) {
  const c = document.createElement('canvas'); c.width = 320; c.height = Math.round((320 * h) / w);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map, toneMapped: false })); m.position.set(x, y, z); to.add(m);
  return { c, map };
}
const DEVICES = {
  /** Tall glass front: two lenses with their lights above a large display, a card field below. */
  face(g) {
    add(g, block(0.1, 0.2, 0.014, 0.006), M.steel, 0, 0, 0.007); add(g, block(0.118, 0.27, 0.022, 0.011), M.steel, 0, 0, 0.024); add(g, block(0.114, 0.266, 0.006, 0.003), M.black, 0, 0, 0.0345);
    for (const x of [-0.017, 0.017]) lens(g, 0.0068, x, 0.114, 0.0375); for (const x of [-0.043, 0.043]) add(g, block(0.018, 0.009, 0.002, 0.001), M.infra, x, 0.114, 0.0378);
    add(g, block(0.03, 0.002, 0.002, 0.001), M.dark, 0, 0.098, 0.0378);
    g.userData.display = display(g, 0.1, 0.168, 0, 0.007, 0.0381); g.userData.card = true; mark(g, 0.024, 0, -0.105, 0.0381);
    return light(g, 0.0028, 0.045, -0.12, 0.0375);
  },
  /** Small and round-cornered, the display in the upper half. */
  mini(g) {
    add(g, block(0.082, 0.17, 0.028, 0.013), M.dark, 0, 0, 0.014); add(g, block(0.077, 0.165, 0.005, 0.0024), M.black, 0, 0, 0.029);
    for (const x of [-0.012, 0.012]) lens(g, 0.005, x, 0.068, 0.031); g.userData.display = display(g, 0.064, 0.09, 0, 0.01, 0.0318); mark(g, 0.022, 0, -0.058, 0.0318);
    return light(g, 0.0024, 0.028, 0.068, 0.031);
  },
  /** Display, keys and a fingerprint window. */
  pad(g) {
    add(g, block(0.09, 0.19, 0.032, 0.01), M.dark, 0, 0, 0.016); add(g, block(0.078, 0.06, 0.004, 0.002), M.black, 0, 0.055, 0.032); g.userData.display = display(g, 0.066, 0.048, 0, 0.055, 0.0345);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) add(g, block(0.018, 0.0125, 0.006, 0.0028), M.pale, -0.022 + c * 0.022, 0.01 - r * 0.0165, 0.033);
    add(g, block(0.034, 0.03, 0.008, 0.005), M.steel, 0, -0.072, 0.032); add(g, block(0.024, 0.02, 0.004, 0.002), new THREE.MeshStandardMaterial({ color: '#0f3d2c', emissive: '#0f8a5c', emissiveIntensity: 0.7, roughness: 0.1 }), 0, -0.072, 0.0355);
    return light(g, 0.0026, 0.034, 0.09, 0.0325);
  },
  /** A slim reader with a strip of light. */
  card(g) {
    add(g, block(0.05, 0.12, 0.02, 0.008), M.dark, 0, 0, 0.01); add(g, block(0.045, 0.115, 0.004, 0.002), M.black, 0, 0, 0.0205); mark(g, 0.03, 0, -0.012, 0.0228);
    const l = light(g, 0.003, 0, 0.042, 0.0225); l.scale.set(5, 0.7, 0.4); return l;
  },
};
let waves = null;
/** The sign for "hold the card here". */
function mark(to, size, x, y, z) {
  if (!waves) { const c = document.createElement('canvas'); c.width = c.height = 128; const p = c.getContext('2d'); p.strokeStyle = '#dfe7f1'; p.lineWidth = 8; p.lineCap = 'round'; p.strokeRect(14, 44, 58, 40); for (const r of [18, 34, 50]) { p.beginPath(); p.arc(70, 64, r, -0.75, 0.75); p.stroke(); } waves = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, toneMapped: false }); shared.add(waves); }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), waves); m.position.set(x, y, z); to.add(m);
}

/** What a display shows: { on, tone, title, text }. Drawn anew only when it changed. */
function show(d, s) {
  const key = JSON.stringify(s); if (d.key === key) return; d.key = key;
  const { width: w, height: h } = d.c; const p = d.c.getContext('2d'); const tall = h > w;
  p.fillStyle = '#05070a'; p.fillRect(0, 0, w, h);
  if (s.on) {
    const g = p.createLinearGradient(0, 0, 0, h); const [a, b] = { good: ['#0f7a45', '#0a4b2c'], bad: ['#a92a2a', '#5e1414'] }[s.tone] ?? ['#17457e', '#0a1c38']; g.addColorStop(0, a); g.addColorStop(1, b); p.fillStyle = g; p.fillRect(0, 0, w, h);
    p.textAlign = 'center'; p.fillStyle = '#fff'; const font = (n, weight = 600) => { p.font = `${weight} ${n}px system-ui, 'Malgun Gothic', sans-serif`; };
    if (tall) {
      // Where the face goes, in four corners.
      const y = h * 0.4; const r = w * 0.27; p.strokeStyle = 'rgba(255,255,255,.9)'; p.lineWidth = 7; p.lineCap = 'round';
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { p.beginPath(); p.moveTo(w / 2 + sx * r, y + sy * r * 0.72); p.lineTo(w / 2 + sx * r, y + sy * r * 1.2); p.lineTo(w / 2 + sx * r * 0.52, y + sy * r * 1.2); p.stroke(); }
      p.fillStyle = 'rgba(255,255,255,.3)'; p.beginPath(); p.ellipse(w / 2, y - r * 0.28, r * 0.4, r * 0.5, 0, 0, 7); p.fill(); p.beginPath(); p.ellipse(w / 2, y + r * 0.98, r * 0.74, r * 0.56, 0, Math.PI, 0); p.fill();
      p.fillStyle = '#fff'; font(30); p.fillText(s.title, w / 2, 46, w - 24); font(34, 700); p.fillText(s.text, w / 2, h * 0.86, w - 24);
    } else { font(34); p.fillText(s.title, w / 2, h * 0.38, w - 20); font(42, 700); p.fillText(s.text, w / 2, h * 0.74, w - 20); }
  }
  d.map.needsUpdate = true;
}

const COLORS = { granted: '#22c55e', denied: '#f59e0b', alarm: '#ef4444', info: '#3b82f6', off: '#3a4048' };
const still = (g) => { g.userData.state = (s) => { const l = g.userData.light; if (l) { l.material.emissive.set(COLORS[s.color] ?? COLORS.info); l.material.emissiveIntensity = s.color === 'off' ? 0.1 : 1.6; } if (g.userData.display) show(g.userData.display, s); }; return g; };
/** `free`: metres down to the floor where no wall is behind it. */
export function gear(kind, model, free = 0) {
  const g = new THREE.Group(); const make = (kind === 'camera' ? CAMERAS : DEVICES)[model];
  g.userData.light = make(g);
  if (free > 0) {
    const post = new THREE.Group(); g.add(post);
    if (kind === 'camera') { add(post, tube(0.022, free + 0.06), M.steel, 0, -free / 2 + 0.03, -0.024); add(post, tube(0.11, 0.02, 0.12), M.steel, 0, -free + 0.01, -0.024); }
    else { add(post, block(0.09, free + 0.1, 0.035, 0.008), M.steel, 0, -free / 2 + 0.05, -0.018); add(post, block(0.26, 0.018, 0.24, 0.006), M.steel, 0, -free + 0.009, -0.018); }
  }
  return still(g);
}

export const DOOR = 1; export const DOOR_HIGH = 2.1;
/** A door in its frame, in the middle of the wall; the leaf turns when it is open. */
export function door() {
  const g = new THREE.Group(); const t = 0.2;
  for (const x of [-DOOR / 2 - 0.03, DOOR / 2 + 0.03]) add(g, block(0.06, DOOR_HIGH + 0.06, t, 0.006), M.steel, x, DOOR_HIGH / 2 + 0.03, 0);
  add(g, block(DOOR + 0.12, 0.06, t, 0.006), M.steel, 0, DOOR_HIGH + 0.03, 0);
  const leaf = new THREE.Group(); leaf.position.x = -DOOR / 2; g.add(leaf);
  // Wood around a tall pane of glass.
  const w = DOOR; for (const [bw, bh, x, y] of [[0.62, DOOR_HIGH, 0.31, DOOR_HIGH / 2], [0.14, DOOR_HIGH, w - 0.07, DOOR_HIGH / 2], [0.24, 0.8, 0.74, 0.4], [0.24, 0.25, 0.74, DOOR_HIGH - 0.125]]) add(leaf, new THREE.BoxGeometry(bw, bh, 0.045), M.wood, x, y, 0);
  add(leaf, new THREE.BoxGeometry(0.24, DOOR_HIGH - 1.05, 0.012), M.pane, 0.74, 0.8 + (DOOR_HIGH - 1.05) / 2, 0).castShadow = false;
  for (const z of [-0.05, 0.05]) { add(leaf, tube(0.011, 0.05), M.steel, w - 0.07, 1.02, z * 0.8, ACROSS); add(leaf, block(0.13, 0.02, 0.018, 0.008), M.steel, w - 0.12, 1.02, z * 1.3); }
  const strip = new THREE.MeshStandardMaterial({ color: '#111', emissive: '#22c55e', emissiveIntensity: 1.4 });
  g.userData.light = add(g, block(0.5, 0.035, t + 0.03, 0.01), strip, 0, DOOR_HIGH + 0.03, 0); g.userData.light.castShadow = false;
  still(g); const base = g.userData.state;
  g.userData.state = (s) => { base(s); g.userData.wanted = s.open ? -1.35 : 0; };
  g.userData.leaf = leaf; g.userData.wanted = 0;
  return g;
}

/** Furniture of the sample floor: a desk with a screen, a round table with chairs. */
export function desk(w, d) {
  const g = new THREE.Group(); add(g, block(w, 0.03, d, 0.01), M.wood, 0, 0.72, 0); for (const x of [-w / 2 + 0.05, w / 2 - 0.05]) add(g, block(0.04, 0.7, d - 0.1, 0.008), M.pale, x, 0.36, 0);
  const turned = d > w; const s = new THREE.Group(); if (turned) s.rotation.y = ACROSS; g.add(s); add(s, block(0.52, 0.32, 0.02, 0.006), M.black, 0, 1.0, -0.12); add(s, tube(0.02, 0.12), M.steel, 0, 0.79, -0.13); add(s, block(0.4, 0.012, 0.13, 0.004), M.dark, 0, 0.745, 0.1);
  return g;
}
export function table(r) {
  const g = new THREE.Group(); add(g, tube(r, 0.03), M.white, 0, 0.72, 0); add(g, tube(0.04, 0.7), M.steel, 0, 0.36, 0); add(g, tube(r * 0.5, 0.02), M.steel, 0, 0.01, 0);
  for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + 0.6; const c = new THREE.Group(); c.position.set(Math.cos(a) * (r + 0.25), 0, Math.sin(a) * (r + 0.25)); c.rotation.y = -a - ACROSS; g.add(c); add(c, block(0.4, 0.05, 0.4, 0.02), M.dark, 0, 0.45, 0); add(c, block(0.4, 0.4, 0.04, 0.015), M.dark, 0, 0.7, -0.19); add(c, tube(0.025, 0.44), M.steel, 0, 0.22, 0); }
  return g;
}
