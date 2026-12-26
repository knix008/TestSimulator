// A command at work: its fields in the right panel, what is picked in the view, and the preview.
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, $, button, pickFile } from '../ui.js';
import * as F from './fields.js';
import { amount } from './side.js';

const same = (a, b) => ['type', 'body', 'sketch', 'index', 'id', 'name'].every((k) => (a[k] ?? '') === (b[k] ?? '')) && (a.type !== 'vertex' || a.point.join() === b.point.join());
/** 을 or 를, as the last letter asks. */
export const object = (w) => { const c = String(w).charCodeAt(String(w).length - 1) - 0xac00; return c >= 0 && c < 11172 && c % 28 ? '을' : '를'; };
const GLYPH = { edge: 'edges3', face: 'tool:3:solid.press_pull', body: 'cube', profile: 'area', curve: 'spot', plane: 'papersheet', axis: 'swap', way: 'next', thing: 'snapentity', section: 'layers', spot: 'snapend', uv: 'snapend', length: 'length', angle: 'angle', number: 'number', whole: 'number', check: 'check', choice: 'options', text: 'text', sketch: 'draft', feature: 'gear', component: 'box', colour: 'colour', file: 'open', code: 'formula' };
const ROUND = /radius|diameter/;
const PICKS = new Set(['edge', 'face', 'body', 'plane', 'axis', 'way', 'thing', 'curve', 'profile', 'section', 'spot', 'uv']);
/** Values the engine tells only in words. */
const LISTS = {
  'joint.create.type': 'rigid revolute slider cylindrical pin_slot planar ball parallel perpendicular angle point_on_plane point_on_line line_on_plane', 'joint.as_built.type': 'rigid revolute slider cylindrical pin_slot planar ball',
  'assembly.constraint.create.type': 'mate flush distance concentric insert parallel perpendicular angle tangent point_on_axis center', 'weld.create.weld_type': 'fillet butt edge plug spot seam stud surfacing tack', 'inspect.section.plane': 'XY XZ YZ',
};

export class Form {
  /** `editing`: the feature that is changed; `from`: { values, picks } kept from when it was made. */
  constructor(m, command, { editing = null, from = null, raw = {} } = {}) {
    this.m = m;
    this.command = command;
    this.editing = editing;
    this.fields = F.fieldsOf(command);
    for (const f of this.fields) {
      const list = LISTS[`${command.id}.${f.k}`];
      if (list) Object.assign(f, { kind: 'choice', choices: list.split(' ') });
      if (f.k === 'path' && /^(file|canvas|sketch\.insert|component\.insert|pointcloud|scan)/.test(command.id)) f.kind = 'file';
      if (f.k === 'material' && f.kind === 'text') f.kind = 'material';
    }
    [this.first, this.rest] = F.order(command, this.fields);
    this.values = from ? { ...from.values } : F.starts(command, this.fields, this.first);
    this.picks = from ? structuredClone(from.picks) : {};
    this.raw = { ...raw };
    this.open = false;
    this.error = '';
    if (!from) for (const i of m.picked) { const f = this.first.find((x) => PICKS.has(x.kind) && !(x.k in this.raw) && F.takes(x).includes(i.type) && (x.many || !this.picks[x.k]?.length)); if (f) (this.picks[f.k] ??= []).push(i); }
    this.at = this.next();
    this.aim();
  }
  field(k) { return this.fields.find((f) => f.k === k); }
  empty(f) { return !(this.picks[f.k]?.length) && !(f.k in this.raw) && !this.values[f.k]; }
  /** The next field that waits for a pick. Those of which only one is needed count together. */
  next() {
    const all = this.first.filter((f) => PICKS.has(f.kind));
    const picked = all.some((f) => !this.empty(f));
    return (all.find((f) => this.empty(f) && (f.need || !picked)) ?? all.find((f) => f.need && this.empty(f)) ?? null)?.k ?? (picked ? all.find((f) => f.many && !this.empty(f))?.k : null) ?? all[0]?.k ?? null;
  }
  aim() {
    const f = this.at && this.field(this.at);
    this.m.view.wants = new Set(f ? F.takes(f) : []);
    this.m.view.asks = this.m.view.wants;
    this.m.view.choose(Object.values(this.picks).flat());
  }
  words() {
    const f = this.at && this.field(this.at);
    if (!f) return L('값을 정하고 확인을 누르세요.', 'Set the values and press OK.');
    const what = F.takes(f).map(F.kindOf);
    return L(`${F.label(f.k)}: ${what.slice(0, 4).join('·')}${object(what.slice(0, 4).at(-1))} 누르세요${f.many ? ' (여러 개 가능)' : ''}.`, `${F.label(f.k)}: click ${what.slice(0, 4).join(', ').toLowerCase()}${f.many ? ' (several may be chosen)' : ''}.`);
  }

