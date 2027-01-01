// From words to a map in 3D: the window in which a wish is written, and the plan of the AI carried out.
// Places are looked up by name: a model knows roughly where things are, a search knows it exactly.
import { ask } from './engine.js';
import { L, lang, problem, num } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, say } from './ui.js';
import * as ai from './ai.js';
import * as net from './net.js';
import { LOOKS } from './scene.js';

const far = (a, b) => ask('distance', { points: [[a.lon, a.lat], [b.lon, b.lat]] }).length;
const wait = (ms, signal) => new Promise((yes, no) => { const t = setTimeout(yes, ms); signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true }); });
/** The best known place near where the model thinks it is; else the nearest: a model that is wrong is seldom wrong about the continent. */
const nearest = (found, at) => (at ? found.find((f) => far(f, at) < 60000) ?? [...found].sort((a, b) => far(a, at) - far(b, at))[0] : found[0]);

/** Where the plan stands: the middle of its area. */
async function settle(app, plan, now, signal) {
  let { at } = plan;
  // A real place without its name would stand where the model guesses.
  if (!plan.place && plan.ground === 'real' && !now) plan.place = plan.heard || plan.marks?.[0]?.name || plan.name;
  if (plan.place) {
    let found = [];
    try {
      // A name that is not found as the model writes it may be so without the country, or as the wish has it.
      for (const [i, name] of [...new Set([plan.place, plan.place.split(',')[0].trim(), plan.heard, plan.marks[0]?.name].filter(Boolean))].entries()) {
        if (i && !globalThis.__MYGEO_FAKE__) await wait(1100, signal);
        found = await net.find(name, lang(), i ? null : at);
        if (found.length) break;
      }
    } catch (e) {
      signal?.throwIfAborted(); app.note('warning', L('장소를 확인하지 못했습니다.', 'The place could not be looked up.'), e); }
    signal?.throwIfAborted();
    const f = nearest(found, at);
    if (f) {
      // A plan without a size of its own takes that of the place.
      if (plan.fit) plan.w = plan.h = Math.min(60000, Math.max(3000, f.size * 1.1));
      if (!at || far(f, at) > Math.max(plan.w / 4, f.size / 2)) { if (at) app.note('info', L(`‘${f.name}’의 위치를 검색 결과로 바로잡았습니다 (${num(far(f, at) / 1000, 1)} km).`, `${f.name} was moved to where the search has it (${num(far(f, at) / 1000, 1)} km).`)); at = { lon: f.lon, lat: f.lat }; }
    } else if (!at && plan.ground === 'real') throw new Error(L(`‘${plan.place}’을(를) 찾지 못했습니다. 장소 이름을 바꿔 보세요.`, `${plan.place} was not found. Try another name for the place.`));
    else if (at) app.note('warning', L(`‘${plan.place}’을(를) 찾지 못해 AI가 말한 좌표를 씁니다.`, `${plan.place} was not found; the place is where the AI puts it.`));
  }
  if (at) return at;
  if (now) return { lon: now.region.lon, lat: now.region.lat };
  if (plan.ground === 'real') throw new Error(L('어느 곳인지 알 수 없습니다. 장소 이름을 넣어 보세요.', 'It is not clear which place is meant. Name one.'));
  // Made-up land lies where the program usually begins; out at sea if it is an island.
  return plan.ground === 'sea' ? { lon: 131, lat: 36 } : { lon: app.fresh().region.lon, lat: app.fresh().region.lat };
}
/** Places to point out, by their names where a search knows them. */
async function marks(plan, at, signal, tell) {
  if (plan.ground !== 'real') return;
  const reach = Math.max(plan.w, plan.h) / 2;
  for (const [i, m] of plan.marks.slice(0, 5).entries()) {
    tell(L(`장소 확인 중 ${i + 1}/${Math.min(5, plan.marks.length)}`, `Looking up places ${i + 1}/${Math.min(5, plan.marks.length)}`));
    // The search service asks for no more than one question a second.
    if (!globalThis.__MYGEO_FAKE__) await wait(1100, signal);
    try { const f = nearest(await net.find(m.name, lang(), at), m); if (f && far(f, at) < reach * 1.4) { m.lon = f.lon; m.lat = f.lat; } } catch { /* it stays where the model has it */ }
  }
}

