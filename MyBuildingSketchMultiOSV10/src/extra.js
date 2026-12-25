// Smaller tools and windows of drawing and of the project: symbols and details, words as solids,
// pictures on walls, slopes edge by edge, units and base point, key schedules, standards.
import { ask, bytes } from './engine.js';
import { L, nameOf, param } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, form, grid, pickFile, say } from './ui.js';
import * as edit from './edit.js';
import { keyName } from './documents.js';
import { paramsFor } from './project.js';

const note = (t) => `<p class="note">${icon('info')}<span>${t}</span></p>`;
const APPLY = () => [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]];

// ───────────── notes that stand at one point

/** The numbers of a symbol as they are set in the row under the tools. */
function symbol(app) {
  const v = (k) => edit.value(app, k);
  const rot = app.turn ?? 0;
  return {
    detail: () => { const x = edit.details().find((d) => d.id === v('part')) ?? edit.details()[0]; return { kind: 'detail', part: x.id, width: Number(v('width')) || x.width, depth: Number(v('depth')) || x.depth, ...(v('mirror') ? { mirror: true } : {}), ...(rot ? { rot } : {}) }; },
    north: () => ({ kind: 'north', size: v('size') || 1200 }), scalebar: () => ({ kind: 'scalebar', size: v('size') || 1000 }), viewref: () => ({ kind: 'viewref', to: v('to') || edit.views(app)[0]?.[0] || '' }),
  }[app.tool]();
}
export function mark(app, p) {
  const { kind, ...more } = symbol(app);
  if (kind === 'viewref' && !more.to) { say(L('가리킬 뷰가 없습니다. 먼저 단면이나 확대 뷰를 만드세요.', 'There is no view to refer to. Make a section or a callout first.'), true); return; }
  app.note(kind, [p], more);
}
/** The detail in hand, shown under the pointer. */
export function ghost(app) {
  if (app.tool !== 'detail') return null;
  const s = symbol(app);
  const x = edit.details().find((d) => d.id === s.part);
  const [c, n] = [Math.cos((s.rot ?? 0) * Math.PI / 180), Math.sin((s.rot ?? 0) * Math.PI / 180)];
  const [kx, ky] = [(s.width / x.width) * (s.mirror ? -1 : 1), s.depth / x.depth];
  return x.shapes.map((h) => ({ closed: h.closed, pts: h.pts.map((q) => { const [a, b] = [(q.x ?? q[0]) * kx, (q.y ?? q[1]) * ky]; return [a * c - b * n, a * n + b * c]; }) }));
}
/** What a dimension is told beside its points. */
export function dimension(app) {
  const v = (k) => edit.value(app, k);
  return { off: Number(v('off')) || 800, ...Object.fromEntries(['mode', 'along', 'prefix', 'suffix'].filter((k) => v(k)).map((k) => [k, v(k)])) };
}

// ───────────── words as solids

