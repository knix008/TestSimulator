// The design's own dialogs: a new design's size, resizing a design, exporting it, and the camera.
// Each render function takes plain params and resolves with the answer, so on the desktop it can run
// in a window of its own (dialogwindow.js) and in the browser over the page. The camera always opens
// over the page (the picture it takes stays in this window).
import { KIND_ICONS } from './kinds.js';
import { openDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from './winbridge.js';
import { UNITS, toUnit, fromUnit, formatLength } from '../design/model.js';
import { cameraStill } from '../design/photo.js';


/** A preset's small picture: its proportions. */
const ratioBox = (w, h) => {
  const k = 28 / Math.max(w, h);
  return `<span class="ratio-box"><i style="width:${Math.max(4, w * k)}px;height:${Math.max(4, h * k)}px"></i></span>`;
};

/** The tiles shared out over rows of at most five, as evenly as they go: 13 → 5, 4, 4; 6 → 3, 3. */
function presetRows(list, tile) {
  const rows = Math.ceil(list.length / 5);
  return Array.from({ length: rows }, (_, r) => `<div class="preset-row">${list.slice(Math.ceil((r * list.length) / rows), Math.ceil(((r + 1) * list.length) / rows)).map(tile).join('')}</div>`).join('');
}

function sizeBody(presets, current, { resize = false } = {}) {
  const groups = [...new Set(presets.map((p) => p.group))];
  const u = current.unit || 'px';
  return `<div class="size-dialog">
    <div class="size-presets" role="listbox" aria-label="${escapeHtml(t('newDesign.presets'))}">
      ${groups.map((g) => `<h4>${icon(KIND_ICONS[g] ?? 'shapes')}<span>${escapeHtml(t(`presetgroup.${g}`))}</span></h4>
        <div class="preset-grid">${presetRows(presets.filter((p) => p.group === g), (p) => `<button type="button" class="preset-tile ${p.id === current.preset ? 'on' : ''}" data-preset="${p.id}" role="option" aria-selected="${p.id === current.preset}" title="${escapeHtml(t(`preset.${p.id}`))}">${ratioBox(p.width, p.height)}<b>${escapeHtml(t(`preset.${p.id}`))}</b><small>${escapeHtml(`${formatLength(p.width, p.unit)} × ${formatLength(p.height, p.unit)} ${p.unit}`)}</small></button>`)}</div>`).join('')}
    </div>
    <div class="size-custom">
      <h4>${icon('resetSize')}<span>${escapeHtml(t('newDesign.custom'))}</span></h4>
      <div class="form-rows" style="--label-col: 90px">
        <div class="row"><span class="row-label">${icon('fitWidth')}<span>${escapeHtml(t('props.w'))}</span></span><span class="row-control"><input type="number" data-size="w" value="${formatLength(current.width, u)}" min="0.1" step="any"/></span></div>
        <div class="row"><span class="row-label">${icon('fitPage')}<span>${escapeHtml(t('props.h'))}</span></span><span class="row-control"><input type="number" data-size="h" value="${formatLength(current.height, u)}" min="0.1" step="any"/></span></div>
        <div class="row"><span class="row-label">${icon('ruler')}<span>${escapeHtml(t('props.unit'))}</span></span><span class="row-control"><select data-size="unit">${Object.keys(UNITS).map((x) => `<option value="${x}" ${x === u ? 'selected' : ''}>${escapeHtml(t(`unit.${x}`))}</option>`).join('')}</select></span></div>
        <div class="row"><span class="row-label">${icon('orientation')}<span>${escapeHtml(t('newDesign.orientation'))}</span></span><span class="row-control"><button type="button" class="small-button" data-swap>${icon('orientation')}<span>${escapeHtml(t('newDesign.swap'))}</span></button></span></div>
        ${resize ? `<div class="row"><span class="row-label">${icon('copy')}<span>${escapeHtml(t('resize.copy'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-size="copy"/><span class="switch"></span></label></span></div>` : ''}
      </div>
      <div class="size-preview">${ratioBox(current.width, current.height)}<span data-size-label>${escapeHtml(`${formatLength(current.width, u)} × ${formatLength(current.height, u)} ${u}`)}</span></div>
      ${resize ? `<p class="muted form-note">${escapeHtml(t('resize.note'))}</p>` : ''}
    </div>
  </div>`;
}

function sizeDialog({ presets, current, resize }) {
  let answer = { ...current };
  return openDialog({
    id: resize ? 'resize' : 'new-design', title: t(resize ? 'resize.title' : 'newDesign.title'), icon: resize ? 'resetSize' : 'fileNew', width: 860, height: 600,
    body: sizeBody(presets, current, { resize }),
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t(resize ? 'resize.ok' : 'newDesign.ok'), icon: 'check', primary: true }],
    onMount: (box) => {
      const w = box.querySelector('[data-size="w"]');
      const h = box.querySelector('[data-size="h"]');
      const unit = box.querySelector('[data-size="unit"]');
      const label = box.querySelector('[data-size-label]');
      const preview = box.querySelector('.size-preview .ratio-box');
      const update = () => {
        const width = fromUnit(Number(w.value) || 1, unit.value);
        const height = fromUnit(Number(h.value) || 1, unit.value);
        answer = { ...answer, width, height, unit: unit.value };
        label.textContent = `${formatLength(width, unit.value)} × ${formatLength(height, unit.value)} ${unit.value}`;
        preview.outerHTML = ratioBox(width, height);
      };
      let lastUnit = unit.value;
      unit.addEventListener('change', () => {
        // The same size in the new unit.
        w.value = String(Number(toUnit(fromUnit(Number(w.value) || 1, lastUnit), unit.value).toFixed(2)));
        h.value = String(Number(toUnit(fromUnit(Number(h.value) || 1, lastUnit), unit.value).toFixed(2)));
        lastUnit = unit.value;
        update();
      });
      for (const input of [w, h]) { input.addEventListener('input', () => { answer.preset = 'custom'; box.querySelectorAll('.preset-tile.on').forEach((b) => b.classList.remove('on')); update(); }); input.addEventListener('change', update); }
      box.querySelector('[data-swap]').addEventListener('click', () => { [w.value, h.value] = [h.value, w.value]; update(); });
      box.addEventListener('click', (e) => {
        const tile = e.target.closest('[data-preset]');
        if (!tile) return;
        const p = presets.find((x) => x.id === tile.dataset.preset);
        box.querySelectorAll('.preset-tile.on').forEach((b) => b.classList.remove('on'));
        tile.classList.add('on');
        answer.preset = p.id;
        unit.value = p.unit;
        unit.dispatchEvent(new Event('input'));
        lastUnit = p.unit;
        w.value = formatLength(p.width, p.unit);
        h.value = formatLength(p.height, p.unit);
        update();
      });
      box.addEventListener('dblclick', (e) => { if (e.target.closest('[data-preset]')) box.querySelector('[data-dialog-button="ok"]').click(); });
    },
    onButton: (id, box) => {
      if (id === 'ok') { answer.copy = Boolean(box.querySelector('[data-size="copy"]')?.checked); }
      return true;
    },
  }).then((result) => (result === 'ok' ? answer : null));
}

export const renderNewDesign = (params) => sizeDialog({ ...params, resize: false });
export const renderResize = (params) => sizeDialog({ ...params, resize: true });

export function newDesignDialog(params) {
  return useWindows() ? runInWindow('newDesign', params, { title: t('newDesign.title'), width: 860, height: 600, fixed: true }) : renderNewDesign(params);
}
export function resizeDialog(params) {
  return useWindows() ? runInWindow('resize', params, { title: t('resize.title'), width: 860, height: 600, fixed: true }) : renderResize(params);
}

// ───────────────────────── export

const FORMAT_ICONS = { png: 'picture', jpg: 'picture', webp: 'picture', pdf: 'pdfFile', pptx: 'slideFile', svg: 'svgFile', html: 'htmlFile', webm: 'play', gif: 'sparkles', mdsn: 'mdocFile', json: 'file' };

export function renderExport({ formats, settings, pageCount, current, selection }) {
  let answer = { format: settings.exportFormat, scale: settings.exportScale, quality: settings.exportQuality, transparent: settings.exportTransparent, pages: 'all', from: 1, to: pageCount, separate: false, slides: false };
  const body = `<div class="export-dialog">
    <div class="export-formats" role="radiogroup" aria-label="${escapeHtml(t('export.format'))}">${formats.map((f) => `<button type="button" class="format-tile ${f === answer.format ? 'on' : ''}" data-format="${f}" role="radio" aria-checked="${f === answer.format}">${icon(FORMAT_ICONS[f] ?? 'file')}<b>${escapeHtml(t(`format.${f}`))}</b><small>${escapeHtml(t(`format.${f}Tip`))}</small></button>`).join('')}</div>
    <div class="form-rows export-options" style="--label-col: 150px">
      <div class="row" data-when="png jpg webp webm"><span class="row-label">${icon('zoomIn')}<span>${escapeHtml(t('export.scale'))}</span></span><span class="row-control"><select data-x="scale">${[0.5, 1, 1.5, 2, 3, 4].map((s) => `<option value="${s}" ${s === answer.scale ? 'selected' : ''}>${s}×</option>`).join('')}</select></span></div>
      <div class="row" data-when="jpg webp pdf"><span class="row-label">${icon('quality')}<span>${escapeHtml(t('export.quality'))}</span></span><span class="row-control"><input type="range" data-x="quality" min="30" max="100" step="1" value="${answer.quality}"/><output>${answer.quality}%</output></span></div>
      <div class="row" data-when="png webp svg"><span class="row-label">${icon('transparentBg')}<span>${escapeHtml(t('export.transparent'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-x="transparent" ${answer.transparent ? 'checked' : ''}/><span class="switch"></span></label></span></div>
      <div class="row" data-when="png jpg webp svg pdf pptx html webm gif"><span class="row-label">${icon('pagesPanel')}<span>${escapeHtml(t('export.pages'))}</span></span><span class="row-control"><select data-x="pages"><option value="all">${escapeHtml(t('export.allPages', { n: pageCount }))}</option><option value="current">${escapeHtml(t('export.currentPage', { n: current + 1 }))}</option><option value="range">${escapeHtml(t('export.range'))}</option>${selection ? `<option value="selection">${escapeHtml(t('export.selection'))}</option>` : ''}</select></span></div>
      <div class="row" data-range><span class="row-label">${icon('pageNext')}<span>${escapeHtml(t('export.fromTo'))}</span></span><span class="row-control range-pair"><input type="number" data-x="from" min="1" max="${pageCount}" value="1"/><span>–</span><input type="number" data-x="to" min="1" max="${pageCount}" value="${pageCount}"/></span></div>
      <div class="row" data-when="png jpg webp"><span class="row-label">${icon('copy')}<span>${escapeHtml(t('export.separate'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-x="separate"/><span class="switch"></span></label></span></div>
      <div class="row" data-when="html"><span class="row-label">${icon('presentation')}<span>${escapeHtml(t('export.slides'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-x="slides"/><span class="switch"></span></label></span></div>
    </div>
    <p class="muted form-note" data-format-note></p>
  </div>`;
  return openDialog({
    id: 'export', title: t('export.title'), icon: 'exportFile', width: 720, height: 600, body,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('export.ok'), icon: 'exportFile', primary: true }],
    onMount: (box) => {
      const sync = () => {
        for (const r of box.querySelectorAll('[data-when]')) r.hidden = !r.dataset.when.split(' ').includes(answer.format);
        const pagesRow = box.querySelector('[data-x="pages"]');
        box.querySelector('[data-range]').hidden = pagesRow.closest('.row').hidden || pagesRow.value !== 'range';
        box.querySelector('[data-format-note]').textContent = t(`format.${answer.format}Note`, null, '');
      };
      box.addEventListener('click', (e) => {
        const tile = e.target.closest('[data-format]');
        if (!tile) return;
        answer.format = tile.dataset.format;
        box.querySelectorAll('.format-tile').forEach((b) => { b.classList.toggle('on', b === tile); b.setAttribute('aria-checked', String(b === tile)); });
        sync();
      });
      box.addEventListener('dblclick', (e) => { if (e.target.closest('[data-format]')) box.querySelector('[data-dialog-button="ok"]').click(); });
      box.addEventListener('input', (e) => { if (e.target.matches('[data-x="quality"]')) e.target.closest('.row-control').querySelector('output').textContent = `${e.target.value}%`; });
      box.addEventListener('change', sync);
      sync();
    },
    onButton: (id, box) => {
      if (id !== 'ok') return true;
      const v = (k) => box.querySelector(`[data-x="${k}"]`);
      answer = { ...answer, scale: Number(v('scale').value), quality: Number(v('quality').value), transparent: v('transparent').checked, pages: v('pages').value, from: Number(v('from').value) || 1, to: Number(v('to').value) || pageCount, separate: v('separate').checked, slides: v('slides').checked };
      return true;
    },
  }).then((result) => (result === 'ok' ? answer : null));
}

export function exportDialog(params) {
  return useWindows() ? runInWindow('export', params, { title: t('export.title'), width: 720, height: 600, fixed: true }) : renderExport(params);
}

// ───────────────────────── camera

/** Takes a picture with the camera: resolves with { src, natW, natH } or null. */
export async function cameraDialog() {
  let cam = null;
  let shot = null;
  const result = await openDialog({
    id: 'camera', title: t('camera.title'), icon: 'picture', width: 720,
    body: `<div class="camera-box"><video playsinline muted></video><p class="camera-status muted">${escapeHtml(t('camera.starting'))}</p></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'take', label: t('camera.take'), icon: 'picture', primary: true }],
    onMount: async (box) => {
      const status = box.querySelector('.camera-status');
      try {
        cam = await cameraStill(box.querySelector('video'));
        status.textContent = t('camera.ready');
      } catch (error) {
        status.textContent = `${t('camera.failed')} ${error?.message ?? ''}`;
        box.querySelector('[data-dialog-button="take"]').disabled = true;
      }
    },
    onButton: (id) => {
      if (id === 'take' && cam) shot = cam.take();
      return true;
    },
  });
  cam?.stop();
  return result === 'take' ? shot : null;
}
