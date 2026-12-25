// Working things out from the model: structure, energy, sun, soft light pictures, walking through.
import { ask } from './engine.js';
import { L, nameOf, problem } from './i18n.js';
import { areaUses } from './edit.js';
import { icon } from './icons.js';
import { esc, $, button, dialog, say } from './ui.js';

const n = (v, d = 0) => v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const MONTHS = () => Array.from({ length: 12 }, (_, i) => L(`${i + 1}월`, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][i]));

/** One hue from light to dark for a share of 0…1, the warning colour above it. */
const heat = (r) => (r > 1 ? '#d2463c' : ['#cfe3fa', '#a6cbf3', '#78afeb', '#4a90df', '#2a72c4'][Math.min(4, Math.floor(r * 5))]);

export function analysisPanel(app) {
  const r = app.analysis;
  const head = `<div class="study"><label class="field"><span>${L('적재 하중(kN/m²)', 'Live load (kN/m²)')}</span><input type="number" step="0.5" min="0" data-live value="${app.live ?? 2.5}"></label><button type="button" class="btn primary" data-act="solve">${icon('analysis')}<span>${L('해석하기', 'Solve')}</span></button>${button('combos', 'combos', L('하중 조합…', 'Load combinations…'))}`;
  if (!r) return `${head}</div><p class="empty">${L('기둥, 보, 가새를 선재로 바꾸고 바닥 하중을 가까운 보에 실어 풉니다. 초기 검토용이며 구조 계산서를 대신하지 않습니다.', 'Columns, beams and braces become lines, floors load the nearest beams. For early checks; it does not replace a structural engineer’s calculation.')}</p>`;
  const worst = [...r.forces].sort((a, b) => b.ratio - a.ratio);
  const over = worst.filter((f) => f.ratio > 1).length;
  const els = new Map(ask('get', { ids: worst.slice(0, 200).map((f) => f.id) }).map((g) => [g.elem.id, g.elem]));
  const lost = r.lost > r.load * 0.02 ? ` · ${L(`보에 실리지 못한 하중 ${n(r.lost)} kN`, `${n(r.lost)} kN found no beam`)}` : '';
  return `${head}<button type="button" class="btn ${app.tint ? 'on' : ''}" data-act="tint">${icon('colours')}<span>${L('3D에 색으로', 'Colour in 3D')}</span></button><span class="legend">${[0.1, 0.3, 0.5, 0.7, 0.9, 1.1].map((v, i) => `<span><i style="background:${heat(v)}"></i>${['< 0.2', '0.4', '0.6', '0.8', '≤ 1', L('초과', 'over')][i]}</span>`).join('')}</span></div><p class="sum"><b>${n(r.load)} kN</b> ${L('하중', 'load')} · <b>${n(r.reaction)} kN</b> ${L('반력', 'reactions')} · ${L('받침', 'supports')} ${r.supports} · ${L('수평 변위', 'sway')} ${n(r.sway, 1)} mm${lost}${r.combos?.length ? ` · ${r.combos.map(([c, v]) => `${esc(c)} <b>${n(v, 2)}</b>`).join(' · ')}` : ''} · <span class="${over ? 'bad' : 'good'}">${over ? L(`허용 응력을 넘는 부재 ${over}개`, `${over} over the allowed stress`) : L('모든 부재가 허용 응력 안입니다', 'All within the allowed stress')}</span></p><table><thead><tr>${[L('부재', 'Element'), L('축력(kN)', 'Axial (kN)'), L('전단(kN)', 'Shear (kN)'), L('모멘트(kNm)', 'Moment (kNm)'), L('응력(N/mm²)', 'Stress (N/mm²)'), L('비율', 'Ratio'), L('처짐(mm)', 'Sag (mm)'), L('불리한 조합', 'Governing')].map((t, i) => `<th class="${i && i < 7 ? 'n' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${worst.slice(0, 200).map((f) => `<tr data-find="${f.id}"><td><i class="dot" style="background:${heat(f.ratio)}"></i>${esc(nameOf(app.lib.categories.find((c) => c.id === els.get(f.id)?.cat)))} #${f.id}</td><td class="n">${n(f.axial, 1)}</td><td class="n">${n(f.shear, 1)}</td><td class="n">${n(f.moment, 1)}</td><td class="n">${n(f.stress, 1)}</td><td class="n">${n(f.ratio, 2)}</td><td class="n">${n(f.sag, 1)}</td><td>${esc(f.combo ?? '')}</td></tr>`).join('')}</tbody></table>`;
}
export function solve(app) {
  app.live = Number($('[data-live]')?.value ?? 2.5);
  say(L('해석하고 있습니다…', 'Solving…'));
  setTimeout(() => {
    try { app.analysis = ask('envelope', { live: app.live }); say(L('해석을 마쳤습니다.', 'Solved.')); } catch (e) { app.analysis = null; app.fail(e); }
    app.lower();
  }, 30);
}
export function tint(app) {
  app.tint = app.tint ? null : Object.fromEntries(app.analysis.forces.map((f) => [f.id, heat(f.ratio)]));
  app.lower();
  app.show(app.view === 'plan' ? 'split' : app.view);
  app.model3dIfShown();
}