/** A sunrise that was planned some minutes too early, or a sunset too late, gets its sun. */
function light(app) {
  const t = app.now(); const { rise, set } = app.day ?? {};
  if (app.sun.altitude > 2) return;
  const by = [[rise, 25], [set, -25]].filter(([x]) => x != null && Math.abs(x - t) < 100 * 60000).map(([x, m]) => Math.round((x - t) / 60000) + m)[0];
  if (by) app.change((d) => { d.minutes = Math.min(1439, Math.max(0, d.minutes + by)); }, { undo: false });
}

/** Carries a plan out: a new map, or changes of the present one that can be undone. */
export async function build(app, plan, { now = null, signal, tell = () => {}, ready = () => {} } = {}) {
  tell(L('장소를 찾는 중', 'Looking up the place'));
  const at = await settle(app, plan, now, signal);
  await marks(plan, at, signal, tell);
  signal?.throwIfAborted();
  ready();
  const p = ask('ai-place', { plan, ...at });
  const id = Date.now().toString(36);
  const made = { region: p.region, ground: plan.ground, relief: p.relief.map((r) => ({ ...r, id: `${id}${r.id}` })), buildings: p.buildings.map((b) => ({ ...b, id: `${id}${b.id}` })), minutes: plan.minutes };
  const points = p.marks.map((m, i) => ({ id: `${id}m${i}`, color: '#e0362c', ...m }));
  const map = app.source(plan.map)?.id ?? 'esri-imagery';
  if (plan.left > 0) app.note('warning', L(`영역을 벗어난 건물 ${plan.left}개는 세우지 않았습니다.`, `${plan.left} buildings outside the area were left out.`));
  if (now) {
    const same = ['lon', 'lat', 'w', 'h'].every((k) => Math.abs(now.region[k] - p.region[k]) < (k.length > 1 ? 1e-6 : 1));
    app.change((d) => {
      const keep = same ? { ...d.region } : p.region;
      // Marks that were there already are not put a second time.
      const fresh = points.filter((m) => !d.marks.some((o) => o.name === m.name));
      Object.assign(d, made, { region: keep, name: plan.name || d.name, map, date: `${d.date.slice(0, 4)}-${plan.date}`, look: { ...d.look, ...plan.look } });
      d.marks.push(...fresh);
    });
    if (!same) app.doc.camera = plan.camera;
    if (app.stale) await app.make();
  } else {
    const d = app.fresh({ ...made, name: plan.name || plan.place || L('AI 지도', 'AI map'), map, date: `${new Date().getFullYear()}-${plan.date}`, camera: plan.camera, marks: points, look: { ...LOOKS, ...plan.look } });
    // A new map begins with an empty log; what was said on the way to it stays.
    const { log } = app;
    const done = app.opened(d, { saved: false });
    app.log.push(...log);
    await done;
  }
  light(app);
  app.note('good', plan.summary || L('AI 계획대로 만들었습니다.', 'Made as the AI planned.'));
  if (plan.summary) say(plan.summary);
}

const WISHES = () => L(['여의도를 가을 저녁 햇빛으로, 가운데에 400m 타워', '바다 한가운데 가상의 화산섬과 작은 항구 마을', '마터호른을 해돋이에, 등고선과 함께', '강가의 새 도시: 높이가 다른 건물 60채와 공원 언덕'], ['Yeouido in autumn evening light with a 400 m tower in the middle', 'An imaginary volcanic island with a small harbour town', 'The Matterhorn at sunrise with contour lines', 'A new town by a river: 60 buildings of different heights and a park hill']);