/** The outlines of a text, one unit high and with its lower left at zero: [{out, holes}, …]. */
export function glyphs(text, font = 'sans-serif', weight = 700) {
  const H = 200;
  const c = document.createElement('canvas');
  const g = c.getContext('2d', { willReadFrequently: true });
  const f = `${weight} ${H}px ${font}`;
  g.font = f;
  const m = g.measureText(text);
  const [up, low, left] = [m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.actualBoundingBoxLeft];
  const [w, h] = [Math.ceil(left + m.actualBoundingBoxRight) + 4, Math.ceil(up + low) + 4];
  if (w < 6 || h < 6 || w > 16000) return [];
  c.width = w; c.height = h;
  g.font = f;
  g.fillText(text, left + 2, up + 2);
  const a = g.getImageData(0, 0, w, h).data;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : a[(y * w + x) * 4 + 3]) - 127.5;
  // Marching squares: every cell gives the pieces of the outline in it, the ink always to the left.
  const next = new Map();
  const cut = (x0, y0, x1, y1) => { const [p, q] = [at(x0, y0), at(x1, y1)]; const t = p / (p - q); return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]; };
  const id = (x, y, side) => (y * (w + 2) + x) * 2 + side;
  const points = new Map();
  for (let y = -1; y < h; y++) {
    for (let x = -1; x < w; x++) {
      const k = (at(x, y) > 0 ? 8 : 0) | (at(x + 1, y) > 0 ? 4 : 0) | (at(x + 1, y + 1) > 0 ? 2 : 0) | (at(x, y + 1) > 0 ? 1 : 0);
      if (!k || k === 15) continue;
      const edge = { t: [id(x + 1, y + 1, 0), () => cut(x, y, x + 1, y)], b: [id(x + 1, y + 2, 0), () => cut(x, y + 1, x + 1, y + 1)], l: [id(x + 1, y + 1, 1), () => cut(x, y, x, y + 1)], r: [id(x + 2, y + 1, 1), () => cut(x + 1, y, x + 1, y + 1)] };
      for (const [p, q] of { 1: ['lb'], 2: ['br'], 3: ['lr'], 4: ['rt'], 5: ['lt', 'rb'], 6: ['bt'], 7: ['lt'], 8: ['tl'], 9: ['tb'], 10: ['tr', 'bl'], 11: ['tr'], 12: ['rl'], 13: ['rb'], 14: ['bl'] }[k]) {
        next.set(edge[p][0], edge[q][0]);
        for (const e of [p, q]) if (!points.has(edge[e][0])) points.set(edge[e][0], edge[e][1]());
      }
    }
  }
  const unit = up + low;
  const rings = [];
  while (next.size) {
    const [from] = next.keys();
    const ring = [];
    for (let i = from; next.has(i);) { const [x, y] = points.get(i); ring.push([(x - 2) / unit, (up + low + 2 - y) / unit]); const n = next.get(i); next.delete(i); i = n; }
    const v = thin(ring, 0.35 / H);
    if (v.length > 2) rings.push({ v, area: v.reduce((s, p, i) => { const q = v[(i + 1) % v.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2 });
  }
  const big = Math.max(...rings.map((r) => Math.abs(r.area)), 0);
  const sign = Math.sign(rings.find((r) => Math.abs(r.area) === big)?.area ?? 1);
  const inside = (p, v) => v.reduce((r, a2, i) => { const b = v[(i + 1) % v.length]; return (a2[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a2[0]) * (p[1] - a2[1])) / (b[1] - a2[1]) + a2[0] ? !r : r; }, false);
  const round = (v) => v.map((p) => p.map((x) => +x.toFixed(4)));
  const outer = rings.filter((r) => Math.sign(r.area) === sign);
  const made = outer.map((o) => ({ out: round(o.v), holes: [] }));
  for (const r of rings.filter((x) => Math.sign(x.area) !== sign)) {
    // A hole belongs to the smallest outline around it.
    const k = outer.map((o, i) => [o, i]).filter(([o]) => inside(r.v[0], o.v)).sort((p, q) => Math.abs(p[0].area) - Math.abs(q[0].area))[0];
    if (k) made[k[1]].holes.push(round(r.v));
  }
  return made;
}
/** Leaves out points of a ring that lie within `e` of a straight line. */
function thin(ring, e) {
  const keep = (a, b) => {
    const [p, q] = [ring[a], ring[b % ring.length]];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-9;
    let [far, at] = [e, 0];
    for (let i = a + 1; i < b; i++) { const d = Math.abs((q[0] - p[0]) * (ring[i][1] - p[1]) - (q[1] - p[1]) * (ring[i][0] - p[0])) / l; if (d > far) [far, at] = [d, i]; }
    return at ? [...keep(a, at), ...keep(at, b)] : [p];
  };
  const half = Math.floor(ring.length / 2);
  return ring.length < 6 ? ring : [...keep(0, half), ...keep(half, ring.length)];
}
export async function letters(app, p) {
  const v = await form({ id: 'letters', icon: 'letters', title: L('입체 글자', 'Model text'), fields: [{ k: 'text', label: L('글', 'Text') }, { k: 'font', label: L('글꼴', 'Font'), type: 'select', options: [['', L('기본 글꼴', 'Usual font')], ...['Malgun Gothic', 'Noto Sans KR', 'Batang', 'Arial', 'Georgia', 'Impact'].map((f) => [f, f])] }, { k: 'height', label: param('height'), type: 'number', value: 400, unit: 'mm', min: 20 }, { k: 'depth', label: param('depth'), type: 'number', value: 50, unit: 'mm', min: 1 }, { k: 'offset', label: param('offset'), type: 'number', value: 0, unit: 'mm' }, { k: 'flat', label: L('바닥에 눕히기', 'Lying flat'), type: 'check' }] });
  if (!v?.text.trim()) return;
  const text = v.text.trim();
  app.add('letters', [p], { p: { text, font: v.font, height: v.height || 400, depth: v.depth || 50, offset: v.offset || 0, ...(v.flat ? { flat: true } : {}), rot: app.turn ?? 0, glyphs: glyphs(text, family(v.font)) } });
}
const family = (f) => `${f ? `"${f}", ` : ''}${getComputedStyle(document.body).fontFamily}`;
/** Words were typed anew in the properties: their outlines follow. */
export const reword = (app, ids, text) => app.do(() => { const e = ask('get', { ids })[0].elem; ask('set', { ids, key: 'text', value: text }); ask('set', { ids, key: 'glyphs', value: glyphs(text, family(e.p.font)) }); return true; });

// ───────────── pictures on walls

const load = (url) => new Promise((yes, no) => { const i = new Image(); i.onload = () => yes(i); i.onerror = () => no(new Error(L('그림 파일이 아닙니다.', 'This is not a picture file.'))); i.src = url; });
export async function decal(app, wall, p) {
  const f = await pickFile('image/*', 'url');
  if (!f) return;
  try { putDecal(app, wall, p, await load(f.url)); } catch (e) { app.fail(e); } finally { URL.revokeObjectURL(f.url); }
}
/** Another picture for a decal that is there: its width stays. */
async function newpicture(app, ids) {
  const f = await pickFile('image/*', 'url');
  if (!f) return;
  try { const img = await load(f.url); app.do(() => { const e = ask('get', { ids })[0].elem; ask('set', { ids, key: 'image', value: packed(img) }); ask('set', { ids, key: 'height', value: Math.round(((e.p.width ?? 1200) * img.naturalHeight) / img.naturalWidth) }); return true; }); } catch (e) { app.fail(e); } finally { URL.revokeObjectURL(f.url); }
}
function packed(img) {
  const [w, h] = [img.naturalWidth ?? img.width, img.naturalHeight ?? img.height];
  const k = Math.min(1, 1024 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.86);
}
export function putDecal(app, wall, p, img) {
  const [w, h] = [img.naturalWidth ?? img.width, img.naturalHeight ?? img.height];
  const width = 1500;
  app.add('decal', [p], { host: wall, p: { width, height: Math.round((width * h) / w), sill: 900, image: packed(img) } });
}

// ───────────── windows

const done = (n, ko, en, none) => { if (n !== null) say(n ? L(ko(n), en(n)) : none); };
const info = (app, patch) => app.do(() => { ask('info', { info: patch }); return true; });

/** The slope of every edge of a roof; an edge without a slope is a gable. */
async function eaves(app, ids) {
  const g = ids.length ? ask('get', { ids }).find((x) => x.elem.cat === 'roof') : null;
  if (!g) { say(L('지붕을 먼저 고르세요.', 'Choose a roof first.'), true); return; }
  const e = g.elem;
  const now = ask('eaves', { id: e.id });
  const n = e.path.length;
  const rows = e.path.map((a, i) => { const b = e.path[(i + 1) % n]; return { edge: String(i + 1), length: Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])).toLocaleString(), slope: +now[i].toFixed(1) }; });
  const [xs, ys] = [e.path.map((p) => p[0]), e.path.map((p) => p[1])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const u = Math.max(x1 - x0, y1 - y0) / 100;
  const at = (p) => [(p[0] - (x0 + x1) / 2) / u + 60, 60 - (p[1] - (y0 + y1) / 2) / u];
  const r = await dialog({
    id: 'eaves', icon: 'eaves', title: L('변마다 기울기', 'Slope of every edge'), width: 700,
    body: `${note(L('기울기가 0인 변은 박공(수직 벽면)이 됩니다. 나머지 면은 서로 만나는 곳까지 올라갑니다.', 'An edge with no slope becomes a gable. The other planes rise until they meet.'))}<div class="two-pane low"><svg class="figure plan-of" viewBox="0 0 120 120"><path d="M${e.path.map((p) => at(p).join(' ')).join('L')}Z"/>${e.path.map((a, i) => { const [p, q] = [at(a), at(e.path[(i + 1) % n])]; return `<circle cx="${(p[0] + q[0]) / 2}" cy="${(p[1] + q[1]) / 2}" r="5"/><text x="${(p[0] + q[0]) / 2}" y="${(p[1] + q[1]) / 2 + 2.2}" text-anchor="middle">${i + 1}</text>`; }).join('')}</svg><div class="scroll" data-a></div></div>`,
    buttons: [['usual', 'reset', L('유형대로', 'As the type')], ...APPLY()],
    mount: (box) => {
      const host = $('[data-a]', box);
      host.innerHTML = `<table class="edit"><thead><tr><th style="width:44px">${L('변', 'Edge')}</th><th style="width:90px" class="n">${L('길이(mm)', 'Length (mm)')}</th><th>${L('기울기', 'Slope')}</th></tr></thead><tbody>${rows.map((x, i) => `<tr><td>${x.edge}</td><td class="n">${x.length}</td><td><input type="number" min="0" max="80" step="1" data-unit="°" data-e="${i}" value="${x.slope}" aria-label="${L('변', 'Edge')} ${x.edge}"></td></tr>`).join('')}</tbody></table>`;
      host.oninput = (t) => { if (t.target.dataset.e) rows[t.target.dataset.e].slope = Number(t.target.value) || 0; };
    },
  });
  if (r === 'usual') app.do(() => { ask('set', { ids: [e.id], key: 'eaves', value: null }); return true; });
  if (r === 'ok') app.do(() => { ask('set', { ids: [e.id], key: 'eaves', value: rows.map((x) => x.slope) }); if (['flat', 'shed', 'profile'].includes(e.p.shape ?? app.state.types.find((t) => t.id === e.ty)?.p?.shape)) ask('set', { ids: [e.id], key: 'shape', value: 'hip' }); return true; });
}

