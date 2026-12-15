// A document's print window (helpwin.js; opened by the guide's or the tutorial's 인쇄 button): on the left
// the printer, copies and the page setup (paper, orientation, margins, scale, header and footer, which
// pages), on the right a preview of the very sheets that are printed.
//
// The document is laid out on sheets of the chosen paper here (paginate below): its blocks go onto a sheet
// until the next one does not fit, and lists, tables, code and quotes that do not fit are split between
// sheets (a table repeats its head). Printing prints those sheets as they are, one per paper, with no
// margins of the printer's own: the preview is what comes out.
//
// 인쇄 prints at once: on Windows straight to the chosen printer through WebView2 (print_direct, no
// dialog); in a browser, or with no printer listed, the system's print dialog opens instead.
import { getLanguage, setLanguage, t } from '../i18n.js';
import { icon } from '../icons.js';
import { bindSteppers, stepperHtml } from '../stepper.js';
import { escapeHtml as h } from './dom.js';
import { applyLook, bindTitleRow, closeWindow, desktop, onRefresh, readParams, ready, titleRowHtml } from '../helpwin.js';
import { DOCS, loadDocument } from './docwin.js';
import { invoke } from '../platform/tauriapi.js';

/** Paper sizes in millimetres (portrait). */
export const PAPERS = { A4: [210, 297], A3: [297, 420], A5: [148, 210], B5: [182, 257], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
export const MARGIN = { min: 0, max: 50 };
export const SCALE = { min: 50, max: 200 };
const BASE_FONT = 13;
const PX_PER_MM = 96 / 25.4;
const SETUP_KEY = 'mymeetserver.print';

export function defaultSetup() {
  return { printer: '', copies: 1, paper: 'A4', orientation: 'portrait', margins: { top: 15, bottom: 15, left: 15, right: 15 }, scale: 100, header: true, footer: true, range: 'all', from: 1, to: 1, viewSize: 0 };
}

const clampInt = (value, min, max, fallback) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

/** The stored setup, every value within its range. */
export function normalizeSetup(raw = {}) {
  const base = defaultSetup();
  const s = { ...base, ...raw, margins: { ...base.margins, ...(raw.margins ?? {}) } };
  s.printer = typeof s.printer === 'string' ? s.printer : '';
  s.copies = clampInt(s.copies, 1, 99, 1);
  s.paper = PAPERS[s.paper] ? s.paper : 'A4';
  s.orientation = s.orientation === 'landscape' ? 'landscape' : 'portrait';
  for (const side of ['top', 'bottom', 'left', 'right']) s.margins[side] = clampInt(s.margins[side], MARGIN.min, MARGIN.max, base.margins[side]);
  s.scale = clampInt(s.scale, SCALE.min, SCALE.max, 100);
  s.header = s.header !== false;
  s.footer = s.footer !== false;
  s.range = s.range === 'pages' ? 'pages' : 'all';
  s.from = clampInt(s.from, 1, 9999, 1);
  s.to = clampInt(s.to, 1, 9999, 1);
  s.viewSize = clampInt(s.viewSize, 0, 200, 0);
  return s;
}

function loadSetup() {
  try { return normalizeSetup(JSON.parse(globalThis.localStorage?.getItem(SETUP_KEY) ?? '{}') ?? {}); } catch { return defaultSetup(); }
}

function storeSetup(setup) {
  try { globalThis.localStorage?.setItem(SETUP_KEY, JSON.stringify(setup)); } catch { /* not kept */ }
}

/** The sheet's size in millimetres: [width, height]. */
export function sheetSize(setup) {
  const [w, hgt] = PAPERS[setup.paper];
  return setup.orientation === 'landscape' ? [hgt, w] : [w, hgt];
}

/** The pages that are printed (1-based, inclusive) for `count` sheets. */
export function printedPages(setup, count) {
  if (setup.range !== 'pages') return [1, count];
  const from = Math.min(Math.max(1, setup.from), count);
  return [from, Math.min(Math.max(from, setup.to), count)];
}

// ───────────────────────── laying the document out on sheets

const HEADINGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

/** Moves children of `from` into `shell` (already on the sheet) while the sheet takes them; how many moved. */
function fillShell(shell, from, sheet, children = () => [...from.children]) {
  let moved = 0;
  for (const child of children()) {
    shell.append(child);
    if (sheet.overflows()) { from.prepend(child); break; }
    moved += 1;
  }
  return moved;
}

/**
 * Puts as much of `block` as fits on `sheet` (lists, quotes, tables by rows, code by lines).
 * Returns { placed: whether a part of it is on the sheet now, rest: what goes on the next sheet (or null) }.
 */
function splitBlock(block, sheet) {
  const none = { placed: false, rest: block };
  const tag = block.tagName;
  if (tag === 'UL' || tag === 'OL' || tag === 'BLOCKQUOTE') {
    const shell = block.cloneNode(false);
    sheet.flow.append(shell);
    const moved = fillShell(shell, block, sheet);
    if (!moved) { shell.remove(); return none; }
    if (tag === 'OL') block.setAttribute('start', String((Number(block.getAttribute('start')) || 1) + moved));
    return { placed: true, rest: block.children.length ? block : null };
  }
  if (tag === 'TABLE') {
    const body = block.tBodies[0];
    if (!body) return none;
    const shell = block.cloneNode(false);
    if (block.tHead) shell.append(block.tHead.cloneNode(true));
    const shellBody = body.cloneNode(false);
    shell.append(shellBody);
    sheet.flow.append(shell);
    const moved = fillShell(shellBody, body, sheet, () => [...body.rows]);
    if (!moved) { shell.remove(); return none; }
    return { placed: true, rest: body.rows.length ? block : null };
  }
  if (tag === 'PRE') {
    const code = block.querySelector('code') ?? block;
    const lines = code.textContent.split('\n');
    const shell = block.cloneNode(true);
    const shellCode = shell.querySelector('code') ?? shell;
    sheet.flow.append(shell);
    // The most lines that fit (binary search: a code block can be long).
    let lo = 0;
    let hi = lines.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      shellCode.textContent = lines.slice(0, mid).join('\n');
      if (sheet.overflows()) hi = mid - 1; else lo = mid;
    }
    if (!lo) { shell.remove(); return none; }
    shellCode.textContent = lines.slice(0, lo).join('\n');
    if (lo >= lines.length) return { placed: true, rest: null };
    code.textContent = lines.slice(lo).join('\n');
    return { placed: true, rest: block };
  }
  return none;
}

