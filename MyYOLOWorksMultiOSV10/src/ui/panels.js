// The side panels as HTML: left — Model (the model in use, the models to pick, the inference backend),
// Parameters (thresholds, what is drawn, tracking) and Classes (which classes count); right — Results
// (the objects found), Statistics (counts per class, times) and Info (picture and model); bottom — Log.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { BACKENDS } from '../yolo/engine.js';
import { FAMILY_LABELS, formatBytes } from '../yolo/catalog.js';
import { classColor } from '../yolo/draw.js';
import { barChart, sparkline } from './charts.js';

const TASK_ICONS = { detect: 'taskDetect', segment: 'taskSegment', pose: 'taskPose', classify: 'taskClassify', obb: 'taskObb' };
export const taskIcon = (task) => TASK_ICONS[task] ?? 'model';

/** The side panels: their title, icon, tabs, and the command that folds and unfolds them. */
const SIDES = {
  left: { title: 'panel.leftTitle', glyph: 'panelLeft', command: 'leftPanel', tabs: [['model', 'model'], ['params', 'sliders'], ['classes', 'tag']] },
  right: { title: 'panel.rightTitle', glyph: 'panelRight', command: 'rightPanel', tabs: [['results', 'list'], ['stats', 'chart'], ['info', 'info']] },
};

/** A fold / unfold button of a panel: the very button of the title bar's panel toggles (same shape, the
 *  same red icon: the panel's part filled while it is shown, a dashed edge once folded). */
const foldButton = (command, glyph, label, cls = '') => {
  const shown = !cls.includes('rail-fold') && !cls.includes('folded');
  const name = `${glyph}${shown ? 'Shown' : 'Folded'}`;
  return `<button type="button" class="tool-button title-toggle panel-fold ${shown ? 'active' : ''} ${cls}" data-command="${command}" data-glyph="${name}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-pressed="${shown}">${icon(name)}</button>`;
};

/** The title bar of a side panel: its icon, its name, and Fold. */
const panelHeader = (side) => {
  const d = SIDES[side];
  return `<div class="panel-header panel-title-bar" data-panel-title="${side}">${icon(d.glyph)}<span>${escapeHtml(t(d.title))}</span>${foldButton(d.command, d.glyph, t('panel.fold'))}</div>`;
};

/** A folded side panel: a narrow rail with Unfold, the panel's icon and its tabs (a tab unfolds the panel on it). */
export function panelRailHtml(side, current) {
  const d = SIDES[side];
  return `<div class="panel-rail" data-panel-rail="${side}">${foldButton(d.command, d.glyph, t('panel.unfold'), 'rail-fold')}
    <div class="rail-title" title="${escapeHtml(t(d.title))}">${icon(d.glyph)}<span>${escapeHtml(t(d.title))}</span></div>
    ${d.tabs.map(([id, glyph]) => `<button type="button" class="rail-button ${current === id ? 'active' : ''}" data-panel-tab="${side}:${id}" title="${escapeHtml(t(`panel.${id}`))}" aria-label="${escapeHtml(t(`panel.${id}`))}">${icon(glyph)}<span class="rail-label">${escapeHtml(t(`panel.${id}`))}</span></button>`).join('')}</div>`;
}

const tabs = (side, list, current) => `<div class="panel-tabs" role="tablist">${list.map(([id, glyph]) => `<button type="button" role="tab" class="panel-tab ${current === id ? 'active' : ''}" data-panel-tab="${side}:${id}" aria-selected="${current === id}" title="${escapeHtml(t(`panel.${id}`))}">${icon(glyph)}<span>${escapeHtml(t(`panel.${id}`))}</span></button>`).join('')}</div>`;

const slider = (key, label, value, { min, max, step, digits = 2, glyph = 'filter', tip = '' }) => `<label class="param-row" title="${escapeHtml(tip || label)}"><span class="param-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><input type="range" data-setting="${key}" min="${min}" max="${max}" step="${step}" value="${value}" /><output>${Number(value).toFixed(digits)}</output></label>`;
// A switch on its own row: label | switch, the switch on the same line as the section's sliders and fields.
/** The drawing switches of Parameters › Show (setting, icon); "Select all" and "Deselect all" set them together. */
export const SHOW_TOGGLES = [
  ['showBoxes', 'rectTool'], ['showLabels', 'tag'], ['showScores', 'percent'], ['showMasks', 'taskSegment'], ['showKeypoints', 'taskPose'], ['showSkeleton', 'skeleton'], ['showTracks', 'tracks'], ['showTrails', 'trail'], ['showTruth', 'truth'],
];
const toggleRow = (key, label, checked, glyph = 'eye', tip = '') => `<label class="param-row param-toggle" title="${escapeHtml(tip || label)}"><span class="param-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><input type="checkbox" class="switch" data-setting="${key}" ${checked ? 'checked' : ''} aria-label="${escapeHtml(label)}" /></label>`;
// A switch in the two-column grid of what is drawn.
const toggle = (key, label, checked, glyph = 'eye', tip = '') => `<label class="param-check" title="${escapeHtml(tip || label)}">${icon(glyph)}<span>${escapeHtml(label)}</span><input type="checkbox" class="switch" data-setting="${key}" ${checked ? 'checked' : ''} /></label>`;
const section = (glyph, title, body, extra = '') => `<section class="panel-section"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span><span class="grow"></span>${extra}</h3>${body}</section>`;