async function units(app) {
  const i = app.state.info;
  const b = i.base ?? {};
  const f = (k, ko, en, unit, value) => ({ k, label: L(ko, en), type: 'number', unit, value: value ?? 0 });
  const v = await form({
    id: 'units', icon: 'units', title: L('단위·기준점·북쪽', 'Units, base point, north'), width: 520, ok: L('적용', 'Apply'),
    note: L('기준점은 모델의 한 점이 측량 좌표의 어디인지 정합니다. 좌표 표시, IFC, gbXML 이 이 값을 씁니다.', 'The base point says where a point of the model lies in the survey. Coordinates, IFC and gbXML use it.'),
    fields: [{ k: 'units', label: L('치수 단위', 'Dimensions in'), type: 'select', value: i.units ?? 'mm', options: [['mm', 'mm'], ['m', 'm'], ['ft', L('피트·인치', 'Feet and inches')]] }, f('north', '북쪽 회전', 'North turned', '°', i.north), f('x', '모델의 점 X', 'Point in the model X', 'mm', b.x), f('y', '모델의 점 Y', 'Point in the model Y', 'mm', b.y), f('e', '동쪽 좌표 E', 'Easting', 'm', b.e), f('n', '북쪽 좌표 N', 'Northing', 'm', b.n), f('h', '해발 높이', 'Height over the sea', 'm', b.h), { k: 'crs', label: L('좌표계 이름', 'Coordinate system'), value: b.crs ?? '', place: 'EPSG:5186' }],
  });
  if (!v) return;
  const { units: u, north, ...base } = v;
  info(app, { units: u, north: north || 0, base: Object.values(base).some(Boolean) ? base : null });
}