export function energyPanel(app) {
  const i = app.state.info;
  const input = (k, label, plain, step = 0.1) => `<label class="field"><span>${label}</span><input type="number" step="${step}" data-energy="${k}" value="${i[k] ?? plain}"></label>`;
  const left = `<div class="inputs"><label class="field"><span>${L('위치', 'Place')}</span><select data-energy="place">${app.lib.places.map((p) => `<option value="${p.id}" ${p.id === (i.place ?? 'seoul') ? 'selected' : ''}>${esc(nameOf(p))}</option>`).join('')}</select></label>${input('north', L('북쪽 회전(°)', 'North turned (°)'), 0, 5)}${input('windowU', L('창 열관류율', 'Window U-value'), 1.4)}${input('windowG', L('창 일사 투과', 'Window g-value'), 0.45, 0.05)}${input('airChange', L('환기(회/h)', 'Air changes per h'), 0.5)}${input('heatTo', L('난방 온도', 'Heated to (°C)'), 20, 1)}${input('coolTo', L('냉방 온도', 'Cooled to (°C)'), 26, 1)}</div>`;
  let r;
  try { r = ask('energy'); } catch { return `<div class="energy">${left}<p class="empty">${L('바닥이 있어야 계산할 수 있습니다.', 'It takes a floor to work this out.')}</p></div>`; }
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
  return `<div class="energy">${left}<div class="figure"><div class="figure-head"><b>${n(r.each)} kWh/m²·${L('년', 'year')}</b><span class="legend"><span><i class="heat"></i>${L('난방', 'Heating')} ${n(total(r.heating))} kWh</span><span><i class="cool"></i>${L('냉방', 'Cooling')} ${n(total(r.cooling))} kWh</span><span>${L('조명', 'Lighting')} ${n(r.light)} kWh</span></span></div>${chart}</div><div class="facts"><table><thead><tr><th>${L('열이 빠지는 곳', 'Where heat goes')}</th><th class="n">W/K</th></tr></thead><tbody>${[['벽', 'Walls'], ['창·문', 'Windows and doors'], ['지붕', 'Roof'], ['지면', 'Ground'], ['환기', 'Air']].map((t, k) => `<tr><td>${L(...t)}</td><td class="n">${n(r.losses[k])}</td></tr>`).join('')}</tbody></table></div><div class="facts"><table><thead><tr><th>${L('달 (kWh)', 'Month (kWh)')}</th><th class="n">${L('난방', 'Heating')}</th><th class="n">${L('냉방', 'Cooling')}</th></tr></thead><tbody>${m.map((t, k) => `<tr><td>${t}</td><td class="n">${n(r.heating[k])}</td><td class="n">${n(r.cooling[k])}</td></tr>`).join('')}</tbody></table></div></div><p class="empty">${L('오래된 평균 기후를 어림한 값으로 셈합니다. 설계안을 견주는 데 쓰고, 인증에는 전문 도구를 쓰세요.', 'Reckoned with rounded long-term climate means. Good for comparing designs; use a certified tool for permits.')}</p>`;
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
