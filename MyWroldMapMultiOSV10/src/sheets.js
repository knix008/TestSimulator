// Paper: the map at a true scale with its frame, scale, north and sun; the 3D picture; the section; the globe.
// The sheets are drawings in millimetres, handed to the print window.
import { L, lang, nameOf, num, height, area, spot, wind } from './i18n.js';
import { esc, form, say } from './ui.js';
import { round, unitFor, gridOf } from './measure.js';
import { sectionSvg } from './studies.js';
import { hhmm, nameOfZone } from './time.js';

const PAPER = { A4: [297, 210], A3: [420, 297] };
const SCALES = [1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 75000, 100000, 150000, 200000, 250000, 300000, 400000, 500000, 750000, 1000000, 2000000, 5000000];
const FONT = "font-family=\"'Segoe UI','Malgun Gothic',sans-serif\"";
const text = (x, y, size, t, more = '') => `<text x="${x}" y="${y}" font-size="${size}" ${more}>${esc(t)}</text>`;
/** The room for the map on a sheet: between the frame and the strip of facts at the bottom. */
const room = ([w, h]) => [w - 20, h - 50];
export function fitting(region, paper) { const [w, h] = room(paper); return SCALES.find((s) => region.w / s * 1000 <= w && region.h / s * 1000 <= h) ?? SCALES.at(-1); }

function foot(app, [w, h], name, right, { place, maps } = {}) {
  const d = app.doc; const y = h - 32;
  const by = maps ?? [app.source(d.map), app.source(d.height), ...d.overlays.map((o) => app.source(o))].filter(Boolean);
  const sun = `${d.date} ${hhmm(d.minutes)} ${nameOfZone(app.zone(), app.now())} · ${L('태양 고도', 'Sun')} ${num(app.sun.altitude, 1)}° · ${L('방위', 'from')} ${wind(app.sun.azimuth)} ${num(app.sun.azimuth, 1)}°`;
  // The makers of the maps, in lines that end before the scale.
  const makers = ['']; for (const t of new Set(by.map((s) => s.by).filter(Boolean))) for (const word of `${t} ·`.split(' ')) { if (makers.at(-1).length + word.length > (w - 110) * 0.95) makers.push(''); makers.push(`${makers.pop()} ${word}`.trim()); }
  makers.push(makers.pop().replace(/ ·$/, ''));
  return `<rect x="8" y="8" width="${w - 16}" height="${h - 16}" fill="none" stroke="#222" stroke-width=".5"/><line x1="8" x2="${w - 8}" y1="${y}" y2="${y}" stroke="#222" stroke-width=".35"/>${text(13, y + 7, 5, d.name, 'font-weight="700"')}${text(13, y + 11.2, 2.6, place ?? `${name} · ${spot(d.region.lon, d.region.lat, 4)} · ${num(d.region.w / 1000, 1)} × ${num(d.region.h / 1000, 1)} km`, 'fill="#444"')}${text(13, y + 14.8, 2.6, sun, 'fill="#444"')}${makers.slice(0, 2).map((t, i) => text(13, y + 18.4 + i * 2.8, 2, t, 'fill="#666"')).join('')}${right}`;
}
const sheet = ([w, h], inside) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}mm" height="${h}mm" ${FONT}><rect width="${w}" height="${h}" fill="#fff"/>${inside}</svg>`;
const jpeg = (c, q) => c.toDataURL('image/jpeg', q);