/**
 * Lays `blocks` (the document's top-level elements) out on sheets made by `makeSheet()` — objects
 * { el, flow, overflows() } already in the page — and returns the sheets.
 */
export function paginate(blocks, makeSheet) {
  const sheets = [makeSheet()];
  let sheet = sheets[0];
  const next = () => { sheet = makeSheet(); sheets.push(sheet); };
  const queue = [...blocks];
  let guard = 0;
  while (queue.length && guard++ < 20000) {
    const block = queue.shift();
    sheet.flow.append(block);
    if (!sheet.overflows()) continue;
    block.remove();
    const { placed, rest } = splitBlock(block, sheet);
    if (placed) {
      // Part of it is on this sheet; the rest starts the next one.
      next();
      if (rest) queue.unshift(rest);
      continue;
    }
    if (!sheet.flow.children.length) {
      // Alone on an empty sheet and still too big (a long paragraph): it stays here, cut at the bottom.
      sheet.flow.append(block);
      next();
      continue;
    }
    // A heading never ends a sheet: it goes over with what follows it.
    const carried = [];
    while (sheet.flow.children.length > 1 && HEADINGS.has(sheet.flow.lastElementChild.tagName)) {
      const heading = sheet.flow.lastElementChild;
      heading.remove();
      carried.unshift(heading);
    }
    next();
    queue.unshift(...carried, block);
  }
  if (sheets.length > 1 && !sheets[sheets.length - 1].flow.children.length) {
    sheets.pop().el.remove();
  }
  return sheets;
}

// ───────────────────────── the window

