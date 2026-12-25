// Searching for good shapes of a building: many schemes for one wish, each built and measured.
import { ask } from './engine.js';
import { L, lang, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog } from './ui.js';

const USE = { house: 'House', apartment: 'Apartments', office: 'Offices', school: 'School', hospital: 'Hospital', hotel: 'Hotel', shop: 'Shops', library: 'Library hall', hall: 'Events hall', gym: 'Sports hall', gallery: 'Gallery', factory: 'Factory', lab: 'Laboratory' };
const SHAPE = { bar: ['긴 동', 'Bar'], square: ['네모', 'Square'], tower: ['탑', 'Tower'], l: ['ㄱ자', 'L-shape'], u: ['ㄷ자', 'U-shape'], court: ['중정', 'Courtyard'], h: ['H자', 'H-shape'] };
const word = (t, k) => (t[k] ? L(...t[k]) : k);

export async function search(app) {
  const w = app.wish ??= { use: 'office', area: 3000, width: 50000, depth: 40000, floors: 12, coverage: 60, count: 24, seed: 1, energy: 1, cost: 1, light: 1, garden: 0.5 };
  let found = [];
  let at = -1;
  const n = (k, a, b, step = 1, min = 0) => `<label class="field"><span>${L(a, b)}</span><input type="number" min="${min}" step="${step}" data-w="${k}" value="${k === 'width' || k === 'depth' ? w[k] / 1000 : w[k]}"></label>`;
  const slide = (k, a, b) => `<label class="field"><span>${L(a, b)}</span><input type="range" min="0" max="1" step="0.1" data-w="${k}" value="${w[k]}"></label>`;
  await dialog({
    id: 'search', icon: 'alternatives', title: L('설계 대안 찾기', 'Search for alternatives'), width: 1120,
    body: `<div class="two-pane search-pane"><div class="scroll"><label class="field"><span>${L('용도', 'Use')}</span><select data-w="use">${app.lib.uses.filter((u) => USE[u.id]).map((u) => `<option value="${u.id}" ${u.id === w.use ? 'selected' : ''}>${esc(L(u.ko, USE[u.id]))}</option>`).join('')}</select></label>${n('area', '연면적(m²)', 'Floor area (m²)', 100, 50)}${n('width', '대지 너비(m)', 'Site width (m)', 1, 5)}${n('depth', '대지 깊이(m)', 'Site depth (m)', 1, 5)}${n('floors', '최고 층수', 'Most storeys', 1, 1)}${n('coverage', '건폐율 한도(%)', 'Most coverage (%)', 5, 5)}${n('count', '만들 안의 수', 'How many', 4, 4)}<h3>${L('무엇이 중요한가요', 'What matters')}</h3>${slide('energy', '에너지', 'Energy')}${slide('cost', '공사비', 'Cost')}${slide('light', '자연광', 'Daylight')}${slide('garden', '비운 땅', 'Open ground')}<p class="error" data-error></p></div><div class="found" data-found><p class="empty">${L('조건을 정하고 ‘찾기’를 누르세요. 안마다 실제로 지어 에너지, 공사비, 자연광을 잽니다.', 'Set the terms and press Search. Every alternative is built and its energy, cost and daylight are measured.')}</p></div></div>`,
    buttons: [['cancel', 'close', L('닫기', 'Close')], ['go', 'search', L('찾기', 'Search')], ['ok', 'check', L('이 안으로 짓기', 'Build this one'), true]],
    mount: (box) => {
      $('[data-b=ok]', box).disabled = true;
      box.addEventListener('input', (e) => { const k = e.target.dataset.w; if (k) w[k] = k === 'use' ? e.target.value : (Number(e.target.value) || 0) * (k === 'width' || k === 'depth' ? 1000 : 1); });
      box.addEventListener('click', (e) => { const c = e.target.closest('[data-i]'); if (!c) return; at = Number(c.dataset.i); box.querySelectorAll('[data-i]').forEach((x) => x.classList.toggle('on', x === c)); $('[data-b=ok]', box).disabled = false; });
    },
    press: async (b, box) => {
      if (b === 'cancel') return true;
      if (b === 'ok') {
        if (at < 0) return false;
        try { ask('generate', { scheme: { ...found[at].scheme, name: L(`대안 ${at + 1}`, `Alternative ${at + 1}`) }, names: lang() }); app.opened(); app.saved = false; app.arrange(); app.review.strengthen(true); return true; } catch (e) { $('[data-error]', box).textContent = problem(e); return false; }
      }
      const go = $('[data-b=go]', box);
      go.disabled = true; $('[data-error]', box).textContent = '';
      $('[data-found]', box).innerHTML = `<p class="empty">${L('짓고 재는 중입니다…', 'Building and measuring…')}</p>`;
      await new Promise((r) => setTimeout(r, 30));
      try { found = ask('search', { wish: { ...w, count: Math.max(4, Math.min(80, Math.round(w.count))) } }); w.seed += 1; } catch (e) { found = []; $('[data-error]', box).textContent = problem(e); }
      at = -1; $('[data-b=ok]', box).disabled = true; go.disabled = false;
      $('[data-found]', box).innerHTML = found.map((f, i) => `<button type="button" class="alt" data-i="${i}">${plan(f, w)}<b>${esc(word(SHAPE, f.shape))} · ${L(`${f.floors}층`, `${f.floors} ${f.floors > 1 ? 'storeys' : 'storey'}`)}${f.best ? icon('check') : ''}</b><small>${Math.round(f.area).toLocaleString()} m² · ${f.coverage.toFixed(0)}%</small><small>${f.energy.toFixed(0)} kWh/m² · ${L('빛', 'light')} ${f.light.toFixed(0)}% · ${L('비용', 'cost')} ${f.cost.toFixed(2)}</small></button>`).join('');
      return false;
    },
  });
}
/** The outline of an alternative on its site. */
function plan(f, w) {
  const all = f.outline.flat();
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const m = Math.max(w.width, w.depth) * 0.04;
  return `<svg viewBox="${-w.width / 2 - m} ${-w.depth / 2 - m} ${w.width + 2 * m} ${w.depth + 2 * m}" aria-hidden="true"><rect x="${-w.width / 2}" y="${-w.depth / 2}" width="${w.width}" height="${w.depth}" fill="none" stroke="var(--muted)" stroke-dasharray="${m} ${m / 2}" stroke-width="${m / 6}"/>${f.outline.map((o) => `<path d="M${o.map(([x, y]) => `${x - cx} ${cy - y}`).join('L')}z" fill="var(--accent)" fill-opacity=".35" stroke="var(--accent)" stroke-width="${m / 5}"/>`).join('')}</svg>`;
}