async function cutheight(app) {
  const l = app.state.levels.find((x) => x.id === app.level);
  const now = app.state.info.cutAt ?? {};
  const v = await form({ id: 'cutheight', icon: 'cutheight', title: L('평면 자르는 높이', 'Cut height of the plan'), note: L(`${l.name} 평면은 바닥에서 이 높이로 자른 모습입니다. 높은 창이나 낮은 벽을 보이려면 바꾸세요.`, `The plan of ${l.name} is cut this high above its floor. Change it to show high windows or low walls.`), fields: [{ k: 'z', label: L('바닥에서', 'Above the floor'), type: 'number', value: now[l.id] ?? 1200, unit: 'mm', min: 50, max: 20000 }, { k: 'all', label: L('모든 층에', 'For every level'), type: 'check' }] });
  if (!v) return;
  const z = v.z || 1200;
  info(app, { cutAt: v.all ? Object.fromEntries(app.state.levels.map((x) => [x.id, z])) : { ...now, [l.id]: z } });
}

async function splitplan(app) {
  const v = await form({ id: 'splitplan', icon: 'splitplan', title: L('평면 나누기', 'Split the plan'), note: L('큰 평면을 여러 장의 확대 뷰로 나누고, 이음선과 옆 장의 이름을 넣습니다.', 'Makes several callouts of a large plan, with match lines and the names of their neighbours.'), fields: [{ k: 'cols', label: L('가로로', 'Across'), type: 'number', value: 2, min: 1, max: 8, unit: L('장', '') }, { k: 'rows', label: L('세로로', 'Down'), type: 'number', value: 1, min: 1, max: 8, unit: L('장', '') }] });
  if (!v) return;
  const r = app.do(() => ask('splitPlan', { level: app.level, cols: v.cols || 1, rows: v.rows || 1 }));
  if (r?.length) { app.run(`saved-${r[0]}`); say(L(`확대 뷰 ${r.length}개로 나눴습니다.`, `Split into ${r.length} callouts.`)); }
}