const formatDate = (lang) => new Date().toLocaleDateString(lang === 'en' ? 'en-US' : 'ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });

export function mountPrintWindow(root) {
  const params = readParams('print');
  const kind = DOCS[params.doc] ? params.doc : 'guide';
  const name = DOCS[kind];
  let setup = loadSetup();
  let printers = { printers: [], defaultPrinter: '' };
  let docHtml = '';
  let sheets = [];
  let busy = false;
  let first = true;
  let layoutTimer = 0;

  const docLang = () => (params.lang === 'en' || params.lang === 'ko' ? params.lang : getLanguage());
  const canDirect = () => desktop() && printers.printers.length > 0;
  const docTitle = () => t(`doc.${name}`);

  const sectionHtml = (glyph, title, rows) => `<section class="pw-section"><h3>${icon(glyph)}<span>${h(title)}</span></h3>${rows}</section>`;
  const row = (glyph, label, control, extra = '') => `<div class="pw-row ${extra}"><span class="pw-label">${icon(glyph)}<span>${h(label)}</span></span><span class="pw-control">${control}</span></div>`;
  const toggle = (key, on, label) => `<label class="switch-wrap" title="${h(label)}"><input type="checkbox" data-setup="${key}" ${on ? 'checked' : ''} aria-label="${h(label)}" /><span class="switch"></span></label>`;
  const segmented = (key, value, options) => `<div class="segmented" role="radiogroup">${options.map(([v, glyph, label]) => `<button class="segment ${v === value ? 'active' : ''}" data-setup-seg="${key}" data-value="${v}" role="radio" aria-checked="${v === value}" title="${h(label)}">${icon(glyph)}<span>${h(label)}</span></button>`).join('')}</div>`;

  function printerSelect() {
    if (!canDirect()) {
      return `<select data-setup-select="printer" data-icon="print" disabled aria-label="${h(t('print.printer'))}"><option value="">${h(t('print.systemDialog'))}</option></select>`;
    }
    const chosen = printers.printers.includes(setup.printer) ? setup.printer : printers.defaultPrinter;
    return `<select data-setup-select="printer" data-icon="print" aria-label="${h(t('print.printer'))}">${printers.printers.map((p) => `<option value="${h(p)}" data-icon="print" ${p === chosen ? 'selected' : ''}>${h(p === printers.defaultPrinter ? `${p} ${t('print.default')}` : p)}</option>`).join('')}</select>`;
  }

  function optionsHtml() {
    const margin = (side) => `<label class="pw-margin"><span>${h(t(`print.margin.${side}`))}</span>${stepperHtml({ key: `margin.${side}`, value: setup.margins[side], min: MARGIN.min, max: MARGIN.max, unit: 'mm', label: t(`print.margin.${side}`) })}</label>`;
    return sectionHtml('print', t('print.section.printer'), `
        ${row('print', t('print.printer'), printerSelect(), 'stack')}
        ${canDirect() ? '' : `<p class="pw-note">${icon('info')}<span>${h(t(desktop() ? 'print.noPrinters' : 'print.webNote'))}</span></p>`}
        ${row('duplicate', t('print.copies'), stepperHtml({ key: 'copies', value: setup.copies, min: 1, max: 99, label: t('print.copies'), disabled: !canDirect() }))}`)
      + sectionHtml('pageSetup', t('print.section.page'), `
        ${row('file', t('print.paper'), `<select data-setup-select="paper" data-icon="file" aria-label="${h(t('print.paper'))}">${Object.entries(PAPERS).map(([id, [w, hgt]]) => `<option value="${id}" data-icon="file" ${id === setup.paper ? 'selected' : ''}>${id} (${w} × ${hgt} mm)</option>`).join('')}</select>`, 'stack')}
        ${row('rotateRight', t('print.orientation'), segmented('orientation', setup.orientation, [['portrait', 'fitPage', t('print.portrait')], ['landscape', 'fitWidth', t('print.landscape')]]), 'stack')}
        <div class="pw-row stack"><span class="pw-label">${icon('rulers')}<span>${h(t('print.margins'))}</span></span><div class="pw-margins">${margin('top')}${margin('bottom')}${margin('left')}${margin('right')}</div></div>
        ${row('magnifyMenu', t('print.scale'), stepperHtml({ key: 'scale', value: setup.scale, min: SCALE.min, max: SCALE.max, step: 5, unit: '%', label: t('print.scale') }))}
        ${row('headingTool', t('print.header'), toggle('header', setup.header, t('print.header')))}
        ${row('pageNext', t('print.footer'), toggle('footer', setup.footer, t('print.footer')))}`)
      + sectionHtml('viewPages', t('print.section.range'), `
        ${segmented('range', setup.range, [['all', 'viewPages', t('print.all')], ['pages', 'pageSetup', t('print.pages')]])}
        <div class="pw-range ${setup.range === 'pages' ? '' : 'off'}">
          <label><span>${h(t('print.from'))}</span>${stepperHtml({ key: 'from', value: setup.from, min: 1, max: Math.max(1, sheets.length || 1), label: t('print.from'), disabled: setup.range !== 'pages' })}</label>
          <label><span>${h(t('print.to'))}</span>${stepperHtml({ key: 'to', value: setup.to, min: 1, max: Math.max(1, sheets.length || 1), label: t('print.to'), disabled: setup.range !== 'pages' })}</label>
        </div>`);
  }

  function draw() {
    applyLook();
    setLanguage(docLang());
    const title = `${t('print.title')} — ${docTitle()}`;
    document.title = title;
    root.innerHTML = `<div class="hw-frame hw-print">
      ${titleRowHtml(title, 'print', { minimize: true, maximize: true })}
      <div class="pw-body">
        <aside class="pw-options">${optionsHtml()}</aside>
        <div class="pw-preview">
          <div class="pw-previewbar">
            <button class="icon-button" data-pw="prev" title="${h(t('print.prevPage'))}" aria-label="${h(t('print.prevPage'))}">${icon('chevronLeft')}</button>
            <span class="pw-pageno" aria-live="polite"></span>
            <button class="icon-button" data-pw="next" title="${h(t('print.nextPage'))}" aria-label="${h(t('print.nextPage'))}">${icon('chevronRight')}</button>
            <span class="grow"></span>
            <button class="icon-button ${setup.viewSize ? '' : 'active'}" data-pw="fit" title="${h(t('print.fit'))}" aria-label="${h(t('print.fit'))}">${icon('fitWidth')}</button>
            <span class="pw-size-label">${icon('magnifyMenu')}<span>${h(t('print.viewSize'))}</span></span>
            ${stepperHtml({ key: 'viewSize', value: setup.viewSize || 100, min: 25, max: 200, step: 5, unit: '%', label: t('print.viewSize') })}
          </div>
          <div class="pw-scroll"><div class="pw-pages"></div></div>
        </div>
      </div>
      <div class="pw-foot-bar"><span class="pw-summary"></span><span class="grow"></span>
        <button class="button" data-action="close">${icon('close')}<span>${h(t('print.close'))}</span></button>
        <button class="button primary" data-pw="print">${icon('print')}<span>${h(t('print.print'))}</span></button></div>
      <div class="pw-measure" aria-hidden="true"></div>
    </div>`;
  }

  /** The sheets, laid out anew (after any change of the setup). */
  async function layout() {
    const measure = root.querySelector('.pw-measure');
    const pages = root.querySelector('.pw-pages');
    if (!measure || !pages) return;
    const [w, hgt] = sheetSize(setup);
    const m = setup.margins;
    const lang = docLang();
    const makeSheet = () => {
      const el = document.createElement('section');
      el.className = 'pw-sheet';
      el.style.cssText = `width:${w}mm;height:${hgt}mm;padding:${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm`;
      el.innerHTML = `${setup.header ? `<div class="pw-head"><span>${h(docTitle())}</span><span>${h(formatDate(lang))}</span></div>` : ''}
        <div class="pw-area"><div class="pw-flow doc-view markdown" style="font-size:${(BASE_FONT * setup.scale) / 100}px"></div></div>
        ${setup.footer ? '<div class="pw-foot"></div>' : ''}`;
      measure.append(el);
      const area = el.querySelector('.pw-area');
      const flow = el.querySelector('.pw-flow');
      flow.style.setProperty('--pw-area-h', `${area.clientHeight}px`);
      return { el, flow, overflows: () => flow.offsetHeight > area.clientHeight + 0.5 };
    };
    // The document's blocks, with their pictures loaded (their height counts).
    const staging = document.createElement('div');
    staging.className = 'pw-flow doc-view markdown';
    staging.innerHTML = docHtml;
    measure.append(staging);
    await Promise.all([...staging.querySelectorAll('img')].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => {}))));
    const blocks = [...staging.children];
    staging.remove();
    measure.replaceChildren();
    sheets = paginate(blocks, makeSheet).map((s) => s.el);
    sheets.forEach((sheet, i) => {
      const foot = sheet.querySelector('.pw-foot');
      if (foot) foot.textContent = `${i + 1} / ${sheets.length}`;
    });
    pages.replaceChildren(...sheets);
    markPrinted();
    applyViewSize();
    updateRangeLimits();
  }

  function scheduleLayout() {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => layout().catch((error) => console.error(error)), 120);
  }

  function markPrinted() {
    const [from, to] = printedPages(setup, sheets.length);
    sheets.forEach((sheet, i) => {
      sheet.classList.toggle('skip', i + 1 < from || i + 1 > to);
      sheet.classList.toggle('last-printed', i + 1 === to);
    });
    const [w, hgt] = sheetSize(setup);
    const count = to - from + 1;
    root.querySelector('.pw-summary').innerHTML = `${icon('viewPages')}<span>${h(t('print.summary', { n: count, total: sheets.length, paper: `${setup.paper} ${t(`print.${setup.orientation}`)} · ${w} × ${hgt} mm` }))}</span>`;
    // The paper the printer gets: the sheet itself, with no margins of its own.
    let style = document.querySelector('#pw-page-style');
    if (!style) { style = document.createElement('style'); style.id = 'pw-page-style'; document.head.append(style); }
    style.textContent = `@page { size: ${w}mm ${hgt}mm; margin: 0; }`;
    updatePageNumber();
  }

  function updateRangeLimits() {
    for (const key of ['from', 'to']) {
      const stepper = root.querySelector(`.stepper[data-stepper="${key}"]`);
      if (stepper) stepper.dataset.max = String(Math.max(1, sheets.length));
    }
  }

  function applyViewSize() {
    const pages = root.querySelector('.pw-pages');
    const scroll = root.querySelector('.pw-scroll');
    if (!pages || !scroll) return;
    const [w] = sheetSize(setup);
    const fit = Math.max(0.1, Math.min(2, scroll.clientWidth / (w * PX_PER_MM + 49)));
    const scale = setup.viewSize ? setup.viewSize / 100 : fit;
    // Scaled by a transform; the margins give the pages the room they take on the screen.
    pages.style.transform = `scale(${scale})`;
    pages.style.minWidth = `${100 / scale}%`;
    pages.style.marginRight = `${(scale - 1) * pages.offsetWidth}px`;
    pages.style.marginBottom = `${(scale - 1) * pages.offsetHeight}px`;
    root.querySelector('[data-pw="fit"]')?.classList.toggle('active', !setup.viewSize);
    const value = root.querySelector('.pw-previewbar .stepper-value');
    if (value && document.activeElement !== value) value.value = `${Math.round(scale * 100)}%`;
    updatePageNumber();
  }

  function currentPage() {
    const scroll = root.querySelector('.pw-scroll');
    if (!scroll || !sheets.length) return 0;
    const top = scroll.getBoundingClientRect().top + scroll.clientHeight / 3;
    let index = 0;
    sheets.forEach((sheet, i) => { if (sheet.getBoundingClientRect().top <= top) index = i; });
    return index;
  }

  function updatePageNumber() {
    const label = root.querySelector('.pw-pageno');
    if (label) label.textContent = sheets.length ? t('print.pageOf', { n: currentPage() + 1, total: sheets.length }) : '';
  }

  function showPage(index) {
    const sheet = sheets[Math.max(0, Math.min(sheets.length - 1, index))];
    sheet?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function change(patch, relayout = true) {
    setup = normalizeSetup({ ...setup, ...patch });
    storeSetup(setup);
    if (relayout) scheduleLayout(); else markPrinted();
  }

  function setStatus(text, kindClass = '') {
    const summary = root.querySelector('.pw-summary');
    if (summary) summary.innerHTML = `${icon(kindClass === 'error' ? 'error' : kindClass === 'ok' ? 'check' : 'hourglass')}<span class="${kindClass}">${h(text)}</span>`;
  }

  async function print() {
    if (busy || !sheets.length) return;
    busy = true;
    root.querySelector('[data-pw="print"]')?.setAttribute('disabled', '');
    try {
      if (canDirect()) {
        setStatus(t('print.sending'));
        const [w, hgt] = sheetSize(setup);
        const printer = printers.printers.includes(setup.printer) ? setup.printer : printers.defaultPrinter;
        await invoke('print_direct', { job: { printer, copies: setup.copies, widthMm: w, heightMm: hgt } });
        setStatus(t('print.sent', { printer }), 'ok');
        setTimeout(closeWindow, 900);
      } else {
        globalThis.print();
        markPrinted();
      }
    } catch (error) {
      const code = String(error?.message ?? error);
      setStatus(t('print.failedWith', { error: t(code, null, code) }), 'error');
    } finally {
      busy = false;
      root.querySelector('[data-pw="print"]')?.removeAttribute('disabled');
    }
  }

  root.addEventListener('click', (event) => {
    const seg = event.target.closest('[data-setup-seg]');
    if (seg) {
      const key = seg.dataset.setupSeg;
      for (const b of root.querySelectorAll(`[data-setup-seg="${key}"]`)) { b.classList.toggle('active', b === seg); b.setAttribute('aria-checked', String(b === seg)); }
      if (key === 'range') {
        const on = seg.dataset.value === 'pages';
        root.querySelector('.pw-range')?.classList.toggle('off', !on);
        for (const stepper of root.querySelectorAll('.pw-range .stepper')) {
          stepper.classList.toggle('disabled', !on);
          for (const el of stepper.querySelectorAll('button, input')) el.disabled = !on;
        }
        change({ range: seg.dataset.value, to: setup.range === 'pages' ? setup.to : sheets.length }, false);
      } else change({ [key]: seg.dataset.value });
      return;
    }
    const button = event.target.closest('[data-pw]');
    if (button?.dataset.pw === 'print') { print(); return; }
    if (button?.dataset.pw === 'prev') { showPage(currentPage() - 1); return; }
    if (button?.dataset.pw === 'next') { showPage(currentPage() + 1); return; }
    if (button?.dataset.pw === 'fit') { setup = normalizeSetup({ ...setup, viewSize: 0 }); storeSetup(setup); applyViewSize(); return; }
    if (event.target.closest('[data-action="close"]') && !event.target.closest('[data-win]')) closeWindow();
  });
  root.addEventListener('change', (event) => {
    const select = event.target.closest('[data-setup-select]');
    if (select) { change({ [select.dataset.setupSelect]: select.value }, select.dataset.setupSelect !== 'printer'); return; }
    const box = event.target.closest('[data-setup]');
    if (box) change({ [box.dataset.setup]: box.checked });
  });
  bindSteppers(root, (key, value) => {
    if (key.startsWith('margin.')) change({ margins: { ...setup.margins, [key.slice(7)]: value } });
    else if (key === 'viewSize') { setup = normalizeSetup({ ...setup, viewSize: value }); storeSetup(setup); applyViewSize(); }
    else if (key === 'from' || key === 'to') change({ [key]: value }, false);
    else if (key === 'copies') change({ copies: value }, false);
    else change({ [key]: value });
  });
  root.addEventListener('scroll', (event) => { if (event.target.classList?.contains('pw-scroll')) updatePageNumber(); }, true);
  addEventListener('resize', () => { if (!setup.viewSize) applyViewSize(); });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeWindow();
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') { event.preventDefault(); print(); }
  });
  bindTitleRow(root, { maximize: true });

  const start = async () => {
    if (desktop()) printers = await invoke('list_printers').catch(() => ({ printers: [], defaultPrinter: '' }));
    const doc = await loadDocument(name, docLang());
    docHtml = doc.ok ? doc.html : `<p>${h(t('doc.missing'))}</p>`;
    draw();
    await layout();
    if (first) { first = false; ready(); }
  };
  onRefresh('print', () => { draw(); layout().catch(() => {}); });
  // For the tests: the laid-out sheets and the setup.
  globalThis.__mymeetPrint = { get sheets() { return sheets.length; }, get setup() { return setup; }, layout, print };
  start().catch((error) => { console.error(error); ready(); });
}