// ───────────────────────── left

export function leftPanelHtml(ctx) {
  const s = ctx.settings;
  const tab = s.leftTab;
  let body = '';
  if (tab === 'model') body = modelTab(ctx);
  else if (tab === 'params') body = paramsTab(s, ctx);
  else body = classesTab(ctx);
  return `${panelHeader('left')}${tabs('left', SIDES.left.tabs, tab)}<div class="panel-body">${body}</div>`;
}

function modelTab(ctx) {
  const engine = ctx.engine;
  const m = engine?.loaded ? engine.model : null;
  const current = m ? `<div class="model-card">
      <div class="model-card-head">${icon(taskIcon(m.task), 'icon big')}<div><b title="${escapeHtml(engine.name)}">${escapeHtml(engine.name)}</b><small>${escapeHtml([FAMILY_LABELS[m.family] ?? '', t(`task.${m.task}`), `${m.imgsz[1]}×${m.imgsz[0]}`].filter(Boolean).join(' · '))}</small></div></div>
      <dl class="kv"><dt>${escapeHtml(t('model.classes'))}</dt><dd>${m.nc}</dd><dt>${escapeHtml(t('model.layout'))}</dt><dd>${escapeHtml(t(`layout.${m.layout}`))}</dd><dt>${escapeHtml(t('model.size'))}</dt><dd>${formatBytes(engine.bytes)}</dd><dt>${escapeHtml(t('model.backend'))}</dt><dd>${escapeHtml(t(`backend.${engine.backend}`))}${engine.fellBack ? ` <span class="warn-text" title="${escapeHtml(t('model.fellBackTip'))}">(${escapeHtml(t('model.fellBack'))})</span>` : ''}</dd></dl>
    </div>` : `<div class="model-card empty">${icon('model', 'icon big')}<span>${escapeHtml(ctx.loading ? t('model.loading') : t('model.none'))}</span></div>`;
  const backends = `<div class="segmented backend-pick" role="radiogroup">${BACKENDS.map((b) => {
    const ok = !ctx.backends || ctx.backends.includes(b);
    return `<button type="button" role="radio" class="${ctx.settings.backend === b ? 'on' : ''}" data-backend="${b}" aria-checked="${ctx.settings.backend === b}" ${ok ? '' : 'disabled'} title="${escapeHtml(ok ? t(`backend.${b}Tip`) : t('bench.unavailable'))}">${escapeHtml(t(`backend.${b}`))}</button>`;
  }).join('')}</div>`;
  const groups = [['bundled', t('model.bundled')], ['installed', t('model.installed')], ['file', t('model.files')]];
  const list = groups.map(([source, title]) => {
    const items = ctx.choices.filter((c) => c.source === source);
    if (!items.length) return '';
    return `<h4 class="list-title">${escapeHtml(title)}</h4><div class="pick-list">${items.map((c) => `<button type="button" class="pick-item ${c.key === ctx.currentKey ? 'active' : ''}" data-model-key="${escapeHtml(c.key)}" title="${escapeHtml(c.tip ?? c.label)}">${icon(taskIcon(c.task))}<span class="pick-name">${escapeHtml(c.label)}</span><small>${escapeHtml(c.note ?? '')}</small></button>`).join('')}</div>`;
  }).join('');
  return section('model', t('model.current'), current)
    + section('chip', t('model.backendTitle'), backends)
    + section('layers', t('model.choose'), `${list}<div class="panel-actions"><button type="button" class="small-button" data-command="openModel">${icon('folderOpen')}<span>${escapeHtml(t('action.openModel'))}</span></button><button type="button" class="small-button" data-command="manageModels">${icon('download')}<span>${escapeHtml(t('action.manageModels'))}</span></button></div>`);
}