/** The map with its shading, cut to what the paper holds, at `scale`. */
function mapSheet(app, paper, scale, q) {
  const { region } = app.doc; const [rw, rh] = room(paper); const mm = (m) => m / scale * 1000;
  const [w, h] = [Math.min(rw, mm(region.w)), Math.min(rh, mm(region.h))]; const [x, y] = [10 + (rw - w) / 2, 10 + (rh - h) / 2];
  const cloth = app.scene.cloth; const share = [w / mm(region.w), h / mm(region.h)];
  const c = document.createElement('canvas'); const most = 2200; const k = Math.min(1.5, most / Math.max(cloth.width * share[0], cloth.height * share[1]));
  c.width = Math.round(cloth.width * share[0] * k); c.height = Math.round(cloth.height * share[1] * k);
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  const draw = (i) => g.drawImage(i, i.width * (1 - share[0]) / 2, i.height * (1 - share[1]) / 2, i.width * share[0], i.height * share[1], 0, 0, c.width, c.height);
  draw(cloth);
  if (app.doc.look.shadows && app.sun.altitude > 0) { g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.8; draw(app.scene.relief(1024)); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; }
  const at = (p) => { const [a, b] = app.xy(p); return [x + w / 2 + mm(a), y + h / 2 - mm(b)]; };
  const f = (v) => v.toFixed(2);
  let over = '';
  if (app.flat.contours) { const { head, data, step } = app.flat.contours; let n = 0; const d = ['', '']; for (const [level, m] of head) { const bold = Math.abs(level / (step * 5) % 1) < 1e-6 ? 1 : 0; for (let i = 0; i < m; i++) d[bold] += `${i ? 'L' : 'M'}${f(x + w / 2 + mm(data[(n + i) * 2]))} ${f(y + h / 2 - mm(data[(n + i) * 2 + 1]))}`; n += m; } const size = d[0].length + d[1].length; if (size < 900000) over += `<path d="${d[0]}" fill="none" stroke="#8c501e" stroke-width=".09" opacity=".7"/><path d="${d[1]}" fill="none" stroke="#7e4214" stroke-width=".2" opacity=".85"/>`; }
  // The grid: lines of round distances from the south-west corner, with numbers along the frame.
  const [, big] = gridOf(96 / 25.4 * 1000 / scale); const [unit, word] = unitFor(big); const [zx, zy] = [x + w / 2 - mm(region.w / 2), y + h / 2 + mm(region.h / 2)];
  for (let i = 0; zx + mm(i * big) < x + w + 0.01; i++) { const u = zx + mm(i * big); if (u < x - 0.01) continue; over += `<line x1="${f(u)}" x2="${f(u)}" y1="${y}" y2="${f(y + h)}" stroke="#1b3f78" stroke-width=".1" opacity=".55"/>${text(f(u + 0.6), f(y + h + 2.6), 2, `${num(i * big / unit, i * big % unit ? 1 : 0)}${i ? '' : ` ${word}`}`, 'fill="#333"')}`; }
  for (let i = 1; zy - mm(i * big) > y - 0.01; i++) { const v = zy - mm(i * big); if (v > y + h) continue; over += `<line y1="${f(v)}" y2="${f(v)}" x1="${x}" x2="${f(x + w)}" stroke="#1b3f78" stroke-width=".1" opacity=".55"/>${text(f(x + 0.5), f(v - 0.5), 2, num(i * big / unit, i * big % unit ? 1 : 0), 'fill="#14306a" stroke="#fff" stroke-width=".5" paint-order="stroke"')}`; }
  for (const s of [...app.doc.ways.map((v) => ({ ...v, way: true })), ...app.doc.shapes]) { const p = s.points.map(at); if (p.length > 1) over += `<path d="${p.map((v, i) => `${i ? 'L' : 'M'}${f(v[0])} ${f(v[1])}`).join('')}${s.kind === 'area' ? 'Z' : ''}" fill="${s.kind === 'area' ? s.color : 'none'}" fill-opacity=".18" stroke="${s.color}" stroke-width=".7" stroke-linejoin="round"/>`; if (!s.way) over += text(f(p.at(-1)[0] + 1), f(p.at(-1)[1] - 1), 2.6, `${s.name} ${app.textFor(s)}`, `fill="${s.color}" font-weight="600" stroke="#fff" stroke-width=".7" paint-order="stroke"`); }
  for (const m of app.doc.marks) { const [a, b] = at([m.lon, m.lat]); over += `<path d="M${f(a)} ${f(b)}l-1.7 -3a2 2 0 1 1 3.4 0z" fill="${m.color}" stroke="#fff" stroke-width=".25"/>${text(f(a), f(b - 6), 2.8, m.name, 'text-anchor="middle" font-weight="600" stroke="#fff" stroke-width=".7" paint-order="stroke"')}`; }
  // The bar of the scale: a round length that fits 60 mm.
  const size = [round(scale * 0.03), round(scale * 0.05)].reverse().find((v) => mm(v) <= 62) ?? round(scale * 0.02); const [su, sn] = unitFor(size); const bw = mm(size); const [W, H] = paper; const bx = W - 30 - bw; const by = H - 18;
  const right = `${text(bx + bw / 2, by - 6, 4, `${L('축척', 'Scale')} 1:${scale.toLocaleString('en')}`, 'text-anchor="middle" font-weight="700"')}<rect x="${f(bx)}" y="${by - 3}" width="${f(bw)}" height="2" fill="#fff" stroke="#222" stroke-width=".25"/><rect x="${f(bx)}" y="${by - 3}" width="${f(bw / 4)}" height="2"/><rect x="${f(bx + bw / 2)}" y="${by - 3}" width="${f(bw / 4)}" height="2"/>${[0, 0.5, 1].map((t) => text(f(bx + bw * t), by + 2.4, 2.4, `${num(size * t / su, size * t % su ? 1 : 0)}${t === 1 ? ` ${sn}` : ''}`, 'text-anchor="middle"')).join('')}<g transform="translate(${W - 18} ${H - 20})"><circle r="6" fill="none" stroke="#222" stroke-width=".3"/><path d="M0 -5 1.6 3 0 1.800-1.600 3z" fill="#c9302c"/>${text(0, -6.8, 3, 'N', 'text-anchor="middle" font-weight="700"')}</g>`;
  const clip = `<clipPath id="room"><rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}"/></clipPath>`;
  const cut = share[0] < 0.999 || share[1] < 0.999;
  return [sheet(paper, `${clip}<image href="${jpeg(c, q)}" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" preserveAspectRatio="none"/><g clip-path="url(#room)">${over.replace(/<text[^>]*fill="#333"[^>]*>.*?<\/text>/g, '')}</g>${(over.match(/<text[^>]*fill="#333"[^>]*>.*?<\/text>/g) ?? []).join('')}<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="none" stroke="#222" stroke-width=".4"/>${foot(app, paper, L('지도', 'Map'), right)}`), cut];
}
async function viewSheet(app, paper, q) {
  const [w, h] = room(paper); const c = await app.v3.picture(2000, true); const k = Math.min(w / c.width, h / c.height); const [iw, ih] = [c.width * k, c.height * k];
  const l = app.scene.land; const facts = [`${L('가장 높은 곳', 'Highest')} ${height(l.max)}`, `${L('가장 낮은 곳', 'Lowest')} ${height(l.min)}`, `${L('넓이', 'Area')} ${area(l.w * l.h)}`, `${L('높이 배율', 'Heights')} × ${app.doc.look.up}`];
  return sheet(paper, `<image href="${jpeg(c, q)}" x="${10 + (w - iw) / 2}" y="${10 + (h - ih) / 2}" width="${iw}" height="${ih}"/>${foot(app, paper, L('3D 지형', '3D land'), facts.map((t, i) => text(paper[0] - 14, paper[1] - 26 + i * 4.4, 3, t, 'text-anchor="end"')).join(''))}`);
}
function cutSheet(app, paper) {
  const c = app.section; const [w, h] = room(paper); const k = 3.2; const s = c.sum;
  const style = `<style>.gridline{stroke:#ccd3dc;stroke-width:.6}.tick{stroke:#444;stroke-width:.8}.ground{fill:#c9b79a;opacity:.6}.curve{fill:none;stroke:#7a4b1e;stroke-width:1.6}.top{fill:#c9302c}.cut text{font-size:11px;fill:#333}</style>`;
  const body = sectionSvg(c.data, s, { w: w * k, h: h * 0.72 * k, print: true }).replace('<svg ', `<svg class="cut" x="10" y="14" width="${w}" height="${h * 0.72}" `);
  const line = [[L('길이', 'Length'), `${num(s.length / 1000, 2)} km`], [L('오르막', 'Up'), height(s.up)], [L('내리막', 'Down'), height(s.down)], [L('가장 높은 곳', 'Highest'), height(s.high[0])], [L('가장 낮은 곳', 'Lowest'), height(s.low[0])], [L('가장 가파른 곳', 'Steepest'), `${num(s.steep, 1)}°`]];
  return sheet(paper, `${style}${body}${line.map(([a, b], i) => text(16 + (i % 3) * 84, 14 + h * 0.72 + 12 + Math.floor(i / 3) * 7, 4, `${a}  ${b}`)).join('')}${foot(app, paper, L('단면', 'Section'), '')}`);
}