/** Rows of values that many elements share: an element names its row, and gets what stands in it. */
async function keyed(app) {
  const all = structuredClone(app.state.info.keyed ?? {});
  let cat = Object.keys(all)[0] ?? 'room';
  const flat = () => Object.entries(all[cat] ?? {}).flatMap(([row, p]) => Object.entries(p).map(([k, v]) => ({ row, k, v: String(v) })));
  let rows = flat();
  const pack = () => {
    const out = {};
    for (const r of rows) if (r.row.trim() && r.k) (out[r.row.trim()] ??= {})[r.k] = r.v === '' ? '' : /^(true|false)$/.test(r.v) ? r.v === 'true' : Number.isNaN(Number(r.v)) ? r.v : Number(r.v);
    if (Object.keys(out).length) all[cat] = out; else delete all[cat];
  };
  const r = await dialog({
    id: 'keyed', icon: 'keyed', title: L('키 일람표', 'Key schedules'), width: 680,
    body: `${note(L('이름 붙인 줄에 값을 적어 두고, 부재의 속성에서 그 줄을 고르면 값이 모두 들어갑니다. 줄을 고치면 부재도 따라 바뀝니다.', 'Write values into named rows. An element that names a row in its properties gets them all, and follows when the row changes.'))}<label class="field"><span>${L('무엇의', 'For')}</span><select data-cat>${app.lib.categories.filter((c) => !['note', 'image', 'solid'].includes(c.id)).map((c) => `<option value="${c.id}" ${c.id === cat ? 'selected' : ''}>${esc(nameOf(c))}</option>`).join('')}</select></label><div data-g class="tall-list"></div>`,
    buttons: APPLY(),
    mount: (box) => {
      const names = () => [...new Set(['name', 'width', 'height', 'depth', 'sill', 'thick', 'offset', 'load', 'fire', 'material', 'exterior', 'system'])].map((k) => [k, k === 'name' ? L('이름', 'Name') : keyName(k)]);
      const draw = () => grid($('[data-g]', box), [{ k: 'row', label: L('줄 이름', 'Row') }, { k: 'k', label: L('값', 'Value'), type: 'select', options: [...paramsFor(app, cat).map((p) => [p.key, p.name]), ...names(), ...rows.map((x) => x.k).filter((k) => k && !names().some((n) => n[0] === k) && !paramsFor(app, cat).some((p) => p.key === k)).map((k) => [k, k])] }, { k: 'v', label: L('내용', 'Is') }], rows, { blank: (l) => ({ row: l.at(-1)?.row ?? L('줄 1', 'Row 1'), k: paramsFor(app, cat)[0]?.key ?? 'height', v: '' }) });
      $('[data-cat]', box).onchange = (e) => { pack(); cat = e.target.value; rows = flat(); draw(); };
      draw();
    },
  });
  if (r === 'ok') { pack(); info(app, { keyed: Object.keys(all).length ? all : null }); }
}

