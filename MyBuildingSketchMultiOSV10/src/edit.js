// Tools that change what is there: align, offset, trim, extend, split, round, match. They work with
// the raw place of the pointer, because which side of a line was clicked matters.
import { ask } from './engine.js';
import { L } from './i18n.js';
import { esc, say } from './ui.js';
import { bulge } from './plan.js';

/** What stands in the tool row beside a tool: [key, ko, en, kind, value, options]. */
const CASES = [['dead', '고정', 'Dead'], ['live', '적재', 'Live'], ['snow', '적설', 'Snow'], ['wind', '풍', 'Wind'], ['seismic', '지진', 'Seismic']];
const USES = [['gross', '바닥면적', 'Gross'], ['net', '전용', 'Net'], ['common', '공용', 'Common'], ['parking', '주차', 'Parking'], ['none', '제외', 'Not counted']];
export const FORMS = [['', '돌출', 'Extrusion'], ['blend', '블렌드', 'Blend'], ['loft', '로프트', 'Loft'], ['revolve', '회전', 'Revolve']];
let list = null;
export const details = () => list ??= ask('details');
/** The views that a drawing can point to. */
export const views = (app) => app.state.views.filter((v) => ['section', 'callout', 'draft', 'legend'].includes(v.kind)).map((v) => [v.id, v.name, v.name]);
const FIELDS = {
  dim: [['mode', '치수 방식', 'Kind', 'select', '', [['', '이어서', 'Chain'], ['base', '한 점에서 (기준선)', 'From one line'], ['ord', '좌표식', 'Ordinate']]], ['along', '방향', 'Along', 'select', '', [['', '두 점 사이', 'The points'], ['x', '가로', 'Across'], ['y', '세로', 'Up']]], ['off', '떨어진 거리', 'Beside by', 'number', 800], ['prefix', '앞 글자', 'Before', 'text', ''], ['suffix', '뒤 글자', 'After', 'text', '']],
  detail: [['part', '상세 부품', 'Detail', 'select', 'h-section', () => details().map((d) => [d.id, d.ko, d.en])], ['width', '너비', 'Width', 'number', '', (app) => detailOf(app).width], ['depth', '높이', 'Height', 'number', '', (app) => detailOf(app).depth], ['mirror', '뒤집기', 'Mirrored', 'check', false]],
  north: [['size', '크기', 'Size', 'number', 1200]], scalebar: [['size', '한 칸', 'One part', 'number', 1000]], batting: [['width', '두께', 'Thickness', 'number', 100]], viewref: [['to', '가리킬 뷰', 'View', 'select', '', views]], parking: [['accessible', '장애인용 칸', 'Accessible stalls', 'number', 0]],
  align: [['lock', '맞춘 뒤 잠그기', 'Lock when aligned', 'check', false]], offset: [['by', '거리', 'Distance', 'number', 1000], ['copy', '복사', 'Copy', 'check', true]], split: [['gap', '틈', 'Gap', 'number', 0]], round: [['r', '반지름', 'Radius', 'number', 1000]],
  match: [['all', '크기·값까지', 'Values too', 'check', false]], load: [['fz', '크기', 'Size', 'number', 10], ['case', '하중 종류', 'Load case', 'select', 'live', CASES]], area: [['use', '용도', 'Counts as', 'select', 'gross', USES]], form: [['form', '만드는 방법', 'Made by', 'select', '', FORMS]],
  radius: [['what', '잴 것', 'Measure', 'select', 'radius', [['radius', '반지름', 'Radius'], ['arclength', '호 길이', 'Arc length']]]], keynote: [['key', '번호', 'Key', 'select', '', (app) => [['', '부재의 키노트', 'As the element says'], ...(app.state.info.keynotes ?? []).map(([k, t]) => [k, `${k} ${t}`.slice(0, 40), `${k} ${t}`.slice(0, 40)])]]],
};
const detailOf = (app) => details().find((d) => d.id === value(app, 'part')) ?? details()[0];
export const loadCases = () => CASES.map(([v, k, e]) => [v, L(k, e)]);
export const areaUses = () => USES.map(([v, k, e]) => [v, L(k, e)]);
export const value = (app, k) => app.values[`${app.tool}.${k}`] ?? FIELDS[app.tool]?.find((f) => f[0] === k)?.[4];
/** The words and choices of a note once it is drawn: [key, label, kind, options]. */
export const chosen = (app, kind) => (FIELDS[kind] ?? []).filter((f) => f[3] !== 'number').map(([k, ko, en, type, , options]) => [k, L(ko, en), type, (typeof options === 'function' ? options(app) : options)?.map(([v, a, b]) => [v, L(a, b)])]);
export const fields = (app) => (FIELDS[app.tool] ?? []).map(([k, ko, en, kind, , options]) => {
  const v = value(app, k);
  const name = `data-value="${k}" aria-label="${esc(L(ko, en))}"`;
  if (kind === 'check') return `<label class="check"><input type="checkbox" ${name} ${v ? 'checked' : ''}><span>${L(ko, en)}</span></label>`;
  return `<label class="field value"><span>${L(ko, en)}</span>${kind === 'text' ? `<input class="short" ${name} value="${esc(v)}">` : kind === 'select' ? `<select ${name}>${(typeof options === 'function' ? options(app) : options).map(([o, a, b]) => `<option value="${o}" ${o === v ? 'selected' : ''}>${esc(L(a, b))}</option>`).join('')}</select>` : `<input type="number" step="any" ${name} value="${v}" ${options ? `placeholder="${options(app)}"` : ''} ${k === 'accessible' ? 'min="0" step="1" data-unit=""' : k === 'fz' ? 'data-unit="kN"' : k === 'by' || k === 'width' || k === 'depth' || k === 'size' ? 'data-unit="mm"' : ''}>`}</label>`;
}).join('');
export const setValue = (app, t) => { app.values[`${app.tool}.${t.dataset.value}`] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? '' : Number(t.value)) : t.value; if (['part'].includes(t.dataset.value)) { delete app.values[`${app.tool}.width`]; delete app.values[`${app.tool}.depth`]; app.optionsRow(); } app.held?.(); };

