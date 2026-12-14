// The data editor's analysis and data tools (src/sheet.js calls createSheetData with what it needs): Data › Solver,
// Data Analysis (the ToolPak's tools), Forecast Sheet, Get Data (queries from the web, a file, a range or another
// query, shaped step by step and loaded into a sheet, refreshed on demand), the data model (relationships, measures,
// KPIs) with a pivot of CUBE formulas, linked data types (stocks, currencies, geography) and 3D Maps.
import { solve, SOLVER_METHODS, SOLVER_OPS, TOOLPAK, TOOLPAK_LABELS, runTool, forecastSheet } from './domain/data/sheet-analysis.js';
import { STEP_OPS, TYPES as Q_TYPES, FILTER_OPS as Q_FILTERS, AGGS as Q_AGGS, runQuery, queryId } from './domain/data/query.js';
import { TYPE_FIELDS, TYPE_KINDS, isTypedValue, typedOf, guessKind } from './domain/data/datatypes.js';
import { MODEL_CONNECTION } from './domain/data/formula-ext.js';
import { checkDax, createModel } from './domain/data/dax.js';
import { cellText, columnLetter } from './domain/data/table.js';
import { addressOf, rangeAddress, parseRange } from './domain/data/formula.js';
import { cellKey, cloneSheet, emptySheet, recalcSheet } from './domain/data/sheet.js';
import { clearExternal, fetchType } from './external-data.js';

