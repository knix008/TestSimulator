// Turns the lines and faces of an armature's bones (core/bonedraw.js) into pictures for a view.
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { BONE_CONSTRAINTS } from '../core/armature.js';
import { BONE_WORDS } from '../core/bonewords.js';
import { enumName, nameOf, t } from './i18n.js';

/** The name of a choice of the bone tools. */
export const boneWord = (id) => { const names = BONE_WORDS[id]; return names ? t(...names) : BONE_CONSTRAINTS[id] ? nameOf(BONE_CONSTRAINTS[id]) : id === 'IK' ? t('Inverse Kinematics', '역운동학') : enumName(id); };

export function createBonePainter() {
  const thin = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true });
  const fills = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const dots = [5, 7].map((size) => new THREE.PointsMaterial({ vertexColors: true, size, sizeAttenuation: false, depthTest: false, transparent: true }));
  const wide = new Map();
  const labels = new Map();
  const wideMaterial = (width) => { if (!wide.has(width)) wide.set(width, new LineMaterial({ vertexColors: true, linewidth: width, transparent: true })); return wide.get(width); };
  const geometry = (pos, col) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  /** A word as a picture, drawn once and kept. */
  const label = (text, color, small) => {
    const key = `${text}|${color}|${small}`;
    if (labels.has(key)) return labels.get(key);
    const canvas = document.createElement('canvas');
    const ratio = 2;
    const size = (small ? 10 : 12) * ratio;
    const font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
    const ink = canvas.getContext('2d');
    ink.font = font;
    canvas.width = Math.ceil(ink.measureText(text).width) + 8;
    canvas.height = Math.ceil(size * 1.5);
    Object.assign(ink, { font, textBaseline: 'middle', lineWidth: 4, strokeStyle: 'rgba(0,0,0,.7)', fillStyle: `rgb(${color.map((c) => Math.round(255 * c ** (1 / 2.2))).join(',')})` });
    ink.strokeText(text, 4, canvas.height / 2);
    ink.fillText(text, 4, canvas.height / 2);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const made = { material: new THREE.SpriteMaterial({ map, depthTest: false, transparent: true, sizeAttenuation: false }), width: canvas.width / ratio, height: canvas.height / ratio };
    labels.set(key, made);
    if (labels.size > 600) { const [first, old] = labels.entries().next().value; labels.delete(first); old.material.map.dispose(); old.material.dispose(); }
    return made;
  };

  /** Adds a drawing to a group. `through`: seen through everything in front of it; `pixel`: how large a pixel is at distance one. */
  const paint = (group, d, { through = false, pixel = 0.002 } = {}) => {
    const add = (item, order) => { item.frustumCulled = false; item.renderOrder = order; item.raycast = () => {}; group.add(item); };
    thin.depthTest = !through;
    fills.depthTest = !through;
    fills.opacity = through ? 0.8 : 1;
    if (d.faces.length) add(new THREE.Mesh(geometry(d.faces, d.faceColors), fills), 2);
    const byWidth = new Map();
    d.lineWidth.forEach((w, i) => {
      if (!byWidth.has(w)) byWidth.set(w, [[], []]);
      const [p, c] = byWidth.get(w);
      for (let k = i * 6; k < i * 6 + 6; k++) { p.push(d.lines[k]); c.push(d.lineColors[k]); }
    });
    for (const [w, [p, c]] of byWidth) {
      if (w <= 1) { add(new THREE.LineSegments(geometry(p, c), thin), 3); continue; }
      const material = wideMaterial(w);
      material.depthTest = !through;
      add(new LineSegments2(new LineSegmentsGeometry().setPositions(p).setColors(c), material), 3);
    }
    for (const on of [false, true]) {
      const [p, c] = [[], []];
      d.dotOn.forEach((x, i) => { if (Boolean(x) === on) { p.push(...d.dots.slice(i * 3, i * 3 + 3)); c.push(...d.dotColors.slice(i * 3, i * 3 + 3)); } });
      if (p.length) add(new THREE.Points(geometry(p, c), dots[on ? 1 : 0]), on ? 8 : 7);
    }
    for (const l of d.labels) {
      const { material, width, height } = label(l.text, l.color.map((c) => Math.round(c * 100) / 100), l.small);
      const sprite = new THREE.Sprite(material);
      sprite.position.set(...l.at);
      sprite.scale.set(width * pixel, height * pixel, 1);
      sprite.center.set(l.small ? 0.5 : -0.06, 0.5);
      add(sprite, 9);
    }
  };
  const dispose = () => {
    for (const m of [thin, fills, ...dots, ...wide.values()]) m.dispose();
    for (const l of labels.values()) { l.material.map.dispose(); l.material.dispose(); }
    labels.clear();
  };
  return { paint, dispose };
}
