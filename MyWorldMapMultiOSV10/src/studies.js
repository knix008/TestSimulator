// Below the views: the sun of the day, sections, what was measured, and what happened.
import { L, num, length, height, area, volume, wind, unitNow } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button } from './ui.js';
import { clock, hhmm, minutesOf, nameOfZone, zones } from './time.js';
import { rampCss } from './gl.js';
import { KINDS } from './panels.js';

const hours = (ms) => { const m = Math.round(ms / 60000); return L(`${Math.floor(m / 60)}시간 ${m % 60}분`, `${Math.floor(m / 60)} h ${m % 60} min`); };
/** The four turns of the year, north of the equator: date, icon, names. */
export const SEASONS = [['03-20', 'spring', '춘분', 'March equinox'], ['06-21', 'sun', '하지', 'June solstice'], ['09-22', 'autumn', '추분', 'September equinox'], ['12-21', 'winter', '동지', 'December solstice']];

// ───────────── the sun

// Drawn as wide as there is room, so that its words keep their size.
let CW = 720; const [CH, CX, CY] = [170, 40, 10];
const roomFor = () => { const w = $('#lower')?.clientWidth || 1100; return Math.max(240, Math.round(w > 980 ? w - 756 : w > 600 ? w - 346 : w - 40)); };
const sx = (m) => CX + (CW - CX - 12) * m / 1440;
/** Heights of the sun from −20° up; the night has little to tell. */
const sy = (a) => CY + (CH - CY - 24) * (1 - (Math.max(-20, a) + 20) / 110);
export function sunPanel(app) {
  CW = roomFor();
  const { doc, day: d } = app;
  const z = app.zone();
  const c = d.curve;
  const at = (i) => `${sx(i * 10).toFixed(1)},${sy(c[i * 2 + 1]).toFixed(1)}`;
  const path = Array.from({ length: 145 }, (_, i) => at(i)).join(' ');
  const band = (from, to, cls) => (from === null || to === null || to <= from ? '' : `<rect class="${cls}" x="${sx(from)}" y="${CY}" width="${sx(to) - sx(from)}" height="${CH - CY - 24}"/>`);
  const m = (t) => (t === null ? null : minutesOf(z, t));
  const [rise, set] = [m(d.rise), m(d.set)];
  const up = rise === null || set === null ? '' : rise < set ? band(rise, set, 'lightday') : band(0, set, 'lightday') + band(rise, 1440, 'lightday');
  const fact = (g, k, v) => `<div>${icon(g)}<span>${k}</span><b>${v}</b></div>`;
  const pair = (p) => `${clock(z, p[0])} – ${clock(z, p[1])}`;
  return `<div class="sunny"><div class="sun-set">
      <label class="field">${icon('calendar')}<span>${L('날짜', 'Date')}</span><input type="date" data-sun="date" value="${doc.date}" aria-label="${L('날짜', 'Date')}"></label>
      <div class="field">${icon('clock')}<span>${L('시각', 'Time')}</span><span class="pair"><input type="time" data-sun="time" value="${hhmm(doc.minutes)}" aria-label="${L('시각', 'Time')}">${button('sun-play', app.playing ? 'pause' : 'play', app.playing ? L('멈추기', 'Stop') : L('하루 돌려 보기', 'Play the day'), { text: false })}${button('sun-now', 'today', L('지금으로', 'Now'), { text: false })}</span></div>
      <label class="field">${icon('globe')}<span>${L('시간대', 'Time zone')}</span><select data-sun="zone" aria-label="${L('시간대', 'Time zone')}"><option value="">${esc(L(`자동: ${nameOfZone(app.autoZone, app.now())}`, `Automatic: ${nameOfZone(app.autoZone, app.now())}`))}</option>${zones().map((v) => `<option ${v === doc.zone ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <div class="seasons">${SEASONS.map(([v, g, ko, en]) => button(`season-${v}`, g, L(ko, en), { on: doc.date.endsWith(v), tip: `${L(ko, en)} (${v})` })).join('')}</div></div>
    <figure class="sun-path"><svg viewBox="0 0 ${CW} ${CH}" role="img" aria-label="${L('하루 동안의 태양 고도', 'Height of the sun through the day')}" data-curve>${band(0, 1440, 'night')}${m(d.civil[0]) !== null && m(d.civil[1]) > m(d.civil[0]) ? band(m(d.civil[0]), m(d.civil[1]), 'dawn') : ''}${up}${[0, 30, 60, 90].map((a) => `<line class="${a ? 'gridline' : 'horizon'}" x1="${CX}" x2="${CW - 12}" y1="${sy(a)}" y2="${sy(a)}"/><text x="${CX - 6}" y="${sy(a) + 4}" text-anchor="end">${a}°</text>`).join('')}${Array.from({ length: 9 }, (_, i) => i * 3).filter((h) => CW > 420 || h % 6 === 0).map((h) => `<text x="${sx(h * 60)}" y="${CH - 8}" text-anchor="middle">${String(h).padStart(2, '0')}</text>`).join('')}<polyline class="curve" points="${path}"/><g data-sunmark></g></svg><input type="range" data-sun="slide" min="0" max="1439" step="1" value="${Math.round(doc.minutes)}" aria-label="${L('시각', 'Time')}"></figure>
    <div class="sun-facts">${fact('height', L('태양 고도', 'Height of the sun'), '<i data-alt></i>')}${fact('compass', L('방위', 'Direction'), '<i data-azi></i>')}${fact('sunrise', L('해돋이', 'Sunrise'), clock(z, d.rise))}${fact('sunset', L('해넘이', 'Sunset'), clock(z, d.set))}${fact('sun', L('남중', 'Highest'), `${clock(z, d.noon)} · ${num(d.high, 1)}°`)}${fact('hours', L('낮 길이', 'Daylight'), hours(d.light))}${fact('haze', L('시민 박명', 'Civil twilight'), pair(d.civil))}${fact('moon', L('천문 박명', 'Astronomical'), pair(d.astronomical))}</div>
    <div class="sun-map">${button('hours', 'hours', L('햇빛 시간 지도', 'Map of sun hours'), { on: doc.look.mode === 'heat', tip: L('이날 하루 동안 해가 드는 시간을 지형에 칠합니다', 'Colours the land by how long the sun shines on it this day') })}${app.heat && doc.look.mode === 'heat' ? `<span class="ramp" style="background:${rampCss(2)}"></span><small>0 – ${num(app.heat.most, 1)} ${L('시간', 'h')} · ${L('평균', 'mean')} ${num(app.heat.mean, 1)} · ${num(app.heat.meanEnergy / 1000, 2)} kWh/m²</small>` : `<small>${L('지형과 건물의 그늘까지 셉니다.', 'Shade of the land and of buildings counts.')}</small>`}</div></div>`;
}
/** Only what changes with the hour: called while the slider is held. */
export function sunNow(app) {
  const g = $('#lower [data-sunmark]'); if (!g) return;
  const { sun: s, doc } = app;
  const [x, y] = [sx(doc.minutes), sy(s.altitude)];
  g.innerHTML = `<line class="now" x1="${x}" x2="${x}" y1="${CY}" y2="${CH - 24}"/><circle class="${s.altitude > -0.3 ? 'sun' : 'down'}" cx="${x}" cy="${y}" r="7"/>`;
  $('[data-alt]').textContent = `${num(s.altitude, 1)}°`;
  $('[data-azi]').textContent = `${wind(s.azimuth)} ${num(s.azimuth, 1)}°`;
  const [r, t] = [$('[data-sun=slide]'), $('[data-sun=time]')];
  if (document.activeElement !== r) r.value = Math.round(doc.minutes);
  if (document.activeElement !== t) t.value = hhmm(doc.minutes);
}

// ───────────── sections

let PW = 1000; const [PH, PX, PY] = [172, 62, 14];
const nice = (least) => { const p = 10 ** Math.floor(Math.log10(least)); return [1, 2, 5, 10].map((k) => k * p).find((v) => v >= least * 0.999); };
const foot = () => (unitNow() === 'ft' ? 0.3048 : 1);
/** A section as a drawing. `points`: distance and height in turn. */
export function sectionSvg(data, sum, { w = PW, h = PH, print = false } = {}) {
  const u = foot(); const far = sum.length; let [lo, hi] = [sum.low[0], sum.high[0]];
  if (hi - lo < 10) { const c = (hi + lo) / 2; lo = c - 5; hi = c + 5; }
  const step = nice((hi - lo) / u / (print ? 6 : 4)) * u; lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const bottom = h - 24; const X = (d) => PX + (w - PX - 16) * d / far; const Y = (z) => PY + (bottom - PY) * (1 - (z - lo) / (hi - lo));
  const big = far / u > (u === 1 ? 2000 : 5280) ? (u === 1 ? 1000 : 5280 * u) : u; const along = nice(far / big / 8) * big;
  let line = ''; for (let i = 0; i < data.length; i += 2) line += `${i ? 'L' : 'M'}${X(data[i]).toFixed(1)} ${Y(data[i + 1]).toFixed(1)}`;
  let marks = '';
  for (let z = lo; z <= hi + 1e-6; z += step) marks += `<line class="gridline" x1="${PX}" x2="${w - 16}" y1="${Y(z).toFixed(1)}" y2="${Y(z).toFixed(1)}"/><text x="${PX - 6}" y="${(Y(z) + 4).toFixed(1)}" text-anchor="end">${num(z / u)}${z + step > hi + 1e-6 ? (u === 1 ? ' m' : ' ft') : ''}</text>`;
  for (let d = 0; d <= far + 1e-6; d += along) marks += `<line class="tick" x1="${X(d)}" x2="${X(d)}" y1="${bottom}" y2="${bottom + 4}"/><text x="${X(d)}" y="${h - 7}" text-anchor="middle">${num(d / big, along / big < 1 ? 1 : 0)}${d + along > far ? (u === 1 ? (big === 1000 ? ' km' : ' m') : big === u ? ' ft' : ' mi') : ''}</text>`;
  const sees = sum.sees ? '#2f8f4a' : '#d5342a';
  return `<svg viewBox="0 0 ${w} ${h}" ${print ? '' : 'data-section'} role="img" aria-label="${L('단면: 거리와 높이', 'Section: distance and height')}">${marks}<path class="ground" d="${line}L${X(far)} ${bottom}L${X(0)} ${bottom}Z"/><path class="curve" d="${line}"/><line stroke="${sees}" stroke-width="1.5" stroke-dasharray="5 4" x1="${X(0)}" y1="${Y(sum.start)}" x2="${X(far)}" y2="${Y(sum.end)}"/><circle class="top" cx="${X(sum.high[1])}" cy="${Y(sum.high[0])}" r="4"/><g data-cross></g></svg>`;
}
export function sectionPanel(app) {
  const c = app.section;
  if (!c) return `<div class="nothing">${icon('profile')}<p>${L('‘단면’ 도구로 지도나 3D에 선을 그으면 높이 변화가 여기에 나옵니다. 열어 둔 경로 파일을 골라도 됩니다.', 'Draw a line on the map or in 3D with the Section tool and its heights appear here. A track you opened works too.')}</p>${button('tool-cut', 'profile', L('단면 그리기', 'Draw a section'), { cls: 'primary' })}</div>`;
  const s = c.sum;
  PW = Math.max(300, ($('#lower')?.clientWidth || 1000) - 40);
  const f = (g, k, v) => `<span>${icon(g)}${k} <b>${v}</b></span>`;
  return `<div class="cutting"><div class="sums">${f('length', L('길이', 'Length'), length(s.length))}${f('sunrise', L('오르막', 'Up'), height(s.up))}${f('sunset', L('내리막', 'Down'), height(s.down))}${f('slope', L('가장 가파른 곳', 'Steepest'), `${num(s.steep, 1)}°`)}${f('compass', L('방향', 'Bearing'), `${wind(s.bearing)} ${num(s.bearing)}°`)}${f('viewshed', L('양 끝이 서로', 'The ends'), s.sees ? L('보입니다', 'see each other') : L('가려집니다', 'are hidden'))}<span class="grow"></span><output data-read></output>${button('csv', 'export', L('CSV 저장', 'Save as CSV'), { text: false })}</div>${sectionSvg(c.data, s)}</div>`;
}
/** Under the mouse: how far along and how high, on the graph, on the map and in 3D. */
export function readSection(app, e) {
  const svg = e.target.closest?.('[data-section]'); const c = app.section;
  if (!svg || !c) { if (app.cross) { app.cross = null; app.crossed(null); const g = $('[data-cross]'); if (g) g.innerHTML = ''; } return; }
  const r = svg.getBoundingClientRect(); const k = Math.min(r.width / PW, r.height / PH); const x = (e.clientX - r.left - (r.width - PW * k) / 2) / k;
  const n = c.data.length / 2; const t = Math.min(1, Math.max(0, (x - PX) / (PW - PX - 16))); let i = 0; while (i < n - 1 && c.data[i * 2] < t * c.sum.length) i++;
  const [d, z] = [c.data[i * 2], c.data[i * 2 + 1]]; const u = PX + (PW - PX - 16) * d / c.sum.length;
  $('[data-cross]', svg).innerHTML = `<line class="now" x1="${u}" x2="${u}" y1="${PY}" y2="${PH - 24}"/>`;
  $('[data-read]').textContent = `${length(d)} · ${height(z)}`;
  app.cross = c.way[i]; app.crossed(c.way[i]);
}

// ───────────── what was measured, and what happened

export function measurePanel(app) {
  const l = [...app.doc.shapes, ...app.doc.ways.map((w) => ({ ...w, kind: 'line', way: true }))];
  if (!l.length) return `<div class="nothing">${icon('measure')}<p>${L('거리, 면적, 단면, 보이는 범위를 재면 여기에 모입니다.', 'Distances, areas, sections and views you measure gather here.')}</p>${button('tool-line', 'measure', L('거리 재기', 'Measure a distance'), { cls: 'primary' })}</div>`;
  const cell = (v) => `<td class="n">${v}</td>`;
  return `<table><thead><tr><th>${L('이름', 'Name')}</th><th>${L('종류', 'Kind')}</th>${[L('길이·둘레', 'Length'), L('땅 위 길이', 'On the ground'), L('면적', 'Area'), L('땅 위 면적', 'Surface'), L('가장 높은 곳', 'Highest'), L('가장 낮은 곳', 'Lowest'), L('깎는 양', 'Cut'), L('채우는 양', 'Fill')].map((t) => `<th class="n">${t}</th>`).join('')}</tr></thead><tbody>${l.map((m) => {
    const r = app.results[m.id] ?? {}; const [g, ko, en] = m.way ? ['route', '경로', 'Track'] : KINDS[m.kind]; const v = (x, f) => (x === undefined || x === null ? '–' : f(x));
    return `<tr data-act="pick-${m.way ? 'way' : 'shape'}-${m.id}" class="${app.sel?.id === m.id ? 'on' : ''}"><td><span class="cell">${icon(g)}${esc(m.name)}</span></td><td>${L(ko, en)}</td>${cell(v(r.length ?? r.round, length))}${cell(v(r.length === undefined ? undefined : r.surface, length))}${cell(v(r.area, area))}${cell(v(r.area === undefined ? undefined : r.surface, area))}${cell(v(Array.isArray(r.high) ? r.high[0] : r.high, height))}${cell(v(Array.isArray(r.low) ? r.low[0] : r.low, height))}${cell(v(r.cut, volume))}${cell(v(r.fill, volume))}</tr>`;
  }).join('')}</tbody></table>`;
}
export function logPanel(app) {
  return app.log.length ? `<div class="log">${app.log.map((l) => `<p class="${l.kind}"><time>${l.time}</time>${icon({ error: 'clash', warning: 'problems', info: 'info', good: 'check' }[l.kind])}<span>${esc(l.text)}</span></p>`).join('')}</div>` : `<div class="nothing">${icon('log')}<p>${L('지도를 받고 만드는 동안 생긴 일이 여기에 적힙니다.', 'What happens while maps are fetched and built is written here.')}</p></div>`;
}
