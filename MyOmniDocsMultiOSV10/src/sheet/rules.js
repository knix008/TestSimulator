// Rules of a sheet: the manager and editor of conditional formats, data validation, the menu of a filter
// and sorting by several levels. The core (cf.rs, validity.rs, filters.rs) applies them; this file asks.
import { colName, rangeName, parseRange } from './refs.js';
import { ICON_SETS, iconImage } from './celltext.js';
import { customLists } from './analysis.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const overlaps = (a, b) => a && b && a.r1 <= b.r2 && a.r2 >= b.r1 && a.c1 <= b.c2 && a.c2 >= b.c1;

// Controls of these dialogs: data-rk names the field.
const pick = (key, list, value, attrs = '') => `<select data-rk="${key}" ${attrs}>${list.map(([v, label]) => opt(v, label, value)).join('')}</select>`;
const line = (key, value, attrs = '') => `<input type="text" data-rk="${key}" value="${escapeHtml(value ?? '')}" spellcheck="false" ${attrs}/>`;
const onOff = (key, on) => `<label class="switch-wrap"><input type="checkbox" data-rk="${key}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
/** A colour that can be left out (its switch off). */
const tone = (key, value, usual, always = false) => `${always ? '' : `<label class="switch-wrap"><input type="checkbox" data-rk="${key}Use" aria-label="${escapeHtml(t('sheet.m.use'))}" ${value ? 'checked' : ''}/><span class="switch"></span></label>`}<input type="color" data-rk="${key}" value="${value || usual}"/>`;
const val = (box, key) => { const el = box.querySelector(`[data-rk="${key}"]`); return !el ? undefined : el.type === 'checkbox' ? el.checked : el.value; };
const colorOf = (box, key) => (val(box, `${key}Use`) === false ? null : val(box, key));
/** "A1:B4, D2" → [range, …] or null. */
const areasOf = (text) => { const list = String(text).split(/[,;\s]+/).filter(Boolean).map(parseRange); return list.length && list.every(Boolean) ? list : null; };
const areasText = (rule) => [rule.range, ...(rule.also ?? [])].map(rangeName).join(', ');

const OPS = ['between', 'notBetween', 'equal', 'notEqual', 'greater', 'less', 'greaterOrEqual', 'lessOrEqual'];
const PERIODS = ['today', 'yesterday', 'tomorrow', 'last7Days', 'thisWeek', 'lastWeek', 'nextWeek', 'thisMonth', 'lastMonth', 'nextMonth', 'thisYear', 'lastYear', 'nextYear'];
/** The twelve months of every year. */
export const MONTH_PERIODS = Array.from({ length: 12 }, (_, i) => `M${i + 1}`);
export const FILTER_PERIODS = ['today', 'yesterday', 'tomorrow', 'thisWeek', 'lastWeek', 'nextWeek', 'thisMonth', 'lastMonth', 'nextMonth', 'thisQuarter', 'lastQuarter', 'nextQuarter', 'thisYear', 'lastYear', 'nextYear', 'yearToDate', 'Q1', 'Q2', 'Q3', 'Q4'];
const KINDS = ['cellIs', 'text', 'date', 'top', 'average', 'repeated', 'state', 'expression', 'colorScale2', 'colorScale3', 'dataBar', 'iconSet'];
const POINTS = ['min', 'max', 'num', 'percent', 'percentile', 'formula', 'auto'];
const COND = ['>', '<', '>=', '<=', '=', '<>', 'contains', 'notContains', 'beginsWith', 'notBeginsWith', 'endsWith', 'notEndsWith', 'blank', 'notBlank'];

/** The name of a filter's period in the user's language. */
export function periodName(id) {
  const m = /^([MQ])(\d+)$/.exec(id);
  if (m) return t(m[1] === 'Q' ? 'sheet.m.quarterN' : 'sheet.m.monthN', { n: m[2] });
  return t(`sheet.m.period.${id}`);
}

const familyOf = (rule) => ({
  textContains: 'text', bottom: 'top', aboveAverage: 'average', belowAverage: 'average', duplicate: 'repeated', unique: 'repeated', blank: 'state', notBlank: 'state', error: 'state', notError: 'state',
  colorScale: (rule.colors ?? []).length === 2 ? 'colorScale2' : 'colorScale3', '': 'cellIs',
}[rule.type ?? ''] ?? rule.type);

/** A rule in words. */
export function ruleText(rule) {
  const [a = '', b = ''] = rule.values ?? [];
  switch (familyOf(rule)) {
    case 'cellIs': return `${t(`sheet.op.${rule.op ?? 'equal'}`)} ${['between', 'notBetween'].includes(rule.op) ? `${a} – ${b}` : a}`;
    case 'text': return `${t(`sheet.m.text.${rule.op ?? 'contains'}`)} "${a}"`;
    case 'date': return periodName(rule.op ?? 'today');
    case 'top': return `${t(`sheet.m.${rule.type}`)} ${rule.rank ?? 10}${rule.percent ? '%' : ''}`;
    case 'average': return `${t(`sheet.cf.kind.${rule.type}`)}${rule.stdDev ? ` (${rule.stdDev}σ)` : ''}`;
    case 'expression': return `=${String(a).replace(/^=/, '')}`;
    case 'iconSet': return `${t('sheet.m.kind.iconSet')} ${t(`sheet.m.icons.${rule.iconSet ?? '3TrafficLights1'}`)}`;
    case 'colorScale2': case 'colorScale3': return t('sheet.cf.kind.colorScale');
    case 'dataBar': return t('sheet.cf.kind.dataBar');
    default: return t(`sheet.cf.kind.${rule.type}`, null, t(`sheet.m.state.${rule.type}`, null, rule.type));
  }
}

/** What a rule looks like on a cell, as a small picture. */
export function ruleSample(rule) {
  const colors = rule.colors ?? [];
  const box = (css, body = '') => `<span class="cf-sample" style="${css}">${body}</span>`;
  if (rule.type === 'colorScale') return box(`background:linear-gradient(90deg, ${(colors.length ? colors : ['#f8696b', '#ffeb84', '#63be7b']).join(', ')})`);
  if (rule.type === 'dataBar') return box('', `<i style="background:${colors[0] ?? '#638ec6'}"></i>`);
  if (rule.type === 'iconSet') { const set = rule.iconSet ?? '3TrafficLights1'; const n = Number(set[0]); return box('', Array.from({ length: n }, (_, i) => iconImage(set, rule.reverse ? i : n - 1 - i, n > 3 ? 10 : 14)).join('')); }
  const s = rule.style ?? {};
  const deco = [s.underline && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ');
  return box([`background:${s.fill ?? '#fff'}`, `color:${s.color ?? '#111'}`, s.bold && 'font-weight:700', s.italic && 'font-style:italic', deco && `text-decoration:${deco}`, s.border?.top && `border-color:${s.border.top.color ?? '#000'}`].filter(Boolean).join(';'), '123');
}

export function rulesPart({ app, ed, S, has, C, currentRegion, looksLikeHeader }) {
  const put = (label, op) => ed().apply(label, Array.isArray(op) ? op : [op]);

  // ───────────────────────── conditional formats

  /** The manager: every rule of the sheet, the first one wins. */
  async function manager() {
    for (;;) {
      const e = ed();
      const list = e.sheet.conditional ?? [];
      const act = (id, glyph, label, off = false) => `<button type="button" class="icon-button" data-rm="${id}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${off ? 'disabled' : ''}>${icon(glyph)}</button>`;
      let action = null;
      await bodyDialog({
        title: t('sheet.m.cfManage'), glyph: 'shCfManage', width: 720, ok: t('action.close'),
        body: `<div class="rule-list">${list.map((rule, i) => `<div class="rule-row">${ruleSample(rule)}<span class="rule-text" title="${escapeHtml(ruleText(rule))}">${escapeHtml(ruleText(rule))}</span><code title="${escapeHtml(areasText(rule))}">${escapeHtml(areasText(rule))}</code><label class="check-chip" title="${escapeHtml(t('sheet.m.stopTip'))}"><input type="checkbox" data-rm-stop="${i}" ${rule.stopIfTrue ? 'checked' : ''}/>${escapeHtml(t('sheet.m.stop'))}</label><span class="rule-acts">${act(`up:${i}`, 'arrowUp', t('sheet.m.up'), i === 0)}${act(`down:${i}`, 'arrowDown', t('sheet.m.down'), i === list.length - 1)}${act(`edit:${i}`, 'edit', t('sheet.m.edit'))}${act(`copy:${i}`, 'copy', t('sheet.m.copyRule'))}${act(`delete:${i}`, 'trash', t('action.delete'))}</span></div>`).join('') || `<p class="muted">${escapeHtml(t('sheet.cf.none'))}</p>`}</div>
          <div class="insp-buttons"><button type="button" class="insp-button" data-rm="new">${icon('plus')}<span>${escapeHtml(t('sheet.m.cfNew'))}</span></button></div>`,
        onMount: (box) => {
          box.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-rm]');
            if (!b || b.disabled) return;
            action = b.dataset.rm;
            box.closest('.popup, .dialog')?.querySelector('[data-dialog-button="ok"]')?.click();
          });
          box.addEventListener('change', (ev) => {
            const at = ev.target.dataset.rmStop;
            if (at === undefined) return;
            const { stopIfTrue, ...rest } = ed().sheet.conditional[at]; void stopIfTrue;
            put('conditional', { op: 'conditional', sheet: S(), index: Number(at), rule: ev.target.checked ? { ...rest, stopIfTrue: true } : rest });
          });
        },
        read: () => true,
      });
      if (!action) return;
      const [kind, at] = action.split(':');
      const i = Number(at);
      const now = ed().sheet.conditional ?? [];
      if (kind === 'new') await editRule();
      else if (kind === 'edit') await editRule(i);
      else if (kind === 'copy') await put('conditional', { op: 'conditional', sheet: S(), index: null, rule: now[i] });
      else if (kind === 'delete') await put('conditional', { op: 'conditional', sheet: S(), index: i, rule: null });
      else { const j = kind === 'up' ? i - 1 : i + 1; await put('conditional', [{ op: 'conditional', sheet: S(), index: i, rule: now[j] }, { op: 'conditional', sheet: S(), index: j, rule: now[i] }]); }
    }
  }

  /** The editor of one rule (a new one for the selection without `index`). */
  async function editRule(index = null, family = 'cellIs') {
    const e = ed();
    const old = index === null ? null : e.sheet.conditional[index];
    let rule = old ? structuredClone(old) : { range: e.range, type: family, op: 'greater', values: [], style: { fill: '#ffc7ce', color: '#9c0006' } };
    let kind = old ? familyOf(old) : family;
    const points = (n, usual) => Array.from({ length: n }, (_, i) => rule.points?.[i] ?? usual[i]);
    const pointRow = (i, label, p, kinds, extra = '') => formRow('shCfPoint', label, `${pick(`pt${i}`, kinds.map((k) => [k, t(`sheet.m.point.${k}`)]), p.type)}${line(`pv${i}`, p.value, `aria-label="${escapeHtml(t('sheet.cf.value'))}"`)}${extra}`);

    /** The fields of the kind chosen. */
    const fields = () => {
      const [a = '', b = ''] = rule.values ?? [];
      const st = rule.style ?? {};
      const look = [
        `<h4 class="dialog-section">${icon('palette')}${escapeHtml(t('sheet.cf.format'))}</h4>`,
        formRow('fillColor', t('sheet.fillColor'), tone('fill', st.fill, '#ffc7ce')),
        formRow('textColor', t('sheet.fmt.color'), tone('color', st.color, '#9c0006')),
        formRow('bold', t('sheet.fmt.style'), ['bold', 'italic', 'underline', 'strike'].map((k) => `<label class="check-chip" title="${escapeHtml(t(`cmd.${k}`))}"><input type="checkbox" data-rk="${k}" ${st[k] ? 'checked' : ''}/>${icon(k)}</label>`).join('')),
        formRow('tableBorders', t('sheet.border.outside'), tone('border', st.border?.top?.color, '#000000')),
        formRow('shNumber', t('sheet.fmt.code'), line('numFmt', st.numFmt, `placeholder="${escapeHtml(t('sheet.m.keepFormat'))}"`)),
      ];
      switch (kind) {
        case 'cellIs': return [formRow('sort', t('sheet.condition'), pick('op', OPS.map((o) => [o, t(`sheet.op.${o}`)]), rule.op ?? 'greater')), formRow('edit', t('sheet.cf.value'), line('v1', a, 'autofocus')), formRow('edit', t('sheet.cf.and'), line('v2', b)), ...look];
        case 'text': return [formRow('textTool', t('sheet.condition'), pick('op', ['contains', 'notContains', 'beginsWith', 'endsWith'].map((o) => [o, t(`sheet.m.text.${o}`)]), rule.op ?? 'contains')), formRow('edit', t('sheet.cf.value'), line('v1', a, 'autofocus')), ...look];
        case 'date': return [formRow('calendar', t('sheet.condition'), pick('op', PERIODS.map((o) => [o, periodName(o)]), rule.op ?? 'today')), ...look];
        case 'top': return [formRow('shTopBottom', t('sheet.condition'), pick('type', [['top', t('sheet.m.top')], ['bottom', t('sheet.m.bottom')]], rule.type)), formRow('edit', t('sheet.cf.count'), `<input type="number" data-rk="rank" min="1" max="1000" value="${rule.rank ?? 10}"/>`), formRow('percent', t('sheet.m.percentOf'), onOff('percent', rule.percent)), ...look];
        case 'average': return [formRow('shAverage', t('sheet.condition'), pick('type', [['aboveAverage', t('sheet.cf.kind.aboveAverage')], ['belowAverage', t('sheet.cf.kind.belowAverage')]], rule.type)), formRow('check', t('sheet.m.orEqual'), onOff('equal', rule.equal)), formRow('edit', t('sheet.m.stdDev'), pick('stdDev', [['', t('sheet.none')], ['1', '1'], ['2', '2'], ['3', '3']], rule.stdDev ?? '')), ...look];
        case 'repeated': return [formRow('shDedupe', t('sheet.condition'), pick('type', [['duplicate', t('sheet.cf.kind.duplicate')], ['unique', t('sheet.cf.kind.unique')]], rule.type)), ...look];
        case 'state': return [formRow('check', t('sheet.condition'), pick('type', ['blank', 'notBlank', 'error', 'notError'].map((k) => [k, t(`sheet.m.state.${k}`)]), rule.type)), ...look];
        case 'expression': return [formRow('shFunction', t('sheet.m.formula'), line('v1', a, `autofocus placeholder="=A1&gt;B1"`)), `<p class="muted form-note">${escapeHtml(t('sheet.m.formulaNote', { cell: rangeName({ ...rule.range, r2: rule.range.r1, c2: rule.range.c1 }) }))}</p>`, ...look];
        case 'colorScale2': case 'colorScale3': {
          const n = kind === 'colorScale2' ? 2 : 3;
          const usual = n === 2 ? ['#ffffff', '#5a8ac6'] : ['#f8696b', '#ffeb84', '#63be7b'];
          const colors = (rule.colors ?? []).length === n ? rule.colors : usual;
          const p = points(n, n === 2 ? [{ type: 'min', value: '' }, { type: 'max', value: '' }] : [{ type: 'min', value: '' }, { type: 'percentile', value: '50' }, { type: 'max', value: '' }]);
          const names = n === 2 ? ['lowest', 'highest'] : ['lowest', 'middle', 'highest'];
          return names.map((k, i) => pointRow(i, t(`sheet.m.${k}`), p[i], ['min', 'num', 'percent', 'percentile', 'formula', 'max'], tone(`c${i}`, colors[i], usual[i], true)));
        }
        case 'dataBar': {
          const p = points(2, [{ type: 'auto', value: '' }, { type: 'auto', value: '' }]);
          return [
            pointRow(0, t('sheet.m.shortest'), p[0], POINTS.filter((k) => k !== 'max')), pointRow(1, t('sheet.m.longest'), p[1], POINTS.filter((k) => k !== 'min')),
            formRow('fillColor', t('sheet.fmt.color'), tone('c0', rule.colors?.[0] ?? '#638ec6', '#638ec6', true)), formRow('shCfSolid', t('sheet.m.solid'), onOff('solid', rule.solid)),
            formRow('tableBorders', t('sheet.m.barBorder'), tone('barBorder', rule.border, '#638ec6')), formRow('minus', t('sheet.m.negative'), tone('negColor', rule.negColor ?? '#ff0000', '#ff0000', true)),
            formRow('position', t('sheet.m.axis'), pick('axis', [['', t('sheet.m.axis.auto')], ['middle', t('sheet.m.axis.middle')], ['none', t('sheet.m.axis.none')]], rule.axis ?? '')),
            formRow('rotateRight', t('sheet.m.direction'), pick('dir', [['', t('sheet.m.dir.ltr')], ['rtl', t('sheet.m.dir.rtl')]], rule.dir ?? '')), formRow('eye', t('sheet.m.only'), onOff('only', rule.only)),
          ];
        }
        default: {
          const set = rule.iconSet ?? '3TrafficLights1';
          const n = Number(set[0]);
          const p = points(n, Array.from({ length: n }, (_, i) => ({ type: 'percent', value: String(Math.round((i * 100) / n)) })));
          const shown = (i) => (rule.own?.[i] ? (rule.own[i][0] ? iconImage(rule.own[i][0], rule.own[i][1]) : `<span class="cf-no-icon">–</span>`) : iconImage(set, rule.reverse ? n - 1 - i : i));
          return [
            formRow('shCfIcons', t('sheet.m.kind.iconSet'), `${pick('iconSet', ICON_SETS.map((k) => [k, t(`sheet.m.icons.${k}`)]), set)}<span class="cf-set">${Array.from({ length: n }, (_, i) => iconImage(set, i)).join('')}</span>`),
            ...Array.from({ length: n }, (_, k) => n - 1 - k).map((i) => formRow('shCfPoint', t('sheet.m.iconFrom', { n: i + 1 }), `<button type="button" class="icon-button" data-rk-icon="${i}" title="${escapeHtml(t('sheet.m.pickIcon'))}" aria-label="${escapeHtml(t('sheet.m.pickIcon'))}">${shown(i)}</button>${i ? `${pick(`pg${i}`, [['1', '≥'], ['0', '>']], p[i].gte === false ? '0' : '1')}${line(`pv${i}`, p[i].value, `aria-label="${escapeHtml(t('sheet.cf.value'))}"`)}${pick(`pt${i}`, ['num', 'percent', 'percentile', 'formula'].map((k) => [k, t(`sheet.m.point.${k}`)]), p[i].type)}` : `<span class="muted">${escapeHtml(t('sheet.m.theRest'))}</span>`}`)),
            formRow('shTranspose', t('sheet.m.reverse'), onOff('reverse', rule.reverse)), formRow('eye', t('sheet.m.only'), onOff('only', rule.only)),
          ];
        }
      }
    };
    /** The rule as the fields have it now. */
    const take = (box) => {
      const areas = areasOf(val(box, 'range')) ?? [rule.range, ...(rule.also ?? [])];
      const next = { range: areas[0], ...(areas.length > 1 ? { also: areas.slice(1) } : {}), type: kind, ...(rule.stopIfTrue ? { stopIfTrue: true } : {}) };
      const values = [val(box, 'v1'), val(box, 'v2')].filter((v) => v !== undefined);
      const list = (n) => Array.from({ length: n }, (_, i) => ({ type: val(box, `pt${i}`) ?? 'percent', value: ['min', 'max', 'auto'].includes(val(box, `pt${i}`)) ? '' : val(box, `pv${i}`) ?? '0', ...(val(box, `pg${i}`) === '0' ? { gte: false } : {}) }));
      if (kind === 'cellIs') Object.assign(next, { op: val(box, 'op'), values: ['between', 'notBetween'].includes(val(box, 'op')) ? values : values.slice(0, 1) });
      else if (kind === 'text') Object.assign(next, { type: 'textContains', values, ...(val(box, 'op') === 'contains' ? {} : { op: val(box, 'op') }) });
      else if (kind === 'date') next.op = val(box, 'op');
      else if (kind === 'top') Object.assign(next, { type: val(box, 'type'), rank: Math.max(1, Number(val(box, 'rank')) || 10), ...(val(box, 'percent') ? { percent: true } : {}) });
      else if (kind === 'average') Object.assign(next, { type: val(box, 'type'), ...(val(box, 'equal') ? { equal: true } : {}), ...(val(box, 'stdDev') ? { stdDev: Number(val(box, 'stdDev')) } : {}) });
      else if (kind === 'repeated' || kind === 'state') next.type = val(box, 'type');
      else if (kind === 'expression') next.values = values;
      else if (kind.startsWith('colorScale')) { const n = Number(kind.slice(-1)); Object.assign(next, { type: 'colorScale', colors: Array.from({ length: n }, (_, i) => val(box, `c${i}`)), points: list(n) }); } else if (kind === 'dataBar') {
        Object.assign(next, { colors: [val(box, 'c0')], points: list(2) });
        for (const k of ['solid', 'only']) if (val(box, k)) next[k] = true;
        if (colorOf(box, 'barBorder')) next.border = colorOf(box, 'barBorder');
        if (val(box, 'negColor') !== '#ff0000') next.negColor = val(box, 'negColor');
        if (val(box, 'axis')) next.axis = val(box, 'axis');
        if (val(box, 'dir')) next.dir = 'rtl';
      } else if (kind === 'iconSet') {
        const set = val(box, 'iconSet');
        Object.assign(next, { iconSet: set, points: list(Number(set[0])) });
        next.points[0] = { type: 'percent', value: '0' };
        for (const k of ['reverse', 'only']) if (val(box, k)) next[k] = true;
        if (rule.own && set === (rule.iconSet ?? '3TrafficLights1')) next.own = rule.own;
      }
      if (val(box, 'fillUse') !== undefined) {
        const st = {};
        for (const k of ['fill', 'color']) if (colorOf(box, k)) st[k] = colorOf(box, k);
        for (const k of ['bold', 'italic', 'underline', 'strike']) if (val(box, k)) st[k] = true;
        if (val(box, 'numFmt')) st.numFmt = val(box, 'numFmt');
        const edge = colorOf(box, 'border');
        if (edge) st.border = Object.fromEntries(['top', 'bottom', 'left', 'right'].map((k) => [k, { style: 'thin', color: edge }]));
        next.style = st;
      }
      return next;
    };
    const v = await bodyDialog({
      title: t(old ? 'sheet.m.cfEdit' : 'sheet.m.cfNew'), glyph: 'shCfNew', width: 600,
      body: `${formRows([formRow('table', t('sheet.range'), line('range', areasText(rule))), formRow('shConditional', t('sheet.m.ruleKind'), pick('kind', KINDS.map((k) => [k, t(`sheet.m.kind.${k}`)]), kind))], 150)}<div class="rule-fields" data-rule-fields></div>`,
      onMount: (box) => {
        const host = box.querySelector('[data-rule-fields]');
        const draw = () => { host.innerHTML = `${formRows(fields(), 150)}<div class="rule-sample">${ruleSample(kind === 'cellIs' || rule.type !== kind ? { ...rule, type: kind.startsWith('colorScale') ? 'colorScale' : kind } : rule)}</div>`; second(); };
        /** Only two-ended conditions have a second value; points like "lowest" have none. */
        const second = () => {
          const v2 = box.querySelector('[data-rk="v2"]');
          if (v2) v2.closest('.row').hidden = !['between', 'notBetween'].includes(val(box, 'op'));
          for (const el of box.querySelectorAll('[data-rk^="pt"]')) { const p = box.querySelector(`[data-rk="pv${el.dataset.rk.slice(2)}"]`); if (p) p.disabled = ['min', 'max', 'auto'].includes(el.value); }
        };
        const sample = () => { const s = host.querySelector('.rule-sample'); if (s) s.innerHTML = ruleSample(take(box)); };
        draw();
        box.addEventListener('change', (ev) => {
          const key = ev.target.dataset.rk;
          if (key === 'kind') { rule = { ...take(box), points: undefined, colors: undefined }; kind = ev.target.value; const firstType = { top: 'top', average: 'aboveAverage', repeated: 'duplicate', state: 'blank' }[kind]; rule = { range: rule.range, also: rule.also, type: firstType ?? kind, style: rule.style ?? { fill: '#ffc7ce', color: '#9c0006' }, values: kind === 'expression' ? ['='] : [] }; draw(); } else if (key === 'iconSet') { const set = ev.target.value; rule = { ...take(box), iconSet: set, points: undefined, own: undefined }; draw(); } else if (key === 'reverse') { rule = take(box); draw(); } else { if (/Use$/.test(key ?? '') === false && ev.target.type === 'color') { const use = box.querySelector(`[data-rk="${key}Use"]`); if (use) use.checked = true; } second(); sample(); }
        });
        box.addEventListener('input', sample);
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-rk-icon]');
          if (!b) return;
          const i = Number(b.dataset.rkIcon);
          const set = val(box, 'iconSet'); const n = Number(set[0]);
          const choose = (one) => { rule = take(box); rule.own ??= Array.from({ length: n }, (_, k) => [set, rule.reverse ? n - 1 - k : k]); rule.own[i] = one; draw(); };
          showMenu([{ label: t('sheet.m.noIcon'), icon: 'clear', run: () => choose(['', 0]) }, 'sep', ...ICON_SETS.filter((k) => /^(3Arrows|3TrafficLights1|3Symbols|3Flags|3Stars|3Triangles)$/.test(k)).flatMap((k) => [2, 1, 0].map((x) => ({ label: `${t(`sheet.m.icons.${k}`)} ${3 - x}`, flag: iconImage(k, x), run: () => choose([k, x]) })))], b);
        });
      },
      read: (box) => {
        if (!areasOf(val(box, 'range'))) { app.notify('warning', t('sheet.m.badRange')); return null; }
        const next = take(box);
        if (['cellIs', 'text', 'expression'].includes(kind) && !String(next.values?.[0] ?? '').replace(/^=/, '').trim()) { app.notify('warning', t('sheet.m.needValue')); return null; }
        return next;
      },
    });
    if (v) await put('conditional', { op: 'conditional', sheet: S(), index, rule: v });
  }

  // ───────────────────────── data validation

  async function validationDialog() {
    const e = ed();
    const range = e.range;
    const at = (e.sheet.validation ?? []).findIndex((v) => overlaps(v.range, range));
    const rule = at >= 0 ? e.sheet.validation[at] : { type: 'list', op: 'between', values: [], list: [], allowBlank: true, error: '' };
    const first = rule.type === 'list' ? (rule.list?.length ? rule.list.join(', ') : rule.values?.[0] ?? '') : rule.values?.[0] ?? '';
    const two = ['between', 'notBetween'];
    const v = await bodyDialog({
      title: t('sheet.validation'), glyph: 'shValidation', width: 560,
      body: formRows([
        formRow('table', t('sheet.range'), `<input type="text" data-dv="range" value="${rangeName(at >= 0 ? rule.range : range)}"/>`),
        formRow('shValidation', t('sheet.dv.allow'), `<select data-dv="type">${['any', 'list', 'whole', 'decimal', 'date', 'time', 'textLength', 'custom'].map((id) => opt(id, id === 'any' ? t('sheet.m.anyValue') : t(`sheet.dv.${id}`), rule.type)).join('')}</select>`),
        formRow('sort', t('sheet.dv.op'), `<select data-dv="op">${OPS.map((id) => opt(id, t(`sheet.op.${id}`), rule.op ?? 'between')).join('')}</select>`),
        formRow('edit', t('sheet.dv.values'), `<input type="text" data-dv="values" value="${escapeHtml(first)}" title="${escapeHtml(t('sheet.m.dvTip'))}" placeholder="${escapeHtml(t('sheet.m.dvTip'))}"/>`),
        formRow('edit', t('sheet.cf.and'), `<input type="text" data-dv="value2" value="${escapeHtml(rule.type === 'list' ? '' : rule.values?.[1] ?? '')}"/>`),
        formRow('check', t('sheet.dv.allowBlank'), `<label class="switch-wrap"><input type="checkbox" data-dv="blank" ${rule.allowBlank !== false ? 'checked' : ''}/><span class="switch"></span></label>`),
        formRow('list', t('sheet.m.dropdown'), `<label class="switch-wrap"><input type="checkbox" data-dv="dropdown" ${rule.noDropdown ? '' : 'checked'}/><span class="switch"></span></label>`),
        `<h4 class="dialog-section">${icon('info')}${escapeHtml(t('sheet.dv.prompt'))}</h4>`,
        formRow('textTool', t('sheet.m.msgTitle'), `<input type="text" data-dv="promptTitle" value="${escapeHtml(rule.promptTitle ?? '')}"/>`),
        formRow('comment', t('sheet.m.msgText'), `<input type="text" data-dv="prompt" value="${escapeHtml(rule.prompt ?? '')}"/>`),
        `<h4 class="dialog-section">${icon('warning')}${escapeHtml(t('sheet.m.onError'))}</h4>`,
        formRow('shValidationClear', t('sheet.m.errorStyle'), `<select data-dv="errorStyle">${['stop', 'warning', 'information', 'none'].map((id) => opt(id, t(`sheet.m.err.${id}`), rule.noError ? 'none' : rule.errorStyle ?? 'stop')).join('')}</select>`),
        formRow('textTool', t('sheet.m.msgTitle'), `<input type="text" data-dv="errorTitle" value="${escapeHtml(rule.errorTitle ?? '')}"/>`),
        formRow('warning', t('sheet.m.msgText'), `<input type="text" data-dv="error" value="${escapeHtml(rule.error ?? '')}"/>`),
      ]),
      extraButtons: at >= 0 ? [{ id: 'remove', label: t('sheet.clearValidation'), icon: 'trash', danger: true }] : [],
      onMount: (box) => {
        const row = (k) => box.querySelector(`[data-dv="${k}"]`).closest('.row');
        const show = () => {
          const type = box.querySelector('[data-dv="type"]').value;
          const op = box.querySelector('[data-dv="op"]').value;
          row('op').hidden = ['any', 'list', 'custom'].includes(type);
          row('values').hidden = type === 'any';
          row('value2').hidden = ['any', 'list', 'custom'].includes(type) || !two.includes(op);
          row('dropdown').hidden = type !== 'list';
        };
        box.addEventListener('change', show);
        show();
        box.closest('.popup, .dialog')?.querySelector('[data-dialog-button="remove"]')?.addEventListener('click', () => app.run('sh.clearValidation'));
      },
      read: (box) => {
        const get = (k) => box.querySelector(`[data-dv="${k}"]`);
        const r = parseRange(get('range').value);
        if (!r) { app.notify('warning', t('sheet.m.badRange')); return null; }
        const type = get('type').value;
        const op = get('op').value;
        const one = get('values').value.trim();
        const source = type === 'list' && (one.startsWith('=') || parseRange(one));
        let values = type === 'any' ? [] : type === 'list' ? (source ? [one.startsWith('=') ? one : `=${one}`] : []) : [one, get('value2').value.trim()].filter(Boolean);
        // "1, 10" in the first field is a pair as well.
        if (!['list', 'custom', 'any'].includes(type) && two.includes(op) && values.length === 1 && !one.startsWith('=') && one.includes(',')) values = one.split(',').map((s) => s.trim()).filter(Boolean);
        const next = { range: r, type, op, values, list: type === 'list' && !source ? one.split(',').map((s) => s.trim()).filter(Boolean) : [], allowBlank: get('blank').checked, prompt: get('prompt').value, error: get('error').value };
        if (type === 'list' && !get('dropdown').checked) next.noDropdown = true;
        if (get('promptTitle').value) next.promptTitle = get('promptTitle').value;
        if (get('errorTitle').value) next.errorTitle = get('errorTitle').value;
        const es = get('errorStyle').value;
        if (es === 'none') next.noError = true; else if (es !== 'stop') next.errorStyle = es;
        return next;
      },
    });
    if (v) put('validation', { op: 'validation', sheet: S(), index: at >= 0 ? at : null, rule: v });
  }

  /** Rings around the cells whose value breaks its rule (again: they go). */
  async function circleInvalid() {
    const e = ed();
    if (e.invalid?.length) { e.invalid = null; e.draw(); return; }
    const list = await app.core('sheet.invalid', { id: e.id, sheet: S() });
    e.invalid = list.map((x) => ({ ...x, sheet: S() }));
    e.draw();
    app.notify(list.length ? 'warning' : 'success', t(list.length ? 'sheet.m.invalidCount' : 'sheet.m.invalidNone', { n: list.length }));
  }

  // ───────────────────────── sorting by several levels

  async function sortDialog() {
    const e = ed();
    let range = e.range;
    if (range.r1 === range.r2) range = currentRegion(e, range.r1, range.c1);
    let header = looksLikeHeader(e, range);
    let across = false;
    let keys = [{ col: String(e.sel.active.c), dir: 'asc', on: '' }, { col: '', dir: 'asc', on: '' }, { col: '', dir: 'asc', on: '' }];
    const looks = new Map();
    const lists = customLists();
    const lines = () => {
      const out = [];
      if (across) for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 500); r += 1) out.push([r, `${t('sheet.m.row')} ${r + 1}${e.cell(r, range.c1)?.d ? ` — ${e.cell(r, range.c1).d}` : ''}`]);
      else for (let c = range.c1; c <= range.c2; c += 1) out.push([c, header && e.cell(range.r1, c)?.d ? `${colName(c)} — ${e.cell(range.r1, c).d}` : `${t('sheet.column')} ${colName(c)}`]);
      return out;
    };
    const looksOf = (k) => { const x = looks.get(Number(k.col)); return k.on === 'fill' ? x?.fills : k.on === 'font' ? x?.fonts : x?.icons; };
    const lookName = (k, v) => (v === null ? t(k.on === 'icon' ? 'sheet.m.noIcon' : 'sheet.m.noColor') : k.on === 'icon' ? `${t(`sheet.m.icons.${v[0]}`)} ${v[1] + 1}` : v);
    const draw = (box) => {
      box.querySelector('[data-sort-keys]').innerHTML = formRows(keys.map((k, i) => formRow(i ? 'sortRows' : 'sort', t(i ? 'sheet.thenBy' : 'sheet.sortBy'),
        `<select data-sort-col="${i}">${i ? opt('', t('sheet.none'), k.col) : ''}${lines().map(([c, label]) => opt(c, label, k.col)).join('')}</select><select data-sort-on="${i}" aria-label="${escapeHtml(t('sheet.m.sortOn'))}">${[['', 'sheet.m.on.values'], ...(across ? [] : [['fill', 'sheet.m.on.fill'], ['font', 'sheet.m.on.font'], ['icon', 'sheet.m.on.icon']])].map(([id, label]) => opt(id, t(label), k.on)).join('')}</select>${
          k.on ? `<select data-sort-look="${i}" aria-label="${escapeHtml(t('sheet.m.sortLook'))}">${(looksOf(k) ?? []).map((x, j) => opt(j, lookName(k, x), k.look ?? 0)).join('')}</select><select data-sort-dir="${i}">${opt('asc', t('sheet.m.onTop'), k.dir)}${opt('desc', t('sheet.m.atEnd'), k.dir)}</select>`
            : `<select data-sort-dir="${i}">${opt('asc', t('sheet.ascending'), k.dir)}${opt('desc', t('sheet.descending'), k.dir)}${lists.map((l, j) => opt(`list:${j}`, l.join(', '), k.dir)).join('')}</select>`}`)), 100);
    };
    const take = (box) => { keys = keys.map((k, i) => ({ col: box.querySelector(`[data-sort-col="${i}"]`).value, on: box.querySelector(`[data-sort-on="${i}"]`).value, dir: box.querySelector(`[data-sort-dir="${i}"]`).value, look: Number(box.querySelector(`[data-sort-look="${i}"]`)?.value ?? 0) })); };
    const v = await bodyDialog({
      title: t('sheet.sortCustom'), glyph: 'sort', width: 680,
      body: `${formRows([formRow('table', t('sheet.range'), `<input type="text" data-sort="range" value="${rangeName(range)}"/>`), formRow('tableHeader', t('sheet.hasHeader'), `<label class="switch-wrap"><input type="checkbox" data-sort="header" ${header ? 'checked' : ''}/><span class="switch"></span></label>`), formRow('shTranspose', t('sheet.m.across'), '<label class="switch-wrap"><input type="checkbox" data-sort="across"/><span class="switch"></span></label>'), formRow('caseChange', t('sheet.caseSensitive'), '<label class="switch-wrap"><input type="checkbox" data-sort="case"/><span class="switch"></span></label>')], 190)}<div data-sort-keys></div><div class="insp-buttons"><button type="button" class="insp-button" data-sort-add>${icon('plus')}<span>${escapeHtml(t('sheet.m.addLevel'))}</span></button></div>`,
      onMount: (box) => {
        draw(box);
        box.addEventListener('click', (ev) => { if (ev.target.closest('[data-sort-add]') && keys.length < 64) { take(box); keys.push({ col: '', dir: 'asc', on: '' }); draw(box); } });
        box.addEventListener('change', async (ev) => {
          const el = ev.target;
          if (el.dataset.sort === 'case') return;
          take(box);
          if (el.dataset.sort === 'header') header = el.checked;
          if (el.dataset.sort === 'range') range = parseRange(el.value) ?? range;
          if (el.dataset.sort === 'across') { across = el.checked; keys = keys.map((k, i) => ({ col: i ? '' : String(range.r1), dir: 'asc', on: '' })); }
          for (const k of keys) if (k.on && k.col !== '' && !looks.has(Number(k.col))) looks.set(Number(k.col), await app.core('sheet.columnLooks', { id: e.id, sheet: S(), range: { ...range, r1: range.r1 + (header ? 1 : 0) }, col: Number(k.col) }));
          if (el.dataset.sortDir === undefined && el.dataset.sortLook === undefined) draw(box);
        });
      },
      read: (box) => {
        take(box);
        return {
          range: parseRange(box.querySelector('[data-sort="range"]').value) ?? range, header: box.querySelector('[data-sort="header"]').checked && !across, across, caseSensitive: box.querySelector('[data-sort="case"]').checked,
          keys: keys.filter((k) => k.col !== '').map((k) => ({ [across ? 'row' : 'col']: Number(k.col), asc: k.dir !== 'desc', ...(k.on ? { on: k.on, look: looksOf(k)?.[k.look] ?? null } : {}), ...(k.dir.startsWith('list:') ? { custom: lists[Number(k.dir.slice(5))] ?? [] } : {}) })),
        };
      },
    });
    if (!v) return;
    const { across: side, ...op } = v;
    e.apply('sort', [{ op: 'sort', sheet: S(), ...op, ...(side ? { across: true } : {}) }]);
  }

  // ───────────────────────── the menu of a filter button

  /** The years, months and days of a column with dates: [{ y, months: [{ m, days: [d] }] }]. */
  function dateTree(e, col, from, to) {
    const years = new Map();
    const said = new Map(); // "y-m-d" → what its cells show
    for (let r = from; r <= to; r += 1) {
      const c = e.cell(r, col);
      if (c?.k !== 'n' || typeof c.v !== 'number') continue;
      const day = new Date(Math.round((Math.floor(c.v) - 25569) * 86400000));
      const [y, m, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
      if (!years.has(y)) years.set(y, new Map());
      if (!years.get(y).has(m)) years.get(y).set(m, new Set());
      years.get(y).get(m).add(d);
      said.set(`${y}-${m}-${d}`, [...(said.get(`${y}-${m}-${d}`) ?? []), c.d]);
    }
    const tree = [...years].sort((a, b) => b[0] - a[0]).map(([y, months]) => ({ y, months: [...months].sort((a, b) => a[0] - b[0]).map(([m, days]) => ({ m, days: [...days].sort((a, b) => a - b) })) }));
    return { tree, said };
  }

  async function filterMenu(e, col, anchor, tableName = null) {
    const tb = tableName ? (e.sheet.tables ?? []).find((x) => x.name === tableName) : null;
    const f = tb ? { range: { ...tb.range, r2: tb.range.r2 - (tb.totals ? 1 : 0) }, columns: tb.filter ?? {} } : e.sheet.filter;
    if (!f) return;
    const lastRow = tb ? f.range.r2 : Math.max(f.range.r2, e.sheet.rows - 1);
    const values = new Map();
    for (let r = f.range.r1 + 1; r <= lastRow; r += 1) { const d = e.cell(r, col)?.d ?? ''; values.set(d, (values.get(d) ?? 0) + 1); }
    const now = f.columns?.[col] ?? f.columns?.[String(col)];
    const looks = await app.core('sheet.columnLooks', { id: e.id, sheet: S(), range: { ...f.range, r1: f.range.r1 + 1, r2: Math.max(f.range.r1 + 1, lastRow) }, col }).catch(() => ({ fills: [], fonts: [], icons: [], dates: 0, numbers: 0 }));
    const dated = looks.dates > 0 && looks.dates >= looks.numbers;
    const { tree, said } = dated ? dateTree(e, col, f.range.r1 + 1, lastRow) : { tree: [], said: new Map() };
    const shown = new Set(now?.values ?? (now?.dates ? [] : [...values.keys()]));
    const dayOn = (y, m, d) => {
      if (!now?.values && !now?.dates) return true;
      return (now.dates ?? []).some((g) => g.y === y && (g.m === undefined || g.m === m) && (g.d === undefined || g.d === d)) || (said.get(`${y}-${m}-${d}`) ?? []).some((x) => now.values?.includes(x));
    };
    // A column of dates: its days in a tree; what is no date stays in the list under it.
    const texts = dated ? [...new Set(Array.from({ length: lastRow - f.range.r1 }, (_, i) => e.cell(f.range.r1 + 1 + i, col)).filter((c) => c?.k !== 'n').map((c) => c?.d ?? ''))]
      : [...values.keys()].sort((x, y) => String(x).localeCompare(String(y), undefined, { numeric: true }));
    const colors = [...looks.fills.filter((x, _, all) => x !== null || all.length > 1).map((x) => ['fill', x]), ...looks.fonts.filter((x, _, all) => x !== null || all.length > 1).map((x) => ['font', x]), ...looks.icons.filter((x, _, all) => x !== null || all.length > 1).map((x) => ['icon', x])];
    const hasLooks = looks.fills.length > 1 || looks.fonts.length > 1 || looks.icons.length > 1;
    const lookNow = ['fill', 'font', 'icon'].find((k) => now && k in now);
    const way = !now ? 'list' : now.op ? 'cond' : now.top !== undefined ? 'top' : now.average ? 'average' : now.period ? 'period' : lookNow ? 'look' : 'list';
    const cond = (key, op, value) => `<select data-fl="${key}">${opt('', t('sheet.none'), op ?? '')}${COND.map((o) => opt(o, t(`sheet.cond.${o}`, null, t(`sheet.m.cond.${o}`, null, o)), op ?? '')).join('')}</select><input type="text" data-fl="value${key === 'op' ? '' : '2'}" value="${escapeHtml(value ?? '')}"/>`;
    const leaf = (attrs, on, label, n) => `<label class="check-row"><input type="checkbox" ${attrs} ${on ? 'checked' : ''}/><span>${escapeHtml(label)}</span>${n === undefined ? '' : `<i>${n}</i>`}</label>`;
    const ways = [['list', 'sheet.m.way.list'], ['cond', 'sheet.m.way.cond'], ...(looks.numbers && !dated ? [['top', 'sheet.m.way.top'], ['average', 'sheet.m.way.average']] : []), ...(dated ? [['period', 'sheet.m.way.period']] : []), ...(hasLooks ? [['look', 'sheet.m.way.look']] : [])];
    const v = await bodyDialog({
      title: t('sheet.filterColumn', { col: colName(col) }), glyph: 'filter', width: 440,
      extraButtons: now ? [{ id: 'clear', label: t('sheet.clearFilter'), icon: 'filterClear' }] : [],
      body: `<div class="filter-dialog"><div class="insp-buttons"><button type="button" class="insp-button" data-fl="asc">${icon('shSortAsc')}<span>${escapeHtml(t('sheet.sortAsc'))}</span></button><button type="button" class="insp-button" data-fl="desc">${icon('shSortDesc')}<span>${escapeHtml(t('sheet.sortDesc'))}</span></button></div>
        ${formRows([formRow('filter', t('sheet.m.filterBy'), `<select data-fl="way">${ways.map(([id, label]) => opt(id, t(label), way)).join('')}</select>`)], 90)}
        <div class="filter-cond" data-way="cond">${formRows([formRow('filter', t('sheet.condition'), cond('op', now?.op, now?.value)), formRow('link', t('sheet.m.join'), `<select data-fl="join">${opt('and', t('sheet.m.and'), now?.or ? 'or' : 'and')}${opt('or', t('sheet.m.or'), now?.or ? 'or' : 'and')}</select>`), formRow('filter', t('sheet.condition'), cond('op2', now?.op2, now?.value2))], 90)}<p class="muted form-note">${escapeHtml(t('sheet.m.wildNote'))}</p></div>
        <div data-way="top">${formRows([formRow('shTopBottom', t('sheet.condition'), `<select data-fl="end">${opt('top', t('sheet.m.top'), now?.bottom ? 'bottom' : 'top')}${opt('bottom', t('sheet.m.bottom'), now?.bottom ? 'bottom' : 'top')}</select><input type="number" data-fl="count" min="1" max="500" value="${now?.top ?? 10}"/><select data-fl="unit">${opt('items', t('sheet.m.items'), now?.percent ? 'percent' : 'items')}${opt('percent', '%', now?.percent ? 'percent' : 'items')}</select>`)], 90)}</div>
        <div data-way="average">${formRows([formRow('shAverage', t('sheet.condition'), `<select data-fl="average">${opt('above', t('sheet.cf.kind.aboveAverage'), now?.average ?? 'above')}${opt('below', t('sheet.cf.kind.belowAverage'), now?.average ?? 'above')}</select>`)], 90)}</div>
        <div data-way="period">${formRows([formRow('calendar', t('sheet.condition'), `<select data-fl="period">${[...FILTER_PERIODS, ...MONTH_PERIODS].map((p) => opt(p, periodName(p), now?.period ?? 'thisMonth')).join('')}</select>`)], 90)}</div>
        <div class="filter-looks" data-way="look">${colors.map(([kind, x], i) => `<label class="check-row"><input type="radio" name="fl-look" data-fl-look="${i}" ${lookNow === kind && JSON.stringify(now[kind]) === JSON.stringify(x) ? 'checked' : ''}/><span>${escapeHtml(t(`sheet.m.on.${kind}`))}</span>${x === null ? `<b>${escapeHtml(t(kind === 'icon' ? 'sheet.m.noIcon' : 'sheet.m.noColor'))}</b>` : kind === 'icon' ? iconImage(x[0], x[1]) : `<b class="filter-tone" style="background:${x}" title="${x}"></b>`}</label>`).join('')}</div>
        <div data-way="list"><input type="text" data-fl="search" placeholder="${escapeHtml(t('sheet.searchValues'))}"/>
        <label class="check-row"><input type="checkbox" data-fl="all" ${!now || way !== 'list' ? 'checked' : ''}/><b>${escapeHtml(t('sheet.selectAllValues'))}</b></label>
        <div class="filter-values">${tree.map(({ y, months }) => `<details><summary>${leaf(`data-fl-group="${y}"`, months.every(({ m, days }) => days.every((d) => dayOn(y, m, d))), t('sheet.m.yearN', { n: y }))}</summary>${months.map(({ m, days }) => `<details><summary>${leaf(`data-fl-group="${y}-${m}"`, days.every((d) => dayOn(y, m, d)), t('sheet.m.monthN', { n: m }))}</summary>${days.map((d) => leaf(`data-fl-day="${y}-${m}-${d}"`, dayOn(y, m, d), t('sheet.m.dayN', { n: d }))).join('')}</details>`).join('')}</details>`).join('')}${texts.map((x) => leaf(`data-fl-value="${escapeHtml(x)}"`, shown.has(x) || way !== 'list', x || t('sheet.blanks'), values.get(x))).join('')}</div></div></div>`,
      onMount: (box) => {
        const show = () => { const w = box.querySelector('[data-fl="way"]').value; for (const el of box.querySelectorAll('[data-way]')) el.hidden = el.dataset.way !== w; };
        show();
        const boxes = () => [...box.querySelectorAll('[data-fl-value], [data-fl-day]')];
        /** A month is ticked when all its days are. */
        const groups = () => { for (const g of [...box.querySelectorAll('[data-fl-group]')].reverse()) { const own = boxes().filter((x) => x.dataset.flDay?.startsWith(`${g.dataset.flGroup}-`)); const n = own.filter((x) => x.checked).length; g.checked = n === own.length; g.indeterminate = n > 0 && n < own.length; } const n = boxes().filter((x) => x.checked).length; const all = box.querySelector('[data-fl="all"]'); all.checked = n === boxes().length; all.indeterminate = n > 0 && n < boxes().length; };
        groups();
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-fl="asc"], [data-fl="desc"]');
          if (b) { e.apply('sort', [{ op: 'sort', sheet: S(), range: { ...f.range, r2: lastRow }, keys: [{ col, asc: b.dataset.fl === 'asc' }], header: true }]); box.closest('.dialog')?.querySelector('[data-dialog-button="cancel"]')?.click(); }
        });
        box.addEventListener('change', (ev) => {
          const el = ev.target;
          if (el.dataset.fl === 'way') show();
          else if (el.dataset.fl === 'all') for (const x of boxes()) { if (!x.closest('label').hidden) x.checked = el.checked; } else if (el.dataset.flGroup) for (const x of boxes()) { if (x.dataset.flDay?.startsWith(`${el.dataset.flGroup}-`)) x.checked = el.checked; }
          if (el.type === 'checkbox') groups();
        });
        box.querySelector('[data-fl="search"]').addEventListener('input', (ev) => { const q = ev.target.value.toLowerCase(); for (const el of boxes()) { const off = Boolean(q) && !String(el.dataset.flValue ?? el.dataset.flDay).toLowerCase().includes(q); el.closest('label').hidden = off; } for (const d of box.querySelectorAll('.filter-values details')) { d.hidden = Boolean(q) && ![...d.querySelectorAll('[data-fl-day]')].some((x) => !x.closest('label').hidden); if (q) d.open = true; } });
        box.closest('.popup, .dialog')?.querySelector('[data-dialog-button="clear"]')?.addEventListener('click', () => send(null));
      },
      read: (box) => {
        const get = (k) => box.querySelector(`[data-fl="${k}"]`)?.value;
        switch (get('way')) {
          case 'cond': return { criteria: get('op') ? { op: get('op'), value: get('value'), ...(get('op2') ? { op2: get('op2'), value2: get('value2'), ...(get('join') === 'or' ? { or: true } : {}) } : {}) } : null };
          case 'top': return { criteria: { top: Math.max(1, Number(get('count')) || 10), ...(get('end') === 'bottom' ? { bottom: true } : {}), ...(get('unit') === 'percent' ? { percent: true } : {}) } };
          case 'average': return { criteria: { average: get('average') } };
          case 'period': return { criteria: { period: get('period') } };
          case 'look': { const i = box.querySelector('[data-fl-look]:checked')?.dataset.flLook; return i === undefined ? null : { criteria: { [colors[i][0]]: colors[i][1] } }; }
          default: break;
        }
        const list = [...box.querySelectorAll('[data-fl-value], [data-fl-day]')];
        // A search keeps only what it found.
        const on = list.filter((el) => el.checked && !(get('search') && el.closest('label').hidden));
        if (on.length === list.length) return { criteria: null };
        const days = on.filter((el) => el.dataset.flDay).map((el) => { const [y, m, d] = el.dataset.flDay.split('-').map(Number); return { y, m, d }; });
        return { criteria: { values: on.filter((el) => el.dataset.flValue !== undefined).map((el) => el.dataset.flValue), ...(days.length ? { dates: days } : {}) } };
      },
    });
    function send(criteria) {
      if (tb) e.apply('filter', [{ op: 'tableFilter', sheet: S(), table: tb.name, col, criteria }]);
      else e.apply('filter', [{ op: 'filterColumn', sheet: S(), col, criteria }]);
    }
    if (!v || (v.criteria === null && !now)) return;
    send(v.criteria);
    void anchor;
  }

  /** The criteria once more over the values as they are now. */
  function reapply() {
    const e = ed();
    const own = Object.entries(e.sheet.filter?.columns ?? {}).map(([col, criteria]) => ({ op: 'filterColumn', sheet: S(), col: Number(col), criteria }));
    const tables = (e.sheet.tables ?? []).flatMap((x) => Object.entries(x.filter ?? {}).map(([col, criteria]) => ({ op: 'tableFilter', sheet: S(), table: x.name, col: Number(col), criteria })));
    if (own.length + tables.length) e.apply('filter', [...own, ...tables]);
  }
  const filtered = () => has() && (Object.keys(ed().sheet.filter?.columns ?? {}).length > 0 || (ed().sheet.tables ?? []).some((x) => Object.keys(x.filter ?? {}).length));

  const commands = {
    'sh.cfManage': C('sheet.m.cfManage', 'shCfManage', () => manager()),
    'sh.cfNew': C('sheet.m.cfNew', 'shCfNew', () => editRule()),
    'sh.circleInvalid': C('sheet.m.circleInvalid', 'shCircleInvalid', () => circleInvalid(), { checked: () => has() && Boolean(ed().invalid?.length) }),
    'sh.reapplyFilter': C('sheet.m.reapplyFilter', 'shFilterAgain', () => reapply(), { enabled: filtered }),
  };
  return { commands, editRule, validationDialog, sortDialog, filterMenu };
}