function paramsTab(s, ctx) {
  const detect = section('filter', t('params.inference'), [
    slider('conf', t('params.conf'), s.conf, { min: 0.01, max: 0.99, step: 0.01, glyph: 'percent', tip: t('params.confTip') }),
    slider('iou', t('params.iou'), s.iou, { min: 0.05, max: 0.95, step: 0.05, glyph: 'layers', tip: t('params.iouTip') }),
    `<label class="param-row" title="${escapeHtml(t('params.maxDetTip'))}"><span class="param-label">${icon('list')}<span>${escapeHtml(t('params.maxDet'))}</span></span><input type="number" class="num-input" data-setting="maxDet" value="${s.maxDet}" min="1" max="1000" /></label>`,
    toggleRow('agnostic', t('params.agnostic'), s.agnostic, 'merge', t('params.agnosticTip')),
    toggleRow('autoRun', t('params.autoRun'), s.autoRun, 'play', t('params.autoRunTip')),
  ].join(''), `<button type="button" class="icon-button" data-command="resetParams" title="${escapeHtml(t('params.reset'))}" aria-label="${escapeHtml(t('params.reset'))}">${icon('refresh')}</button>`);
  const show = section('eye', t('params.show'), `<div class="toggle-grid">${SHOW_TOGGLES.map(([key, glyph]) => toggle(key, t(`params.${key}`), s[key], glyph)).join('')}</div>
    <div class="select-tools"><button type="button" class="small-button" data-show-all="on" title="${escapeHtml(t('params.showAllTip'))}">${icon('check')}<span>${escapeHtml(t('common.selectAll'))}</span></button><button type="button" class="small-button" data-show-all="off" title="${escapeHtml(t('params.showNoneTip'))}">${icon('close')}<span>${escapeHtml(t('common.deselectAll'))}</span></button></div>${[
    slider('maskOpacity', t('params.maskOpacity'), s.maskOpacity, { min: 0, max: 100, step: 5, digits: 0, glyph: 'opacity' }),
    slider('kptThreshold', t('params.kptThreshold'), s.kptThreshold, { min: 0, max: 1, step: 0.05, glyph: 'taskPose' }),
    slider('lineWidth', t('params.lineWidth'), s.lineWidth, { min: 0, max: 20, step: 1, digits: 0, glyph: 'lineWeight', tip: t('params.autoTip') }),
    slider('labelSize', t('params.labelSize'), s.labelSize, { min: 0, max: 64, step: 2, digits: 0, glyph: 'font', tip: t('params.autoTip') }),
  ].join('')}`);
  const track = section('tracks', t('params.tracking'), [
    toggleRow('tracking', t('params.trackingOn'), s.tracking, 'tracks'),
    slider('trackHigh', t('params.trackHigh'), s.trackHigh, { min: 0.05, max: 0.95, step: 0.05, glyph: 'percent', tip: t('params.trackHighTip') }),
    slider('trackLow', t('params.trackLow'), s.trackLow, { min: 0.01, max: 0.9, step: 0.01, glyph: 'percent', tip: t('params.trackLowTip') }),
    `<label class="param-row" title="${escapeHtml(t('params.trackBufferTip'))}"><span class="param-label">${icon('hourglass')}<span>${escapeHtml(t('params.trackBuffer'))}</span></span><input type="number" class="num-input" data-setting="trackBuffer" value="${s.trackBuffer}" min="1" max="300" /></label>`,
    toggleRow('videoEveryFrame', t('params.everyFrame'), s.videoEveryFrame, 'stepForward', t('params.everyFrameTip')),
  ].join(''));
  void ctx;
  return detect + show + track;
}

