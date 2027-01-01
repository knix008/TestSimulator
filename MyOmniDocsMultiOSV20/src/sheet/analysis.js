// Data analysis for the spreadsheet: the Solver, the analysis tools (statistics, tests, ANOVA,
// smoothing, random numbers, sampling, rank, Fourier), Flash Fill, Fill Series, custom lists, the
// advanced filter and Consolidate. The core does the work (crates/sheetcore/src/solver.rs,
// analysis.rs, flashfill.rs, anaops.rs); this file asks and shows.

import { cellName, rangeName } from './refs.js';
import { section, row, buttons } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const LISTS_KEY = 'omnidocs.sheet.customLists';

/** The user's custom lists (used by autofill and sort). */
export function customLists() {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(LISTS_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((l) => Array.isArray(l) && l.length > 1).map((l) => l.map(String)) : [];
  } catch { return []; }
}

function storeLists(lists) {
  try { globalThis.localStorage?.setItem(LISTS_KEY, JSON.stringify(lists)); } catch { /* storage off */ }
}

/** "Mon, Tue, Wed" lines → lists. */
const parseLists = (textValue) => String(textValue ?? '').split(/\r?\n/).map((line) => line.split(/[,;\t]/).map((s) => s.trim()).filter(Boolean)).filter((l) => l.length > 1);

const TOOLS = ['descriptive', 'histogram', 'correlation', 'covariance', 'regression', 'tTest', 'zTest', 'fTest', 'anova', 'movingAverage', 'smoothing', 'random', 'sampling', 'rank', 'fourier'];
const TOOL_ICONS = { descriptive: 'shAnaDescriptive', histogram: 'shAnaHistogram', correlation: 'shAnaCorrelation', covariance: 'shAnaCovariance', regression: 'shAnaRegression', tTest: 'shAnaTTest', zTest: 'shAnaZTest', fTest: 'shAnaFTest', anova: 'shAnaAnova', movingAverage: 'shAnaMovingAvg', smoothing: 'shAnaSmoothing', random: 'shAnaRandom', sampling: 'shAnaSampling', rank: 'shAnaRank', fourier: 'shAnaFourier' };
const toolId = (tool) => `sh.ana${tool[0].toUpperCase()}${tool.slice(1)}`;
const CONSOLIDATE_FUNCS = ['sum', 'count', 'average', 'max', 'min', 'product', 'countNums', 'stdev', 'stdevp', 'var', 'varp'];
const CON_OPS = ['<=', '=', '>=', 'int', 'bin', 'dif'];

