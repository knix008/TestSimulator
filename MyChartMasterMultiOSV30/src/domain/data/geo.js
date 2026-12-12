// 3D Maps for the data editor: the world's countries (Natural Earth 1:110m, public domain, via world-atlas), places
// found by country name (English or Korean) or by latitude / longitude columns, and a globe drawn in an orthographic
// projection — columns standing on the surface, bubbles, or countries filled by value — turned by dragging or
// played as a tour through time. Pure: the window draws the shapes this returns on a canvas.
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json' with { type: 'json' };
import { cellText, parseNumber } from './table.js';

let cache = null;
/** The countries: [{ name, rings: [[[lon, lat] …] …], center: [lon, lat] }]. */
export function countries() {
  if (cache) return cache;
  const fc = feature(world, world.objects.countries);
  cache = fc.features.map((f) => {
    const polys = f.geometry?.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry?.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    const rings = polys.map((p) => p[0]);
    // The centre of the largest ring (by area), averaged on the sphere.
    const area = (ring) => Math.abs(ring.reduce((s, [x, y], i) => { const [x2, y2] = ring[(i + 1) % ring.length]; return s + x * y2 - x2 * y; }, 0) / 2);
    const big = rings.reduce((a, b) => (area(b) > area(a ?? []) ? b : a), null) ?? [];
    let sx = 0; let sy = 0; let sz = 0;
    for (const [lon, lat] of big) { const l = (lon * Math.PI) / 180; const p = (lat * Math.PI) / 180; sx += Math.cos(p) * Math.cos(l); sy += Math.cos(p) * Math.sin(l); sz += Math.sin(p); }
    const center = big.length ? [(Math.atan2(sy, sx) * 180) / Math.PI, (Math.atan2(sz, Math.hypot(sx, sy)) * 180) / Math.PI] : [0, 0];
    return { name: f.properties?.name ?? '', rings, center };
  });
  return cache;
}

/** Korean names of countries (and common other spellings) → the names in the map data. */
const ALIASES = {
  '대한민국': 'South Korea', '한국': 'South Korea', 'korea': 'South Korea', 'republic of korea': 'South Korea', '북한': 'North Korea', '조선': 'North Korea', '일본': 'Japan', '중국': 'China', '대만': 'Taiwan', '몽골': 'Mongolia',
  '미국': 'United States of America', 'usa': 'United States of America', 'us': 'United States of America', 'united states': 'United States of America', '캐나다': 'Canada', '멕시코': 'Mexico', '브라질': 'Brazil',
  '아르헨티나': 'Argentina', '칠레': 'Chile', '페루': 'Peru', '콜롬비아': 'Colombia', '베네수엘라': 'Venezuela', '영국': 'United Kingdom', 'uk': 'United Kingdom', '프랑스': 'France', '독일': 'Germany', '이탈리아': 'Italy',
  '스페인': 'Spain', '포르투갈': 'Portugal', '네덜란드': 'Netherlands', '벨기에': 'Belgium', '스위스': 'Switzerland', '오스트리아': 'Austria', '스웨덴': 'Sweden', '노르웨이': 'Norway', '덴마크': 'Denmark', '핀란드': 'Finland',
  '아일랜드': 'Ireland', '폴란드': 'Poland', '체코': 'Czechia', '헝가리': 'Hungary', '그리스': 'Greece', '튀르키예': 'Turkey', '터키': 'Turkey', '러시아': 'Russia', '우크라이나': 'Ukraine', '인도': 'India', '파키스탄': 'Pakistan',
  '방글라데시': 'Bangladesh', '인도네시아': 'Indonesia', '말레이시아': 'Malaysia', '태국': 'Thailand', '베트남': 'Vietnam', '필리핀': 'Philippines', '싱가포르': 'Singapore', '호주': 'Australia', '오스트레일리아': 'Australia',
  '뉴질랜드': 'New Zealand', '이집트': 'Egypt', '남아프리카공화국': 'South Africa', '남아공': 'South Africa', '나이지리아': 'Nigeria', '케냐': 'Kenya', '에티오피아': 'Ethiopia', '모로코': 'Morocco', '알제리': 'Algeria',
  '사우디아라비아': 'Saudi Arabia', '아랍에미리트': 'United Arab Emirates', 'uae': 'United Arab Emirates', '이란': 'Iran', '이라크': 'Iraq', '이스라엘': 'Israel', '카자흐스탄': 'Kazakhstan', '우즈베키스탄': 'Uzbekistan',
  '루마니아': 'Romania', '불가리아': 'Bulgaria', '세르비아': 'Serbia', '크로아티아': 'Croatia', '쿠바': 'Cuba', '아이슬란드': 'Iceland', '그린란드': 'Greenland', '미얀마': 'Myanmar', '캄보디아': 'Cambodia', '라오스': 'Laos', '네팔': 'Nepal', '스리랑카': 'Sri Lanka',
};
/** A place's name → its country ({ name, center }), or null. */
export function findCountry(name) {
  const k = String(name ?? '').trim().toLowerCase();
  if (!k) return null;
  const alias = ALIASES[k] ?? ALIASES[String(name).trim()];
  const list = countries();
  const want = (alias ?? k).toLowerCase();
  return list.find((c) => c.name.toLowerCase() === want) ?? list.find((c) => c.name.toLowerCase().startsWith(want)) ?? null;
}

/**
 * The points of a data range: `loc` the column of place names (or null), `lat` / `lon` columns (or null), `value` and
 * `time` / `category` columns (optional). Returns { points: [{ lon, lat, value, label, time, category, country }], missing: [labels] }.
 */