export function createSheetData(A) {
  const { S, t, icon, escapeHtml } = A;
  const el = () => A.el();
  const has = () => Boolean(S.docId);
  const field = A.field;
  const options = A.options;
  const refBox = (text) => { const b = parseRange(String(text ?? '').trim().replace(/\$/g, '')); return b && Number.isFinite(b.r1) && Number.isFinite(b.c1) ? { r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 } : null; };
  const numOr = (v, d) => { const n = Number(String(v ?? '').trim()); return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : d; };
  const sheetName = () => S.sheets?.names?.[S.sheets?.active ?? 0] ?? 'Sheet1';
  const regionText = () => { const b = A.currentRegionBox(); return b ? rangeAddress(b) : ''; };
  const book = () => A.book();
  const setBook = (b) => A.setBook(b);
  /** A new sheet from a table (names + rows), its formulas worked out here first. */
  function newSheet(name, names, rows, { formulas = null, chart = null } = {}) {
    let out = rows;
    if (formulas) {
      const cells = [names, ...rows].map((r) => [...r]);
      const calc = recalcSheet(cells, { formulas, formats: {}, widths: {} });
      out = calc.slice(1).map((r, i) => names.map((_, j) => r?.[j] ?? rows[i]?.[j] ?? null));
    }
    A.send({ type: 'add-sheet-table', id: S.docId, name, names: names.map((x) => String(x ?? '')), rows: out, ...(formulas ? { sheet: { formulas, formats: {}, widths: {} } } : {}), ...(chart ? { chart } : {}) });
  }

  // ───────────────────────── Solver

  function solverDialog() {
    if (S.editing) A.commitEdit();
    const saved = S.sheet?.solver ?? S.solverLast ?? {};
    const conRow = (c = {}) => `<div class="sx-con-row" data-con><input type="text" data-con-ref value="${escapeHtml(c.ref ?? '')}" placeholder="B2" /><select data-con-op>${options(SOLVER_OPS, c.op ?? '<=', (o) => t(`sheet.x.op.${o}`, null, o))}</select><input type="text" data-con-val value="${escapeHtml(String(c.value ?? ''))}" placeholder="10" /><button type="button" class="sx-tool small" data-con-del title="${escapeHtml(t('sheet.x.remove'))}" aria-label="${escapeHtml(t('sheet.x.remove'))}">${icon('close')}</button></div>`;
    A.dialog({
      title: t('sheet.cmd.solver'), glyph: 'solver', kind: 'solver', wide: true, okLabel: t('sheet.x.solve'),
      body: `<div class="sx-form">${field(t('sheet.x.objective'), `<input type="text" data-sv="obj" value="${escapeHtml(saved.objective ?? addressOf(S.active.r, S.active.c))}" data-dialog-input />`)}
        ${field(t('sheet.x.goal'), `<select data-sv="goal">${options(['max', 'min', 'value'], saved.goal ?? 'max', (k) => t(`sheet.x.goal.${k}`))}</select>`)}
        ${field(t('sheet.x.goalValue'), `<input type="number" data-sv="value" value="${escapeHtml(String(saved.value ?? 0))}" />`)}
        ${field(t('sheet.x.vars'), `<input type="text" data-sv="vars" value="${escapeHtml(saved.vars ?? '')}" placeholder="B2:C2" />`)}
        ${field(t('sheet.x.method'), `<select data-sv="method">${options(SOLVER_METHODS, saved.method ?? 'grg', (k) => t(`sheet.x.method.${k}`))}</select>`)}</div>
        <label class="sx-check-line"><input type="checkbox" data-sv="nonneg" ${saved.nonNegative === false ? '' : 'checked'} /><span>${escapeHtml(t('sheet.x.nonNegative'))}</span></label>
        <p class="sx-dialog-note">${escapeHtml(t('sheet.x.constraints'))}</p><div class="sx-cons" data-cons>${(saved.constraints ?? []).map(conRow).join('')}</div>
        <div class="sx-dialog-row"><button type="button" class="button" data-sv-act="add">${icon('plus')}<span>${escapeHtml(t('sheet.x.addConstraint'))}</span></button></div>`,
      ok: (dlg) => {
        const v = (k) => dlg.querySelector(`[data-sv="${k}"]`);
        const obj = refBox(v('obj').value);
        const varsText = v('vars').value.replace(/\$/g, '').trim();
        const vars = varsText.split(/[,;]/).map((x) => refBox(x)).filter(Boolean);
        if (!obj || !vars.length) { A.toast(t('sheet.wi.badRef'), 'error'); return false; }
        const constraints = [];
        for (const row of dlg.querySelectorAll('[data-con]')) {
          const ref = refBox(row.querySelector('[data-con-ref]').value);
          const op = row.querySelector('[data-con-op]').value;
          const raw = row.querySelector('[data-con-val]').value.trim();
          if (!ref) continue;
          const value = ['int', 'bin', 'dif'].includes(op) ? null : (refBox(raw) && !/^[-+]?\d/.test(raw) ? refBox(raw) : Number(raw));
          if (value !== null && typeof value === 'number' && !Number.isFinite(value)) { A.toast(t('sheet.wi.badRef'), 'error'); return false; }
          constraints.push({ ref, op, value });
        }
        const spec = { objective: { r: obj.r0, c: obj.c0 }, goal: v('goal').value, value: Number(v('value').value) || 0, vars, constraints, nonNegative: v('nonneg').checked, method: v('method').value };
        S.solverLast = { objective: v('obj').value, goal: spec.goal, value: spec.value, vars: varsText, method: spec.method, nonNegative: spec.nonNegative,
          constraints: [...dlg.querySelectorAll('[data-con]')].map((row) => ({ ref: row.querySelector('[data-con-ref]').value, op: row.querySelector('[data-con-op]').value, value: row.querySelector('[data-con-val]').value })) };
        const out = solve(S.cells, S.sheet, spec);
        if (!out.ok) { A.toast(t(`sheet.x.solver.${out.status}`, null, out.status), 'error'); return false; }
        A.apply({ cells: out.cells, sheet: out.sheet }, 'solver');
        A.toast(t('sheet.x.solved', { value: Math.round(out.objective * 1e6) / 1e6 }), 'success');
        return true;
      },
    });
    const box = el().modal;
    const cons = box.querySelector('[data-cons]');
    box.querySelector('[data-sv-act="add"]').addEventListener('click', () => cons.insertAdjacentHTML('beforeend', conRow()));
    cons.addEventListener('click', (event) => { event.target.closest('[data-con-del]')?.closest('[data-con]')?.remove(); });
  }

  // ───────────────────────── Analysis ToolPak

  /** Which options each tool asks for. */
  const TOOL_FIELDS = {
    anova1: ['input', 'byRows', 'labels', 'alpha'], anova2rep: ['input', 'rowsPerSample', 'alpha'], anova2: ['input', 'labels', 'alpha'], correlation: ['input', 'byRows', 'labels'], covariance: ['input', 'byRows', 'labels'],
    descriptive: ['input', 'byRows', 'labels', 'confidence'], smoothing: ['input', 'damping', 'labels', 'stdErrors'], ftest: ['input', 'input2', 'labels', 'alpha'], fourier: ['input', 'labels', 'inverse'],
    histogram: ['input', 'bins', 'labels', 'pareto', 'cumulative'], movingAverage: ['input', 'interval', 'labels', 'stdErrors'], random: ['variables', 'count', 'dist', 'p1', 'p2', 'seed'], rank: ['input', 'byRows', 'labels'],
    regression: ['input', 'inputX', 'labels', 'confidence', 'zero', 'residuals'], sampling: ['input', 'labels', 'mode', 'period', 'count'], ttestPaired: ['input', 'input2', 'hypo', 'labels', 'alpha'],
    ttestEqual: ['input', 'input2', 'hypo', 'labels', 'alpha'], ttestUnequal: ['input', 'input2', 'hypo', 'labels', 'alpha'], ztest: ['input', 'input2', 'hypo', 'var1', 'var2', 'labels', 'alpha'],
  };
  const DISTS = ['uniform', 'normal', 'bernoulli', 'binomial', 'poisson', 'patterned'];
  function analysisDialog() {
    if (S.editing) A.commitEdit();
    const sel = A.sel();
    const input = sel.r0 === sel.r1 && sel.c0 === sel.c1 ? regionText() : rangeAddress(sel);
    const f = (k, html) => `<div data-tf="${k}">${html}</div>`;
    const check = (k) => f(k, `<label class="sx-check-line"><input type="checkbox" data-tp="${k}" ${k === 'labels' ? 'checked' : ''} /><span>${escapeHtml(t(`sheet.x.tp.${k}`))}</span></label>`);
    const text = (k, value = '') => f(k, field(t(`sheet.x.tp.${k}`), `<input type="text" data-tp="${k}" value="${escapeHtml(String(value))}" />`));
    A.dialog({
      title: t('sheet.cmd.dataAnalysis'), glyph: 'dataAnalysis', kind: 'dataAnalysis', wide: true,
      body: `<div class="sx-form">${field(t('sheet.x.tool'), `<select data-tp="tool">${options(TOOLPAK, 'descriptive', (k) => t(`sheet.x.tool.${k}`))}</select>`)}</div>
        <div class="sx-form sx-tool-fields">${text('input', input)}${text('input2', '')}${text('inputX', '')}${text('bins', '')}${text('alpha', 0.05)}${text('confidence', 0.95)}${text('damping', 0.3)}${text('interval', 3)}
          ${text('rowsPerSample', 2)}${text('hypo', 0)}${text('var1', 1)}${text('var2', 1)}${text('variables', 1)}${text('count', 10)}${text('period', 2)}${text('seed', '')}
          ${f('dist', field(t('sheet.x.tp.dist'), `<select data-tp="dist">${options(DISTS, 'uniform', (k) => t(`sheet.x.dist.${k}`))}</select>`))}${text('p1', 0)}${text('p2', 1)}
          ${f('mode', field(t('sheet.x.tp.mode'), `<select data-tp="mode">${options(['random', 'periodic'], 'random', (k) => t(`sheet.x.sample.${k}`))}</select>`))}
          ${check('labels')}${check('byRows')}${check('stdErrors')}${check('pareto')}${check('cumulative')}${check('inverse')}${check('zero')}${check('residuals')}</div>
        <div class="sx-form">${field(t('sheet.x.output'), `<select data-tp="out">${options(['sheet', 'cell'], 'sheet', (k) => t(`sheet.x.out.${k}`))}</select>`)}${field(t('sheet.x.outCell'), `<input type="text" data-tp="outCell" value="${escapeHtml(addressOf(0, A.usedSize().cols + 1))}" />`)}</div>`,
      ok: (dlg) => {
        const v = (k) => dlg.querySelector(`[data-tp="${k}"]`);
        const tool = v('tool').value;
        const box = refBox(v('input').value);
        if (tool !== 'random' && !box) { A.toast(t('sheet.wi.badRef'), 'error'); return false; }
        const opt = {
          labels: v('labels').checked, byRows: v('byRows').checked, alpha: numOr(v('alpha').value, 0.05), confidence: numOr(v('confidence').value, 0.95), damping: numOr(v('damping').value, 0.3),
          interval: numOr(v('interval').value, 3), rowsPerSample: numOr(v('rowsPerSample').value, 2), hypo: numOr(v('hypo').value, 0), var1: numOr(v('var1').value, undefined), var2: numOr(v('var2').value, undefined),
          variables: numOr(v('variables').value, 1), count: numOr(v('count').value, 10), period: numOr(v('period').value, 2), seed: numOr(v('seed').value, undefined), mode: v('mode').value,
          stdErrors: v('stdErrors').checked, pareto: v('pareto').checked, cumulative: v('cumulative').checked, inverse: v('inverse').checked, zero: v('zero').checked, residuals: v('residuals').checked, dist: v('dist').value,
          box1: box, box2: refBox(v('input2').value), x: refBox(v('inputX').value), y: box, bins: refBox(v('bins').value),
        };
        const p1 = numOr(v('p1').value, 0); const p2 = numOr(v('p2').value, 1);
        opt.params = { uniform: { from: p1, to: p2 }, normal: { mean: p1, sd: p2 }, bernoulli: { p: p1 }, binomial: { p: p1, n: p2 }, poisson: { lambda: p1 }, patterned: { from: p1, to: p2, step: 1 } }[opt.dist];
        const L = Object.fromEntries(Object.keys(TOOLPAK_LABELS).map((k) => [k, t(`sheet.x.tl.${k}`, null, TOOLPAK_LABELS[k])]));
        const out = runTool(tool, S.cells, box ?? { r0: 0, c0: 0, r1: 0, c1: 0 }, opt, L);
        if (out.error) { A.toast(t(`sheet.x.tpErr.${out.error}`, null, out.error), 'error'); return false; }
        const rows = out.rows.map((r) => r.map((x) => (x === undefined ? null : x)));
        if (v('out').value === 'cell') { const at = refBox(v('outCell').value); if (!at) { A.toast(t('sheet.wi.badRef'), 'error'); return false; } A.writeBlock(rows, { r: at.r0, c: at.c0 }, 'analysis'); }
        else { const w = Math.max(1, ...rows.map((r) => r.length)); const pad = rows.map((r) => Array.from({ length: w }, (_, i) => r[i] ?? null)); newSheet(t(`sheet.x.tool.${tool}`), pad[0].map((x, i) => (x == null || x === '' ? columnLetter(i) : String(x))), pad.slice(1)); }
        return true;
      },
    });
    const box = el().modal;
    const sync = () => { const want = new Set(TOOL_FIELDS[box.querySelector('[data-tp="tool"]').value] ?? []); for (const x of box.querySelectorAll('[data-tf]')) x.hidden = !want.has(x.dataset.tf); };
    box.querySelector('[data-tp="tool"]').addEventListener('change', sync);
    sync();
  }

  // ───────────────────────── Forecast Sheet

  function forecastDialog() {
    if (S.editing) A.commitEdit();
    const sel = A.sel();
    const input = sel.c1 > sel.c0 ? rangeAddress({ ...sel, c1: sel.c0 + 1 }) : regionText();
    A.dialog({
      title: t('sheet.cmd.forecastSheet'), glyph: 'forecastSheet', kind: 'forecast', okLabel: t('sheet.x.create'),
      body: `<div class="sx-form">${field(t('sheet.x.fcRange'), `<input type="text" data-fc="range" value="${escapeHtml(input)}" data-dialog-input />`)}
        ${field(t('sheet.x.fcPeriods'), '<input type="number" data-fc="periods" value="6" min="1" max="500" />')}
        ${field(t('sheet.x.fcConfidence'), '<input type="number" data-fc="conf" value="95" min="1" max="99" />')}
        ${field(t('sheet.x.fcSeason'), '<input type="number" data-fc="season" value="1" min="0" max="8760" />')}</div>
        <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.x.fcHint'))}</span></p>`,
      ok: (dlg) => {
        const box = refBox(dlg.querySelector('[data-fc="range"]').value);
        if (!box || box.c1 - box.c0 < 1) { A.toast(t('sheet.x.fcNeedTwo'), 'error'); return false; }
        const out = forecastSheet(S.cells, box, { periods: numOr(dlg.querySelector('[data-fc="periods"]').value, 6), confidence: numOr(dlg.querySelector('[data-fc="conf"]').value, 95) / 100, seasonality: numOr(dlg.querySelector('[data-fc="season"]').value, 1),
          names: { forecast: t('sheet.x.fcForecast'), lower: t('sheet.x.fcLower'), upper: t('sheet.x.fcUpper') } });
        if (out.error) { A.toast(t('sheet.x.fcTooFew'), 'error'); return false; }
        newSheet(t('sheet.x.fcSheet'), out.names, out.rows, { formulas: out.formulas, chart: 'line' });
        return true;
      },
    });
  }

  // ───────────────────────── Get Data: queries

  /** Fields of each step kind: [key, kind] with kind col | cols | text | num | type | test | agg | query | join | bool. */
  const STEP_FIELDS = {
    promoteHeaders: [], demoteHeaders: [], removeColumns: [['columns', 'cols']], keepColumns: [['columns', 'cols']], reorderColumns: [['columns', 'cols']], renameColumn: [['column', 'col'], ['name', 'text']],
    changeType: [['column', 'col'], ['type', 'type']], filterRows: [['column', 'col'], ['test', 'test'], ['value', 'text']], sortRows: [['column', 'col'], ['desc', 'bool']], removeDuplicates: [['columns', 'cols']],
    removeBlankRows: [], replaceValues: [['column', 'col'], ['from', 'text'], ['to', 'text'], ['whole', 'bool']], splitColumn: [['column', 'col'], ['delimiter', 'text']], mergeColumns: [['columns', 'cols'], ['separator', 'text'], ['name', 'text']],
    addColumn: [['name', 'text'], ['formula', 'text']], addIndex: [['name', 'text'], ['from', 'num']], groupBy: [['keys', 'cols'], ['agg', 'agg'], ['column', 'col'], ['name', 'text']],
    mergeQueries: [['query', 'query'], ['left', 'col'], ['right', 'text'], ['kind', 'join']], appendQueries: [['query', 'query']], unpivot: [['columns', 'cols']], pivot: [['column', 'col'], ['values', 'col'], ['agg', 'agg']],
    transpose: [], fillDown: [['column', 'col']], fillUp: [['column', 'col']], keepTop: [['count', 'num']], keepBottom: [['count', 'num']], removeTop: [['count', 'num']], trim: [['column', 'col']], upper: [['column', 'col']], lower: [['column', 'col']],
  };
  const JOINS = ['left', 'inner', 'full', 'right', 'leftAnti'];
  /** A step's fields as data ({ op, … }). */
  function stepFrom(op, get) {
    const st = { op };
    for (const [k, kind] of STEP_FIELDS[op]) {
      const v = get(k);
      if (kind === 'cols') st[k] = String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      else if (kind === 'num') st[k] = numOr(v, k === 'from' ? 1 : 10);
      else if (kind === 'bool') st[k] = Boolean(v);
      else st[k] = v ?? '';
    }
    if (op === 'groupBy') { st.aggs = [{ agg: st.agg || 'sum', column: st.column || undefined, name: st.name || undefined }]; delete st.agg; delete st.column; delete st.name; }
    if (op === 'appendQueries') st.queries = [st.query];
    return st;
  }
  const stepText = (st) => `${t(`sheet.x.step.${st.op}`)}${Object.entries(st).filter(([k]) => k !== 'op').map(([k, v]) => ` ${k}=${Array.isArray(v) ? (typeof v[0] === 'object' ? v.map((a) => `${a.agg}(${a.column ?? ''})`).join(',') : v.join(',')) : v}`).join('')}`;
  const webCache = new Map();
  /** Reads a query's source text (a web address is fetched first and kept for this session). */
  async function prefetch(query, all = []) {
    const src = query.source ?? {};
    if (src.kind === 'web' && src.url && !webCache.has(src.url)) webCache.set(src.url, await A.native.httpGet(src.url));
    if (src.kind === 'query') { const other = all.find((q) => q.name.toLowerCase() === String(src.query).toLowerCase()); if (other) await prefetch(other, all); }
    for (const st of query.steps ?? []) for (const name of st.op === 'mergeQueries' ? [st.query] : st.op === 'appendQueries' ? st.queries ?? [] : []) { const other = all.find((q) => q.name.toLowerCase() === String(name).toLowerCase()); if (other) await prefetch(other, all); }
  }
  function readSheetRange(name, range) {
    const cells = !name || String(name).toUpperCase() === sheetName().toUpperCase() ? S.cells : S.book?.[String(name).toUpperCase()];
    const b = refBox(range);
    if (!cells || !b) return null;
    const rows = [];
    for (let r = b.r0; r <= Math.min(b.r1, cells.length - 1); r++) { const row = []; for (let c = b.c0; c <= b.c1; c++) row.push(cells[r]?.[c] ?? null); rows.push(row); }
    return rows;
  }
  const execQuery = (q, upTo = Infinity) => runQuery(q, { read: (src) => (src.kind === 'web' ? webCache.get(src.url) ?? null : src.text ?? null), sheet: readSheetRange, queries: book()?.queries ?? [] }, upTo);
  async function newQuery(kind) {
    const n = (book()?.queries?.length ?? 0) + 1;
    const q = { id: queryId(), name: `${t('sheet.x.queryName')}${n}`, source: { kind }, steps: [], load: null };
    if (kind === 'web') q.source.url = 'https://';
    if (kind === 'sheet') { q.source.sheet = sheetName(); q.source.range = rangeAddress(A.sel().r0 === A.sel().r1 ? A.currentRegionBox() ?? A.sel() : A.sel()); }
    if (kind === 'file') {
      const file = await A.readChosenFile();
      if (!file) return;
      const text = new TextDecoder().decode(file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes));
      const ext = String(file.name).split('.').pop().toLowerCase();
      q.source = { kind: ext === 'json' ? 'json' : ext === 'xml' ? 'xml' : 'csv', text, file: file.name };
      q.name = String(file.name).replace(/\.[^.]+$/, '');
    }
    queryEditor(q, true);
  }
  function queryEditor(q, isNew = false) {
    const draft = JSON.parse(JSON.stringify(q));
    const queries = (book()?.queries ?? []).filter((x) => x.id !== q.id);
    const srcFields = () => {
      const s = draft.source;
      if (s.kind === 'web') return field(t('sheet.x.qUrl'), `<input type="url" data-q="url" value="${escapeHtml(s.url ?? '')}" />`) + field(t('sheet.x.qTable'), `<input type="number" data-q="table" value="${escapeHtml(String(s.table ?? 0))}" min="0" />`);
      if (s.kind === 'sheet') return field(t('sheet.x.qSheet'), `<select data-q="sheet">${options(S.sheets?.names ?? [sheetName()], s.sheet)}</select>`) + field(t('sheet.x.qRange'), `<input type="text" data-q="range" value="${escapeHtml(s.range ?? '')}" />`);
      if (s.kind === 'query') return field(t('sheet.x.qFrom'), `<select data-q="query">${options(queries.map((x) => x.name), s.query ?? '')}</select>`);
      return field(t('sheet.x.qText'), `<textarea data-q="text" rows="4" spellcheck="false">${escapeHtml(s.text ?? '')}</textarea>`);
    };
    const stepForm = (op) => STEP_FIELDS[op].map(([k, kind]) => {
      if (kind === 'type') return field(t(`sheet.x.qf.${k}`), `<select data-qs="${k}">${options(Q_TYPES, 'number', (x) => t(`sheet.x.qtype.${x}`))}</select>`);
      if (kind === 'test') return field(t(`sheet.x.qf.${k}`), `<select data-qs="${k}">${options(Q_FILTERS, 'eq', (x) => t(`sheet.x.qtest.${x}`))}</select>`);
      if (kind === 'agg') return field(t(`sheet.x.qf.${k}`), `<select data-qs="${k}">${options(Q_AGGS, 'sum', (x) => t(`sheet.x.qagg.${x}`))}</select>`);
      if (kind === 'join') return field(t(`sheet.x.qf.${k}`), `<select data-qs="${k}">${options(JOINS, 'left', (x) => t(`sheet.x.qjoin.${x}`))}</select>`);
      if (kind === 'query') return field(t(`sheet.x.qf.${k}`), `<select data-qs="${k}">${options(queries.map((x) => x.name), '')}</select>`);
      if (kind === 'bool') return `<label class="sx-check-line"><input type="checkbox" data-qs="${k}" /><span>${escapeHtml(t(`sheet.x.qf.${k}`))}</span></label>`;
      return field(t(`sheet.x.qf.${k}`), `<input type="${kind === 'num' ? 'number' : 'text'}" data-qs="${k}" ${kind === 'cols' ? `placeholder="${escapeHtml(t('sheet.x.qColsHint'))}"` : ''} />`);
    }).join('');
    A.dialog({
      title: t('sheet.cmd.queryEditor'), glyph: 'queryEditor', kind: 'query', wide: true, okLabel: t('sheet.x.qLoad'),
      body: `<div class="sx-form">${field(t('sheet.x.qName'), `<input type="text" data-q="name" value="${escapeHtml(draft.name)}" />`)}${field(t('sheet.x.qSource'), `<b>${escapeHtml(t(`sheet.x.qsrc.${draft.source.kind}`, null, draft.source.kind))}</b>`)}<div data-q-src>${srcFields()}</div>${draft.unsupported ? `<p class="sx-dialog-note" data-q-partial>${icon('info')} ${escapeHtml(t('sheet.x.qPartial', { step: draft.unsupported }))}</p>` : ''}</div>
        <div class="sx-q-grid"><div><p class="sx-dialog-note">${escapeHtml(t('sheet.x.qSteps'))}</p><ol class="sx-q-steps" data-q-steps></ol>
          <div class="sx-form">${field(t('sheet.x.qAdd'), `<select data-q="op">${options(STEP_OPS, 'promoteHeaders', (x) => t(`sheet.x.step.${x}`))}</select>`)}<div data-q-stepform></div></div>
          <div class="sx-dialog-row"><button type="button" class="button" data-q-act="addStep">${icon('plus')}<span>${escapeHtml(t('sheet.x.qAddStep'))}</span></button><button type="button" class="button" data-q-act="preview">${icon('refresh')}<span>${escapeHtml(t('sheet.x.qPreview'))}</span></button></div></div>
          <div class="sx-q-preview" data-q-preview></div></div>`,
      ok: (dlg) => { readSource(dlg); save(true); return true; },
    });
    const box = el().modal;
    const readSource = (dlg) => {
      draft.name = dlg.querySelector('[data-q="name"]').value.trim() || draft.name;
      const v = (k) => dlg.querySelector(`[data-q="${k}"]`)?.value;
      if (draft.source.kind === 'web') { draft.source.url = v('url'); draft.source.table = Number(v('table')) || 0; }
      else if (draft.source.kind === 'sheet') { draft.source.sheet = v('sheet'); draft.source.range = v('range'); }
      else if (draft.source.kind === 'query') draft.source.query = v('query');
      else if (v('text') != null) draft.source.text = v('text');
    };
    const renderSteps = () => { box.querySelector('[data-q-steps]').innerHTML = draft.steps.map((st, i) => `<li><span>${escapeHtml(stepText(st))}</span><button type="button" class="sx-tool small" data-q-del="${i}" title="${escapeHtml(t('sheet.x.remove'))}" aria-label="${escapeHtml(t('sheet.x.remove'))}">${icon('close')}</button></li>`).join(''); };
    const renderForm = () => { box.querySelector('[data-q-stepform]').innerHTML = stepForm(box.querySelector('[data-q="op"]').value); };
    const preview = async () => {
      readSource(box);
      const pane = box.querySelector('[data-q-preview]');
      pane.innerHTML = `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.qLoading'))}</p>`;
      try { await prefetch(draft, book()?.queries ?? []); } catch (error) { pane.innerHTML = `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.qFetchFailed', { error: String(error?.message ?? error) }))}</p>`; return; }
      const out = execQuery(draft);
      if (out.error) { pane.innerHTML = `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.qError', { error: out.error, step: (out.step ?? -1) + 1 }))}</p>`; return; }
      pane.innerHTML = `<table><tr>${out.names.map((n) => `<th>${escapeHtml(n)}</th>`).join('')}</tr>${out.rows.slice(0, 30).map((r) => `<tr>${r.map((x) => `<td>${escapeHtml(cellText(x ?? null))}</td>`).join('')}</tr>`).join('')}</table><p class="sx-dialog-note">${escapeHtml(t('sheet.x.qRows', { n: out.rows.length, c: out.names.length }))}</p>`;
    };
    box.querySelector('[data-q="op"]').addEventListener('change', renderForm);
    box.querySelector('[data-q-act="addStep"]').addEventListener('click', () => {
      const op = box.querySelector('[data-q="op"]').value;
      draft.steps.push(stepFrom(op, (k) => { const x = box.querySelector(`[data-qs="${k}"]`); return x?.type === 'checkbox' ? x.checked : x?.value; }));
      renderSteps();
      preview();
    });
    box.querySelector('[data-q-steps]').addEventListener('click', (event) => { const b = event.target.closest('[data-q-del]'); if (b) { draft.steps.splice(Number(b.dataset.qDel), 1); renderSteps(); preview(); } });
    box.querySelector('[data-q-act="preview"]').addEventListener('click', preview);
    renderSteps();
    renderForm();
    if (draft.source.kind !== 'web' || isNew === false) preview();
    async function save(load) {
      const b = book() ?? {};
      const list = [...(b.queries ?? []).filter((x) => x.id !== draft.id)];
      if (load) draft.load = { sheet: draft.load?.sheet ?? draft.name };
      // Changed here: the formula another program wrote is replaced by this query's own steps.
      if (draft.m && (JSON.stringify(draft.steps) !== JSON.stringify(q.steps) || JSON.stringify(draft.source) !== JSON.stringify(q.source))) { delete draft.m; delete draft.unsupported; }
      list.push(draft);
      setBook({ ...b, queries: list });
      if (load) await loadQuery(draft, !q.load);
    }
  }
  /** Runs a query and puts its result in its sheet (a new sheet the first time). */
  async function loadQuery(q, fresh) {
    try { await prefetch(q, book()?.queries ?? []); } catch (error) { A.toast(t('sheet.x.qFetchFailed', { error: String(error?.message ?? error) }), 'error'); return false; }
    const out = execQuery(q);
    if (out.error) { A.toast(t('sheet.x.qError', { error: out.error, step: (out.step ?? -1) + 1 }), 'error'); return false; }
    const target = q.load?.sheet ?? q.name;
    if (fresh || !(S.sheets?.names ?? []).some((n) => n.toUpperCase() === target.toUpperCase())) newSheet(target, out.names, out.rows);
    else A.send({ type: 'set-sheet-table', id: S.docId, name: target, names: out.names, rows: out.rows });
    A.toast(t('sheet.x.qLoaded', { name: q.name, n: out.rows.length }), 'success');
    return true;
  }
  function queriesDialog() {
    const list = book()?.queries ?? [];
    A.dialog({
      title: t('sheet.cmd.queriesPane'), glyph: 'queriesPane', kind: 'queries', wide: true, okLabel: t('sheet.x.qEdit'),
      body: list.length ? `<div class="sx-sheet-list" role="radiogroup">${list.map((q, i) => `<label><input type="radio" name="q" value="${escapeHtml(q.id)}" ${i === 0 ? 'checked' : ''} /><span>${icon('queryEditor')}<b>${escapeHtml(q.name)}</b> <span class="muted">${escapeHtml(t(`sheet.x.qsrc.${q.source?.kind}`, null, q.source?.kind ?? ''))} · ${escapeHtml(t('sheet.x.qStepsN', { n: q.steps?.length ?? 0 }))}${q.unsupported ? ` · ${escapeHtml(t('sheet.x.qPartialShort'))}` : ''}</span></span></label>`).join('')}</div>
        <div class="sx-dialog-row"><button type="button" class="button" data-qp="refresh">${icon('refresh')}<span>${escapeHtml(t('sheet.x.qRefresh'))}</span></button><button type="button" class="button" data-qp="delete">${icon('trash')}<span>${escapeHtml(t('sheet.x.qDelete'))}</span></button></div>`
        : `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.noQueries'))}</p>`,
      ok: (dlg) => { const q = list.find((x) => x.id === dlg.querySelector('input[name="q"]:checked')?.value); if (q) setTimeout(() => queryEditor(q), 0); return true; },
    });
    const box = el().modal;
    const picked = () => list.find((x) => x.id === box.querySelector('input[name="q"]:checked')?.value);
    box.querySelector('[data-qp="refresh"]')?.addEventListener('click', async () => { const q = picked(); if (q) { webCache.delete(q.source?.url); await loadQuery(q, false); } });
    box.querySelector('[data-qp="delete"]')?.addEventListener('click', () => { const q = picked(); if (!q) return; const b = book() ?? {}; setBook({ ...b, queries: (b.queries ?? []).filter((x) => x.id !== q.id) }); A.closeDialog(false); queriesDialog(); });
  }
  async function refreshAll() {
    webCache.clear();
    clearExternal();
    let n = 0;
    for (const q of book()?.queries ?? []) if (q.load && (await loadQuery(q, false))) n++;
    await refreshTypes(true);
    A.calculateNow();
    A.toast(t('sheet.x.refreshed', { n }), 'success');
  }

  // ───────────────────────── data model and its pivot

  /** A sheet's cells by name (the shown one, or another of the workbook). */
  const cellsOf = (n) => (String(n).toUpperCase() === sheetName().toUpperCase() ? S.cells : S.book?.[String(n).toUpperCase()]);
  /** A model table's sheet: the table itself, or the sheet a table of another program's model is on. */
  const sheetOfTable = (n) => (book()?.model?.tables ?? []).find((x) => String(x.name).toUpperCase() === String(n).toUpperCase())?.sheet ?? n;
  function tablesOf() {
    const names = S.sheets?.names ?? [sheetName()];
    // Tables of another program's model go by their own names (their sheets' names then not offered twice).
    const aliases = (book()?.model?.tables ?? []).filter((x) => names.some((n) => n.toUpperCase() === String(x.sheet).toUpperCase()));
    const shown = [...aliases.map((x) => x.name), ...names.filter((n) => !aliases.some((x) => String(x.sheet).toUpperCase() === n.toUpperCase()))];
    return shown.map((n) => { const cells = cellsOf(sheetOfTable(n)) ?? []; return { name: n, columns: (cells[0] ?? []).map((v, i) => cellText(v ?? null) || columnLetter(i)) }; });
  }
  function modelDialog() {
    const model = JSON.parse(JSON.stringify(book()?.model ?? { relationships: [], measures: [], kpis: [] }));
    model.relationships ??= []; model.measures ??= []; model.kpis ??= []; model.columns ??= [];
    const tables = tablesOf();
    const colOpts = (table, col) => options((tables.find((x) => x.name === table) ?? tables[0])?.columns ?? [], col);
    const render = () => `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.relationships'))}</p>
      ${model.relationships.map((r, i) => `<div class="sx-con-row sx-md-item"><span>${escapeHtml(`${r.from.table}[${r.from.column}]`)} → ${escapeHtml(`${r.to.table}[${r.to.column}]`)}</span><button type="button" class="sx-tool small" data-md-del="relationships:${i}" title="${escapeHtml(t('sheet.x.remove'))}" aria-label="${escapeHtml(t('sheet.x.remove'))}">${icon('close')}</button></div>`).join('') || `<p class="muted">${escapeHtml(t('sheet.x.none'))}</p>`}
      <div class="sx-con-row sx-md-rel"><select data-md="ft">${options(tables.map((x) => x.name), tables[0]?.name)}</select><select data-md="fc">${colOpts(tables[0]?.name)}</select><span>→</span><select data-md="tt">${options(tables.map((x) => x.name), tables[1]?.name ?? tables[0]?.name)}</select><select data-md="tc">${colOpts(tables[1]?.name ?? tables[0]?.name)}</select><button type="button" class="button small" data-md-add="rel">${icon('plus')}</button></div>
      <p class="sx-dialog-note">${escapeHtml(t('sheet.x.measures'))}</p>
      ${model.measures.map((m, i) => `<div class="sx-con-row sx-md-item"><b>${escapeHtml(m.name)}</b><span>${escapeHtml(m.expression ? `= ${m.expression}` : `${t(`sheet.x.qagg.${m.agg}`, null, m.agg)}(${m.table}[${m.column}])`)}</span><button type="button" class="sx-tool small" data-md-del="measures:${i}" title="${escapeHtml(t('sheet.x.remove'))}" aria-label="${escapeHtml(t('sheet.x.remove'))}">${icon('close')}</button></div>`).join('') || (model.fileMeasures?.length ? '' : `<p class="muted">${escapeHtml(t('sheet.x.none'))}</p>`)}
      ${(model.fileMeasures ?? []).map((n) => `<div class="sx-con-row sx-md-item sx-md-file"><b>${escapeHtml(n)}</b><span class="muted">${escapeHtml(t('sheet.x.fileMeasure'))}</span><span></span></div>`).join('')}
      <div class="sx-con-row sx-md-measure"><input type="text" data-md="mn" placeholder="${escapeHtml(t('sheet.x.measureName'))}" /><select data-md="ma">${options(['sum', 'average', 'count', 'min', 'max', 'countDistinct'], 'sum', (x) => t(`sheet.x.qagg.${x}`))}</select><select data-md="mt">${options(tables.map((x) => x.name), tables[0]?.name)}</select><select data-md="mc">${colOpts(tables[0]?.name)}</select><button type="button" class="button small" data-md-add="measure">${icon('plus')}</button></div>
      <div class="sx-con-row sx-md-formula"><input type="text" data-md="fn" placeholder="${escapeHtml(t('sheet.x.measureName'))}" /><input type="text" class="grow" data-md="fx" spellcheck="false" placeholder="${escapeHtml(t('sheet.x.measureFormula'))}" /><button type="button" class="button small" data-md-add="formula" title="${escapeHtml(t('sheet.x.addFormulaMeasure'))}">${icon('plus')}</button></div>
      <p class="sx-dialog-note">${escapeHtml(t('sheet.x.calcColumns'))}</p>
      ${model.columns.map((c, i) => `<div class="sx-con-row sx-md-item"><b>${escapeHtml(`${c.table}[${c.name}]`)}</b><span>${escapeHtml(`= ${c.expression}`)}</span><button type="button" class="sx-tool small" data-md-del="columns:${i}" title="${escapeHtml(t('sheet.x.remove'))}" aria-label="${escapeHtml(t('sheet.x.remove'))}">${icon('close')}</button></div>`).join('') || `<p class="muted">${escapeHtml(t('sheet.x.none'))}</p>`}
      <div class="sx-con-row sx-md-col"><select data-md="ct">${options(tables.map((x) => x.name), tables[0]?.name)}</select><input type="text" data-md="cn" placeholder="${escapeHtml(t('sheet.x.columnName'))}" /><input type="text" class="grow" data-md="cx" spellcheck="false" placeholder="${escapeHtml(t('sheet.x.columnFormula'))}" /><button type="button" class="button small" data-md-add="column">${icon('plus')}</button></div>
      <p class="sx-dialog-note" data-md-error></p>
      <p class="sx-dialog-note">${escapeHtml(t('sheet.x.kpis'))}</p>
      ${model.kpis.map((k, i) => `<div class="sx-con-row sx-md-item"><b>${escapeHtml(k.name)}</b><span>${escapeHtml(`${k.measure} / ${k.goal}`)}</span><button type="button" class="sx-tool small" data-md-del="kpis:${i}" title="${escapeHtml(t('sheet.x.remove'))}" aria-label="${escapeHtml(t('sheet.x.remove'))}">${icon('close')}</button></div>`).join('') || `<p class="muted">${escapeHtml(t('sheet.x.none'))}</p>`}
      <div class="sx-con-row sx-md-kpi"><input type="text" data-md="kn" placeholder="${escapeHtml(t('sheet.x.kpiName'))}" /><select data-md="km">${options(model.measures.map((m) => m.name), model.measures[0]?.name ?? '')}</select><input type="number" data-md="kg" placeholder="${escapeHtml(t('sheet.x.kpiGoal'))}" /><button type="button" class="button small" data-md-add="kpi">${icon('plus')}</button></div>`;
    A.dialog({ title: t('sheet.cmd.dataModel'), glyph: 'dataModel', kind: 'dataModel', wide: true, body: `<div data-md-body>${render()}</div><p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.x.modelHint', { conn: MODEL_CONNECTION }))}</span></p>${book()?.fileModel ? `<p class="sx-hint" data-md-kept>${icon('info')}<span>${escapeHtml(t('sheet.x.fileModelKept'))}</span></p>` : ''}`, ok: () => { const b = book() ?? {}; setBook({ ...b, model }); return true; } });
    const box = el().modal;
    const host = box.querySelector('[data-md-body]');
    host.addEventListener('change', (event) => {
      const s = event.target.closest('[data-md]');
      const pair = { ft: 'fc', tt: 'tc', mt: 'mc' }[s?.dataset.md];
      if (pair) host.querySelector(`[data-md="${pair}"]`).innerHTML = colOpts(s.value);
    });
    host.addEventListener('click', (event) => {
      const v = (k) => host.querySelector(`[data-md="${k}"]`)?.value ?? '';
      const del = event.target.closest('[data-md-del]');
      if (del) { const [k, i] = del.dataset.mdDel.split(':'); model[k].splice(Number(i), 1); host.innerHTML = render(); return; }
      const add = event.target.closest('[data-md-add]')?.dataset.mdAdd;
      if (add === 'rel') model.relationships.push({ from: { table: v('ft'), column: v('fc') }, to: { table: v('tt'), column: v('tc') } });
      if (add === 'measure') { const name = v('mn').trim() || `${t(`sheet.x.qagg.${v('ma')}`)} ${v('mc')}`; model.measures.push({ name, table: v('mt'), column: v('mc'), agg: v('ma') }); }
      // A formula measure or a calculated column: checked before it is kept (it must read, and work out).
      if (add === 'formula' || add === 'column') {
        const text = v(add === 'formula' ? 'fx' : 'cx').trim().replace(/^=\s*/, '');
        const name = v(add === 'formula' ? 'fn' : 'cn').trim();
        const problem = !name ? t('sheet.x.needName') : checkDax(text) ?? tryModel(add === 'formula' ? { ...model, measures: [...model.measures, { name, expression: text }] } : { ...model, columns: [...model.columns, { table: v('ct'), name, expression: text }] }, add === 'formula' ? name : null, add === 'column' ? v('ct') : null);
        if (problem) { host.querySelector('[data-md-error]').textContent = t('sheet.x.daxError', { error: problem }); return; }
        if (add === 'formula') model.measures.push({ name, expression: text }); else model.columns.push({ table: v('ct'), name, expression: text });
      }
      if (add === 'kpi' && v('kn').trim() && v('km')) model.kpis.push({ name: v('kn').trim(), measure: v('km'), goal: Number(v('kg')) || 0 });
      if (add) host.innerHTML = render();
    });
  }
  /** Works out a new measure (or a table with a new calculated column) once: null, or what went wrong. */
  function tryModel(model, measure, tableName) {
    const sheetOf = (name) => { const cells = cellsOf((model.tables ?? []).find((x) => String(x.name).toUpperCase() === String(name).toUpperCase())?.sheet ?? name); if (!cells) return null; return { names: (cells[0] ?? []).map((v, i) => cellText(v ?? null) || columnLetter(i)), rows: cells.slice(1).filter((r) => r?.some((v) => v != null && v !== '')) }; };
    try { const m = createModel(model, sheetOf); if (measure) m.measureValue(measure); if (tableName) m.table(tableName); return null; } catch (e) { return String(e?.message ?? e); }
  }
  /** A pivot over the data model: rows of one column's members and a measure — CUBEMEMBER / CUBEVALUE formulas. */
  function modelPivotDialog() {
    const model = book()?.model ?? { measures: [] };
    const tables = tablesOf();
    const measures = [...(model.measures ?? []).map((m) => m.name), ...tables.flatMap((tb) => tb.columns.map((c) => `Sum of ${c}`))];
    A.dialog({
      title: t('sheet.cmd.modelPivot'), glyph: 'modelPivot', kind: 'modelPivot', okLabel: t('sheet.x.create'),
      body: `<div class="sx-form">${field(t('sheet.x.mpTable'), `<select data-mp="table">${options(tables.map((x) => x.name), tables[0]?.name)}</select>`)}${field(t('sheet.x.mpRows'), `<select data-mp="col">${options(tables[0]?.columns ?? [], tables[0]?.columns?.[0])}</select>`)}
        ${field(t('sheet.x.mpMeasure'), `<select data-mp="measure">${options(measures, measures[0] ?? '')}</select>`)}</div>`,
      ok: (dlg) => {
        const tb = dlg.querySelector('[data-mp="table"]').value; const col = dlg.querySelector('[data-mp="col"]').value; const measure = dlg.querySelector('[data-mp="measure"]').value;
        const cells = tb.toUpperCase() === sheetName().toUpperCase() ? S.cells : S.book?.[tb.toUpperCase()] ?? [];
        const ci = (cells[0] ?? []).findIndex((v, i) => (cellText(v ?? null) || columnLetter(i)) === col);
        if (ci < 0 || !measure) return false;
        const members = [...new Set(cells.slice(1).map((r) => cellText(r?.[ci] ?? null)).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
        const formulas = {};
        const rows = members.map((m, i) => { formulas[cellKey(i + 1, 0)] = `=CUBEMEMBER(${q(MODEL_CONNECTION)},${q(`[${tb}].[${col}].[${m}]`)})`; formulas[cellKey(i + 1, 1)] = `=CUBEVALUE(${q(MODEL_CONNECTION)},${q(`[Measures].[${measure}]`)},A${i + 2})`; return [m, null]; });
        formulas[cellKey(members.length + 1, 0)] = `=CUBEMEMBER(${q(MODEL_CONNECTION)},${q(`[${tb}].[${col}].[All]`)},${q(t('sheet.subtotal.grand'))})`;
        formulas[cellKey(members.length + 1, 1)] = `=CUBEVALUE(${q(MODEL_CONNECTION)},${q(`[Measures].[${measure}]`)})`;
        rows.push([t('sheet.subtotal.grand'), null]);
        // Worked out in the main window (it has the model): sent with the formulas, calculated there.
        A.send({ type: 'add-sheet-table', id: S.docId, name: t('sheet.x.mpSheet'), names: [col, measure], rows, sheet: { formulas, formats: {}, widths: {} }, recalc: true });
        return true;
      },
    });
    const box = el().modal;
    box.querySelector('[data-mp="table"]').addEventListener('change', (event) => { box.querySelector('[data-mp="col"]').innerHTML = options(tables.find((x) => x.name === event.target.value)?.columns ?? [], ''); });
  }

  // ───────────────────────── linked data types

  async function convertTypes(kind) {
    if (S.editing) A.commitEdit();
    const s = A.sel();
    const jobs = [];
    for (let r = s.r0; r <= s.r1; r++) for (let c = s.c0; c <= s.c1; c++) {
      const v = S.cells[r]?.[c];
      if (r === 0 && s.r0 === 0 && s.r1 > 0) continue;
      const text = isTypedValue(v) ? typedOf(v)?.query : typeof v === 'string' ? v.trim() : '';
      if (text) jobs.push({ r, c, text });
    }
    if (!jobs.length) { A.toast(t('sheet.x.typeNeedText'), 'error'); return; }
    A.toast(t('sheet.x.typeFetching', { n: jobs.length }), 'info');
    const cells = S.cells.map((row) => [...(row ?? [])]);
    let ok = 0; const missing = [];
    await Promise.all(jobs.map(async (j) => {
      try { const v = await fetchType(kind === 'auto' ? guessKind(j.text) : kind, j.text); if (v) { cells[j.r][j.c] = v; ok++; } else missing.push(j.text); } catch { missing.push(j.text); }
    }));
    if (ok) A.apply({ cells: A.recalcCells(cells, S.sheet), sheet: S.sheet }, 'dataType');
    A.toast(missing.length ? t('sheet.x.typeMissing', { n: ok, list: missing.slice(0, 5).join(', ') }) : t('sheet.x.typeDone', { n: ok }), missing.length ? 'error' : 'success');
  }
  async function refreshTypes(quiet = false) {
    const used = A.usedSize();
    const cells = S.cells.map((row) => [...(row ?? [])]);
    const jobs = [];
    for (let r = 0; r < used.rows; r++) for (let c = 0; c < used.cols; c++) { const d = isTypedValue(cells[r]?.[c]) ? typedOf(cells[r][c]) : null; if (d) jobs.push({ r, c, d }); }
    if (!jobs.length) { if (!quiet) A.toast(t('sheet.x.noTypes'), 'info'); return; }
    await Promise.all(jobs.map(async (j) => { try { const v = await fetchType(j.d.kind, j.d.query); if (v) cells[j.r][j.c] = v; } catch { /* kept as it was */ } }));
    A.apply({ cells: A.recalcCells(cells, S.sheet), sheet: S.sheet }, 'dataType');
    if (!quiet) A.toast(t('sheet.x.typesRefreshed', { n: jobs.length }), 'success');
  }
  /** Insert Data: a field of the active cell's type in the next empty column, as =A2.Field. */
  function insertFieldDialog() {
    const { r, c } = S.active;
    const d = typedOf(S.cells[r]?.[c]);
    if (!d) { A.toast(t('sheet.x.typeNeedCell'), 'error'); return; }
    const fields = Object.keys(d.fields ?? {}).length ? Object.keys(d.fields) : TYPE_FIELDS[d.kind] ?? [];
    A.dialog({
      title: t('sheet.cmd.insertField'), glyph: 'insertField', kind: 'insertField', okLabel: t('sheet.x.insert'),
      body: `<div class="sx-sheet-list" role="radiogroup">${fields.map((f, i) => `<label><input type="radio" name="fld" value="${escapeHtml(f)}" ${i === 0 ? 'checked' : ''} /><span>${icon('insertField')}<b>${escapeHtml(f)}</b> <span class="muted">${escapeHtml(cellText(d.fields?.[f] ?? null))}</span></span></label>`).join('')}</div>`,
      ok: (dlg) => {
        const f = dlg.querySelector('input[name="fld"]:checked')?.value;
        if (!f) return false;
        let col = c + 1;
        while ((S.cells[r]?.[col] ?? '') !== '' || A.formulaOf(r, col)) col++;
        const ref = /^[A-Za-z_][A-Za-z0-9_]*$/.test(f) ? `.${f}` : `.[${f}]`;
        const out = A.setInput(S.cells, S.sheet, r, col, `=${addressOf(r, c)}${ref}`);
        // The header gets the field's name when the row above is the header and that cell is empty.
        let cells = out.cells;
        if (r > 0 && (cells[0]?.[col] ?? '') === '') { cells = cells.map((row) => [...(row ?? [])]); cells[0][col] = f; }
        A.apply({ cells: A.recalcCells(cells, out.sheet), sheet: out.sheet }, 'dataType');
        return true;
      },
    });
  }

  // ───────────────────────── 3D Maps

  let geo = null;
  const loadGeo = () => (geo ??= import('./domain/data/geo.js'));
  async function mapDialog() {
    if (S.editing) A.commitEdit();
    const region = A.currentRegionBox();
    if (!region || region.r1 <= region.r0) { A.toast(t('sheet.x.needTable'), 'error'); return; }
    const g = await loadGeo();
    const cols = A.lines(region.c0, region.c1);
    const name = (c) => cellText(S.cells[region.r0]?.[c] ?? null) || columnLetter(c);
    const isNum = (c) => S.cells.slice(region.r0 + 1, region.r1 + 1).some((row) => typeof row?.[c] === 'number');
    const guess = (re) => cols.find((c) => re.test(name(c)));
    const locCol = cols.find((c) => !isNum(c) && S.cells.slice(region.r0 + 1, region.r0 + 20).some((row) => g.findCountry(row?.[c]))) ?? null;
    const latCol = guess(/^(lat|latitude|위도)/i) ?? null;
    const lonCol = guess(/^(lon|lng|long|longitude|경도)/i) ?? null;
    const valCol = cols.find((c) => isNum(c) && c !== latCol && c !== lonCol) ?? null;
    // Scenes (a view, the layer and its columns, a time step) are kept in the workbook and played as a tour.
    const stored = book()?.map3d ?? {};
    let scenes = Array.isArray(stored.scenes) ? stored.scenes.map((x) => ({ ...x })) : [];
    const first = scenes[0]?.settings ?? {};
    const pick = (k, auto) => (first[k] !== undefined && (first[k] === null || cols.includes(first[k])) ? first[k] : auto);
    const opt = (sel, allowNone = true) => `${allowNone ? `<option value="">${escapeHtml(t('sheet.x.none'))}</option>` : ''}${cols.map((c) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${escapeHtml(name(c))}</option>`).join('')}`;
    const view = { lon0: 0, lat0: 20, zoom: 1, layer: first.layer ?? 'column', projection: first.projection ?? 'globe', step: null, cumulative: Boolean(first.cumulative), playing: 0 };
    const btn = (act, glyph, label, text = false) => `<button type="button" class="button small" data-mp3-act="${act}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}${text ? `<span>${escapeHtml(label)}</span>` : ''}</button>`;
    A.dialog({
      title: t('sheet.cmd.map3d'), glyph: 'map3d', kind: 'map3d', wide: true, okLabel: t('sheet.x.mapPicture'),
      body: `<div class="sx-map">
        <div class="sx-form sx-map-side">${field(t('sheet.x.mapLoc'), `<select data-mp3="loc">${opt(pick('loc', locCol))}</select>`)}${field(t('sheet.x.mapLat'), `<select data-mp3="lat">${opt(pick('lat', latCol))}</select>`)}${field(t('sheet.x.mapLon'), `<select data-mp3="lon">${opt(pick('lon', lonCol))}</select>`)}
          ${field(t('sheet.x.mapValue'), `<select data-mp3="value">${opt(pick('value', valCol))}</select>`)}${field(t('sheet.x.mapCategory'), `<select data-mp3="category">${opt(pick('category', null))}</select>`)}${field(t('sheet.x.mapTime'), `<select data-mp3="time">${opt(pick('time', null))}</select>`)}
          ${field(t('sheet.x.mapLayer'), `<select data-mp3="layer">${options(['column', 'stacked', 'clustered', 'bubble', 'heat', 'region', 'dot'], view.layer, (k) => t(`sheet.x.layer.${k}`))}</select>`)}
          ${field(t('sheet.x.mapProjection'), `<select data-mp3="projection">${options(['globe', 'flat'], view.projection, (k) => t(`sheet.x.projection.${k}`))}</select>`)}
          ${field(t('sheet.x.mapStep'), `<div class="sx-map-step"><input type="range" data-mp3="step" min="-1" max="0" step="1" value="-1" /><span data-mp3="stepLabel"></span></div>`)}
          <label class="sx-check"><input type="checkbox" data-mp3="cumulative" ${view.cumulative ? 'checked' : ''} /><span>${escapeHtml(t('sheet.x.mapCumulative'))}</span></label>
          <div class="sx-dialog-row">${btn('zoomIn', 'zoomIn', t('sheet.cmd.zoomIn'))}${btn('zoomOut', 'zoomOut', t('sheet.cmd.zoomOut'))}${btn('tour', 'play', t('sheet.x.mapTour'), true)}</div>
          <p class="sx-dialog-note">${escapeHtml(t('sheet.x.mapScenes'))}</p>
          <div class="sx-map-scenes" data-mp3="scenes"></div>
          <div class="sx-dialog-row">${btn('addScene', 'plus', t('sheet.x.mapAddScene'), true)}${btn('playScenes', 'play', t('sheet.x.mapPlayScenes'), true)}${btn('video', 'mapVideo', t('sheet.x.mapVideo'), true)}</div>
          <p class="sx-dialog-note" data-mp3="status"></p></div>
        <canvas class="sx-map-canvas" width="480" height="480" data-mp3="canvas" aria-label="${escapeHtml(t('sheet.cmd.map3d'))}"></canvas></div>`,
      ok: (dlg) => { stop(); const url = dlg.querySelector('[data-mp3="canvas"]').toDataURL('image/png'); setTimeout(() => A.placePicture(url, t('sheet.cmd.map3d')), 0); return true; },
      cancel: () => stop(),
    });
    const box = el().modal;
    const canvas = box.querySelector('[data-mp3="canvas"]');
    const q = (k) => box.querySelector(`[data-mp3="${k}"]`);
    const col = (k) => { const v = q(k).value; return v === '' ? null : Number(v); };
    let data = { points: [], missing: [] };
    let steps = [];
    let heatCells = 0;
    const settings = () => ({ loc: col('loc'), lat: col('lat'), lon: col('lon'), value: col('value'), category: col('category'), time: col('time'), layer: q('layer').value, projection: q('projection').value, cumulative: q('cumulative').checked });
    const reread = (center = false) => {
      data = g.mapPoints(S.cells, region, { loc: col('loc'), lat: col('lat'), lon: col('lon'), value: col('value'), time: col('time'), category: col('category') });
      steps = g.timeSteps(data.points);
      view.layer = q('layer').value;
      view.projection = q('projection').value;
      view.cumulative = q('cumulative').checked;
      const slider = q('step');
      slider.max = String(Math.max(0, steps.length - 1));
      slider.disabled = !steps.length;
      if (view.step != null && view.step >= steps.length) view.step = null;
      if (center) Object.assign(view, g.centerOf(data.points));
      paint();
    };
    const text = () => getComputedStyle(el().sx).getPropertyValue('--text').trim() || '#222';
    const paint = (target = canvas) => {
      const ctx = target.getContext('2d');
      const size = target.width;
      const shown = g.pointsAt(data.points, steps, view.step, view.cumulative);
      const sc = g.globeScene(shown, { lon0: view.lon0, lat0: view.lat0, size, layer: view.layer, zoom: view.zoom, projection: view.projection });
      ctx.clearRect(0, 0, size, size);
      if (sc.flat) {
        const sea = ctx.createLinearGradient(0, sc.rect.y, 0, sc.rect.y + sc.rect.h);
        sea.addColorStop(0, '#cfe3f7'); sea.addColorStop(1, '#9dbfe3');
        ctx.fillStyle = sea; ctx.fillRect(sc.rect.x, sc.rect.y, sc.rect.w, sc.rect.h);
      } else {
        const grad = ctx.createRadialGradient(sc.cx - sc.R * 0.3, sc.cy - sc.R * 0.3, sc.R * 0.1, sc.cx, sc.cy, sc.R);
        grad.addColorStop(0, '#cfe3f7'); grad.addColorStop(1, '#7fa9d6');
        ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(sc.cx, sc.cy, sc.R, 0, Math.PI * 2); ctx.fill();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 0.6;
      for (const path of sc.graticule) { ctx.beginPath(); path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); }
      for (const c of sc.land) {
        ctx.beginPath();
        for (const path of c.paths) { path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (c.closed) ctx.closePath(); }
        ctx.fillStyle = c.fill ?? '#eef0e6'; if (c.closed) ctx.fill();
        ctx.strokeStyle = '#8c9583'; ctx.lineWidth = 0.6; ctx.stroke();
      }
      // Heat map: the density of every place summed in an offscreen picture, then coloured by a ramp.
      const heat = sc.marks.filter((m) => m.kind === 'heat');
      heatCells = 0;
      if (heat.length) {
        const off = document.createElement('canvas'); off.width = size; off.height = size;
        const o = off.getContext('2d');
        for (const m of heat) {
          const rg = o.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r);
          rg.addColorStop(0, `rgba(0,0,0,${0.25 + 0.75 * m.weight})`); rg.addColorStop(1, 'rgba(0,0,0,0)');
          o.fillStyle = rg; o.fillRect(m.x - m.r, m.y - m.r, m.r * 2, m.r * 2);
        }
        const img = o.getImageData(0, 0, size, size);
        for (let i = 0; i < img.data.length; i += 4) {
          const [r, gg, b, a] = g.heatColor(img.data[i + 3] / 255);
          img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = a;
          if (a) heatCells++;
        }
        o.putImageData(img, 0, 0);
        ctx.drawImage(off, 0, 0);
      }
      for (const m of sc.marks) {
        if (m.kind === 'heat') continue;
        ctx.fillStyle = m.color; ctx.strokeStyle = m.color;
        if (m.kind === 'column') { ctx.lineWidth = m.w ?? Math.max(3, size / 90); ctx.lineCap = 'butt'; ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x2, m.y2); ctx.stroke(); }
        else { ctx.globalAlpha = m.kind === 'bubble' ? 0.6 : 1; ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
      }
      ctx.fillStyle = text();
      ctx.font = '12px sans-serif';
      if (view.step != null) ctx.fillText(String(steps[view.step] ?? ''), 10, 18);
      sc.categories.filter(Boolean).forEach((cat, i) => { ctx.fillStyle = ['#2f6fdf', '#d9480f', '#2b8a3e', '#ae3ec9', '#c2255c', '#0c8599'][i % 6]; ctx.fillRect(10, size - 18 - i * 16, 10, 10); ctx.fillStyle = text(); ctx.fillText(cat, 24, size - 9 - i * 16); });
      if (target !== canvas) return;
      q('step').value = String(view.step ?? -1);
      q('stepLabel').textContent = view.step == null ? t('sheet.x.mapAllTimes') : String(steps[view.step] ?? '');
      q('status').textContent = t('sheet.x.mapStatus', { n: data.points.length, m: data.missing.length }) + (data.missing.length ? ` (${data.missing.slice(0, 4).join(', ')})` : '');
      S.map3d = { points: data.points.length, shown: shown.length, missing: data.missing.length, marks: sc.marks.length, columns: sc.marks.filter((m) => m.kind === 'column').length, heat: heatCells, filled: sc.land.filter((x) => x.fill).length, flat: sc.flat, steps: steps.length, scenes: scenes.length, view: { ...view }, playingScene: S.map3d?.playingScene ?? null, video: S.map3d?.video ?? null };
    };
    // ── scenes
    const keepScenes = () => { const b = book() ?? {}; setBook({ ...b, map3d: { ...(b.map3d ?? {}), scenes } }); };
    const renderScenes = () => {
      q('scenes').innerHTML = scenes.map((sc, i) => `<div class="sx-map-scene"><button type="button" class="button small" data-mp3-scene="${i}" title="${escapeHtml(t('sheet.x.mapShowScene'))}">${escapeHtml(sc.name)}</button><span class="muted">${escapeHtml(t(`sheet.x.layer.${sc.settings?.layer ?? 'column'}`))}</span><button type="button" class="sx-tool small" data-mp3-del="${i}" title="${escapeHtml(t('sheet.x.remove'))}" aria-label="${escapeHtml(t('sheet.x.remove'))}">${icon('close')}</button></div>`).join('') || `<p class="muted">${escapeHtml(t('sheet.x.none'))}</p>`;
    };
    const applyScene = (sc) => {
      for (const k of ['loc', 'lat', 'lon', 'value', 'category', 'time']) q(k).value = sc.settings?.[k] == null ? '' : String(sc.settings[k]);
      q('layer').value = sc.settings?.layer ?? 'column';
      q('projection').value = sc.settings?.projection ?? 'globe';
      q('cumulative').checked = Boolean(sc.settings?.cumulative);
      reread(false);
      Object.assign(view, sc.view ?? {});
      view.step = sc.step ?? null;
      paint();
    };
    const sleepFrame = (ms) => new Promise((r) => setTimeout(r, ms));
    let tourToken = 0;
    /** The tour: each scene in turn, the view flying from the last one, then its time steps played (or held). */
    async function playScenes() {
      const token = ++tourToken;
      const list = scenes.length ? scenes : [{ name: '', settings: settings(), view: { lon0: view.lon0, lat0: view.lat0, zoom: view.zoom }, step: null }];
      let from = { lon0: view.lon0, lat0: view.lat0, zoom: view.zoom };
      for (let i = 0; i < list.length; i++) {
        const sc = list[i];
        S.map3d = { ...(S.map3d ?? {}), playingScene: i };
        applyScene({ ...sc, view: from, step: sc.step });
        const to = { lon0: sc.view?.lon0 ?? view.lon0, lat0: sc.view?.lat0 ?? view.lat0, zoom: sc.view?.zoom ?? view.zoom };
        const frames = i ? 18 : 6;
        for (let k = 1; k <= frames; k++) { if (token !== tourToken) return false; Object.assign(view, g.tweenView(from, to, k / frames)); paint(); await sleepFrame(40); }
        from = to;
        const n = Math.max(1, Math.round((Number(sc.duration) || 1.2) * 1000 / 120));
        for (let k = 0; k < n; k++) {
          if (token !== tourToken) return false;
          if (sc.step == null && steps.length) view.step = Math.min(steps.length - 1, Math.floor((k / n) * steps.length));
          paint(); await sleepFrame(120);
        }
      }
      S.map3d = { ...(S.map3d ?? {}), playingScene: null };
      return true;
    }
    /** The tour recorded from the canvas as a video file (WebM). */
    async function recordVideo() {
      if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder !== 'function') { A.toast(t('sheet.x.mapNoVideo'), 'error'); return; }
      const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((x) => MediaRecorder.isTypeSupported?.(x)) ?? 'video/webm';
      const stream = canvas.captureStream(30);
      const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4_000_000 });
      const parts = [];
      rec.ondataavailable = (e) => { if (e.data?.size) parts.push(e.data); };
      const done = new Promise((r) => { rec.onstop = r; });
      S.map3d = { ...(S.map3d ?? {}), video: 'recording' };
      rec.start();
      paint();
      const played = await playScenes();
      await sleepFrame(150);
      // The encoder may not have written the frames yet (its first start in the process takes seconds): stopping now
      // leaves a file with only its header. Ask for the data until it has some and stops growing.
      const size = () => parts.reduce((n, p) => n + p.size, 0);
      for (let last = -1, waited = 0; played && waited < 15000; waited += 150) {
        rec.requestData(); await new Promise((r) => setTimeout(r, 150));
        const now = size();
        if (now > 300 && now === last) break;
        last = now;
        if (now <= 300) paint();
      }
      rec.stop();
      await done;
      stream.getTracks().forEach((x) => x.stop());
      const blob = new Blob(parts, { type: 'video/webm' });
      S.map3d = { ...(S.map3d ?? {}), video: played ? blob.size : 'stopped' };
      if (!played || !blob.size) return;
      const hook = globalThis.__MYCHARTMASTER_SAVE_VIDEO__;
      if (typeof hook === 'function') { hook(blob); return; }
      const fileName = `${t('sheet.cmd.map3d')}.webm`;
      try {
        if (A.native.isDesktop()) {
          const path = await A.native.chooseSavePath(fileName, ['webm']);
          if (path) { await A.native.writeBinaryFile(path, new Uint8Array(await blob.arrayBuffer())); A.toast(t('sheet.x.mapVideoSaved', { name: path.split(/[\\/]/).pop() }), 'success'); }
        } else {
          const saved = await A.native.saveFileWeb(blob, { name: fileName, mime: 'video/webm' });
          if (saved) A.toast(t('sheet.x.mapVideoSaved', { name: saved.name }), 'success');
        }
      } catch (error) { A.toast(String(error?.message ?? error), 'error'); }
    }
    const stop = () => { clearInterval(view.playing); view.playing = 0; tourToken++; };
    box.addEventListener('change', (event) => {
      const k = event.target.closest('[data-mp3]')?.dataset.mp3;
      if (!k || k === 'step') return;
      reread(!['layer', 'projection', 'cumulative'].includes(k));
    });
    box.addEventListener('input', (event) => {
      if (event.target.dataset?.mp3 !== 'step') return;
      const v = Number(event.target.value);
      view.step = v < 0 || !steps.length ? null : v;
      paint();
    });
    box.addEventListener('click', (event) => {
      const go = event.target.closest('[data-mp3-scene]');
      if (go) { stop(); applyScene(scenes[Number(go.dataset.mp3Scene)]); return; }
      const del = event.target.closest('[data-mp3-del]');
      if (del) { scenes.splice(Number(del.dataset.mp3Del), 1); keepScenes(); renderScenes(); paint(); return; }
      const act = event.target.closest('[data-mp3-act]')?.dataset.mp3Act;
      if (act === 'zoomIn') { view.zoom = Math.min(4, view.zoom * 1.25); paint(); }
      if (act === 'zoomOut') { view.zoom = Math.max(0.5, view.zoom / 1.25); paint(); }
      if (act === 'addScene') {
        scenes.push({ name: t('sheet.x.mapSceneName', { n: scenes.length + 1 }), settings: settings(), view: { lon0: view.lon0, lat0: view.lat0, zoom: view.zoom }, step: view.step, duration: 1.2 });
        keepScenes(); renderScenes(); paint();
      }
      if (act === 'playScenes') { stop(); playScenes(); }
      if (act === 'video') { stop(); recordVideo(); }
      if (act === 'tour') {
        if (view.playing) { stop(); view.step = null; paint(); return; }
        // Time: through the time steps (or round the globe when there are none), the view turning as it goes.
        let k = 0;
        view.playing = setInterval(() => { if (steps.length) { view.step = k % steps.length; } view.lon0 = ((view.lon0 + 6 + 180) % 360) - 180; k++; paint(); if (k > Math.max(60, steps.length * 3)) { stop(); view.step = null; paint(); } }, 120);
      }
    });
    canvas.addEventListener('pointerdown', (event) => {
      const x0 = event.clientX; const y0 = event.clientY; const lon = view.lon0; const lat = view.lat0;
      canvas.setPointerCapture(event.pointerId);
      const move = (e) => { view.lon0 = ((lon - (e.clientX - x0) * 0.4 / view.zoom + 540) % 360) - 180; view.lat0 = Math.max(-85, Math.min(85, lat + (e.clientY - y0) * 0.4 / view.zoom)); paint(); };
      const up = () => { canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); };
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', up);
    });
    canvas.addEventListener('wheel', (event) => { event.preventDefault(); view.zoom = Math.max(0.5, Math.min(4, view.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1))); paint(); }, { passive: false });
    renderScenes();
    if (scenes[0]) applyScene(scenes[0]); else reread(true);
  }

  // ───────────────────────── pivot chart

  function pivotChartCmd() { A.pivotDialog({ chart: 'column' }); }

  const commands = {
    solver: { icon: 'solver', enabled: has, run: () => solverDialog() },
    dataAnalysis: { icon: 'dataAnalysis', enabled: has, run: () => analysisDialog() },
    forecastSheet: { icon: 'forecastSheet', enabled: has, run: () => forecastDialog() },
    pivotChart: { icon: 'pivotChart', enabled: has, run: () => pivotChartCmd() },
    getDataMenu: { icon: 'getData', enabled: has, run: () => A.openToolMenu('getDataMenu', GET_ITEMS) },
    getDataWeb: { icon: 'getDataWeb', enabled: has, run: () => newQuery('web') },
    getDataFile: { icon: 'getDataFile', enabled: has, run: () => newQuery('file') },
    getDataTable: { icon: 'getDataTable', enabled: has, run: () => newQuery('sheet') },
    getDataQuery: { icon: 'queryEditor', enabled: () => has() && Boolean(book()?.queries?.length), run: () => newQuery('query') },
    getDataBlank: { icon: 'getDataBlank', enabled: has, run: () => newQuery('csv') },
    queriesPane: { icon: 'queriesPane', enabled: has, run: () => queriesDialog() },
    refreshAll: { icon: 'refreshAll', key: 'Ctrl+Alt+F5', enabled: has, run: () => refreshAll() },
    dataModel: { icon: 'dataModel', enabled: has, run: () => modelDialog() },
    modelPivot: { icon: 'modelPivot', enabled: has, run: () => modelPivotDialog() },
    typeStock: { icon: 'typeStock', enabled: has, run: () => convertTypes('stock') },
    typeCurrency: { icon: 'typeCurrency', enabled: has, run: () => convertTypes('currency') },
    typeGeo: { icon: 'typeGeo', enabled: has, run: () => convertTypes('geography') },
    insertField: { icon: 'insertField', key: 'Ctrl+Shift+F5', enabled: () => has() && isTypedValue(S.cells[S.active.r]?.[S.active.c]), run: () => insertFieldDialog() },
    refreshTypes: { icon: 'refreshTypes', enabled: has, run: () => refreshTypes() },
    map3d: { icon: 'map3d', enabled: has, run: () => mapDialog() },
  };
  const GET_ITEMS = ['getDataWeb', 'getDataFile', 'getDataTable', 'getDataQuery', 'getDataBlank', '-', 'queriesPane', 'refreshAll'];
  const menus = {
    data: ['-', 'getDataMenu', 'queriesPane', 'refreshAll', '-', 'typeStock', 'typeCurrency', 'typeGeo', 'insertField', 'refreshTypes', '-', 'dataModel', 'modelPivot', '-', 'solver', 'dataAnalysis', 'forecastSheet', '-', 'insertSlicer', 'insertTimeline'],
    insert: ['-', 'pivotChart', 'map3d'],
  };
  void TYPE_KINDS;
  return { commands, menus, drops: { getDataMenu: GET_ITEMS }, refreshAll, refreshTypes, loadQuery };
}