/** The window. `words`: a wish typed elsewhere. */
export function wishWindow(app, words = '') {
  const m = app.model;
  const working = app.view !== 'start';
  let stop = null;
  return dialog({
    id: 'wish', icon: 'ai', title: L('AI로 3D 만들기', 'Make it 3D with AI'), width: 640,
    body: `<p class="note">${icon(m ? 'brain' : 'info')}<span>${m ? esc(L(`${m.name} · ${m.model} 이(가) 장소와 지형, 건물을 정하고 프로그램이 확인해 만듭니다.`, `${m.name} · ${m.model} chooses the place, the land and the buildings; the program checks and builds them.`)) : L('연결된 AI가 없어 내장 규칙이 장소, 크기, 계절, 시각, 타워 높이 같은 낱말만 읽습니다. 자유롭게 말하려면 AI를 연결하세요.', 'No AI is connected: built-in rules read the place, size, season, time and the height of a tower. Connect one for free wishes.')}</span></p>${m ? '' : `<button type="button" class="btn" data-connect>${icon('gear')}<span>${L('AI 연결 설정', 'Connect an AI')}</span></button>`}
      <label class="wide"><span>${L('무엇을 만들까요?', 'What shall it be?')}</span><textarea rows="4" data-wish autofocus spellcheck="false">${esc(words)}</textarea></label>
      <div class="chips">${WISHES().map((w, i) => `<button type="button" class="btn" data-w>${icon(['city', 'flood', 'mountain', 'storeys'][i])}<span>${esc(w)}</span></button>`).join('')}</div>
      ${working ? `<label class="check">${icon('pen')}<span>${L('지금 지도를 고치기 (끄면 새 지도)', 'Change the present map (off: a new one)')}</span><input type="checkbox" class="switch" data-refine></label>` : ''}
      <p class="doing" data-doing hidden>${icon('sync')}<span></span><i class="bar"></i></p><p class="error" data-error hidden></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['go', 'ai', L('만들기', 'Make it'), true]],
    mount: (box, close) => box.addEventListener('click', (e) => {
      const w = e.target.closest('[data-w]');
      if (w) { $('[data-wish]', box).value = w.textContent.trim(); $('[data-wish]', box).focus(); }
      if (e.target.closest('[data-connect]')) { close(); app.run('settings-ai'); }
    }),
    press: async (b, box) => {
      if (b !== 'go') { stop?.abort(); return true; }
      if (stop) return false;
      const fail = (t) => { const p = $('[data-error]', box); p.textContent = t; p.hidden = !t; };
      const wish = $('[data-wish]', box).value.trim();
      fail('');
      if (!wish) { fail(L('만들고 싶은 것을 적어 주세요.', 'Say what you would like first.')); return false; }
      const now = $('[data-refine]', box)?.checked ? structuredClone(app.doc) : null;
      if (!now && !(await app.leave())) return false;
      const go = $('[data-b=go]', box); const doing = $('[data-doing]', box);
      const tell = (t) => { doing.hidden = false; $('span', doing).textContent = t; };
      stop = new AbortController();
      go.disabled = true;
      const from = performance.now();
      const ask1 = () => tell(L(`${m ? m.name : '내장 규칙'}이(가) 계획하는 중… ${Math.round((performance.now() - from) / 1000)}초`, `${m ? m.name : 'The rules'} at work… ${Math.round((performance.now() - from) / 1000)} s`));
      ask1();
      const tick = setInterval(ask1, 1000);
      // A window closed with the x or Esc stops the question as well.
      const gone = setInterval(() => { if (!box.isConnected) stop?.abort(); }, 200);
      try {
        const plan = await ai.plan(m, wish, now, stop.signal);
        clearInterval(tick);
        if (!box.isConnected) return true;
        if (!now) app.log = [];
        app.note('info', L(`AI 요청: ${wish}`, `Asked the AI: ${wish}`));
        // From here on the progress window tells how far it is.
        await build(app, plan, { now, signal: stop.signal, tell: (t) => tell(t), ready: () => { box.parentNode.hidden = true; } });
        return true;
      } catch (e) {
        if (box.isConnected) box.parentNode.hidden = false;
        if (!['AbortError', 'TimeoutError'].includes(e.name)) fail(problem(e));
        return false;
      } finally { clearInterval(tick); clearInterval(gone); stop = null; go.disabled = false; doing.hidden = true; }
    },
  });
}