export const HELP = {
  align: ['기준이 될 선이나 면을 누르고, 맞출 부재를 차례로 누르세요.', 'Click the line or face to align to, then the elements to move.'], offset: ['부재에서 옮길 쪽을 누르세요.', 'Click an element on the side it should go to.'],
  trim: ['남길 쪽을 눌러 두 선을 모서리로 만드세요.', 'Click two lines on the parts that stay; they meet in a corner.'], extend: ['경계가 될 부재를 누르고, 늘릴 부재의 끝을 누르세요.', 'Click the boundary, then the end that reaches for it.'],
  split: ['나눌 자리를 누르세요.', 'Click where it is divided.'], round: ['두 선을 차례로 누르면 모서리가 둥글어집니다.', 'Click two lines; their corner gets round.'], match: ['본보기를 누르고, 같게 만들 부재를 차례로 누르세요.', 'Click the model, then the elements to make like it.'],
};
/** The ground, areas and texts lie under everything: the tools reach through them. */
export const THROUGH = ['room', 'site', 'terrain', 'area', 'lot', 'image', 'note', 'grid', 'cloud', 'shaft'];

/** A click with one of these tools at the raw place `p` on `hit`. */
export function press(app, p, hit) {
  if (!hit) { say(L('부재를 누르세요.', 'Click an element.'), true); return; }
  const v = (k) => value(app, k);
  const id = hit.id;
  const from = app.from;
  const take = () => { app.from = { id, p }; app.selected = new Set([id]); app.status(); app.mark(); };
  const two = (fn) => { if (!from) { take(); return; } if (from.id === id) return; app.from = null; app.selected.clear(); app.do(fn); };
  switch (app.tool) {
    case 'align': if (!from) take(); else if (from.id !== id) app.do(() => ask('align', { to: from.id, at: from.p, ids: [id], lock: v('lock') })); break;
    case 'offset': {
      const e = ask('get', { ids: [id] })[0].elem;
      const by = Math.abs(v('by') || 0);
      app.do(() => ask('offset', { ids: [id], by: side(e, p) * by, copy: v('copy') }));
      break;
    }
    case 'trim': two(() => { ask('corner', { a: from.id, b: id, pa: from.p, pb: p }); return true; }); break;
    case 'round': two(() => ask('round', { a: from.id, b: id, pa: from.p, pb: p, r: v('r') })); break;
    case 'extend': if (!from) take(); else if (from.id !== id) app.do(() => { ask('extend', { to: from.id, id, at: p }); return true; }); break;
    case 'split': app.do(() => ask('split', { id, at: p, gap: v('gap') })); break;
    case 'match': if (!from) take(); else if (from.id !== id) app.do(() => ask('match', { from: from.id, ids: [id], all: v('all') })); break;
    default:
  }
}
/** +1 to the left of a line or outside an outline, −1 to the other side. */
function side(e, p) {
  const n = e.path.length;
  const closed = !['wall', 'curtain', 'beam', 'brace', 'duct', 'pipe', 'tray', 'railing', 'truss', 'divider', 'ramp', 'stair', 'conduit', 'wire', 'parking', 'mline'].includes(e.cat) && n > 2;
  if (closed) return e.path.reduce((r, a, i) => { const b = e.path[(i + 1) % n]; return (a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] ? !r : r; }, false) ? -1 : 1;
  let best = null;
  for (let i = 0; i + 1 < n; i++) {
    const [a, b] = [e.path[i], e.path[i + 1]];
    const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l));
    const d = Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]);
    if (!best || d < best.d) best = { d, s: bulge(a, b, p) < 0 ? -1 : 1 };
  }
  return best?.s ?? 1;
}
