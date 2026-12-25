// Problems: everything the engine finds wrong, in one list in the lower panel. The checks and the
// analyses run in workers beside the page, by themselves whenever the building has changed.
import { ask, bytes } from './engine.js';
import { L, nameOf, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, button, say } from './ui.js';
import { recolour } from './studies.js';
import { PARTS, REMEDY, rule, advice, amount } from './rules.js';

const LEVELS = [['error', '오류', 'Errors'], ['warning', '경고', 'Warnings'], ['hint', '참고', 'Hints']];
const n = (v, d = 0) => v.toLocaleString(undefined, { maximumFractionDigits: d });
const text = () => new TextDecoder().decode(bytes('save'));

/** Problems that several elements have by themselves become one each. */
const ONE = new Set(['no-footing', 'thin-insulation', 'window-u', 'not-checked', 'no-support', 'beam-end', 'floor-hangs']);
const single = (x) => (ONE.has(x.rule) ? x.ids.map((i) => ({ ...x, ids: [i] })) : [x]);

export class Review {
  constructor(app) {
    this.app = app;
    this.workers = new Set();
    this.shown = new Set(['error', 'warning', 'hint']);
    this.reset();
  }
  reset() {
    this.stop();
    this.parts = {};
    this.open = new Set();
    this.only = '';
    this.sizing = null;
  }
  stop() {
    clearTimeout(this.timer);
    this.workers.forEach((w) => w.terminate());
    this.workers.clear();
    this.now = new Set();
  }
  get busy() { return this.now.size > 0; }
  /** Something to look at: an empty project has no problems. */
  get empty() { return !Object.keys(this.app.state.count).length; }
  get list() { return Object.keys(PARTS).flatMap((p) => this.parts[p]?.list ?? []); }
  count(level) { return this.list.filter((x) => x.level === level).length; }

  /** The building has changed: what is known is old, and is found again once the hands rest. */
  touch() {
    const again = this.now.size > 0;
    this.stop();
    if (this.sizing) { this.sizing = null; say(L('건물이 바뀌어 부재 크기 정하기를 멈췄습니다.', 'The building has changed: sizing the members was stopped.')); }
    for (const p of Object.values(this.parts)) p.old = true;
    if (this.empty) { this.parts = {}; return; }
    if (this.app.s.review !== false || again) this.timer = setTimeout(() => this.run(), 1200);
  }
  /** Runs parts of the review. The quick ones go together, the two long ones each by themselves. */
  run(parts = Object.keys(PARTS)) {
    this.stop();
    if (this.empty) { this.draw(); return; }
    const doc = text();
    const long = ['energy', 'structure'];
    const groups = [parts.filter((p) => !long.includes(p)), ...long.map((p) => parts.filter((x) => x === p))].filter((g) => g.length);
    this.now = new Set(parts);
    for (const g of groups) {
      const done = (p, m) => {
        this.now.delete(p);
        this.parts[p] = m.error ? { list: [], error: m.error } : { list: m.value.problems.flatMap(single), why: m.value.report?.error, ms: m.ms };
        if (p === 'structure') this.app.analysis = m.value?.report?.forces ? m.value.report : null;
        if (p === 'energy') this.app.energy = m.value?.report?.heating ? m.value.report : null;
        if (p === 'structure' && this.app.tint && this.app.tinted) recolour(this.app);
        this.draw(p);
      };
      this.work(doc, g.map((p) => ['review', { of: p }]), (at, m) => done(g[at], m)).catch((e) => g.filter((p) => this.now.has(p)).forEach((p) => done(p, { error: String(e?.message ?? e) })));
    }
    this.draw();
  }
  /** Tasks for an engine of their own on a copy of the building; gives the building as it is after them. */
  work(doc, tasks, each, keep = false) {
    return new Promise((yes, no) => {
      const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      this.workers.add(w);
      const end = () => { w.terminate(); this.workers.delete(w); };
      w.onerror = (e) => { end(); no(new Error(e.message || 'the worker failed')); };
      w.onmessage = ({ data: m }) => {
        if (m.fail) { end(); no(new Error(m.fail)); } else if (m.end) { end(); yes(m.text); } else if (m.at !== undefined) each(m.at, m);
      };
      w.postMessage({ text: doc, tasks, keep });
    });
  }
  /** Members, slabs and footings get the sizes that they need: found beside the page, then taken over in one step.
   *  `made`: the building was just generated, so its ducts and pipes follow the beams. */
  async strengthen(made = false) {
    if (this.sizing) return;
    this.stop();
    const mine = this.sizing = { from: Date.now(), made };
    const tick = setInterval(() => { if (this.sizing !== mine) clearInterval(tick); else document.querySelectorAll('[data-seconds]').forEach((x) => { x.textContent = Math.round((Date.now() - mine.from) / 1000); }); }, 500);
    this.draw();
    try {
      let got;
      const doc = await this.work(text(), [['strengthen', { settle: made }]], (at, m) => { got = m; }, true);
      if (this.sizing !== mine) return;
      this.sizing = null;
      if (got.error) throw new Error(got.error);
      const r = got.value;
      if (r.changed || r.added) this.app.do(() => ask('adopt', { text: doc })); else this.run();
      say(r.left ? L(`${n(r.changed)}개의 크기를 바꿨지만 ${r.left}개는 아직 약합니다. 기둥이나 벽을 더하세요.`, `${n(r.changed)} members changed, but ${r.left} are still too weak. Add columns or walls.`) : r.changed || r.added ? L(`${n(r.changed)}개의 크기를 바꾸고 기초 ${r.added}개를 놓았습니다. 이제 모두 견딥니다.`, `${n(r.changed)} members changed, ${r.added} footings put. Everything holds now.`) : L('이미 모두 견딥니다.', 'Everything holds already.'), r.left > 0);
    } catch (e) { if (this.sizing === mine) this.sizing = null; this.app.fail(e); this.draw(); } finally { clearInterval(tick); }
  }
  /** Shows what is new, without touching what is typed or scrolled. */
  draw(part) {
    const a = this.app;
    if (a.view === 'start') return;
    a.status();
    if (!a.s.bottom) return;
    if (a.bottom === 'check' || !part || part === { analysis: 'structure', energy: 'energy' }[a.bottom]) a.lower();
  }