function classesTab(ctx) {
  const names = ctx.engine?.loaded ? ctx.engine.model.names : [];
  if (!names.length) return `<div class="panel-empty">${icon('tag')}<span>${escapeHtml(t('classes.noModel'))}</span></div>`;
  const filter = ctx.classFilter;
  const found = ctx.foundCounts ?? {};
  const q = (ctx.classQuery ?? '').trim().toLowerCase();
  const rows = names.map((name, i) => ({ name, i })).filter((r) => !q || r.name.toLowerCase().includes(q) || String(r.i) === q);
  const all = !filter;
  return `<div class="class-tools">
      <input type="search" id="class-search" placeholder="${escapeHtml(t('classes.search'))}" value="${escapeHtml(ctx.classQuery ?? '')}" aria-label="${escapeHtml(t('classes.search'))}" />
      <button type="button" class="small-button" data-class-all="on" title="${escapeHtml(t('classes.allTip'))}">${icon('check')}<span>${escapeHtml(t('classes.all'))}</span></button>
      <button type="button" class="small-button" data-class-all="off" title="${escapeHtml(t('classes.noneTip'))}">${icon('close')}<span>${escapeHtml(t('classes.none'))}</span></button>
      <button type="button" class="small-button" data-class-all="found" title="${escapeHtml(t('classes.foundTip'))}">${icon('filter')}<span>${escapeHtml(t('classes.found'))}</span></button>
    </div>
    <p class="panel-note">${escapeHtml(all ? t('classes.noteAll', { n: names.length }) : t('classes.noteSome', { n: filter.size, total: names.length }))}</p>
    <div class="class-list">${rows.slice(0, 1000).map((r) => `<label class="class-row" title="${r.i}: ${escapeHtml(r.name)}"><input type="checkbox" data-class-toggle="${r.i}" ${all || filter.has(r.i) ? 'checked' : ''} /><i class="swatch" style="background:${classColor(r.i)}"></i><span class="class-name">${escapeHtml(r.name)}</span><small>${r.i}</small><span class="count-cell">${found[r.i] ? `<b class="count-badge">${found[r.i]}</b>` : ''}</span></label>`).join('')}</div>`;
}

// ───────────────────────── right

export function rightPanelHtml(ctx) {
  const tab = ctx.settings.rightTab;
  let body;
  if (tab === 'results') body = resultsTab(ctx);
  else if (tab === 'stats') body = statsTab(ctx);
  else body = infoTab(ctx);
  return `${panelHeader('right')}${tabs('right', SIDES.right.tabs, tab)}<div class="panel-body">${body}</div>`;
}

function resultsTab(ctx) {
  const cur = ctx.current;
  if (!cur) return `<div class="panel-empty">${icon('list')}<span>${escapeHtml(t('results.none'))}</span></div>`;
  const r = cur.result;
  if (r.task === 'classify') {
    return `${section('taskClassify', t('results.top5'), `<div class="top-list">${r.top.map((x, i) => `<div class="top-row"><span class="top-rank">${i + 1}</span><span class="top-name" title="${escapeHtml(x.name)}">${escapeHtml(x.name)}</span><span class="top-bar"><i style="width:${(x.score * 100).toFixed(1)}%;background:${classColor(x.cls)}"></i></span><b>${(x.score * 100).toFixed(1)}%</b></div>`).join('')}</div>`)}`;
  }
  const dets = r.detections;
  const rows = dets.map((d, i) => `<button type="button" class="result-row ${ctx.highlight === i ? 'active' : ''}" data-result="${i}" title="${escapeHtml(`${d.name} ${d.score.toFixed(3)} [${d.box.map((v) => Math.round(v)).join(', ')}]`)}"><i class="swatch" style="background:${classColor(d.cls)}"></i><span class="result-name">${d.trackId != null ? `<small>#${d.trackId}</small> ` : ''}${escapeHtml(d.name)}</span><span class="result-score">${d.score.toFixed(2)}</span><small class="result-box">${Math.round(d.box[2] - d.box[0])}×${Math.round(d.box[3] - d.box[1])}${d.obb ? ` ∠${Math.round((d.obb.angle * 180) / Math.PI)}°` : ''}${d.keypoints ? ` · ${d.keypoints.filter((k) => k[2] >= ctx.settings.kptThreshold).length}/${d.keypoints.length}` : ''}</small></button>`).join('');
  return section('list', t('results.objects', { n: dets.length }), dets.length ? `<div class="result-list">${rows}</div>` : `<div class="panel-empty">${escapeHtml(t('results.nothing'))}</div>`, `<button type="button" class="icon-button" data-command="copyResults" title="${escapeHtml(t('action.copyResults'))}" aria-label="${escapeHtml(t('action.copyResults'))}">${icon('copy')}</button>`);
}

/** Every chart of the Statistics tab has the same label column: the bars of all three start on one line. */
const STATS_LABEL = 96;

function statsTab(ctx) {
  const cur = ctx.current;
  if (!cur) return `<div class="panel-empty">${icon('chart')}<span>${escapeHtml(t('results.none'))}</span></div>`;
  const tm = cur.timing;
  const timing = section('clock', t('stats.timing'), `${barChart([
    { label: t('stats.pre'), value: tm.pre, color: '#0BDBEB' }, { label: t('stats.infer'), value: tm.infer, color: '#FF6FDD' }, { label: t('stats.post'), value: tm.post, color: '#00DFB7' },
  ], { unit: ' ms', labelWidth: STATS_LABEL, width: 300 })}<p class="panel-note">${escapeHtml(t('stats.total', { ms: tm.total.toFixed(1), fps: (1000 / Math.max(0.001, tm.total)).toFixed(1) }))}</p>${ctx.history.length > 1 ? `<div class="spark-row">${sparkline(ctx.history, { width: 260, height: 28 })}</div>` : ''}`);
  if (cur.result.task === 'classify') return timing;
  const counts = {};
  for (const d of cur.result.detections) counts[d.cls] = (counts[d.cls] ?? 0) + 1;
  const items = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([cls, value]) => ({ label: ctx.names[cls] ?? cls, value, color: classColor(Number(cls)) }));
  const scores = cur.result.detections.map((d) => d.score);
  const bins = new Array(10).fill(0);
  for (const s of scores) bins[Math.min(9, Math.floor(s * 10))] += 1;
  return section('chart', t('stats.perClass'), items.length ? barChart(items, { labelWidth: STATS_LABEL, width: 300 }) : `<div class="panel-empty">${escapeHtml(t('results.nothing'))}</div>`)
    + section('percent', t('stats.scores'), barChart(bins.map((v, i) => ({ label: `${(i / 10).toFixed(1)}–${((i + 1) / 10).toFixed(1)}`, value: v })).reverse(), { labelWidth: STATS_LABEL, width: 300 }))
    + timing;
}

