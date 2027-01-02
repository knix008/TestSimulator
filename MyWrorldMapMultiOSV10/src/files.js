// Files of other programs: tracks and heights that come in, models, heights and contours that go out.
import { land } from './engine.js';
import { L, lang, num } from './i18n.js';
import { form, say } from './ui.js';
import * as desk from './desktop.js';

export const WAYS = ['gpx', 'kml', 'geojson'];
export const HEIGHTS = ['tif', 'tiff', 'hgt', 'asc'];
export const ALL = ['myworld', 'json', ...WAYS, ...HEIGHTS];
/** A file of the computer, in a browser: { name, bytes }. */
export const choose = (kinds) => new Promise((done) => {
  const i = document.createElement('input'); i.type = 'file'; i.accept = kinds.map((k) => `.${k}`).join();
  i.onchange = async () => { const f = i.files[0]; done(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null); };
  i.oncancel = () => done(null);
  i.click();
});
/** Lets the user choose a track or heights. */
export async function ask1(app, what) {
  const kinds = what === 'ways' ? WAYS : HEIGHTS;
  let f;
  try {
    if (desk.desktop) { const p = await desk.pick(null, what === 'ways' ? L('경로', 'Tracks') : L('고도', 'Heights'), kinds); f = p && { name: desk.base(p), bytes: await desk.readBytes(p) }; } else f = await choose(kinds);
  } catch (e) { app.fail(e); return; }
  if (f) await (what === 'ways' ? ways : heights)(app, f.name, f.bytes);
}
const around = (lon, lat, w, h) => ({ lon: Number(lon.toFixed(6)), lat: Number(lat.toFixed(6)), w: Math.round(Math.min(1000000, Math.max(1500, w))), h: Math.round(Math.min(1000000, Math.max(1500, h))) });
const id = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

export async function ways(app, name, bytes) {
  let r;
  try { r = (await land('ways', { name }, bytes)).ok; } catch (e) { app.fail(e); return; }
  const all = [...r.lines.flatMap((l) => l.points), ...r.points.map((p) => [p.lon, p.lat])];
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of all) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const mid = [(w + e) / 2, (s + n) / 2]; const k = Math.cos(mid[1] * Math.PI / 180);
  const region = around(...mid, (e - w) * 111320 * k * 1.25 + 800, (n - s) * 111320 * 1.25 + 800);
  const plain = name.replace(/\.\w+$/, '');
  // Long tracks are thinned: a point every few metres says no more.
  const thin = (p) => { const by = Math.ceil(p.length / 3000); return by === 1 ? p : p.filter((_, i) => i % by === 0 || i === p.length - 1); };
  const fresh = r.lines.map((l, i) => ({ id: id(), name: l.name || (r.lines.length > 1 ? `${plain} ${i + 1}` : plain), points: thin(l.points).map(([x, y]) => [Number(x.toFixed(6)), Number(y.toFixed(6))]), color: ['#1a8fc4', '#e0362c', '#2f8f4a', '#c9437f', '#e8820c', '#5560d8'][i % 6] }));
  const marks = r.points.slice(0, 200).map((p) => ({ id: id(), name: p.name || '', lon: p.lon, lat: p.lat, color: '#e0362c' }));
  if (app.view === 'start') { if (!(await app.leave())) return; const made = app.opened(app.fresh({ name: plain, region, ways: fresh, marks })); app.saved = false; app.arrange(); await made; } else {
    const o = app.doc.region; const [dx, dy] = [Math.abs(mid[0] - o.lon) * 111320 * k, Math.abs(mid[1] - o.lat) * 111320];
    const inside = dx + region.w / 2.6 < o.w / 2 && dy + region.h / 2.6 < o.h / 2;
    app.left = 'mine';
    app.change((d) => { d.ways.push(...fresh); d.marks.push(...marks); if (!inside || !d.picked) { d.region = region; d.picked = true; } });
    if (!inside) app.flat.show(region.lon, region.lat, Math.max(region.w, region.h));
  }
  if (fresh.length) { app.pick({ kind: 'way', id: fresh[0].id }); app.open('cut'); }
  say(L(`${name}: 경로 ${fresh.length}개, 지점 ${marks.length}개`, `${name}: ${fresh.length} tracks, ${marks.length} points`));
}
export async function heights(app, name, bytes) {
  let o;
  try { o = (await land('own-add', { name }, bytes)).ok; } catch (e) { app.fail(e); return; }
  app.mineHeights = (await land('own-list')).ok; app.left = 'maps';
  app.note('good', L(`고도 파일을 열었습니다: ${name} (${num(o.nx)} × ${num(o.ny)})`, `Heights opened: ${name} (${num(o.nx)} × ${num(o.ny)})`));
  await show(app, o, app.view === 'start');
}
/** Takes the ground of a height file as the area. */
export async function show(app, o, anew = false) {
  const region = around(o.lon, o.lat, o.w * 0.98, o.h * 0.98);
  if (anew) { if (await app.leave()) await app.opened(app.fresh({ name: o.name.replace(/\.\w+$/, ''), region })); return; }
  const was = JSON.stringify(app.doc.region);
  app.flat.show(region.lon, region.lat, Math.max(region.w, region.h));
  app.change((d) => { d.region = region; d.picked = true; });
  if (app.view === 'globe' || app.view === 'map') app.show('split');
  if (JSON.stringify(app.doc.region) === was) app.again(); else app.leftPanel();
}