  badge() {
    if (this.empty) return '';
    const c = LEVELS.map(([l]) => this.count(l));
    const known = Object.keys(this.parts).length > 0;
    return `<button type="button" class="people trouble" data-act="check" title="${L('문제 보기', 'Show the problems')}">${icon(c[0] + c[1] + c[2] ? 'problems' : 'check')}<span>${this.busy || !known ? L('검사 중…', 'Checking…') : c[0] + c[1] + c[2] ? LEVELS.map(([, k, e], i) => (c[i] ? `${L(k, e)} ${n(c[i])}` : '')).filter(Boolean).join(' · ') : L('문제 없음', 'No problems')}</span></button>`;
  }
  panel() {
    const a = this.app;
    const old = Object.values(this.parts).some((p) => p.old);
    const state = this.sizing ? this.sizing.made ? L('새 건물의 부재 크기를 해석으로 정하고 있습니다', 'Sizing the members of the new building by analysis') : L('부재 크기를 정하고 있습니다', 'Sizing the members') : this.busy ? `${L('검사 중', 'Checking')}: ${[...this.now].map((p) => L(PARTS[p][1], PARTS[p][2])).join(', ')}` : old ? L('건물이 바뀌었습니다. 다시 검사하세요.', 'The building has changed. Check it again.') : Object.keys(this.parts).length ? '' : L('아직 검사하지 않았습니다.', 'Not checked yet.');
    const on = (v) => (v ? 'on' : '');
    const head = `<div class="study">${button('recheck', 'check', L('모두 검사', 'Check all'), { cls: 'primary' })}${LEVELS.map(([l, k, e]) => `<button type="button" class="btn sev-${l} ${on(this.shown.has(l))}" data-act="severity-${l}" aria-pressed="${this.shown.has(l)}">${icon(l === 'hint' ? 'info' : l === 'warning' ? 'problems' : 'clash')}<span>${L(k, e)} ${n(this.count(l))}</span></button>`).join('')}<label class="field"><span>${L('분야', 'Of')}</span><select data-part><option value="">${L('모두', 'All')}</option>${Object.entries(PARTS).map(([p, [, k, e]]) => `<option value="${p}" ${this.only === p ? 'selected' : ''}>${L(k, e)} (${this.parts[p]?.list.length ?? '–'})</option>`).join('')}</select></label><label class="check"><input type="checkbox" data-auto ${a.s.review === false ? '' : 'checked'}><span>${L('바뀌면 다시 검사', 'Check after every change')}</span></label><span class="count" role="status">${esc(state)}</span></div>`;
    const failed = Object.entries(this.parts).filter(([, p]) => p.error).map(([p, x]) => `<p class="issue error">${icon('clash')}<span><b>${L(PARTS[p][1], PARTS[p][2])}</b> ${esc(problem(x.error))}</span></p>`).join('');
    const groups = new Map();
    for (const x of this.list) {
      if (!this.shown.has(x.level) || (this.only && x.from !== this.only)) continue;
      const k = `${x.from} ${x.rule}`;
      if (!groups.has(k)) groups.set(k, { ...x, items: [] });
      groups.get(k).items.push(x);
    }
    const order = LEVELS.map((l) => l[0]);
    this.groups = [...groups.values()].sort((p, q) => order.indexOf(p.level) - order.indexOf(q.level) || q.items.length - p.items.length);
    if (!this.groups.length) {
      const done = !this.busy && !old && Object.keys(this.parts).length > 0;
      return `${head}${failed}${failed ? '' : `<p class="empty ${done ? 'good' : ''}">${done ? `${icon('check')} ${this.list.length ? L('고른 조건에 맞는 문제가 없습니다.', 'No problems of the chosen kind.') : L('문제가 없습니다.', 'No problems found.')}` : this.empty ? L('무엇이든 지으면 여기에서 문제를 알려 줍니다.', 'Build something, and its problems are listed here.') : ''}</p>`}`;
    }
    const names = new Map(ask('get', { ids: this.groups.filter((g) => this.open.has(`${g.from} ${g.rule}`)).flatMap((g) => g.items.slice(0, 200).flatMap((x) => x.ids.slice(0, 2))) }).map((g) => [g.elem.id, g]));
    const level = new Map(a.state.levels.map((l) => [l.id, l.name]));
    const word = (i) => { const g = names.get(i); if (!g) return `#${i}`; return `${esc(nameOf(a.lib.categories.find((c) => c.id === g.elem.cat)) || g.elem.cat)}${g.elem.p.name ? ` ${esc(g.elem.p.name)}` : ''} #${i}`; };
    return head + failed + this.groups.map((g, k) => {
      const id = `${g.from} ${g.rule}`;
      const wide = this.open.has(id);
      const fix = REMEDY[g.rule];
      const items = !wide ? '' : g.items.slice(0, 200).map((x, i) => `<button type="button" class="issue item" data-trouble="${k}.${i}"><span>${x.ids.length ? x.ids.slice(0, 2).map(word).join(' × ') + (x.ids.length > 2 ? L(` 외 ${x.ids.length - 2}개`, ` and ${x.ids.length - 2} more`) : '') : L('건물 전체', 'The whole building')}</span><small>${esc(level.get(names.get(x.ids[0])?.elem.level) ?? '')}</small><small>${esc(amount(x.rule, x.value))}</small></button>`).join('') + (g.items.length > 200 ? `<p class="issue item"><span>${L(`그리고 ${n(g.items.length - 200)}건`, `and ${n(g.items.length - 200)} more`)}</span></p>` : '');
      return `<div class="issue ${g.level} group"><button type="button" class="fold ${wide ? 'on' : ''}" data-group="${esc(id)}" title="${esc(advice(g.rule))}" aria-expanded="${wide}">${icon(PARTS[g.from][0])}<b>${esc(rule(g.rule))}</b><i class="pill">${n(g.items.length)}</i><span>${esc(advice(g.rule))}</span><small>${L(PARTS[g.from][1], PARTS[g.from][2])}</small></button>${fix ? button(fix, { insulate: 'layers', dampers: 'damper' }[fix] ?? 'autosize', fix === 'insulate' ? L('단열 맞추기', 'Fit the insulation') : fix === 'dampers' ? L('방화 댐퍼 놓기', 'Fire dampers') : L('부재 크기 정하기', 'Size the members'), { off: Boolean(this.sizing) }) : ''}</div>${items}`;
    }).join('');
  }
  /** Clicks inside the list. */
  click(b) {
    if (b.dataset.group) {
      const k = b.dataset.group;
      if (this.open.has(k)) this.open.delete(k); else this.open.add(k);
      this.app.lower();
    } else {
      const [g, i] = b.dataset.trouble.split('.').map(Number);
      const x = this.groups[g].items[i];
      if (x.ids.length) this.app.find(x.ids);
    }
  }
}