const PARTS = [['types', 'types', '유형', 'Types'], ['materials', 'materials', '재료', 'Materials'], ['templates', 'template', '보기 템플릿', 'View templates'], ['keynotes', 'keynotes', '키노트', 'Keynotes'], ['keyed', 'keyed', '키 일람표', 'Key schedules'], ['params', 'params', '항목', 'Parameters'], ['globals', 'globals', '전역 매개변수', 'Global parameters'], ['components', 'component', '부품', 'Components'], ['tables', 'tablespec', '일람표', 'Schedules']];
async function transfer(app) {
  const f = await pickFile('.mbs,.json');
  if (f) await take(app, f.name, f.text);
}
export async function take(app, name, text) {
  let what = []; let over = false;
  const r = await dialog({
    id: 'transfer', icon: 'transfer', title: L('기준 가져오기', 'Take over standards'), width: 520,
    body: `${note(esc(L(`${name} 에서 고른 것을 이 건물로 가져옵니다.`, `Takes what you choose from ${name} into this building.`)))}<div class="boxes">${PARTS.map(([k, g, a, b]) => `<label class="check"><input type="checkbox" data-part-of="${k}" checked>${icon(g)}<span>${L(a, b)}</span></label>`).join('')}</div><label class="check over"><input type="checkbox" data-over><span>${L('같은 이름이 있으면 바꾸기', 'Replace what has the same name')}</span></label>`,
    buttons: APPLY(),
    press: (b, box) => { what = [...box.querySelectorAll('[data-part-of]:checked')].map((x) => x.dataset.partOf); over = $('[data-over]', box).checked; },
  });
  if (r !== 'ok') return;
  const got = app.do(() => ask('transfer', { text, what, over }));
  if (got) say(got.length && got.some((x) => x[1]) ? got.filter((x) => x[1]).map(([k, n]) => { const p = PARTS.find((q) => q[0] === k); return `${L(p[2], p[3])} ${n}`; }).join(', ') : L('새로 가져올 것이 없었습니다.', 'There was nothing new to take.'));
}

export const COMMANDS = {
  attach: (app, ids) => done(app.do(() => ask('attach', { ids })), (n) => `벽 ${n}개가 위의 지붕까지 올라갑니다.`, (n) => `${n} walls reach up to the roof above.`),
  detach: (app, ids) => done(app.do(() => ask('attach', { ids, off: true })), (n) => `벽 ${n}개가 제 높이로 돌아갔습니다.`, (n) => `${n} walls have their own height again.`),
  dampers: (app) => done(app.do(() => ask('dampers')), (n) => `방화 댐퍼 ${n}개를 놓았습니다.`, (n) => `${n} fire dampers placed.`, L('덕트가 내화 벽을 지나는 곳이 없거나, 이미 있습니다.', 'No duct passes a fire wall, or its damper is there already.')),
  wires: (app) => done(app.do(() => ask('wires', { level: app.level })), (n) => `배선 ${n}개를 그렸습니다.`, (n) => `${n} wires drawn.`, L('이 층에 회로가 없습니다. ‘회로 구성’을 먼저 하세요.', 'This level has no circuits. Use Make circuits first.')),
  dxfview: (app) => app.save(app.file('dxf'), bytes('export', { format: 'dxf', view: app.viewSpec(), look: app.look }), 'application/octet-stream'),
  newpicture, eaves, units, cutheight, splitplan, keyed, transfer,
};
