// Working things out from the model: structure, energy, sun, soft light pictures, walking through.
import { ask } from './engine.js';
import { L, nameOf, problem } from './i18n.js';
import { areaUses } from './edit.js';
import { icon } from './icons.js';
import { esc, $, button, dialog, pickFile, say } from './ui.js';

const n = (v, d = 0) => v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const MONTHS = () => Array.from({ length: 12 }, (_, i) => L(`${i + 1}월`, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][i]));

/** One hue from light to dark for a share of 0…1, the warning colour above it. */
const heat = (r) => (r > 1 ? '#d2463c' : ['#cfe3fa', '#a6cbf3', '#78afeb', '#4a90df', '#2a72c4'][Math.min(4, Math.floor(r * 5))]);

/** A field that writes to the project. What the place gives stands in it, pale, until something is typed. */
const field = (app, k, label, plain, { step = 0.1, options } = {}) => {
  const v = app.state.info[k];
  return `<label class="field"><span>${label}</span>${options ? `<select data-energy="${k}">${options.map(([o, t]) => `<option value="${o}" ${String(v ?? plain) === String(o) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : `<input type="number" step="${step}" data-energy="${k}" value="${v ?? ''}" placeholder="${plain}">`}</label>`;
};
const places = (app) => `<label class="field"><span>${L('위치', 'Place')}</span><select data-energy="place">${app.lib.places.map((p) => `<option value="${p.id}" ${p.id === (app.state.info.place ?? 'seoul') ? 'selected' : ''}>${esc(nameOf(p))}</option>`).join('')}</select></label>`;
const facts = (head, rows) => `<div class="facts"><table><thead><tr>${head.map((h, i) => `<th class="${i ? 'n' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr${r.find ? ` data-find="${r.find}"` : ''}>${r.map((c, i) => `<td class="${i ? 'n' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
/** What to say where a result is not there yet, or no longer true. */
function state(app, part, none) {
  const p = app.review.parts[part];
  if (app.review.now.has(part)) return L('해석하고 있습니다…', 'Solving…');
  if (p?.error ?? p?.why) return problem(p.error ?? p.why);
  if (p?.old) return L('건물이 바뀌어 다시 해석해야 합니다.', 'The building has changed: solve it again.');
  return p || none === undefined ? '' : none;
}
const BY = { bend: ['휨', 'bending'], shear: ['전단', 'shear'], axial: ['축력', 'axial'], combined: ['축력과 휨', 'axial and bending'], buckle: ['좌굴', 'buckling'], punch: ['뚫림', 'punching'], ground: ['지반', 'ground'], lifts: ['들림', 'uplift'] };

export function analysisPanel(app) {
  const r = app.analysis;
  const b = ask('basis');
  const ground = [L('S1 암반', 'S1 rock'), L('S2 얕고 단단', 'S2 shallow, stiff'), L('S3 얕고 연약', 'S3 shallow, soft'), L('S4 깊고 단단', 'S4 deep, stiff'), L('S5 깊고 연약', 'S5 deep, soft')].map((t, i) => [i + 1, t]);
  const left = `<div class="inputs">${places(app)}${field(app, 'live', L('적재 하중(kN/m²)', 'Live load (kN/m²)'), b.live, { step: 0.5 })}${field(app, 'fc', L('콘크리트 fck(MPa)', 'Concrete fck (MPa)'), b.fc, { step: 3 })}${field(app, 'fy', L('철근 fy(MPa)', 'Bars fy (MPa)'), b.fy, { step: 100 })}${field(app, 'fs', L('강재 Fy(MPa)', 'Steel Fy (MPa)'), b.fs, { step: 10 })}${field(app, 'soil', L('지내력(kN/m²)', 'Ground bears (kN/m²)'), b.soil, { step: 50 })}${field(app, 'windSpeed', L('기본 풍속(m/s)', 'Wind speed (m/s)'), b.wind, { step: 1 })}${field(app, 'windOpen', L('주변', 'Around'), false, { options: [['false', L('시가지', 'Town')], ['true', L('트인 곳', 'Open country')]] })}${field(app, 'quakeS', L('지반 가속도(g)', 'Ground motion (g)'), b.quake, { step: 0.01 })}${field(app, 'quakeGround', L('지반 종류', 'Ground class'), 4, { options: ground })}${field(app, 'quakeR', L('반응 수정 계수', 'Response factor'), r ? n(r.r, 1) : 0, { step: 0.5 })}${field(app, 'importance', L('중요도 계수', 'Importance'), b.importance)}${field(app, 'snow', L('지상 적설(kN/m²)', 'Snow (kN/m²)'), b.snow)}</div>`;
  const over = r ? r.forces.filter((f) => f.ratio > 1.005).length : 0;
  const now = state(app, 'structure', L('기둥, 보, 가새, 트러스, 벽, 바닥, 기초를 하나의 입체 유한요소 모델로 풉니다. 고정·적재·적설·바람과 지진(응답 스펙트럼)을 모두 조합해 부재마다 강도와 처짐을 검토합니다.', 'Columns, beams, braces, trusses, walls, slabs and footings are solved as one finite element model in space. Dead, live, snow, wind and earthquake (response spectrum) are combined, and every member is checked for strength and sag.'));
  const head = `<div class="study"><button type="button" class="btn primary" data-act="solve">${icon('analysis')}<span>${L('해석하기', 'Solve')}</span></button>${button('combos', 'combos', L('하중 조합…', 'Load combinations…'))}${button('strengthen', 'autosize', L('부재 크기 정하기', 'Size the members'), { off: Boolean(app.review.sizing) })}${r ? `<button type="button" class="btn ${app.tint ? 'on' : ''}" data-act="tint">${icon('colours')}<span>${L('3D에 색으로', 'Colour in 3D')}</span></button><span class="legend">${[0.1, 0.3, 0.5, 0.7, 0.9, 1.1].map((v, i) => `<span><i style="background:${heat(v)}"></i>${['< 0.2', '0.4', '0.6', '0.8', '≤ 1', L('초과', 'over')][i]}</span>`).join('')}</span>` : ''}<span class="count" role="status">${esc(r || app.review.now.has('structure') ? state(app, 'structure') : '')}</span></div>`;
  if (!r) return `${head}<div class="energy">${left}<p class="empty">${esc(now)}</p></div>`;
  const worst = [...r.forces].sort((x, y) => y.ratio - x.ratio);
  const els = new Map(ask('get', { ids: worst.slice(0, 300).map((f) => f.id) }).map((g) => [g.elem.id, g.elem]));
  const level = new Map(app.state.levels.map((l) => [l.id, l.name]));
  const sum = `<p class="sum">${L('고정', 'Dead')} <b>${n(r.dead)} kN</b> · ${L('적재', 'Live')} <b>${n(r.live)} kN</b> · ${L('반력', 'Reactions')} <b>${n(r.reaction)} kN</b> · ${L('바람 밑면 전단', 'Wind at the foot')} <b>${n(r.wind[0])} / ${n(r.wind[1])} kN</b> · ${L('지진 밑면 전단', 'Earthquake at the foot')} <b>${n(r.quake[0])} / ${n(r.quake[1])} kN</b> (S<sub>DS</sub> ${n(r.sds, 2)}, S<sub>D1</sub> ${n(r.sd1, 2)}, R ${n(r.r, 1)}) · ${L('바람에 옆으로', 'Sway in wind')} ${n(r.sway, 1)} mm · <span class="${over ? 'bad' : 'good'}">${over ? L(`강도가 모자란 부재 ${over}개`, `${over} members are too weak`) : L('모든 부재가 견딥니다', 'Every member holds')}</span></p><p class="sum">${L(`막대 ${n(r.bars)}개, 벽 요소 ${n(r.panels)}개, 절점 ${n(r.nodes)}개, 미지수 ${n(r.unknowns)}개를 풀었습니다.`, `Solved ${n(r.bars)} bars, ${n(r.panels)} wall elements, ${n(r.nodes)} nodes, ${n(r.unknowns)} unknowns.`)}</p>`;
  const storeys = facts([L('층', 'Storey'), L('바람 변위', 'Wind drift'), L('지진 변위', 'Quake drift'), L('지진 전단(kN)', 'Quake shear (kN)')], [...r.storeys].reverse().map((s) => [esc(s.name), s.wind > 0 ? `H/${n(1 / s.wind)}` : '–', `${n(s.quake * 100, 2)}%`, n(s.shear)]));
  const modes = facts([L('진동 모드', 'Mode'), L('주기(초)', 'Period (s)'), L('질량 X', 'Mass X'), L('질량 Y', 'Mass Y')], r.modes.slice(0, 12).map((m, i) => [i + 1, n(m.period, 2), `${n(m.x * 100)}%`, `${n(m.y * 100)}%`]));
  const combos = facts([L('하중 조합', 'Combination'), L('가장 높은 비율', 'Highest use')], r.combos.map(([c, v]) => [esc(c), n(v, 2)]));
  const rows = worst.slice(0, 300).filter((f) => els.has(f.id)).map((f) => { const e = els.get(f.id); return `<tr data-find="${f.id}"><td><i class="dot" style="background:${heat(f.ratio)}"></i>${esc(nameOf(app.lib.categories.find((c) => c.id === e.cat)))} #${f.id}</td><td>${esc(level.get(e.level) ?? '')}</td><td class="n">${n(f.axial, 1)}</td><td class="n">${n(f.shear, 1)}</td><td class="n">${n(f.moment, 1)}</td><td class="n">${n(f.ratio, 2)}</td><td>${esc(BY[f.by] ? L(...BY[f.by]) : f.by)}</td><td>${esc(f.combo)}</td><td class="n">${f.limit ? `${n(f.sag, 1)} / ${n(f.limit, 1)}` : '–'}</td><td>${esc(f.bars)}</td></tr>`; }).join('');
  return `${head}${sum}<div class="energy">${left}${storeys}${modes}${combos}</div><div class="across"><table class="forces"><thead><tr>${[[L('부재', 'Element')], [L('레벨', 'Level')], [L('축력(kN)', 'Axial (kN)'), 1], [L('전단(kN)', 'Shear (kN)'), 1], [L('모멘트(kNm)', 'Moment (kNm)'), 1], [L('비율', 'Ratio'), 1], [L('지배', 'Ruled by')], [L('불리한 조합', 'Governing')], [L('처짐/한도(mm)', 'Sag / limit (mm)'), 1], [L('필요한 철근', 'Bars needed')]].map(([t, num]) => `<th class="${num ? 'n' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>${worst.length > 300 ? `<p class="empty">${L(`비율이 높은 300개를 보였습니다. 모두 ${n(worst.length)}개입니다.`, `The 300 with the highest use of ${n(worst.length)}.`)}</p>` : ''}<p class="empty">${L('KDS 41 의 하중과 강도 기준으로 셈합니다. 바닥은 옆 방향으로 단단하다고 보고, 지반은 조사하지 않은 값입니다. 실제 설계와 허가에는 구조기술사의 확인이 필요합니다.', 'Loads and strengths follow KDS 41. Floors are taken as stiff in their plane, and the ground as it is assumed here. A real design needs the check of a licensed structural engineer.')}</p>`;
}
export function solve(app) { app.review.run(['structure']); }
const colours = (app) => Object.fromEntries(app.analysis.forces.map((f) => [f.id, heat(f.ratio)]));
export function tint(app) {
  app.tinted = !app.tint;
  app.tint = app.tinted ? colours(app) : null;
  app.lower();
  app.show(app.view === 'plan' ? 'split' : app.view);
  app.model3dIfShown();
}
/** New results while the colours are on. */
export function recolour(app) { app.tint = colours(app); app.model3dIfShown(); }

export async function weather(app) {
  const f = await pickFile('.epw');
  if (f && app.do(() => { ask('weatherIn', { text: f.text }); return true; })) say(L(`${f.name}의 날씨로 다시 셈합니다.`, `Worked out again with the weather of ${f.name}.`));
}
export function energyPanel(app) {
  const r = app.energy;
  const left = `<div class="inputs">${places(app)}${field(app, 'north', L('북쪽 회전(°)', 'North turned (°)'), 0, { step: 5 })}${field(app, 'windowU', L('창 열관류율(W/m²K)', 'Window U-value (W/m²K)'), 1.4)}${field(app, 'windowG', L('창 일사 투과', 'Window g-value'), 0.45, { step: 0.05 })}${field(app, 'blind', L('블라인드 투과', 'Through blinds'), 0.6, { step: 0.05 })}${field(app, 'airChange', L('틈새 바람(회/h)', 'Leakage (1/h)'), 0.3)}${field(app, 'recover', L('환기 열 회수(%)', 'Heat recovery (%)'), 75, { step: 5 })}${field(app, 'lightPower', L('조명(W/m²)', 'Lighting (W/m²)'), 6, { step: 0.5 })}${field(app, 'heatTo', L('난방 온도(°C)', 'Heated to (°C)'), 20, { step: 1 })}${field(app, 'coolTo', L('냉방 온도(°C)', 'Cooled to (°C)'), 26, { step: 1 })}</div>`;
  const w = r?.weather;
  const head = `<div class="study">${button('epw', 'open', L('날씨 파일(EPW)…', 'Weather file (EPW)…'))}${w?.measured ? button('climate', 'reset', L('지역 기후로', 'Climate of the place')) : ''}${button('insulate', 'layers', L('단열 맞추기', 'Fit the insulation'))}${w ? `<span class="count">${esc(L(w.ko, w.en))} · ${w.measured ? L('측정한 날씨', 'measured weather') : L('기후 평균에서 만든 8,760시간', '8,760 hours made from climate means')} · ${L('평균', 'mean')} ${n(w.mean, 1)}°C (${n(w.low, 1)} … ${n(w.high, 1)}) · ${L('일사', 'sun')} ${n(w.sun)} kWh/m²</span>` : ''}<span class="count" role="status">${esc(r || app.review.now.has('energy') ? state(app, 'energy') : '')}</span></div>`;
  if (!r) return `${head}<div class="energy">${left}<p class="empty">${esc(state(app, 'energy') || L('바닥이 있어야 계산할 수 있습니다.', 'It takes a floor to work this out.'))}</p></div>`;
  const max = Math.max(...r.heating, ...r.cooling, 1);
  const step = [1, 2, 5].flatMap((s) => [0, 1, 2, 3, 4, 5, 6].map((e) => s * 10 ** e)).sort((a, b) => a - b).find((s) => max / s <= 4) ?? max;
  const top = Math.ceil(max / step) * step;
  const [W, H, X, Y] = [560, 176, 52, 150];
  const y = (v) => Y - (v / top) * 132;
  const bw = 14;
  const slot = (W - X - 8) / 12;
  // Rounded at the data end, square on the baseline.
  const bar = (x, v, k, t) => { const h = Y - y(v); const q = Math.min(4, h); return h < 0.5 ? '' : `<path class="${k}" d="M${x} ${Y}v${-(h - q)}q0 ${-q} ${q} ${-q}h${bw - 2 * q}q${q} 0 ${q} ${q}v${h - q}z"><title>${esc(t)}</title></path>`; };
  const m = MONTHS();
  const chart = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${L('달마다의 냉난방 에너지', 'Energy for heating and cooling by month')}">${Array.from({ length: Math.round(top / step) + 1 }, (_, k) => `<path class="gridline" d="M${X} ${y(k * step)}H${W - 6}"/><text x="${X - 6}" y="${y(k * step) + 4}" text-anchor="end">${n(k * step)}</text>`).join('')}${m.map((t, k) => { const x = X + slot * k + (slot - 2 * bw - 2) / 2; return `${bar(x, r.heating[k], 'heat', `${t} ${L('난방', 'heating')} ${n(r.heating[k])} kWh`)}${bar(x + bw + 2, r.cooling[k], 'cool', `${t} ${L('냉방', 'cooling')} ${n(r.cooling[k])} kWh`)}<text x="${X + slot * (k + 0.5)}" y="${Y + 16}" text-anchor="middle">${t}</text>`; }).join('')}</svg>`;
  const total = (a) => a.reduce((p, v) => p + v, 0);
  const f = r.flow;
  const flow = facts([L('한 해 실에 드나든 열', 'Heat into the rooms in a year'), 'kWh'], [['sun', '햇빛', 'Sun'], ['people', '사람', 'People'], ['lights', '조명', 'Lights'], ['gear', '기기', 'Machines'], ['heating', '난방', 'Heating'], ['cooling', '냉방', 'Cooling'], ['walls', '벽', 'Walls'], ['windows', '창·문', 'Windows and doors'], ['roof', '지붕', 'Roof'], ['ground', '지면', 'Ground'], ['air', '환기·틈새', 'Fresh air and leaks']].map(([k, a, b]) => [L(a, b), n(f[k])]));
  const months = facts([L('달 (kWh)', 'Month (kWh)'), L('난방', 'Heating'), L('냉방', 'Cooling')], m.map((t, k) => [t, n(r.heating[k]), n(r.cooling[k])]));
  const losses = facts([L('열이 빠지는 곳', 'Where heat goes'), 'W/K'], [['벽', 'Walls'], ['창·문', 'Windows and doors'], ['지붕', 'Roof'], ['지면', 'Ground'], ['환기', 'Air']].map((t, k) => [L(...t), n(r.losses[k])]));
  const level = new Map(app.state.levels.map((l) => [l.id, l.name]));
  const zones = [...r.zones].sort((a, b) => b.heat + b.cool - a.heat - a.cool).slice(0, 300);
  const rooms = `<div class="across"><table class="forces"><thead><tr>${[L('실', 'Room'), L('레벨', 'Level'), L('면적(m²)', 'Area (m²)'), L('난방(kWh)', 'Heating (kWh)'), L('냉방(kWh)', 'Cooling (kWh)'), L('최대 난방(W)', 'Peak heating (W)'), L('최대 냉방(W)', 'Peak cooling (W)'), L('실온(°C)', 'Room at (°C)'), L('더운 시간', 'Hours too warm'), L('추운 시간', 'Hours too cold')].map((t, i) => `<th class="${i > 1 ? 'n' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${zones.map((z) => `<tr ${z.id ? `data-find="${z.id}"` : ''}><td>${esc(z.name || L('실이 없는 곳', 'Outside of rooms'))}</td><td>${esc(level.get(z.level) ?? '')}</td><td class="n">${n(z.area, 1)}</td><td class="n">${n(z.heat)}</td><td class="n">${n(z.cool)}</td><td class="n">${n(z.heat_peak)}</td><td class="n">${n(z.cool_peak)}</td><td class="n">${n(z.low, 1)} … ${n(z.high, 1)}</td><td class="n">${n(z.hot)}</td><td class="n">${n(z.cold)}</td></tr>`).join('')}</tbody></table></div>`;
  return `${head}<div class="energy">${left}<div class="figure"><div class="figure-head"><b>${n(r.each)} kWh/m²·${L('년', 'year')}</b><span class="legend"><span><i class="heat"></i>${L('난방', 'Heating')} ${n(total(r.heating))} kWh</span><span><i class="cool"></i>${L('냉방', 'Cooling')} ${n(total(r.cooling))} kWh</span><span>${L('조명', 'Lighting')} ${n(r.light)} kWh</span></span></div>${chart}</div>${flow}${losses}${months}</div>${rooms}<p class="empty">${L('방마다 한 해 8,760시간의 열을 30분 간격으로 풉니다. 벽과 바닥에 쌓이는 열, 그늘, 사람과 기기, 환기와 습기를 셈에 넣었습니다. 냉난방 기기의 효율은 넣지 않은, 실이 필요로 하는 열입니다.', 'The heat of every room is solved for the 8,760 hours of a year in half-hour steps, with what walls and floors store, shadows, people and machines, fresh air and moisture. It is the heat that the rooms need, before the efficiency of any plant.')}</p>`;
}

// ───────────── floating panels

export function float(id, glyph, title, body) {
  $(`#${id}`)?.remove();
  const box = document.createElement('aside');
  box.id = id; box.className = 'float';
  box.innerHTML = `<header>${icon(glyph)}<b>${esc(title)}</b><button type="button" class="btn bare" data-off aria-label="${L('닫기', 'Close')}">${icon('close')}</button></header>${body}`;
  document.body.append(box);
  // It can be pushed out of the way by its head.
  const head = $('header', box);
  head.onpointerdown = (e) => { if (e.target.closest('button')) return; const r = box.getBoundingClientRect(); const [x, y] = [e.clientX - r.left, e.clientY - r.top]; head.setPointerCapture(e.pointerId); head.onpointermove = (m) => { box.style.right = 'auto'; box.style.left = `${Math.max(0, Math.min(innerWidth - r.width, m.clientX - x))}px`; box.style.top = `${Math.max(0, Math.min(innerHeight - 60, m.clientY - y))}px`; }; };
  head.onpointerup = () => { head.onpointermove = null; };
  return box;
}

export function sunPanel(app) {
  if ($('#sun')) { $('#sun [data-off]').click(); return; }
  app.show(app.view === 'plan' ? 'split' : app.view);
  const s = app.sunAt ??= { day: 355, hour: 14 };
  const name = (d) => { const t = new Date(Date.UTC(2026, 0, d)); return `${t.getUTCMonth() + 1}/${t.getUTCDate()}`; };
  const place = app.lib.places.find((p) => p.id === (app.state.info.place ?? 'seoul'));
  const box = float('sun', 'sun', L('해와 그림자', 'Sun and shadow'), `<p>${esc(nameOf(place))} · ${L('위도', 'latitude')} ${place.lat}° <small>${L('(에너지 탭에서 바꿉니다)', '(change it in the Energy tab)')}</small></p><label class="field"><span>${L('날짜', 'Day')} <b data-d></b></span><input type="range" min="1" max="365" data-day value="${s.day}"></label><label class="field"><span>${L('시각', 'Time')} <b data-h></b></span><input type="range" min="0" max="23.75" step="0.25" data-hour value="${s.hour}"></label><p data-way></p><div class="row"><button type="button" class="btn" data-go>${icon('play')}<span>${L('하루 돌리기', 'Run the day')}</span></button><button type="button" class="btn" data-hours>${icon('window')}<span>${L('창마다 일조 시간', 'Hours on windows')}</span></button></div><p data-out></p>`);
  let timer = 0;
  const shine = () => {
    const r = ask('sun', s);
    app.v3.shine(r.way);
    $('[data-d]', box).textContent = name(s.day);
    $('[data-h]', box).textContent = `${Math.floor(s.hour)}:${String(Math.round((s.hour % 1) * 60)).padStart(2, '0')}`;
    $('[data-way]', box).textContent = r.up > 0 ? L(`고도 ${r.up.toFixed(0)}°, 방위 ${r.az.toFixed(0)}°`, `${r.up.toFixed(0)}° high, ${r.az.toFixed(0)}° from north`) : L('해가 진 뒤입니다.', 'The sun is down.');
  };
  box.oninput = (e) => { if ('day' in e.target.dataset) s.day = Number(e.target.value); if ('hour' in e.target.dataset) s.hour = Number(e.target.value); shine(); };
  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('off' in b.dataset) { clearInterval(timer); app.v3?.shine(null); app.tint = null; app.model3dIfShown(); box.remove(); }
    if ('go' in b.dataset) { clearInterval(timer); s.hour = 5; timer = setInterval(() => { s.hour += 0.25; if (s.hour > 20) { clearInterval(timer); return; } $('[data-hour]', box).value = s.hour; shine(); }, 90); }
    if ('hours' in b.dataset) {
      const list = ask('sunlight', { day: s.day });
      if (!list.length) { $('[data-out]', box).textContent = L('창이 없습니다.', 'There are no windows.'); return; }
      app.tint = Object.fromEntries(list.map(([i, h]) => [i, h < 2 ? '#7a8594' : h < 4 ? '#e8c468' : '#f2a600']));
      app.model3dIfShown();
      const good = list.filter((x) => x[1] >= 4).length;
      $('[data-out]', box).innerHTML = `<span class="legend"><span><i style="background:#f2a600"></i>${L(`4시간 이상 ${good}`, `4 h or more: ${good}`)}</span><span><i style="background:#e8c468"></i>2–4 h ${list.filter((x) => x[1] >= 2 && x[1] < 4).length}</span><span><i style="background:#7a8594"></i>${L(`2시간 미만 ${list.filter((x) => x[1] < 2).length}`, `less than 2 h: ${list.filter((x) => x[1] < 2).length}`)}</span></span>`;
    }
  };
  shine();
}

export function walkPanel(app) {
  if ($('#walk')) { $('#walk [data-off]').click(); return; }
  app.show('3d');
  app.v3.walk(true, (app.state.levels.find((l) => l.id === app.level)?.z ?? 0) / 1000);
  const box = float('walk', 'walk', L('걸어 보기', 'Walk through'), `<p>${L('W A S D 나 화살표로 걷고, 끌어서 둘러봅니다. Q E 는 아래·위, Shift 는 빠르게.', 'Walk with W A S D or the arrows, drag to look around. Q and E go down and up, Shift is faster.')}</p><p data-n>${L('기억한 자리 0곳', '0 places kept')}</p><div class="row"><button type="button" class="btn" data-keep>${icon('spot')}<span>${L('이 자리 기억', 'Keep this place')}</span></button><button type="button" class="btn" data-play disabled>${icon('play')}<span>${L('이어서 보기', 'Play')}</span></button><button type="button" class="btn" data-rec disabled>${icon('record')}<span>${L('영상으로 저장', 'Save as a video')}</span></button></div>`);
  const lock = (on) => box.querySelectorAll('.row .btn').forEach((b) => { b.disabled = on; });
  box.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('off' in b.dataset) { app.v3.walk(false); box.remove(); return; }
    if ('keep' in b.dataset) { const k = app.v3.keepPlace(); $('[data-n]', box).textContent = L(`기억한 자리 ${k}곳`, `${k} places kept`); box.querySelectorAll('[data-play],[data-rec]').forEach((x) => { x.disabled = k < 2; }); }
    if ('play' in b.dataset) { lock(true); await app.v3.playPath(); lock(false); }
    if ('rec' in b.dataset) {
      lock(true);
      const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
      const parts = [];
      const rec = new MediaRecorder(app.v3.renderer.domElement.captureStream(30), { mimeType: type, videoBitsPerSecond: 12e6 });
      rec.ondataavailable = (x) => parts.push(x.data);
      const end = new Promise((r) => { rec.onstop = r; });
      rec.start();
      await app.v3.playPath();
      rec.stop();
      await end;
      app.save(app.file(type.startsWith('video/mp4') ? 'mp4' : 'webm'), new Blob(parts, { type }), type);
      lock(false);
    }
  };
}

export async function render(app) {
  app.show(app.view === 'plan' ? '3d' : app.view);
  await new Promise((r) => setTimeout(r, 60));
  let stop = false;
  let done = false;
  await dialog({
    id: 'render', icon: 'render', title: L('렌더링', 'Rendering'), width: 1100,
    body: `<canvas class="render"></canvas><progress max="1" value="0"></progress><p class="note">${icon('info')}<span>${L('하늘과 해에서 오는 빛을 여러 번 겹쳐 부드러운 그림자를 만듭니다. 지금 3D 시점과 ‘해와 그림자’의 해를 씁니다.', 'Light from the sky and the sun is added up many times into soft shadows. It uses the present 3D view and sun.')}</span></p>`,
    buttons: [['close', 'close', L('닫기', 'Close')], ['save', 'save', L('그림 저장', 'Save the picture'), true]],
    mount: (box) => { const c = $('canvas', box); app.v3.render(c, { onStep: (v) => { $('progress', box).value = v; done = v >= 1; return !stop && box.isConnected; } }).catch((e) => app.fail(e)); },
    press: (b, box) => { if (b !== 'save') return true; if (!done) { say(L('다 그려지면 저장할 수 있습니다.', 'It can be saved when it is finished.')); return false; } $('canvas', box).toBlob((x) => app.save(app.file('png'), x, 'image/png')); return false; },
  });
  stop = true;
}

// ───────────── rooms, areas, ways out

export function spacesPanel(app) {
  const list = ask('spaces');
  const sum = (k) => list.reduce((a, s) => a + s[k], 0);
  const level = (i) => app.state.levels.find((l) => l.id === i)?.name ?? '';
  const bar = `<div class="study">${button('outlets', 'outlets', L('이 층에 급기구 놓기', 'Place air outlets on this level'))}${button('connect', 'connect', L('기구를 배관·덕트에 연결', 'Connect fixtures to pipes and ducts'))}<span class="count">${list.length ? `${L('난방', 'Heating')} ${n(sum('heating') / 1000, 1)} kW · ${L('냉방', 'Cooling')} ${n(sum('cooling') / 1000, 1)} kW · ${L('급기', 'Air')} ${n(sum('air'))} L/s` : ''}</span></div>`;
  if (!list.length) return `${bar}<p class="empty">${L('실이 있어야 계산할 수 있습니다. ‘실 자동 인식’으로 만드세요.', 'It takes rooms to work this out. Make them with Find rooms.')}</p>`;
  return `${bar}<table><thead><tr>${[L('실', 'Room'), L('레벨', 'Level'), L('면적(m²)', 'Area (m²)'), L('사람', 'People'), L('난방(W)', 'Heating (W)'), L('냉방(W)', 'Cooling (W)'), L('외기(L/s)', 'Fresh air (l/s)'), L('급기(L/s)', 'Supply air (l/s)')].map((t, i) => `<th class="${i > 1 ? 'n' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${list.map((s) => `<tr data-find="${s.id}"><td>${esc(s.name)}</td><td>${esc(level(s.level))}</td><td class="n">${n(s.area, 1)}</td><td class="n">${n(s.people, 1)}</td><td class="n">${n(s.heating)}</td><td class="n">${n(s.cooling)}</td><td class="n">${n(s.fresh)}</td><td class="n">${n(s.air)}</td></tr>`).join('')}</tbody></table>`;
}

export function ratiosPanel(app) {
  const r = ask('ratios');
  const use = Object.fromEntries(areaUses());
  const one = (label, v, max) => { const over = max > 0 && v > max; return `<div class="gauge ${over ? 'over' : ''}"><span>${label}</span><b>${n(v, 1)}%</b><small>${max ? L(`한도 ${n(max)}%`, `limit ${n(max)}%`) : L('한도 없음', 'no limit set')}</small><i><i style="width:${Math.min(100, max ? (v / max) * 100 : Math.min(v, 100))}%"></i></i></div>`; };
  return `<div class="study">${button('areas', 'areas', L('이 층의 면적을 바닥에서 만들기', 'Areas of this level from its floors'))}<span class="count">${r.site ? '' : L('‘대지 경계’ 도구로 땅의 경계를 그리면 비율이 나옵니다.', 'Draw the Property line to get the ratios.')}</span></div><div class="ratios"><div class="gauges">${r.site ? one(L('건폐율', 'Coverage'), r.coverage, r.max_coverage) + one(L('용적률', 'Floor area ratio'), r.floor_ratio, r.max_ratio) : ''}<dl><dt>${L('대지', 'Site')}</dt><dd>${n(r.site, 1)} m²</dd><dt>${L('건축면적', 'Footprint')}</dt><dd>${n(r.footprint, 1)} m²</dd><dt>${L('연면적', 'All floors')}</dt><dd>${n(r.gross, 1)} m²</dd><dt>${L('용적률 산정', 'That counts')}</dt><dd>${n(r.counted, 1)} m²</dd></dl></div><table><thead><tr><th>${L('레벨', 'Level')}</th><th>${L('용도', 'Counts as')}</th><th class="n">${L('면적(m²)', 'Area (m²)')}</th></tr></thead><tbody>${r.levels.map(([l, u, a]) => `<tr><td>${esc(l)}</td><td>${esc(use[u] ?? u)}</td><td class="n">${n(a, 1)}</td></tr>`).join('')}</tbody></table></div>`;
}

/** How far it is from every room of the level to a stair or a door to the outside. */
export function waysPanel(app) {
  if ($('#ways')) { $('#ways [data-off]').click(); return; }
  if (!app.flat || app.view === '3d') { app.drawing = { kind: 'plan' }; app.show(app.view === '3d' ? 'split' : app.view); app.redraw(); }
  const box = float('ways', 'ways', L('피난 거리', 'Ways out'), `<p>${L('방마다 가장 먼 구석에서 계단이나 바깥문까지 걷는 거리입니다.', 'The walk from the farthest corner of each room to a stair or a door to the outside.')}</p><label class="field"><span>${L('한도(m)', 'Limit (m)')}</span><input type="number" min="1" data-limit value="${app.state.info.travelLimit ?? 50}"></label><div class="tall-list" data-list></div>`);
  const show = () => {
    const limit = app.state.info.travelLimit ?? 50;
    let list;
    try { list = ask('ways', { level: app.level }); } catch (e) { $('[data-list]', box).innerHTML = `<p class="error">${esc(problem(e))}</p>`; app.plan.ways = []; app.plan.draw(); return; }
    const names = new Map(app.all('room').map((r) => [r.id, `${r.p.number ?? ''} ${r.p.name ?? ''}`.trim()]));
    app.plan.ways = list.map((w) => ({ path: w.path, over: w.length / 1000 > limit }));
    $('[data-list]', box).innerHTML = `<table><tbody>${[...list].sort((a, b) => b.length - a.length).map((w) => `<tr><td>${esc(names.get(w.room) ?? `#${w.room}`)}</td><td class="n ${w.length / 1000 > limit ? 'bad' : ''}">${n(w.length / 1000, 1)} m</td></tr>`).join('')}</tbody></table>${list.length ? '' : `<p class="empty">${L('이 층에 실이 없습니다.', 'There are no rooms on this level.')}</p>`}`;
    app.plan.draw();
  };
  box.renew = show;
  box.onchange = (e) => { if ('limit' in e.target.dataset) app.do(() => { ask('info', { info: { travelLimit: Number(e.target.value) || 50 } }); return true; }); };
  $('[data-off]', box).onclick = () => { app.plan.ways = []; app.plan.draw(); box.remove(); };
  show();
}

/** Cuts the 3D view with a box, lifts the storeys apart, spreads the parts. */
export function cutPanel(app) {
  if ($('#cut')) { $('#cut [data-off]').click(); return; }
  app.show(app.view === 'plan' ? 'split' : app.view);
  if (app.stale) app.model3d();
  if (!app.v3.box || app.v3.box.isEmpty()) { say(L('먼저 무엇이든 지으세요.', 'Build something first.'), true); return; }
  const lo = app.v3.box.min.toArray().map((v) => v * 1000 - 200);
  const hi = app.v3.box.max.toArray().map((v) => v * 1000 + 200);
  const at = [0, 0, 0, 100, 100, 100];
  const axis = [['서 → 동', 'West to east'], ['남 → 북', 'South to north'], ['아래 → 위', 'Up']];
  const range = (k, label, max, v, step = 1) => `<label class="field"><span>${label}</span><input type="range" min="0" max="${max}" step="${step}" data-r="${k}" value="${v}"></label>`;
  const box = float('cut', 'cutbox', L('단면 상자·분해', 'Section box and explode'), `${axis.map((a, i) => `<div class="field"><span>${L(...a)}</span><span class="span2"><input type="range" min="0" max="100" data-c="${i}" value="0" aria-label="${L(...a)} ${L('시작', 'from')}"><input type="range" min="0" max="100" data-c="${i + 3}" value="100" aria-label="${L(...a)} ${L('끝', 'to')}"></span></div>`).join('')}${range('explode', L('층 벌리기', 'Storeys apart'), 12000, app.explode ?? 0, 500)}<label class="check"><input type="checkbox" data-parts ${app.look.parts ? 'checked' : ''}><span>${L('나눈 부품으로 보기', 'Show the divided parts')}</span></label>${range('apart', L('부품 벌리기', 'Parts apart'), 600, app.apart ?? 0, 20)}<div class="row"><button type="button" class="btn" data-camera>${icon('camera')}<span>${L('이 모습을 뷰로 저장', 'Keep this as a view')}</span></button></div>`);
  let timer = 0;
  const draw = () => { clearTimeout(timer); timer = setTimeout(() => app.model3d(), 90); };
  box.oninput = (e) => {
    const d = e.target.dataset;
    if (d.c !== undefined) { const i = Number(d.c); at[i] = Number(e.target.value); const o = i < 3 ? i + 3 : i - 3; if (at[i % 3] >= at[i % 3 + 3]) { at[i] = i < 3 ? at[o] - 1 : at[o] + 1; e.target.value = at[i]; } const p = (k) => lo[k % 3] + ((hi[k % 3] - lo[k % 3]) * at[k]) / 100; app.cut = at.every((v, k) => v === (k < 3 ? 0 : 100)) ? null : [[p(0), p(1), p(2)], [p(3), p(4), p(5)]]; }
    if (d.r) app[d.r] = Number(e.target.value);
    if ('parts' in d) app.look = { ...app.look, parts: e.target.checked };
    draw();
  };
  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (b && 'camera' in b.dataset) app.run('camera');
    if (b && 'off' in b.dataset) { clearTimeout(timer); Object.assign(app, { cut: null, explode: 0, apart: 0 }); app.look = { ...app.look, parts: false }; app.model3dIfShown(); box.remove(); }
  };
}