const png = (c) => new Promise((yes) => c.toBlob(yes, 'image/png'));
export async function write(app, what) {
  const o = app.doc.look;
  try {
    if (what === 'globe') { if (app.view !== 'globe') app.show('globe'); app.globe.resize(); await app.save(app.file('globe.png'), await png(app.globe.picture()), 'image/png'); return; }
    if (what === 'flat') { if (app.view === '3d' || app.view === 'globe') app.show(app.doc.picked ? 'split' : 'map'); app.flat.still = true; app.flat.frame(); const made = await png(app.flat.canvas); app.flat.still = false; app.flat.frame(); await app.save(app.file('map.png'), made, 'image/png'); return; }
    if (app.stale || !app.doc.picked) { say(L('먼저 3D 지형을 만드세요.', 'Make the 3D land first.'), true); return; }
    if (what === 'picture') { if (app.view === 'map' || app.view === 'globe') app.show('split'); await app.save(app.file('3d.png'), await png(await app.v3.picture(2560, true)), 'image/png'); return; }
    let args = { format: what, up: o.up, houses: o.town, ...(o.step ? { step: o.step } : {}) }; let data;
    if (what === 'stl') {
      const { region: r } = app.doc;
      const v = await form({ id: 'stl', icon: 'print3d', title: L('3D 프린트용 STL', 'STL for 3D printing'), width: 480, ok: L('만들기', 'Create'), note: L('물이 새지 않는 닫힌 모형을 만듭니다. 크기는 mm 입니다.', 'Makes a closed, watertight model. Sizes are in millimetres.'), fields: [
        { k: 'width', label: L('긴 변의 길이', 'Longer side'), type: 'number', value: 150, min: 10, max: 2000, unit: 'mm' }, { k: 'base', label: L('바닥 두께', 'Thickness below'), type: 'number', value: 4, min: 0.4, max: 200, unit: 'mm' },
        { k: 'up', label: L('높이 배율', 'Heights times'), type: 'number', value: o.up, min: 0.1, max: 20, unit: '×' }, { k: 'most', label: L('격자', 'Grid'), type: 'select', value: 512, options: [[256, L('256 (작은 파일)', '256 (small file)')], [512, '512'], [1024, L('1024 (고운 표면)', '1024 (fine)')]] },
        ...(app.scene.houses ? [{ k: 'houses', label: L('건물 포함', 'With buildings'), type: 'check', value: o.town }] : []) ] });
      if (!v) return;
      args = { ...args, ...v, most: Number(v.most), houses: Boolean(v.houses), width: v.width * r.w / Math.max(r.w, r.h) };
    }
    if (what === 'glb' && app.scene.cloth) {
      // 2048 pixels are what every viewer takes.
      const c = app.scene.cloth; const k = Math.min(1, 2048 / Math.max(c.width, c.height)); const t = document.createElement('canvas'); t.width = Math.round(c.width * k); t.height = Math.round(c.height * k); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
      data = new Uint8Array(await (await new Promise((yes) => t.toBlob(yes, 'image/jpeg', 0.88))).arrayBuffer());
    }
    app.progress(null, L(`${what === 'tif' ? 'GeoTIFF' : what.toUpperCase()} 파일을 만드는 중`, `Writing the ${what === 'tif' ? 'GeoTIFF' : what.toUpperCase()} file`), { title: L('파일 내보내기', 'Writing a file') });
    const r = await land('export', args, data);
    app.progress(1, '');
    await app.save(app.file(what === 'png16' ? 'height.png' : what), r.bytes);
  } catch (e) { app.progress(1, ''); app.fail(e); }
}
export function csv(app) {
  const c = app.section;
  if (!c) { say(L('단면이 없습니다.', 'There is no section.'), true); return; }
  const rows = c.way.map(([lon, lat], i) => [c.data[i * 2].toFixed(1), c.data[i * 2 + 1].toFixed(1), lat.toFixed(6), lon.toFixed(6)].join());
  app.save(app.file(`${lang() === 'ko' ? '단면' : 'section'}.csv`), `\ufeff${[L('거리(m),높이(m),위도,경도', 'distance_m,height_m,latitude,longitude'), ...rows].join('\r\n')}`, 'text/csv');
}