export function analysisPart(ctx) {
  const { app, ed, S, has, C } = ctx;
  const L = (k, vars) => t(`sheet.ana.${k}`, vars);

  // The lists reach the core when the spreadsheet starts and whenever they change.
  const sendLists = () => Promise.resolve(app.core?.('sheet.setLists', { lists: customLists() })).catch(() => {});
  setTimeout(sendLists, 0);

  const sel = () => rangeName(ed().range);
  const yesNo = (id, label, glyph, value = false) => ({ id, label, icon: glyph, type: 'checkbox', value });
  const field = (id, label, glyph, value = '', extra = {}) => ({ id, label, icon: glyph, value, ...extra });
  const choice = (id, label, glyph, value, options) => ({ id, label, icon: glyph, type: 'select', value, options });
  const outputFields = () => [
    choice('output', L('output'), 'shAnaOutput', 'newSheet', [['newSheet', L('newSheet')], ['range', L('range')]]),
    field('at', L('at'), 'goTo', '', { placeholder: 'H1, Sheet2!A1' }),
  ];
  const grouped = () => choice('grouped', L('grouped'), 'columns', 'columns', [['columns', L('columns')], ['rows', L('rows')]]);
  const labelsField = (v = false) => yesNo('labels', L('labels'), 'tableHeader', v);
  const alphaField = () => field('alpha', L('alpha'), 'percent', '0.05', { type: 'number', min: 0, max: 1, step: 0.01 });

  /** The fields of each tool's dialog and how its values become the op's params. */
  const forms = {
    descriptive: () => ({ fields: [field('input', L('input'), 'table', sel()), grouped(), labelsField(), yesNo('summary', L('summary'), 'shAnaDescriptive', true), field('confidence', L('confidence'), 'percent', '95', { type: 'number', min: 0, max: 99.99 }), field('kthLargest', L('kthLargest'), 'shSortDesc', '0', { type: 'number', min: 0 }), field('kthSmallest', L('kthSmallest'), 'shSortAsc', '0', { type: 'number', min: 0 })] }),
    histogram: () => ({ fields: [field('input', L('input'), 'table', sel()), field('bins', L('bins'), 'shAnaHistogram', ''), labelsField(), yesNo('pareto', L('pareto'), 'shSortDesc'), yesNo('cumulative', L('cumulative'), 'percent'), yesNo('chart', L('chart'), 'chartIcon', true)] }),
    correlation: () => ({ fields: [field('input', L('input'), 'table', sel()), grouped(), labelsField()] }),
    covariance: () => ({ fields: [field('input', L('input'), 'table', sel()), grouped(), labelsField()] }),
    regression: () => ({ fields: [field('input', L('inputY'), 'table', ''), field('input2', L('inputX'), 'table', ''), labelsField(), yesNo('zeroConstant', L('zeroConstant'), 'shAnaRegression'), field('confidence', L('confidence'), 'percent', '95', { type: 'number', min: 0, max: 99.99 }), yesNo('residuals', L('residuals'), 'shAnaRegression'), yesNo('standardized', L('standardized'), 'shAnaRegression'), yesNo('lineFit', L('lineFit'), 'chartIcon')] }),
    tTest: () => ({ tool: (v) => v.kind, fields: [choice('kind', L('testKind'), 'shAnaTTest', 'tTestPaired', [['tTestPaired', L('paired')], ['tTestEqual', L('equal')], ['tTestUnequal', L('unequal')]]), field('input', L('var1'), 'table', ''), field('input2', L('var2'), 'table', ''), field('difference', L('difference'), 'shAnaTTest', '0', { type: 'number' }), labelsField(), alphaField()] }),
    zTest: () => ({ fields: [field('input', L('var1'), 'table', ''), field('input2', L('var2'), 'table', ''), field('difference', L('difference'), 'shAnaZTest', '0', { type: 'number' }), field('variance1', L('variance1'), 'shAnaZTest', '1', { type: 'number', min: 0 }), field('variance2', L('variance2'), 'shAnaZTest', '1', { type: 'number', min: 0 }), labelsField(), alphaField()] }),
    fTest: () => ({ fields: [field('input', L('var1'), 'table', ''), field('input2', L('var2'), 'table', ''), labelsField(), alphaField()] }),
    anova: () => ({ tool: (v) => v.kind, fields: [choice('kind', L('anovaKind'), 'shAnaAnova', 'anova1', [['anova1', L('anova1')], ['anova2', L('anova2')], ['anova2rep', L('anova2rep')]]), field('input', L('input'), 'table', sel()), grouped(), labelsField(), field('rows', L('rowsPerSample'), 'rowBelow', '2', { type: 'number', min: 2 }), alphaField()] }),
    movingAverage: () => ({ fields: [field('input', L('input'), 'table', sel()), labelsField(), field('interval', L('interval'), 'shAnaMovingAvg', '3', { type: 'number', min: 2 }), yesNo('stdErrors', L('stdErrors'), 'shAnaMovingAvg'), yesNo('chart', L('chart'), 'chartIcon')] }),
    smoothing: () => ({ fields: [field('input', L('input'), 'table', sel()), labelsField(), field('damping', L('damping'), 'shAnaSmoothing', '0.3', { type: 'number', min: 0, max: 1, step: 0.05 }), yesNo('stdErrors', L('stdErrors'), 'shAnaSmoothing'), yesNo('chart', L('chart'), 'chartIcon')] }),
    random: () => ({
      fields: [
        field('variables', L('numVariables'), 'columns', '1', { type: 'number', min: 1 }), field('count', L('count'), 'rowBelow', '10', { type: 'number', min: 1 }),
        choice('distribution', L('distribution'), 'shAnaRandom', 'uniform', ['uniform', 'normal', 'bernoulli', 'binomial', 'poisson', 'patterned', 'discrete'].map((k) => [k, L(`dist.${k}`)])),
        field('p1', L('p1'), 'shAnaRandom', '0'), field('p2', L('p2'), 'shAnaRandom', '1'),
        field('from', L('from'), 'shAnaRandom', '1', { type: 'number' }), field('to', L('to'), 'shAnaRandom', '10', { type: 'number' }), field('step', L('step'), 'shAnaRandom', '1', { type: 'number' }),
        field('repeatNumber', L('repeatNumber'), 'refresh', '1', { type: 'number', min: 1 }), field('repeatSequence', L('repeatSequence'), 'refresh', '1', { type: 'number', min: 1 }),
        field('values', L('values'), 'table', ''), field('seed', L('seed'), 'shAnaRandom', '', { type: 'number', min: 0 }),
      ],
      input: false,
    }),
    sampling: () => ({ fields: [field('input', L('input'), 'table', sel()), labelsField(), choice('method', L('method'), 'shAnaSampling', 'periodic', [['periodic', L('periodic')], ['random', L('randomly')]]), field('period', L('period'), 'shAnaSampling', '2', { type: 'number', min: 1 }), field('count', L('samples'), 'rowBelow', '5', { type: 'number', min: 1 }), field('seed', L('seed'), 'shAnaRandom', '', { type: 'number', min: 0 })] }),
    rank: () => ({ fields: [field('input', L('input'), 'table', sel()), grouped(), labelsField()] }),
    fourier: () => ({ fields: [field('input', L('input'), 'table', sel()), labelsField(), yesNo('inverse', L('inverse'), 'shAnaFourier')] }),
  };

  async function toolDialog(tool) {
    const e = ed();
    const spec = forms[tool]();
    const v = await formDialog({ title: L(tool), icon: TOOL_ICONS[tool], fields: [...spec.fields, ...outputFields()], width: 520, labelWidth: 210, maxHeight: 460 });
    if (!v) return false;
    const params = { ...v };
    delete params.output; delete params.at; delete params.kind;
    for (const [k, x] of Object.entries(params)) if (x === '' || x === null) delete params[k];
    const op = { op: 'analysis', sheet: S(), tool: spec.tool ? spec.tool(v) : tool, params, output: v.output || 'newSheet' };
    if (op.output === 'range') op.at = String(v.at ?? '').trim();
    return e.apply(`analysis:${tool}`, [op]);
  }

  // ───────────────────────── Solver

  const model = () => ed().sheet.solver ?? null;
  const conRow = (c = {}) => `<div class="ana-con" data-ana-con>
    <input type="text" data-ana-c="left" value="${escapeHtml(c.left ?? '')}" placeholder="B2" spellcheck="false" aria-label="${escapeHtml(L('cellRef'))}"/>
    <select data-ana-c="op" aria-label="${escapeHtml(L('relation'))}">${CON_OPS.map((o) => opt(o, L(`op.${o}`), c.op ?? '<=')).join('')}</select>
    <input type="text" data-ana-c="right" value="${escapeHtml(c.right ?? '')}" placeholder="10" spellcheck="false" aria-label="${escapeHtml(L('constraint'))}"/>
    <button type="button" class="icon-button" data-ana-del title="${escapeHtml(L('deleteConstraint'))}" aria-label="${escapeHtml(L('deleteConstraint'))}">${icon('trash')}</button></div>`;

  function readModel(box) {
    const q = (k) => box.querySelector(`[data-ana-s="${k}"]`);
    const m = {
      objective: q('objective').value.trim(), goal: q('goal').value, value: Number(q('value').value) || 0,
      variables: q('variables').value.trim(),
      constraints: [...box.querySelectorAll('[data-ana-con]')].map((r) => ({ left: r.querySelector('[data-ana-c="left"]').value.trim(), op: r.querySelector('[data-ana-c="op"]').value, right: r.querySelector('[data-ana-c="right"]').value.trim() })).filter((c) => c.left && (c.right || ['int', 'bin', 'dif'].includes(c.op))),
      nonNegative: q('nonNegative').checked, method: q('method').value,
      precision: Number(q('precision').value) || 1e-6, maxIterations: Math.max(1, Math.round(Number(q('maxIterations').value) || 1000)),
      maxTime: Math.max(0, Number(q('maxTime').value) || 0), intTolerance: Math.max(0, Number(q('intTolerance').value) || 0),
      multistart: q('multistart').checked, seed: Math.max(1, Math.round(Number(q('seed').value) || 1)),
      population: Math.min(2000, Math.max(4, Math.round(Number(q('population').value) || 100))),
      mutation: Math.min(1, Math.max(0, Number(q('mutation').value) || 0)), noImprove: Math.max(0, Number(q('noImprove').value) || 0),
    };
    if (!m.objective || !m.variables) { box.querySelector('[data-ana-msg]').textContent = L('needCells'); return null; }
    return m;
  }

  async function solverDialog() {
    const e = ed();
    const m = model() ?? { objective: cellName(e.sel.active.r, e.sel.active.c), goal: 'max', value: 0, variables: '', constraints: [], nonNegative: true, method: 'auto', precision: 1e-6, maxIterations: 1000, maxTime: 0, intTolerance: 1, multistart: false, seed: 1 };
    const sw = (k, on) => `<label class="switch-wrap"><input type="checkbox" data-ana-s="${k}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
    const inp = (k, v, type = 'text', extra = '') => `<input type="${type}" data-ana-s="${k}" value="${escapeHtml(String(v ?? ''))}" spellcheck="false" ${extra}/>`;
    const body = `${formRows([
      formRow('shAnaSolver', L('objective'), inp('objective', m.objective)),
      formRow('shGoalSeek', L('goal'), `<span class="ana-goal"><select data-ana-s="goal">${['max', 'min', 'value'].map((g) => opt(g, L(`goal.${g}`), m.goal)).join('')}</select>${inp('value', m.value ?? 0, 'number', 'step="any"')}</span>`),
      formRow('edit', L('variables'), inp('variables', m.variables, 'text', 'placeholder="B2:B4"')),
    ], 190)}
      <div class="ana-cons-head">${icon('shAnaConstraint')}<span>${escapeHtml(L('constraints'))}</span><button type="button" class="insp-button" data-ana-add>${icon('plus')}<span>${escapeHtml(L('addConstraint'))}</span></button></div>
      <div class="ana-cons" data-ana-cons>${(m.constraints ?? []).map(conRow).join('')}</div>
      ${formRows([
        formRow('shAnaNonNeg', L('nonNegative'), sw('nonNegative', m.nonNegative !== false)),
        formRow('shAnaMethod', L('method'), `<select data-ana-s="method">${['auto', 'simplex', 'grg', 'evo'].map((k) => opt(k, L(`method.${k}`), m.method ?? 'auto')).join('')}</select>`),
        formRow('ruler', L('precision'), inp('precision', m.precision ?? 1e-6, 'number', 'step="any" min="0"')),
        formRow('refresh', L('maxIterations'), inp('maxIterations', m.maxIterations ?? 1000, 'number', 'min="1"')),
        formRow('clock', L('maxTime'), inp('maxTime', m.maxTime ?? 0, 'number', 'min="0" step="any"')),
        formRow('percent', L('intTolerance'), inp('intTolerance', m.intTolerance ?? 1, 'number', 'min="0" step="any"')),
        formRow('shAnaMultistart', L('multistart'), sw('multistart', m.multistart)),
        formRow('shAnaRandom', L('seed'), inp('seed', m.seed ?? 1, 'number', 'min="1"')),
        formRow('shAnaPopulation', L('population'), inp('population', m.population ?? 100, 'number', 'min="4" max="2000"')),
        formRow('shAnaMutation', L('mutation'), inp('mutation', m.mutation ?? 0.075, 'number', 'min="0" max="1" step="any"')),
        formRow('shAnaNoImprove', L('noImprove'), inp('noImprove', m.noImprove ?? 30, 'number', 'min="0" step="any"')),
      ], 190)}
      <p class="muted form-note" data-ana-msg></p>`;
    const v = await bodyDialog({
      title: L('solver'), glyph: 'shAnaSolver', width: 640, body, ok: L('solve'),
      onMount: (box) => {
        box.addEventListener('click', (ev) => {
          const add = ev.target.closest('[data-ana-add]');
          if (add) { box.querySelector('[data-ana-cons]').insertAdjacentHTML('beforeend', conRow()); box.querySelector('[data-ana-cons] [data-ana-con]:last-child [data-ana-c="left"]')?.focus(); return; }
          const del = ev.target.closest('[data-ana-del]');
          if (del) del.closest('[data-ana-con]')?.remove();
        });
      },
      read: (box) => readModel(box),
    });
    if (!v) return false;
    return runSolver(v);
  }

  async function runSolver(m) {
    const e = ed();
    let res;
    try {
      res = await app.core('sheet.solve', { id: e.id, sheet: S(), model: m });
    } catch (error) {
      const message = String(error?.message ?? error);
      if (message.startsWith('invalid:')) app.notify('warning', message.slice(8).trim()); else app.notify('error', message);
      await e.apply('solverModel', [{ op: 'solverModel', sheet: S(), model: m }]);
      return false;
    }
    const cells = (res.cells ?? []).map((c) => `${c.cell} = ${c.value}`).join(', ');
    const v = await formDialog({
      title: L('results'), icon: 'shAnaSolver', width: 520, labelWidth: 170,
      fields: [
        { id: 'outcome', label: L('outcome'), icon: res.found ? 'check' : 'warning', type: 'info', value: res.message },
        { id: 'objective', label: L('objectiveValue'), icon: 'shAnaSolver', type: 'info', value: `${m.objective} = ${res.objective}` },
        { id: 'cells', label: L('variables'), icon: 'edit', type: 'info', value: cells },
        choice('keep', L('keepOrRestore'), 'check', res.found ? 'keep' : 'restore', [['keep', L('keep')], ['restore', L('restore')]]),
        yesNo('answer', L('report.answer'), 'shAnaReport'), yesNo('sensitivity', L('report.sensitivity'), 'shAnaReport'), yesNo('limits', L('report.limits'), 'shAnaReport'),
      ],
    });
    if (!v) { await e.apply('solverModel', [{ op: 'solverModel', sheet: S(), model: m }]); return false; }
    const reports = ['answer', 'sensitivity', 'limits'].filter((k) => v[k]);
    const ok = await e.apply('solve', [{ op: 'solve', sheet: S(), model: m, keep: v.keep !== 'restore', reports }]);
    if (ok) app.notify(res.found ? 'success' : 'warning', res.message);
    return ok;
  }

  // ───────────────────────── Flash Fill, Fill Series, lists

  async function flashFill() {
    const e = ed();
    const { r, c } = e.sel.active;
    const before = JSON.stringify(e.sheet.rows ?? '');
    const ok = await e.apply('flashFill', [{ op: 'flashFill', sheet: S(), r, c }]);
    if (ok && before !== JSON.stringify(e.sheet.rows ?? '')) app.notify('success', L('flashDone'));
    return ok;
  }

  /** After typing a cell next to data: offer Flash Fill when it sees a pattern (two examples or more). */
  let suggestTimer = 0;
  function afterTyping(editor, r, c, value) {
    clearTimeout(suggestTimer);
    if (!value || String(value).startsWith('=') || c === 0) return;
    suggestTimer = setTimeout(async () => {
      try {
        const filled = [r - 1, r - 2].filter((x) => x >= 0 && editor.cell(x, c)?.d).length;
        if (!filled) return;
        const res = await app.core('sheet.flashFillPreview', { id: editor.id, sheet: editor.sheetIndex, r, c });
        const n = res?.fills?.length ?? 0;
        if (n > 0) app.notify('info', L('suggest', { n, first: res.fills[0].text }));
      } catch { /* no suggestion */ }
    }, 250);
  }

  async function fillSeries() {
    const e = ed();
    const range = e.range;
    const across = range.r1 === range.r2 && range.c2 > range.c1;
    const v = await formDialog({
      title: L('fillSeries'), icon: 'shAnaFillSeries', width: 500, labelWidth: 170,
      fields: [
        field('range', L('cells'), 'table', rangeName(range)),
        choice('series', L('seriesIn'), across ? 'rowBelow' : 'colRight', across ? 'rows' : 'columns', [['rows', L('rows')], ['columns', L('columns')]]),
        choice('type', L('type'), 'shAnaFillSeries', 'linear', ['linear', 'growth', 'date', 'autofill'].map((k) => [k, L(`type.${k}`)])),
        choice('unit', L('unit'), 'calendar', 'day', ['day', 'weekday', 'month', 'year'].map((k) => [k, L(`unit.${k}`)])),
        field('step', L('step'), 'shAnaFillSeries', '1', { type: 'number' }),
        field('stop', L('stop'), 'shAnaFillSeries', ''),
        yesNo('trend', L('trend'), 'shAnaRegression'),
      ],
    });
    if (!v) return false;
    const op = { op: 'fillSeries', sheet: S(), range: String(v.range ?? '').trim() || rangeName(range), series: v.series, type: v.type, unit: v.unit, step: Number(v.step) || (v.type === 'growth' ? 2 : 1), trend: Boolean(v.trend) };
    if (String(v.stop ?? '').trim() !== '' && Number.isFinite(Number(v.stop))) op.stop = Number(v.stop);
    return e.apply('fillSeries', [op]);
  }

  async function customListsDialog() {
    const v = await formDialog({
      title: L('customLists'), icon: 'shAnaCustomLists', width: 560, labelWidth: 150,
      fields: [{ id: 'lists', label: L('lists'), icon: 'shAnaCustomLists', type: 'textarea', rows: 8, value: customLists().map((l) => l.join(', ')).join('\n'), placeholder: L('listsHint') }],
      note: L('listsNote'),
    });
    if (!v) return false;
    const lists = parseLists(v.lists);
    storeLists(lists);
    await sendLists();
    app.notify('success', L('listsSaved', { n: lists.length }));
    return true;
  }

  // ───────────────────────── advanced filter, consolidate

  /** The block of filled cells around the active cell. */
  function region(e) {
    const { r, c } = e.sel.active;
    const filled = (rr, cc) => rr >= 0 && cc >= 0 && Boolean(e.cell(rr, cc)?.d);
    let r1 = r; let r2 = r; let c1 = c; let c2 = c;
    for (let grew = true, n = 0; grew && n < 2000; n += 1) {
      grew = false;
      if (filled(r1 - 1, c1) || [...Array(c2 - c1 + 1)].some((_, i) => filled(r1 - 1, c1 + i))) { r1 -= 1; grew = true; }
      if ([...Array(c2 - c1 + 1)].some((_, i) => filled(r2 + 1, c1 + i))) { r2 += 1; grew = true; }
      if ([...Array(r2 - r1 + 1)].some((_, i) => filled(r1 + i, c1 - 1))) { c1 -= 1; grew = true; }
      if ([...Array(r2 - r1 + 1)].some((_, i) => filled(r1 + i, c2 + 1))) { c2 += 1; grew = true; }
    }
    return { r1, c1, r2, c2 };
  }

  async function advancedFilter() {
    const e = ed();
    const range = e.range.r1 === e.range.r2 && e.range.c1 === e.range.c2 ? region(e) : e.range;
    const v = await formDialog({
      title: L('advancedFilter'), icon: 'shAnaAdvFilter', width: 520, labelWidth: 170,
      fields: [
        choice('action', L('action'), 'filter', 'inPlace', [['inPlace', L('inPlace')], ['copy', L('copy')], ['clear', L('showAll')]]),
        field('range', L('listRange'), 'table', rangeName(range)),
        field('criteria', L('criteriaRange'), 'filter', ''),
        field('copyTo', L('copyTo'), 'copy', ''),
        yesNo('unique', L('unique'), 'shAnaUnique'),
      ],
    });
    if (!v) return false;
    const op = { op: 'advancedFilter', sheet: S(), range: String(v.range ?? '').trim() };
    if (v.action === 'clear') op.clear = true;
    else {
      if (String(v.criteria ?? '').trim()) op.criteria = String(v.criteria).trim();
      if (v.action === 'copy') op.copyTo = String(v.copyTo ?? '').trim();
      op.unique = Boolean(v.unique);
    }
    return e.apply('advancedFilter', [op]);
  }

  async function consolidate() {
    const e = ed();
    const v = await formDialog({
      title: L('consolidate'), icon: 'shAnaConsolidate', width: 540, labelWidth: 190,
      fields: [
        choice('func', L('func'), 'shFunction', 'sum', CONSOLIDATE_FUNCS.map((k) => [k, L(`fn.${k}`)])),
        { id: 'sources', label: L('sources'), icon: 'table', type: 'textarea', rows: 4, value: rangeName(e.range) === cellName(e.sel.active.r, e.sel.active.c) ? '' : `${e.sheet.name.includes(' ') ? `'${e.sheet.name}'` : e.sheet.name}!${rangeName(e.range)}`, placeholder: 'Sheet1!A1:C9' },
        field('at', L('at'), 'goTo', cellName(e.sel.active.r, e.sel.active.c)),
        yesNo('topRow', L('topRow'), 'tableHeader'), yesNo('leftColumn', L('leftColumn'), 'columns'), yesNo('links', L('links'), 'link'),
      ],
    });
    if (!v) return false;
    const sources = String(v.sources ?? '').split(/\r?\n|;/).map((s) => s.trim()).filter(Boolean);
    return e.apply('consolidate', [{ op: 'consolidate', sheet: S(), func: v.func, sources, at: String(v.at ?? '').trim(), topRow: Boolean(v.topRow), leftColumn: Boolean(v.leftColumn), links: Boolean(v.links) }]);
  }

  // ───────────────────────── the command table, menus, panel

  const commands = {
    'sh.solver': C('sheet.ana.solver', 'shAnaSolver', () => solverDialog()),
    'sh.flashFill': C('sheet.ana.flashFill', 'shAnaFlashFill', () => flashFill(), { key: 'Ctrl+E' }),
    'sh.fillSeries': C('sheet.ana.fillSeries', 'shAnaFillSeries', () => fillSeries()),
    'sh.customLists': C('sheet.ana.customLists', 'shAnaCustomLists', () => customListsDialog()),
    'sh.advancedFilter': C('sheet.ana.advancedFilter', 'shAnaAdvFilter', () => advancedFilter()),
    'sh.consolidate': C('sheet.ana.consolidate', 'shAnaConsolidate', () => consolidate()),
  };
  for (const tool of TOOLS) commands[toolId(tool)] = C(`sheet.ana.${tool}`, TOOL_ICONS[tool], () => toolDialog(tool));

  /** The Data menu's Analysis submenu. */
  const analysisMenu = (menuItems) => ({ label: L('menu'), icon: 'shAnaMenu', items: menuItems([...TOOLS.slice(0, 5).map(toolId), 'sep', ...TOOLS.slice(5, 9).map(toolId), 'sep', ...TOOLS.slice(9).map(toolId)]) });
  /** Data menu entries next to the sort and filter commands. */
  const dataItems = (menuItems) => menuItems(['sh.advancedFilter', 'sh.consolidate', 'sep', 'sh.flashFill', 'sh.fillSeries', 'sh.customLists']);

  /** The Solver part of the Analysis panel. */
  function panelSections(e) {
    const m = e.sheet.solver;
    const rows = m
      ? [
        row('shAnaSolver', L('objective'), `<code>${escapeHtml(m.objective)}</code> · ${escapeHtml(L(`goal.${m.goal ?? 'max'}`))}${m.goal === 'value' ? ` ${escapeHtml(String(m.value))}` : ''}`),
        row('edit', L('variables'), `<code>${escapeHtml(m.variables)}</code>`),
        row('shAnaConstraint', L('constraints'), `<code>${(m.constraints ?? []).length}</code>`),
        row('shAnaMethod', L('method'), escapeHtml(L(`method.${m.method ?? 'auto'}`))),
      ]
      : [row('shAnaSolver', L('model'), `<span class="muted">${escapeHtml(L('noModel'))}</span>`)];
    return [
      section('shAnaSolver', L('solver'), [...rows, buttons([['sh.solver', 'shAnaSolver', L('solver')]])].join('')),
      section('shAnaMenu', L('menu'), buttons([['sh.anaDescriptive', 'shAnaDescriptive', L('descriptive')], ['sh.anaHistogram', 'shAnaHistogram', L('histogram')], ['sh.anaRegression', 'shAnaRegression', L('regression')], ['sh.anaTTest', 'shAnaTTest', L('tTest')], ['sh.anaAnova', 'shAnaAnova', L('anova')], ['sh.flashFill', 'shAnaFlashFill', L('flashFill')]])),
    ].join('');
  }

  return { commands, analysisMenu, dataItems, panelSections, afterTyping, solverDialog };
}