/** The globe, or the flat map, as it is on the screen: on a white ground. */
function worldSheet(app, paper, q) {
  const flat = app.view === 'map'; const c = (flat ? app.flat : app.globe).picture(); const [w, h] = room(paper); const k = Math.min(w / c.width, h / c.height); const [iw, ih] = [c.width * k, c.height * k];
  const at = flat ? app.flat : app.globe.camera; const n = app.country;
  const facts = n ? [nameOf(n), n.capital ? `${L('수도', 'Capital')} ${nameOf(n.capital)}` : '', `${L('넓이', 'Area')} ${area(n.area)}`].filter(Boolean) : [];
  const name = flat ? L('세계 지도', 'World map') : L('지구본', 'Globe');
  return [name, sheet(paper, `<image href="${jpeg(c, q)}" x="${10 + (w - iw) / 2}" y="${10 + (h - ih) / 2}" width="${iw}" height="${ih}"/>${foot(app, paper, name, facts.map((t, i) => text(paper[0] - 14, paper[1] - 25 + i * 4.8, 3.2, t, 'text-anchor="end"')).join(''), { place: `${name} · ${spot(at.lon, at.lat, 2)}`, maps: [app.source(app.doc.map)] })}`)];
}

export async function pagesFor(app, v) {
  const long = PAPER[v.paper]; const tall = [...long].reverse();
  // The map turns the paper the way that shows it larger. All sheets lie the same way: a printer takes one size.
  const paper = v.turn === 'tall' || (v.turn === 'auto' && v.map && fitting(app.doc.region, tall) < fitting(app.doc.region, long)) ? tall : long;
  const scale = Number(v.scale) || fitting(app.doc.region, paper);
  // The store of the browser holds about five million letters: pictures give way until all fits.
  for (const q of [0.86, 0.72, 0.55, 0.4]) {
    const pages = []; let cut = false;
    if (v.world) { const [name, svg] = worldSheet(app, paper, q); pages.push({ name, svg }); }
    if (v.map) { const [svg, c] = mapSheet(app, paper, scale, q); cut = c; pages.push({ name: `${L('지도', 'Map')} 1:${scale.toLocaleString('en')}`, svg }); }
    if (v.view) pages.push({ name: L('3D 지형', '3D land'), svg: await viewSheet(app, paper, q) });
    if (v.cut && app.section) pages.push({ name: L('단면', 'Section'), svg: cutSheet(app, paper) });
    if (pages.reduce((a, p) => a + p.svg.length, 0) < 4300000 || q === 0.4) return { pages, cut };
  }
  return { pages: [], cut: false };
}
export async function printView(app) {
  // The globe and the world map print at any time, the area once it stands in 3D.
  const land = app.doc.picked && !app.stale && app.scene?.cloth; const wide = app.view === 'globe' || app.view === 'map';
  if (!land && !wide) { say(L('3D 지형이 완성된 뒤에 인쇄할 수 있습니다.', 'Printing is possible once the land is ready.'), true); return; }
  const v = await form({ id: 'paper', icon: 'print', title: L('무엇을 인쇄할까요?', 'What to print?'), width: 480, ok: L('미리보기', 'Preview'), note: L('프린터, 여백, 페이지 설정은 다음 창에서 고릅니다.', 'Printer, margins and page setup follow in the next window.'), fields: [
    ...(wide ? [{ k: 'world', label: app.view === 'map' ? L('지금 보이는 지도', 'The map as it is seen') : L('지금 보이는 지구본', 'The globe as it is seen'), type: 'check', value: true }] : []), ...(land ? [{ k: 'map', label: L('영역 지도', 'Map of the area'), type: 'check', value: !wide }, { k: 'view', label: L('3D 지형', '3D land'), type: 'check', value: !wide }] : []), ...(land && app.section ? [{ k: 'cut', label: L('단면', 'Section'), type: 'check', value: !wide }] : []),
    { k: 'paper', label: L('용지', 'Paper'), type: 'select', value: 'A4', options: [['A4', 'A4'], ['A3', 'A3']] }, { k: 'turn', label: L('방향', 'Orientation'), type: 'select', value: 'auto', options: [['auto', L('자동', 'Automatic')], ['long', L('가로', 'Landscape')], ['tall', L('세로', 'Portrait')]] },
    ...(land ? [{ k: 'scale', label: L('축척', 'Scale'), type: 'select', value: '', options: [['', L('용지에 맞는 축척', 'What fits the paper')], ...SCALES.map((s) => [s, `1:${s.toLocaleString('en')}`])] }] : []) ] });
  if (!v || !(v.world || v.map || v.view || v.cut)) return;
  const { pages, cut } = await pagesFor(app, v);
  try { localStorage.setItem('myworldmap.print', JSON.stringify({ title: app.doc.name, paper: v.paper, pages, language: lang(), theme: app.s.theme })); } catch { say(L('인쇄할 그림이 너무 큽니다. 영역을 줄여 보세요.', 'The pictures are too large to print. Try a smaller area.'), true); return; }
  if (cut) say(L('이 축척에서는 영역의 가운데만 용지에 들어갑니다.', 'At this scale only the middle of the area fits the paper.'));
  app.extra('print');
}