export function mapPoints(cells, box, { loc = null, lat = null, lon = null, value = null, time = null, category = null }) {
  const points = []; const missing = [];
  for (let r = box.r0 + 1; r <= box.r1; r++) {
    const row = cells[r] ?? [];
    if (!row.some((v) => v != null && v !== '')) continue;
    const label = loc != null ? cellText(row[loc] ?? null) : `${row[lat]}, ${row[lon]}`;
    let p = null; let country = null;
    if (lat != null && lon != null) { const a = num(row[lat]); const o = num(row[lon]); if (a != null && o != null) p = [o, a]; }
    if (!p && loc != null) { const c = findCountry(row[loc]); if (c) { p = c.center; country = c.name; } }
    if (!p) { if (label) missing.push(label); continue; }
    points.push({ lon: p[0], lat: p[1], value: value != null ? num(row[value]) ?? 0 : 1, label, time: time != null ? row[time] : null, category: category != null ? cellText(row[category] ?? null) : '', country });
  }
  return { points, missing };
}
const num = (v) => (typeof v === 'number' ? v : parseNumber(String(v ?? '')));

// ───────────────────────── the globe

const RAD = Math.PI / 180;
/** Orthographic projection centred on (lon0, lat0): [x, y, visible] on a unit disc (y up). */
export function project(lon, lat, lon0, lat0) {
  const l = (lon - lon0) * RAD; const p = lat * RAD; const p0 = lat0 * RAD;
  const x = Math.cos(p) * Math.sin(l);
  const y = Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l);
  const cosc = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l);
  return [x, y, cosc];
}
/**
 * The drawing of the globe: { graticule: [paths], land: [{ name, paths, fill, closed }], marks: [{ kind, x, y, x2, y2, r, color, label }] }
 * in canvas pixels for a `size` × `size` view. `layer` 'column' | 'bubble' | 'region'; `points` from mapPoints.
 */
export function globeScene(points, { lon0 = 0, lat0 = 20, size = 480, layer = 'column', zoom = 1, colors = ['#2f6fdf', '#d9480f', '#2b8a3e', '#ae3ec9', '#c2255c', '#0c8599'], height = 0.35 } = {}) {
  const R = (size / 2 - 8) * zoom; const cx = size / 2; const cy = size / 2;
  const at = (lon, lat, lift = 0) => { const [x, y, v] = project(lon, lat, lon0, lat0); const k = R * (1 + lift); return { x: cx + x * k, y: cy - y * k, v }; };
  const pathOf = (coords) => {
    const out = []; let cur = [];
    for (const [lon, lat] of coords) { const p = at(lon, lat); if (p.v >= 0) cur.push([p.x, p.y]); else if (cur.length) { out.push(cur); cur = []; } }
    if (cur.length) out.push(cur);
    return out;
  };
  const graticule = [];
  for (let lon = -180; lon < 180; lon += 30) graticule.push(...pathOf(Array.from({ length: 37 }, (_, i) => [lon, -90 + i * 5])));
  for (let lat = -60; lat <= 60; lat += 30) graticule.push(...pathOf(Array.from({ length: 73 }, (_, i) => [-180 + i * 5, lat])));
  const values = points.map((p) => p.value);
  const max = Math.max(1e-9, ...values.map((v) => Math.abs(v)));
  const byCountry = new Map(points.filter((p) => p.country).map((p) => [p.country, p]));
  const ramp = (t) => { const a = [222, 235, 247]; const b = [8, 81, 156]; return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(',')})`; };
  const land = countries().map((c) => {
    const paths = []; let closed = true;
    for (const ring of c.rings) { const parts = pathOf(ring); if (parts.length !== 1 || parts[0].length !== ring.length) closed = false; paths.push(...parts); }
    const hit = layer === 'region' ? byCountry.get(c.name) : null;
    return { name: c.name, paths, closed, fill: hit ? ramp(Math.abs(hit.value) / max) : null };
  }).filter((c) => c.paths.length);
  const cats = [...new Set(points.map((p) => p.category))];
  const marks = [];
  for (const p of points) {
    const base = at(p.lon, p.lat);
    if (base.v < 0.02) continue;
    const color = colors[cats.indexOf(p.category) % colors.length];
    if (layer === 'column') { const top = at(p.lon, p.lat, (Math.abs(p.value) / max) * height); marks.push({ kind: 'column', x: base.x, y: base.y, x2: top.x, y2: top.y, color, label: p.label, value: p.value, depth: base.v }); }
    else if (layer === 'bubble') marks.push({ kind: 'bubble', x: base.x, y: base.y, r: 3 + Math.sqrt(Math.abs(p.value) / max) * size * 0.06, color, label: p.label, value: p.value, depth: base.v });
    else marks.push({ kind: 'dot', x: base.x, y: base.y, r: 2.5, color, label: p.label, value: p.value, depth: base.v });
  }
  marks.sort((a, b) => a.depth - b.depth);
  return { cx, cy, R, graticule, land, marks, categories: cats };
}
/** The time steps of the points (a tour plays them in order). */
export function timeSteps(points) {
  const keys = [...new Set(points.map((p) => p.time).filter((t) => t != null && t !== ''))];
  return keys.sort((a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true })));
}
/** The view that shows all points: the centre of their positions. */
export function centerOf(points) {
  if (!points.length) return { lon0: 0, lat0: 20 };
  let sx = 0; let sy = 0; let sz = 0;
  for (const p of points) { const l = p.lon * RAD; const a = p.lat * RAD; sx += Math.cos(a) * Math.cos(l); sy += Math.cos(a) * Math.sin(l); sz += Math.sin(a); }
  return { lon0: Math.atan2(sy, sx) / RAD, lat0: Math.atan2(sz, Math.hypot(sx, sy)) / RAD };
}