function infoTab(ctx) {
  const cur = ctx.current;
  const engine = ctx.engine;
  const kv = (rows) => `<dl class="kv">${rows.filter(Boolean).map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd title="${escapeHtml(String(v))}">${escapeHtml(String(v))}</dd>`).join('')}</dl>`;
  const picture = cur ? section('picture', t('info.picture'), kv([[t('info.name'), cur.name], [t('info.size'), `${cur.size[0]} × ${cur.size[1]}`], [t('info.scale'), cur.geometry?.r ? cur.geometry.r.toFixed(4) : '—'], cur.fps ? [t('info.fps'), cur.fps.toFixed(1)] : null])) : '';
  const model = engine?.loaded ? section('model', t('info.model'), kv([[t('model.name'), engine.name], [t('model.task'), t(`task.${engine.model.task}`)], [t('model.input'), `${engine.model.imgsz[1]} × ${engine.model.imgsz[0]}`], [t('model.layout'), t(`layout.${engine.model.layout}`)], [t('model.classes'), engine.model.nc], ['opset', engine.info?.opset ?? '—'], [t('model.backend'), t(`backend.${engine.backend}`)], [t('info.runtime'), ctx.runtime || '—']])) : '';
  const env = section('package', t('info.environment'), kv([[t('info.platform'), ctx.platform], [t('info.threads'), ctx.threads], [t('info.isolated'), ctx.isolated ? t('info.yes') : t('info.no')], [t('info.backends'), (ctx.backends ?? []).map((b) => t(`backend.${b}`)).join(', ') || '—'], [t('info.python'), ctx.python]]));
  return (picture + model + env) || `<div class="panel-empty">${escapeHtml(t('results.none'))}</div>`;
}

// ───────────────────────── bottom

/** The log panel folded: its title bar only, with Unfold. */
export function logFoldedHtml(entries) {
  return `<div class="bottom-head folded"><h3>${icon('log')}<span>${escapeHtml(t('panel.log'))}</span><small>${entries.length}</small></h3><span class="grow"></span>${foldButton('bottomPanel', 'panelBottom', t('panel.unfold'), 'folded')}</div>`;
}

export function logPanelHtml(entries) {
  const rows = entries.slice(-400).map((e) => `<div class="log-row ${e.kind}"><time>${escapeHtml(e.time)}</time>${icon(e.kind === 'error' ? 'error' : e.kind === 'warn' ? 'warning' : e.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(e.text)}</span></div>`).join('');
  return `<div class="bottom-head"><h3>${icon('log')}<span>${escapeHtml(t('panel.log'))}</span><small>${entries.length}</small></h3><span class="grow"></span>
    <button type="button" class="small-button" data-command="copyLog" title="${escapeHtml(t('action.copyLog'))}">${icon('copy')}<span>${escapeHtml(t('action.copyLog'))}</span></button>
    <button type="button" class="small-button" data-command="clearLog" title="${escapeHtml(t('action.clearLog'))}">${icon('trash')}<span>${escapeHtml(t('action.clearLog'))}</span></button>
    ${foldButton('bottomPanel', 'panelBottom', t('panel.fold'))}</div>
    <div class="log-list" id="log-list">${rows || `<div class="panel-empty">${escapeHtml(t('log.empty'))}</div>`}</div>`;
}