  // ───────────── what the engine gets

  params() {
    const out = {};
    for (const f of this.fields) {
      const p = this.picks[f.k];
      if (p?.length) {
        if (f.make) { out[f.k] = f.make(p, this.values); continue; }
        const all = p.map((i) => F.told(f, i));
        if (f.kind === 'profile') { out[f.k] = all; out.sketch = p[0].sketch; } else out[f.k] = f.many ? all : all[0];
        if (f.kind === 'curve' && p[0].sketch !== undefined && !this.m.sketch) { const at = f.k === 'path' ? 'path_sketch' : 'sketch'; if (this.field(at)) out[at] = p[0].sketch; else if (f.k === 'path') out[f.k] = p.map((i) => ({ sketch: i.sketch, curve: i.id })); }
      } else if (f.k in this.raw) out[f.k] = this.raw[f.k];
      else { const t = F.typed(f, this.values[f.k]); const v = t !== undefined && f.wrap ? f.wrap(t, this.values) : t; if (v !== undefined) out[f.k] = ['component', 'body', 'feature'].includes(f.kind) && f.many ? [v] : v; }
    }
    // The body is known by its edge or face that was picked, or because there is no other.
    if (this.field('body')?.need && !('body' in out)) {
      const i = this.fields.filter((f) => f.kind === 'edge' || f.kind === 'face').flatMap((f) => this.picks[f.k] ?? []).find((x) => x.body);
      const { bodies } = this.m.state;
      const own = i?.body ?? (bodies.length === 1 ? bodies[0].name : undefined);
      if (own) out.body = own;
    }
    return out;
  }
  /** Fields that must be there and are not. */
  missing() {
    const p = this.params();
    const out = this.fields.filter((f) => f.need && !(f.k in p));
    // A command that begins with something to pick needs one of its picks, whichever it is.
    const [first] = this.first;
    return out.length || !first || !PICKS.has(first.kind) || first.k === 'body' && !first.need && this.m.state.bodies.length > 0 || this.fields.some((f) => PICKS.has(f.kind) && f.k in p) ? out : [first];
  }
  changed() {
    const wait = this.missing();
    if (wait.length) { this.fault(''); this.m.ghost(null); this.buttons(); return; }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.m.form !== this) return; const [id, p] = this.request(); if (this.quiet) return; this.m.preview(id, p, () => this.fault(''), (e) => this.fault(e)); }, 90);
    this.buttons();
  }
  /** Commands that make nothing to look at beforehand. */
  get quiet() { return /^(file|inspect|parameters|material|appearance|contact|config|explode|motion|assembly\.bom|drawing|plastic\.(assign|manage)|sheet\.manage)/.test(this.command.id); }
  request() {
    const p = this.params();
    // The front plane has its sketch standing up, as one looks at it from the front.
    if (this.command.id === 'sketch.create' && p.plane === 'XZ' && !('flip' in p)) p.flip = true;
    return this.editing ? ['timeline.redefine', { feature: this.editing, command: this.command.id, params: p }] : [this.command.id, p];
  }
  fault(e) {
    this.error = e;
    const box = $('#form3 .fault');
    if (!box) return;
    box.innerHTML = e ? `${icon('info')}<span>${esc(this.m.words(e))}</span>` : '';
    box.hidden = !e;
  }

  // ───────────── picks

  pick(i, hit) {
    const f = this.at && this.field(this.at);
    if (!f) return;
    if (!i && f.kind === 'uv' && hit?.uv) i = { type: 'place', uv: hit.uv };
    if (!i) return;
    delete this.raw[f.k];
    delete this.values[f.k];
    const l = this.picks[f.k] ??= [];
    const was = l.findIndex((x) => same(x, i));
    if (was >= 0) l.splice(was, 1); else if (f.many) l.push(i); else this.picks[f.k] = [i];
    // The part a point is on is known by the point.
    if (f.k === 'point' && this.field('occurrence') && this.m.owners?.[i.body] !== undefined) this.values.occurrence = this.m.owners[i.body];
    // Several edges or faces go on being picked; one plane is enough.
    if (!f.many) this.at = this.next() ?? this.at;
    this.aim();
    this.draw();
    this.changed();
    this.m.prompt();
  }
  aimAt(k) { this.at = k; this.aim(); this.draw(); this.m.prompt(); }
  clear(k) { delete this.picks[k]; delete this.raw[k]; delete this.values[k]; this.at = k; this.aim(); this.draw(); this.changed(); this.m.prompt(); }
  set(k, v) { this.values[k] = v; delete this.raw[k]; if (this.picks[k]?.length && typeof v === 'string' && v) delete this.picks[k]; this.changed(); }

  /** One number of a place. */
  axis(at, v) {
    const [k, i] = at.split(':');
    const f = this.field(k);
    const l = String(this.values[k] ?? '').split(',').map((x) => x.trim());
    const all = Array.from({ length: f.kind === 'uv' ? 2 : 3 }, (_, j) => (j === Number(i) ? v : l[j]) || '');
    this.set(k, all.some(Boolean) ? all.map((x) => x || '0').join(', ') : '');
  }

  // ───────────── on show

  one(f) {
    const a = `data-f3="${esc(f.k)}" aria-label="${esc(F.label(f.k))}"`;
    const v = this.values[f.k];
    const g = ROUND.test(f.k) ? 'radius' : GLYPH[f.kind] ?? 'options';
    let inside;
    if (PICKS.has(f.kind)) {
      const l = this.picks[f.k] ?? [];
      const text = l.length === 1 ? (l[0].type === 'place' ? l[0].uv.map((n) => +n.toFixed(3)).join(', ') : F.sayItem(l[0], (x) => this.m.called(x))) : l.length ? L(`${l.length}개`, `${l.length} chosen`) : f.k in this.raw ? L('고른 것', 'As chosen') : null;
      const typed = ['spot', 'uv', 'way'].includes(f.kind) && !l.length && !(f.k in this.raw);
      const parts = String(v ?? '').split(',').map((x) => x.trim());
      // A place is typed as two or three numbers, each in a row of its own.
      if (typed && (!v || parts.length > 1)) {
        const axes = [...(f.kind === 'uv' ? 'XY' : 'XYZ')].map((x, i) => `<div class="field">${icon(['tool:dim_h', 'tool:dim_v', 'height'][i])}<span>${esc(F.label(f.k))} ${x}</span>${amount(`data-axis3="${esc(f.k)}:${i}" aria-label="${esc(F.label(f.k))} ${x}" placeholder="0" data-step3=""`, parts[i] ?? '', f.kind === 'way' ? '' : 'mm')}</div>`).join('');
        return `<div class="field ${f.need ? 'need' : ''}">${icon(g)}<span title="${esc(F.label(f.k))}">${esc(F.label(f.k))}</span><span class="pick3 ${this.at === f.k ? 'on' : ''}"><button type="button" data-aim="${esc(f.k)}" title="${L('누르고 화면에서 고르세요', 'Press, then click in the view')}">${L('화면에서', 'In the view')}</button></span></div>${axes}`;
      }
      inside = `<span class="pick3 ${this.at === f.k ? 'on' : ''}">${typed ? `<input ${a} value="${esc(v ?? '')}" placeholder="${f.kind === 'uv' ? 'x, y' : 'x, y, z'}" spellcheck="false">` : `<button type="button" data-aim="${esc(f.k)}" title="${esc(L('누르고 화면에서 고르세요', 'Press, then click in the view'))}">${esc(text ?? L('고르기', 'Choose'))}</button>`}${typed ? `<button type="button" class="mark" data-aim="${esc(f.k)}" title="${L('화면에서 고르기', 'Pick in the view')}" aria-label="${L('화면에서 고르기', 'Pick in the view')}">${icon('snapentity')}</button>` : text ? `<button type="button" class="mark" data-unpick="${esc(f.k)}" title="${L('비우기', 'Clear')}" aria-label="${L('비우기', 'Clear')}">${icon('close')}</button>` : ''}</span>`;
    } else if (f.kind === 'check') inside = `<input type="checkbox" class="switch" ${a} ${v ? 'checked' : ''}>`;
    else if (f.kind === 'choice') inside = `<select ${a}>${f.need || v !== undefined ? '' : `<option value="">${L('보통', 'Usual')}</option>`}${f.choices.filter((c) => c).map((c) => `<option value="${esc(c)}" ${c === v ? 'selected' : ''}>${esc(F.choice(c))}</option>`).join('')}</select>`;
    else if (['sketch', 'component', 'feature', 'material', 'study'].includes(f.kind)) inside = `<select ${a}><option value="">${L('자동', 'Automatic')}</option>${this.m.list(f.kind).map(([id, name]) => `<option value="${esc(id)}" ${String(id) === String(v ?? '') ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select>`;
    else if (f.kind === 'colour') inside = `<input type="color" ${a} value="${esc(v ?? '#9aa7b8')}">`;
    else if (f.kind === 'file') inside = `<button type="button" class="btn" data-file3="${esc(f.k)}">${icon('open')}<span>${esc(v ?? L('파일 고르기…', 'Choose a file…'))}</span></button>`;
    else if (['length', 'angle', 'number', 'whole'].includes(f.kind)) inside = amount(`${a} ${f.hint ? `placeholder="${esc(f.hint)}" title="${esc(f.hint)}"` : ''} data-step3="${f.kind === 'angle' ? 5 : f.kind === 'whole' || /^count/.test(f.k) ? 1 : ''}"`, v, f.unit === '°' ? 'deg' : f.unit ?? '');
    else inside = `<span class="value3"><input ${a} value="${esc(v ?? '')}" spellcheck="false" autocomplete="off" ${f.hint ? `placeholder="${esc(f.hint)}" title="${esc(f.hint)}"` : ''} ${f.list ? 'list="list3"' : ''}>${f.unit ? `<i>${f.unit}</i>` : ''}${f.list ? `<datalist id="list3">${f.list.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}</span>`;
    return `<div class="field ${f.need ? 'need' : ''}">${icon(g)}<span title="${esc(F.label(f.k))}">${esc(F.label(f.k))}</span>${inside}</div>`;
  }
  html() {
    const c = this.command;
    const about = this.m.help(c.id);
    return `<form id="form3" autocomplete="off"><h3>${icon(`tool:3:${c.id}`)}<span>${esc(this.m.name(c.id))}${this.editing ? ` — ${L('고치기', 'change')}` : ''}</span></h3>${about ? `<p class="about3">${esc(about)}</p>` : ''}${this.first.map((f) => this.one(f)).join('')}${this.rest.length ? `<button type="button" class="fold ${this.open ? 'on' : ''}" data-more3>${icon('options')}<b>${L('다른 값', 'More values')}</b><small>${this.rest.length}</small></button>${this.open ? this.rest.map((f) => this.one(f)).join('') : ''}` : ''}<p class="fault" hidden></p></form>`;
  }
  foot() { return `<footer class="ends3">${button('finish', 'check', L('확인', 'OK'), { cls: 'primary', tip: `${L('확인', 'OK')} (Enter)` })}${this.editing || this.quiet ? '' : button('3again', 'reset', L('적용', 'Apply'), { tip: L('적용하고 이어서 하나 더 만듭니다.', 'Apply, then make another one.') })}${button('stop', 'close', L('취소', 'Cancel'), { tip: `${L('취소', 'Cancel')} (Esc)` })}</footer>`; }
  draw() { this.m.right(); this.fault(this.error); this.buttons(); }
  buttons() { const off = this.missing().length > 0; for (const b of document.querySelectorAll('.ends3 [data-act=finish], .ends3 [data-act="3again"], #ask [data-act=finish]')) b.disabled = off; }
  async click(t) {
    const aim = t.closest('[data-aim]');
    const un = t.closest('[data-unpick]');
    const file = t.closest('[data-file3]');
    if (aim) this.aimAt(aim.dataset.aim); else if (un) this.clear(un.dataset.unpick); else if (t.closest('[data-more3]')) { this.open = !this.open; this.draw(); } else if (file) {
      const f = await pickFile('', 'base64');
      if (!f) return;
      await this.m.engine.ask('put', { path: f.name, data: f.data });
      this.set(file.dataset.file3, f.name);
      this.draw();
    }
  }
  /** Keeps what was entered, for changing the feature later. */
  kept() { return { command: this.command.id, values: { ...this.values }, picks: structuredClone(this.picks), raw: { ...this.raw } }; }
}
